const PublicTicketService = require('../services/PublicTicketService');
const PublicTicketPaymentService = require('../services/PublicTicketPaymentService');
const PublicTicketAdminReleaseService = require('../services/PublicTicketAdminReleaseService');
const PublicTicketRepository = require('../repositories/PublicTicketRepository');
const TicketSeatAdminRepository = require('../repositories/TicketSeatAdminRepository');
const { db } = require('../configs/firebase-init');
const emailService = require('../services/EmailService');
const { logger } = require('../utils/Logger');

const isBookingReference = value => typeof value === 'string' && value.length > 0 && value.length < 200 && !value.includes('/');

// Accept one plain mailbox, never display names, address lists or mail headers.
const isSingleRecipientEmail = value => {
    if (typeof value !== 'string' || value.length > 254) return false;
    const parts = value.split('@');
    if (parts.length !== 2) return false;
    const [local, domain] = parts;
    if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')
        || !/^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~.\-]+$/.test(local)) return false;
    const labels = domain.split('.');
    return labels.length >= 2 && labels.every(label => label.length <= 63
        && /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label));
};

/** GET /api/v1/apcs/public-ticket/event-data */
async function getPublicTicketEventData(req, res, next) {
    try {
        res.set('Cache-Control', 'no-store');
        const data = await PublicTicketService.getPublicTicketEventData();
        res.status(200).json(data);
    } catch (err) {
        next(err);
    }
}

/** GET /api/v1/apcs/public-ticket/booking-status/:bookingId */
async function getBookingStatus(req, res, next) {
    try {
        const { bookingId } = req.params;
        if (!bookingId) return res.status(400).json({ message: "Booking ID required" });

        const bookingRef = require('../configs/firebase-init').db.collection('publicBookings').doc(bookingId);
        const bookingSnap = await bookingRef.get();

        if (!bookingSnap.exists) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const data = bookingSnap.data();
        
        // Return only safe polling data
        return res.status(200).json({
            paymentStatus: data.paymentStatus,
            ...(data.bookingType === 'documentation_only' ? { documentationOnly: true } : {}),
            paymentMode: data.paymentMode || 'paper_id',
            paymentUrl: data.paymentUrl,
            lockExpiresAt: data.lockExpiresAt ? data.lockExpiresAt.toDate().toISOString() : null
        });
    } catch (err) {
        next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/booking */
async function createPublicTicketBooking(req, res, next) {
    try {
        const data = await PublicTicketService.createPublicTicketBooking(req);
        // data = { bookingId, paymentUrl, lockExpiresAt }

        if (data.paymentMode === 'manual') {
            const bookingRef = db.collection('publicBookings').doc(data.bookingId);
            const snapshot = await bookingRef.get();
            if (!snapshot.exists) throw new Error('Manual booking could not be loaded after checkout.');
            try {
                await emailService.sendManualTicketPaymentInstructions({ id: snapshot.id, ...snapshot.data() });
                await bookingRef.update({ manualInstructionsEmailSent: true });
            } catch (emailErr) {
                logger.error(`Manual payment email failed for ${data.bookingId}: ${emailErr.message}`);
                await bookingRef.update({ manualInstructionsEmailSent: false });
                return res.status(503).json({
                    bookingId: data.bookingId,
                    message: `Booking ${data.bookingId} is reserved, but payment instructions could not be emailed. Retry or contact APCS with this booking ID.`,
                });
            }
            return res.status(201).json(data);
        }

        // A paid callback may have arrived before the invoice identity was saved.
        try {
            await PublicTicketPaymentService.reconcileBookingReceipts(data.bookingId);
        } catch (replayErr) {
            logger.error(`Early payment receipt replay failed for ${data.bookingId}: ${replayErr.message}`);
        }

        const bookingSnap = await db.collection('publicBookings').doc(data.bookingId).get();
        if (!bookingSnap.exists) throw new Error('Booking could not be loaded after checkout.');
        const booking = bookingSnap.data();
        if (booking.paymentStatus === 'PAID' || booking.paymentStatus === 'paid') {
            return res.status(201).json(data);
        }
        if (!data.paymentUrl) {
            // An idempotent retry can arrive before the original request saves its invoice.
            // Keep the existing reservation and do not email a missing payment link.
            return res.status(202).json({
                ...data,
                paymentStatus: booking.paymentStatus,
                message: 'Your booking is reserved and its invoice is still being prepared. Please retry with the same details shortly.',
            });
        }

        // Send "seats locked" holding email
        try {
            await emailService.sendPublicSeatHoldEmail({
                to: booking.userEmail,
                name: booking.buyerName,
                registrantName: booking.registrantName,
                venueName: booking.venueName || booking.venue,
                date: booking.date,
                session: booking.session,
                eventId: booking.eventId,
                venue: booking.venue,
                bookingType: booking.bookingType,
                eventTitle: booking.eventTitle,
                isOrchestra: booking.isOrchestra,
                isMasterclass: booking.isMasterclass,
                paymentUrl: data.paymentUrl,
                lockExpiresAt: data.lockExpiresAt,
                totalAmount: booking.totalAmount,
            });
        } catch (emailErr) {
            // Non-fatal: don't fail the booking if email fails
            logger.error(`Seat-hold email failed for ${booking.userEmail}: ${emailErr.message}`);
        }

        res.status(201).json(data);
    } catch (err) {
        next(err);
    }
}

/** Staff verified the full Paper.id payment for an expired competition booking. */
async function reconcileExpiredPayment(req, res, next) {
    try {
        const { reconcileVerifiedExpiredBooking } = require('../repositories/PublicTicketReconciliationRepository');
        const booking = await reconcileVerifiedExpiredBooking(req.body, req.ticketingAdmin);
        let emailSent = typeof booking.emailSent === 'boolean' ? booking.emailSent : null;
        if (!booking.alreadyPaid) {
            try {
                await emailService.sendPublicBookingConfirmationEmail(booking);
                emailSent = true;
            } catch (emailError) {
                logger.error(`Recovered payment confirmation email failed for ${booking.id}: ${emailError.message}`);
                emailSent = false;
            }
            // Payment stays committed if email delivery or its status update fails.
            try {
                await db.collection('publicBookings').doc(booking.id).update({ emailSent });
            } catch (updateError) {
                logger.error(`Could not record recovered booking email status for ${booking.id}: ${updateError.message}`);
                emailSent = null;
            }
        }
        return res.status(200).json({ bookingId: booking.id, paymentStatus: 'PAID',
            alreadyPaid: booking.alreadyPaid, emailSent });
    } catch (error) {
        return next(error);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/mark-manual-paid */
async function markManualBookingPaid(req, res, next) {
    try {
        const bookingId = String(req.body?.bookingId || '').trim();
        if (!bookingId) return res.status(400).json({ message: 'bookingId is required' });
        const booking = await PublicTicketRepository.markManualBookingPaid(bookingId, req.ticketingAdmin);
        let emailSent = Boolean(booking.emailSent);
        if (!booking.alreadyPaid) {
            try {
                await emailService.sendPublicBookingConfirmationEmail(booking);
                await db.collection('publicBookings').doc(bookingId).update({ emailSent: true });
                emailSent = true;
            } catch (emailErr) {
                logger.error(`Manual payment confirmation email failed for ${bookingId}: ${emailErr.message}`);
                await db.collection('publicBookings').doc(bookingId).update({ emailSent: false });
                emailSent = false;
            }
        }
        return res.status(200).json({ bookingId, paymentStatus: 'PAID', emailSent });
    } catch (err) {
        return next(err);
    }
}

async function resendManualPaymentInstructions(req, res, next) {
    try {
        const bookingId = String(req.body?.bookingId || '').trim();
        if (!bookingId) return res.status(400).json({ message: 'bookingId is required' });
        const bookingRef = db.collection('publicBookings').doc(bookingId);
        const snapshot = await bookingRef.get();
        if (!snapshot.exists) return res.status(404).json({ message: 'Booking not found' });
        const booking = snapshot.data();
        if (booking.paymentMode !== 'manual' || booking.paymentStatus !== 'pending'
            || booking.invoiceId || booking.paymentUrl) {
            return res.status(409).json({ message: 'Only pending manual bookings can receive these instructions.' });
        }
        await emailService.sendManualTicketPaymentInstructions({ id: bookingId, ...booking });
        await bookingRef.update({ manualInstructionsEmailSent: true });
        return res.status(200).json({ bookingId, sent: true });
    } catch (err) {
        return next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/webhook — Paper.id calls this on payment success */
async function handlePublicTicketWebhook(req, res, next) {
    const payload = req.body || {};
    logger.info('Public ticket webhook received: ' + JSON.stringify(payload));

    // Safely handle both Production (flat) and Development (nested in .data) payload structures automatically
    const payloadData = payload.invoice ? payload : (payload.data ? payload.data : payload);
    const isPaid = String(payloadData?.invoice?.status || '').toLowerCase() === 'paid';
    if (!isPaid) {
        logger.info('Public ticket webhook: status is not paid, ignoring.');
        return res.status(200).json({ status: 'OK' });
    }

    const bookingId = payloadData.invoice.number; // we set number = bookingId
    if (!isBookingReference(bookingId)) {
        logger.error('Public ticket webhook: paid notification has no usable booking reference.');
        return res.status(200).json({ status: 'IGNORED_INVALID_REFERENCE' });
    }
    let bookingSnap;
    try {
        bookingSnap = await db.collection('publicBookings').doc(bookingId).get();
    } catch (err) {
        // Nothing durable was recorded, so the provider must be allowed to retry.
        logger.error(`Public ticket webhook could not read booking ${bookingId}: ${err.message}`);
        return res.status(500).json({ status: 'RECEIPT_NOT_STORED' });
    }
    if (!bookingSnap.exists) {
        logger.error(`Public ticket webhook: booking ${bookingId} not found.`);
        return res.status(200).json({ status: 'IGNORED_UNKNOWN_BOOKING' });
    }
    if (bookingSnap.data().paymentStatus === 'archived_test') {
        logger.info(`Ignoring Paper callback for archived test booking ${bookingId}.`);
        return res.status(200).json({ status: 'IGNORED_TEST_RESET' });
    }
    logger.info(`Processing paid public booking: ${bookingId}`);
    try {
        const { statusCode, body } = await PublicTicketPaymentService.handlePublicBookingPaidCallback(
            bookingId, bookingSnap.data(), payloadData);
        return res.status(statusCode).json(body);
    } catch (err) {
        // Unexpected failure: a stored receipt is idempotent, so a provider retry is safe.
        logger.error(`Public ticket webhook error for ${bookingId}: ${err.message}`);
        return res.status(500).json({ status: 'RECEIPT_NOT_STORED' });
    }
}



/** GET /api/v1/apcs/public-ticket/seats */
async function getPublicTicketSeats(req, res, next) {
    try {
        res.set('Cache-Control', 'no-store');
        const seats = await PublicTicketService.getPublicTicketSeats(req.query);
        res.status(200).json(seats);
    } catch (err) {
        next(err);
    }
}

/** GET /api/v1/apcs/public-ticket/eligible-winners */
async function getEligibleWinners(req, res, next) {
    try {
        res.set('Cache-Control', 'no-store');
        const data = await PublicTicketService.getEligibleWinners(req.query);
        res.status(200).json(data);
    } catch (err) {
        next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/resend-email */
async function resendPublicTicketEmail(req, res, next) {
    try {
        const { bookingId } = req.body;
        if (!bookingId) return res.status(400).json({ message: "bookingId is required" });

        const bookingRef = require('../configs/firebase-init').db.collection('publicBookings').doc(bookingId);
        const bookingSnap = await bookingRef.get();

        if (!bookingSnap.exists) {
            return res.status(404).json({ message: `Booking ${bookingId} not found` });
        }

        const bookingData = { id: bookingSnap.id, ...bookingSnap.data() };
        if (bookingData.paymentStatus !== 'PAID' && bookingData.paymentStatus !== 'paid') {
            return res.status(400).json({ message: "Booking is not paid yet." });
        }


        try {
            await emailService.sendPublicBookingConfirmationEmail(bookingData);
            await bookingRef.update({ emailSent: true });
            res.status(200).json({ message: "Email sent successfully" });
        } catch (emailErr) {
            logger.error(`Resend confirmation email failed for ${bookingData.userEmail}: ${emailErr.message}`);
            await bookingRef.update({ emailSent: false });
            return res.status(500).json({ message: "Failed to send email." });
        }
    } catch (err) {
        next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/send-email-to-address */
async function sendPublicTicketEmailToAddress(req, res, next) {
    try {
        const { bookingId, recipientEmail } = req.body || {};
        if (!isBookingReference(bookingId)) {
            return res.status(400).json({ message: 'A valid bookingId is required.' });
        }
        const recipient = typeof recipientEmail === 'string' ? recipientEmail.trim() : '';
        if (!isSingleRecipientEmail(recipient)) {
            return res.status(400).json({ message: 'Enter one valid email address.' });
        }

        const bookingSnap = await db.collection('publicBookings').doc(bookingId).get();
        if (!bookingSnap.exists) return res.status(404).json({ message: 'Booking not found.' });
        const booking = bookingSnap.data();
        if (booking.paymentStatus !== 'PAID' && booking.paymentStatus !== 'paid') {
            return res.status(409).json({ message: 'Confirmation emails can only be sent for paid bookings.' });
        }

        try {
            // A one-time recipient override: do not change saved contact or delivery status.
            await emailService.sendPublicBookingConfirmationEmail({ ...booking, id: bookingSnap.id, userEmail: recipient });
        } catch (error) {
            logger.error(`Alternate confirmation email failed for booking ${bookingId}: ${error.message}`);
            return res.status(502).json({ message: 'The email service could not confirm sending. Check delivery before retrying.' });
        }
        return res.status(200).json({ bookingId, sent: true, recipientEmail: recipient });
    } catch (error) {
        return next(error);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/update-buyer-contact */
async function updatePendingBuyerContact(req, res, next) {
    try {
        const repository = require('../repositories/PublicTicketContactRepository');
        const result = await repository.updatePendingBuyerContact(req.body, req.ticketingAdmin);
        return res.status(200).json(result);
    } catch (error) {
        return next(error);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/release-booking */
async function releasePublicTicketBooking(req, res, next) {
    try {
        const { bookingId, reason, note, manualProviderConfirmation, paymentNotReceivedConfirmed } = req.body || {};
        if (!bookingId) return res.status(400).json({ message: 'bookingId is required' });

        const result = await PublicTicketAdminReleaseService.releasePublicTicketBooking(
            bookingId,
            { reason, note, manualProviderConfirmation, paymentNotReceivedConfirmed },
            req.ticketingAdmin,
        );
        return res.status(200).json(result);
    } catch (err) {
        return next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/assign-seats */
async function assignPaidBookingSeats(req, res, next) {
    try {
        const result = await TicketSeatAdminRepository.assignPaidBookingSeats({
            bookingId: String(req.body?.bookingId || '').trim(),
            seatIds: req.body?.seatIds,
        }, req.ticketingAdmin);
        return res.status(200).json(result);
    } catch (err) {
        return next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/reassign-seats */
async function reassignPaidBookingSeats(req, res, next) {
    try {
        const { bookingId, seatIds, expectedSeatIds } = req.body || {};
        const result = await TicketSeatAdminRepository.reassignPaidBookingSeats({ bookingId, seatIds, expectedSeatIds }, req.ticketingAdmin);
        return res.status(200).json(result);
    } catch (err) {
        return next(err);
    }
}

async function getSeatChangeOptions(req, res, next) {
    try {
        return res.status(200).json(await TicketSeatAdminRepository.getSeatChangeOptions({ bookingId: req.body?.bookingId }, req.ticketingAdmin));
    } catch (err) { return next(err); }
}

async function upgradePaidBookingSeat(req, res, next) {
    try {
        const { bookingId, changes, fromSeatId, toSeatId, expectedSeatIds, expectedDifference, expectedRevision, expectedBalance } = req.body || {};
        return res.status(200).json(await TicketSeatAdminRepository.upgradePaidBookingSeat({
            bookingId, changes, fromSeatId, toSeatId, expectedSeatIds, expectedDifference, expectedRevision, expectedBalance,
        }, req.ticketingAdmin));
    } catch (err) { return next(err); }
}

async function resolveSeatUpgradePayment(req, res, next) {
    try {
        const { bookingId, expectedRevision, expectedBalance } = req.body || {};
        return res.status(200).json(await TicketSeatAdminRepository.resolveSeatUpgradePayment({
            bookingId, expectedRevision, expectedBalance,
        }, req.ticketingAdmin));
    } catch (err) { return next(err); }
}

/** POST /api/v1/apcs/public-ticket/admin/seats/generate */
async function generateSeatLayout(req, res, next) {
    try {
        const { eventId, venueId, sessionIds } = req.body || {};
        const result = await TicketSeatAdminRepository.generateSeatLayout({ eventId, venueId, sessionIds });
        return res.status(200).json(result);
    } catch (err) {
        return next(err);
    }
}

/** POST /api/v1/apcs/public-ticket/admin/seats/block */
async function setSeatBlock(req, res, next) {
    try {
        const { eventId, venueId, sessionId, seatId, action, reason, expectedRevision } = req.body || {};
        const result = await TicketSeatAdminRepository.setSeatBlock(
            { eventId, venueId, sessionId, seatId, action, reason, expectedRevision }, req.ticketingAdmin);
        return res.status(200).json(result);
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    getPublicTicketEventData,
    createPublicTicketBooking,
    handlePublicTicketWebhook,
    getPublicTicketSeats,
    getEligibleWinners,
    getBookingStatus,
    resendPublicTicketEmail,
    sendPublicTicketEmailToAddress,
    updatePendingBuyerContact,
    releasePublicTicketBooking,
    markManualBookingPaid,
    resendManualPaymentInstructions,
    assignPaidBookingSeats,
    reassignPaidBookingSeats,
    getSeatChangeOptions,
    upgradePaidBookingSeat,
    resolveSeatUpgradePayment,
    generateSeatLayout,
    setSeatBlock,
    reconcileExpiredPayment,
};

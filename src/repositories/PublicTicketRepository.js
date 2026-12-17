const { db, admin } = require('../configs/firebase-init');
const { logger } = require('../utils/Logger');
const jwt = require('jsonwebtoken');
const PaperRepository = require('./PaperRepository');
const { failPublicTicketBooking, expirePublicTicketBooking } = require('./PublicTicketFailureRepository');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');
const { salesSelection, saleAvailability, ticketEligibility, allowedTiersToday,
    requireSaleBinding, assertAvailable, changed, capacityDocumentId, admissionFor, ADMISSION_TIER } = require('../services/TicketSales');

const JWT_SECRET = process.env.JWT_SECRET;
const LOCK_DURATION_MS = 30 * 60 * 1000; // 30 minutes in milliseconds
const SEAT_OWNERSHIP_COLLECTION = 'ticketSeatOwnership';
const CAPACITY_COLLECTION = 'ticketCapacity';

const seatUnavailableError = seatLabel => Object.assign(new AppError(
    `The selected seat${seatLabel ? ` (${seatLabel})` : ''} is no longer available. It may have been booked or blocked. Please go back to seat selection and choose another seat.`,
    409,
), { code: 'SEAT_UNAVAILABLE' });

const normalizeSeatPart = value => String(value ?? '').trim().toUpperCase();
const safeDocumentId = value => encodeURIComponent(String(value ?? '')).replace(/%/g, '_');
const physicalSeatKey = (eventId, seat) => [
    eventId,
    normalizeSeatPart(seat.venueId),
    normalizeSeatPart(seat.sessionId),
    normalizeSeatPart(seat.row),
    String(seat.number ?? '').trim(),
].join('|');
const isMasterclassTicketId = ticketId => /master[ _-]?class/i.test(String(ticketId || ''));
const normalizedCheckoutFingerprint = ({
    eventId, registrantId, buyerName, userEmail, userPhone, venue, date, session,
    orchestraSessionId, tickets, selectedSeatIds, orchestraSelectedSeatIds, addOnIds,
    bookingType, paymentMode, legacyRequest, documentationPrice,
}) => JSON.stringify({
    eventId,
    registrantId: registrantId || '',
    ...(bookingType === 'documentation_only' ? { documentationPrice } : {}),
    ...(legacyRequest ? {} : { bookingType, paymentMode }),
    buyerName: String(buyerName || '').trim(),
    userEmail: String(userEmail || '').trim().toLowerCase(),
    userPhone: String(userPhone || '').trim(),
    venue,
    date,
    session,
    orchestraSessionId: orchestraSessionId || '',
    tickets: Object.entries(tickets || {}).sort(([left], [right]) => left.localeCompare(right)),
    selectedSeatIds: [...(selectedSeatIds || [])].sort(),
    orchestraSelectedSeatIds: [...(orchestraSelectedSeatIds || [])].sort(),
    addOnIds: [...(addOnIds || [])].sort(),
});

const getAuthoritativeSessionType = (eventData, venue, date, session) => {
    const admission = admissionFor(eventData);
    if (admission && admission.venueId === venue && admission.date === date && admission.time === session) {
        return { type: 'general_admission', session: admission };
    }
    const matches = (eventData.orchestraSessions || []).filter(item =>
        item.venue === venue && item.date === date && item.time === session);
    if (matches.length) return { type: 'orchestra', session: matches[0] };
    const masterclass = (eventData.masterclassSessions || []).find(item =>
        item.venue === venue && item.date === date && item.time === session);
    if (masterclass) return { type: 'masterclass', session: masterclass };
    return { type: 'competition', session: null };
};

const competitionSalesOpen = eventData => {
    const state = eventData.competitionScheduleState;
    return !state || state.status === 'ready'; // Events predating planning keep their existing sales path.
};

// A guest's source record remains historical. Only a server-published performance
// entry authorizes APCS2025 guests in APCS2026; an arbitrary old ID is insufficient.
const registrationMatchesAssignment = (registration, eventId, entry) => {
    const sourceEventId = registration?.eventId || 'APCS2025';
    return Boolean(registration) && (sourceEventId === eventId
        || (eventId === 'APCS2026' && sourceEventId === 'APCS2025' && entry?.sourceEventId === sourceEventId));
};

const ticketingAward = registration => String(registration?.finalAward
    || ((!registration?.eventId || registration.eventId === 'APCS2025') ? registration?.achievement : '') || '').trim();

const getPaidCapacityByTier = venue => {
    return (venue?.seatConfig || []).reduce((counts, config) => {
        const tierId = String(config.areaType || '').toLowerCase();
        if (!tierId) return counts;
        counts[tierId] = (counts[tierId] || 0) + Number(config.seatCount || 0);
        return counts;
    }, {});
};

// Shared by checkout and operational seat blocking when a legacy session has no counter yet.
const getReservedCapacityByTier = bookings => bookings.filter(booking => !booking.isMasterclass
    && (['pending', 'PAID', 'paid'].includes(booking.paymentStatus)
        || (booking.paymentStatus === 'failed' && booking.checkoutFailure?.cleanupStatus !== 'complete')))
    .reduce((counts, booking) => {
        (booking.tickets || []).forEach(ticket => {
            const tierId = String(ticket.id || '').toLowerCase();
            counts[tierId] = (counts[tierId] || 0) + Number(ticket.quantity || 0);
        });
        return counts;
    }, {});

const globalSettingsRef = () => db.collection('systemSettings').doc('global');
const getSalesContext = async (request = {}, checkout = false) => {
    const settings = (await globalSettingsRef().get()).data() || {};
    const sale = salesSelection(settings);
    if (!sale.eventId) throw new Error('Active event is not configured. Public ticket checkout is unavailable.');
    requireSaleBinding(sale, request.eventId, request.salesRevision, checkout);
    const event = await db.collection('events').doc(sale.eventId).get();
    if (!event.exists) throw new Error(`Event data for ${sale.eventId} not found in events collection.`);
    return { settings, sale, event };
};

/**
 * Returns the events config document for the frontend to render
 * pricing tiers, sessions, and add-ons.
 */
const getPublicTicketEventData = async (_body, callback) => {
    try {
        const { settings, sale, event: docSnap } = await getSalesContext();
        const event = docSnap.data();
        const publicEvent = { ...event, id: docSnap.id, salesRevision: sale.revision,
            saleAvailability: saleAvailability(sale, event),
            ticketEligibility: ticketEligibility(settings, event) };
        if (competitionSalesOpen(event)) return callback(null, publicEvent);
        const venues = (event.venues || []).map(venue => ({
            ...venue,
            sessions: Object.fromEntries(Object.entries(venue.sessions || {}).map(([date, times]) => [
                date, times.filter(time => getAuthoritativeSessionType(event, venue.id, date, time).type !== 'competition'),
            ])),
        }));
        callback(null, { ...publicEvent, venues });
    } catch (error) {
        logger.error(`getPublicTicketEventData failed: ${error.message}`);
        callback(error);
    }
};

/**
 * Returns the seat layout for a specific venue and session.
 * Cleans up sensitive data and evaluates expired locks before returning.
 */
const getPublicTicketSeats = async (query, callback) => {
    try {
        const { venueId, sessionId } = query;
        if (!venueId || !sessionId) {
            return callback(new Error('venueId and sessionId are required.'));
        }

        const { sale, event: eventSnap } = await getSalesContext(query);
        const eventId = sale.eventId;
        assertAvailable(sale, eventSnap.data());
        if (admissionFor(eventSnap.data())) return callback(null, []);
        if (!competitionSalesOpen(eventSnap.data())) {
            const separator = sessionId.indexOf('_');
            const date = sessionId.slice(0, separator);
            const time = sessionId.slice(separator + 1);
            if (getAuthoritativeSessionType(eventSnap.data(), venueId, date, time).type === 'competition') {
                return callback(new Error('Competition ticket sales are not ready.'));
            }
        }
        const seatsRef = db.collection(`seats${eventId}`);
        const q = seatsRef
            .where('venueId', '==', venueId)
            .where('sessionId', '==', sessionId);
        
        const snap = await q.get();
        const seats = snap.docs.map(doc => {
            const data = doc.data();
            
            // Clean up sensitive fields
            delete data.assignedTo;
            delete data.bookingId;
            delete data.lockedByBookingId;
            delete data.seatBlock;
            delete data.lastSeatBlock;
            
            return { id: doc.id, ...data };
        });
        callback(null, seats);
    } catch (error) {
        logger.error(`getPublicTicketSeats failed: ${error.message}`);
        callback(error);
    }
};

/**
 * Creates a public ticket booking.
 * Steps:
 *  1. Server-side price recalculation (never trust client).
 *  2. Atomic Firestore transaction: check seats available → lock them → create booking doc.
 *  3. Call Paper.id to generate payment invoice.
 *  4. Send "seats locked" holding email to the user.
 * Returns { bookingId, paymentUrl }.
 */
const createPublicTicketBooking = async (body, callback) => {
    const {
        buyerName, userEmail, userPhone,
        venue, date, session,
        orchestraSessionId,
        isOrchestra, isMasterclass,
        tickets,      // [{ id, name, quantity, priceEach }]
        selectedSeatIds, // [seatDocumentId, ...]
        orchestraSelectedSeatIds, // [seatDocumentId, ...]
        orchestraSeatLabels, // ['A1', 'A2', ...]
        addOnIds,     // ['merchandise', ...]
        registrantId, // ID of the winner who initiated this booking
        bookingType: requestedBookingType,
        manualPayment,
        idempotencyKey,
    } = body;

    // --- 1. Basic validation ---
    if (!buyerName || !userEmail || !userPhone || !venue || !date || !session || !tickets) {
        return callback(new Error('Missing required booking fields.'));
    }

    let bookingRef;
    let invoiceId;
    let invoiceCreationAttempted = false;
    let response;

    try {
        let performerCount = 0;
        let verifiedRegistrantName = '';
        let bookingType = requestedBookingType || (registrantId ? 'winner' : 'public_legacy');
        const paymentMode = manualPayment === true ? 'manual' : 'paper_id';
        const documentationOnly = bookingType === 'documentation_only';
        if (documentationOnly && (!registrantId || !Array.isArray(tickets) || tickets.length
            || !Array.isArray(addOnIds) || addOnIds.length !== 1 || addOnIds[0] !== 'documentation'
            || !Array.isArray(selectedSeatIds) || selectedSeatIds.length || body.performanceSeatLabels?.length)) {
            throw new AppError('Select one performance and documentation only, without tickets or seats.', 400);
        }
        if (!['winner', 'documentation_only', 'public_competition', 'public_orchestra', 'public_legacy', 'general_admission'].includes(bookingType)
            || requestedBookingType === 'public_legacy') {
            throw new Error('Invalid booking type.');
        }
        if (bookingType === 'public_competition' && !registrantId) throw new Error('Select a performance.');
        if (bookingType === 'winner' && !registrantId) throw new Error('Select a winner.');
        if (bookingType === 'public_orchestra' && registrantId) throw new Error('Direct orchestra booking cannot select a performance.');
        // --- 2. Fetch authoritative pricing from Firestore ---
        const { settings, sale, event: eventSnap } = await getSalesContext(body, true);
        const eventId = sale.eventId;
        const eventRef = db.collection('events').doc(eventId);
        const eventData = eventSnap.data();
        const admission = admissionFor(eventData);
        const generalAdmission = bookingType === 'general_admission';
        if (Boolean(admission) !== generalAdmission) throw changed();
        if (generalAdmission && (registrantId || (selectedSeatIds || []).length || (addOnIds || []).length
            || !Array.isArray(tickets) || tickets.length !== 1 || tickets[0]?.id !== ADMISSION_TIER
            || !Number.isSafeInteger(tickets[0].quantity) || tickets[0].quantity < 1
            || tickets[0].quantity > admission.cap || venue !== admission.venueId
            || date !== admission.date || session !== admission.time)) {
            throw new AppError('Select valid admission tickets for the current event.', 400);
        }
        assertAvailable(sale, eventData);
        const allowedTiers = allowedTiersToday(ticketEligibility(settings, eventData));

        if (bookingType !== 'winner' && allowedTiers && !allowedTiers.includes('Public')) {
            throw new Error('Public ticket sales are closed today.');
        }
        const registrantRef = registrantId ? db.collection('Registrants2025').doc(registrantId) : null;
        const assignmentRef = registrantId ? db.collection('sessionAssignments').doc(eventId) : null;
        if (registrantId) {
            const regDoc = await registrantRef.get();
            const assignmentDoc = await assignmentRef.get();
            const assignmentKey = `${venue}_${date}_${session}`;
            const assignmentEntry = assignmentDoc.data()?.assignments?.[assignmentKey]?.find(entry => entry.registrantId === registrantId);
            if (!regDoc.exists || !registrationMatchesAssignment(regDoc.data(), eventId, assignmentEntry)) {
                throw new Error('Registrant not found for this event.');
            }
            const registration = regDoc.data();
            verifiedRegistrantName = (registration.performers || []).map(performer =>
                typeof performer === 'string' ? performer.trim()
                    : (performer?.fullName || `${performer?.firstName || ''} ${performer?.lastName || ''}`.trim() || performer?.name || '').trim()
            ).filter(Boolean).join(', ') || String(registration.name || '').trim();
            // Count registered performers, never the client-provided name/count.
            performerCount = bookingType === 'winner' ? Math.max(1, (registration.performers || []).length) : 0;
            const award = ticketingAward(registration);
            if (!award || award === 'Fail' || award === 'N/A') {
                throw new Error('Registrant is not eligible for winner ticket benefits.');
            }
            if (bookingType === 'winner' && allowedTiers && !allowedTiers.includes(award)) {
                throw new Error(`Registrants with ${award} award are not eligible to purchase tickets today.`);
            }
            if ((assignmentDoc.data()?.attendanceOnlyRegistrantIds || []).includes(registrantId)) {
                throw new Error('This registration is in an orchestra attendance group and has no ticketable performance.');
            }
            const assigned = assignmentDoc.exists
                && (assignmentDoc.data().assignments?.[assignmentKey] || []).some(entry => entry.registrantId === registrantId);
            if (!assigned) throw new Error('Registrant is not assigned to the selected competition session.');
        }

        // Build a quick lookup: tierId → price for the selected venue
        const tierPriceMap = {};
        (eventData.ticketTiers || []).forEach(t => { 
            tierPriceMap[t.id] = t.venuePrices?.[venue] ?? null; 
        });

        if (admission) tierPriceMap[ADMISSION_TIER] = admission.price;

        const addOnPriceMap = {};
        (eventData.addOns || []).forEach(a => { addOnPriceMap[a.id] = { price: a.price, name: a.name }; });

        const documentationPrice = addOnPriceMap.documentation?.price;
        if (documentationOnly && (!Number.isSafeInteger(documentationPrice) || documentationPrice <= 0
            || body.documentationPrice !== documentationPrice)) {
            throw new AppError('Documentation pricing changed. Refresh checkout.', 409);
        }
        const venueMap = {};
        (eventData.venues || []).forEach(v => { venueMap[v.id] = v.label || v.id; });
        const authoritativeSession = getAuthoritativeSessionType(eventData, venue, date, session);
        const selectedVenue = (eventData.venues || []).find(item => item.id === venue);
        if (!selectedVenue || (!generalAdmission && authoritativeSession.type !== 'orchestra'
            && !(selectedVenue.sessions?.[date] || []).includes(session))) {
            throw new Error('Selected venue session is unavailable.');
        }
        if (authoritativeSession.type === 'competition' && !competitionSalesOpen(eventData)) {
            throw new Error('Competition ticket sales are not ready.');
        }
        const isAuthoritativeMasterclass = authoritativeSession.type === 'masterclass';
        const isAuthoritativeOrchestra = authoritativeSession.type === 'orchestra';
        if (bookingType === 'public_legacy') {
            bookingType = isAuthoritativeOrchestra ? 'public_orchestra' : 'public_competition_legacy';
        }
        if (isAuthoritativeMasterclass) throw new Error('Masterclass ticketing is managed outside this system.');
        if (bookingType === 'public_orchestra' && !isAuthoritativeOrchestra) throw new Error('Choose an orchestra session.');
        if (bookingType !== 'public_orchestra' && isAuthoritativeOrchestra) throw new Error('Performance purchases must use the assigned competition session.');
        if (orchestraSessionId || (orchestraSelectedSeatIds || []).length || (orchestraSeatLabels || []).length) {
            throw new Error('Orchestra sessions are assigned by staff after payment; orchestra seats cannot be selected.');
        }
        if ((addOnIds || []).some(id => id === 'seat_selection' || /master[ _-]?class/i.test(id)
            || /master[ _-]?class/i.test(addOnPriceMap[id]?.name || ''))) {
            throw new Error('Masterclass and orchestra seat-selection add-ons are no longer available.');
        }
        if (isAuthoritativeOrchestra && ((selectedSeatIds || []).length || (addOnIds || []).length)) {
            throw new Error('Orchestra tickets use free seating without seat selections or add-ons.');
        }
        if (isMasterclass !== undefined && Boolean(isMasterclass) !== isAuthoritativeMasterclass) {
            throw new Error('Ticket product does not match the selected session.');
        }
        if (isOrchestra !== undefined && Boolean(isOrchestra) !== isAuthoritativeOrchestra) {
            throw new Error('Ticket product does not match the selected session.');
        }

        // --- 3. Recalculate total server-side ---
        let totalAmount = 0;
        const lineItems = [];

        // Verify expected seat count vs paid tickets
        const totalSelected = (selectedSeatIds || []).length;
        const allSelectedIds = [...(selectedSeatIds || []), ...(orchestraSelectedSeatIds || [])];
        if (new Set(allSelectedIds).size !== allSelectedIds.length) {
            throw new Error('A physical seat can only be selected once per booking.');
        }
        
        const ticketsQty = tickets.reduce((acc, t) => acc + (t.quantity > 0 ? t.quantity : 0), 0);
        const ticketQuantities = tickets.reduce((acc, ticket) => {
            if (!Number.isInteger(ticket.quantity) || ticket.quantity <= 0) {
                throw new Error('Ticket quantities must be positive whole numbers.');
            }
            const tierId = String(ticket.id || '').toLowerCase();
            acc[tierId] = (acc[tierId] || 0) + ticket.quantity;
            return acc;
        }, {});
        if (!ticketsQty && !documentationOnly) throw new Error('At least one ticket is required.');
        if (!generalAdmission && bookingType !== 'winner' && Object.keys(ticketQuantities).some(id => !['presto', 'allegro'].includes(id))) {
            throw new Error('Public tickets must be Presto or Allegro.');
        }
        if (bookingType === 'public_competition'
            && (addOnIds || []).some(id => id !== 'seat_selection_performer')) {
            throw new Error('Public performance tickets only support the performance seat-selection add-on.');
        }
        const containsMasterclassTicket = Object.keys(ticketQuantities).some(id => isMasterclassTicketId(id) || /master[ _-]?class/i.test((eventData.ticketTiers || []).find(tier => tier.id === id)?.name || ''));
        if (containsMasterclassTicket) throw new Error('Ticket tier does not match the selected session type.');
        const unknownAddOn = (addOnIds || []).find(addOnId => !addOnPriceMap[addOnId]);
        if (unknownAddOn) throw new Error(`Unknown add-on: ${unknownAddOn}`);
        const seatSelectionPerformerCount = (addOnIds || []).filter(id => id === 'seat_selection_performer').length;
        
        if (totalSelected > ticketsQty) {
            throw new Error(`Ticket quantity mismatch. You cannot select more seats (${totalSelected}) than paid tickets (${ticketsQty}).`);
        }
        if (totalSelected > seatSelectionPerformerCount) {
             throw new Error(`Seat selection mismatch. You selected ${totalSelected} seats, but your seat_selection_performer add-on only covers ${seatSelectionPerformerCount} seats.`);
        }
        
        tickets.forEach(ticket => {
            if (ticket.quantity > 0) {
                const price = tierPriceMap[ticket.id];
                if (price === undefined) throw new Error(`Unknown ticket tier: ${ticket.id}`);
                if (price === null) throw new Error(`Pricing not configured for tier ${ticket.id} at venue ${venueMap[venue] || venue}`);
                const subtotal = price * ticket.quantity;
                totalAmount += subtotal;
                lineItems.push({
                    name: generalAdmission ? 'General admission' : `${(eventData.ticketTiers || []).find(tier => tier.id === ticket.id)?.name || ticket.id} Ticket`,
                    description: `${ticket.quantity}x ${generalAdmission ? 'General admission' : ticket.name} – ${venueMap[venue] || venue} | ${date} ${session}`,
                    price: subtotal,
                    currency: 'IDR',
                });
            }
        });
        
        (addOnIds || []).forEach(addOnId => {
            const addOn = addOnPriceMap[addOnId];
            if (addOn) {
                totalAmount += addOn.price;
                lineItems.push({
                    name: addOn.name,
                    description: 'Add-on',
                    price: addOn.price,
                    currency: 'IDR',
                });
            }
        });

        // --- 4. Atomic Firestore transaction: lock seats + create booking ---
        bookingRef = db.collection('publicBookings').doc();
        const bookingId = bookingRef.id;
        const lockedAt = admin.firestore.FieldValue.serverTimestamp();
        const lockExpiresAt = paymentMode === 'paper_id' ? new Date(Date.now() + LOCK_DURATION_MS) : null;
        const normalizedIdempotencyKey = String(idempotencyKey || '').trim();
        if (normalizedIdempotencyKey.length > 200) throw new Error('Invalid checkout idempotency key.');
        const idempotencyRef = normalizedIdempotencyKey
            ? db.collection('ticketCheckoutKeys').doc(safeDocumentId(`${eventId}|${normalizedIdempotencyKey}`))
            : null;
        const capacityRef = !documentationOnly && !isAuthoritativeMasterclass
            ? db.collection(CAPACITY_COLLECTION).doc(capacityDocumentId(eventId, venue, date, session))
            : null;
        const checkoutFingerprint = normalizedCheckoutFingerprint({
            eventId, registrantId, buyerName, userEmail, userPhone, venue, date, session,
            orchestraSessionId, tickets: ticketQuantities, selectedSeatIds,
            orchestraSelectedSeatIds, addOnIds, bookingType, paymentMode, documentationPrice,
            legacyRequest: !requestedBookingType && manualPayment !== true,
        });

        const transactionResult = await db.runTransaction(async (transaction) => {
            // --- READ PHASE ---
            const idempotencySnap = idempotencyRef ? await transaction.get(idempotencyRef) : null;
            if (idempotencySnap?.exists) {
                if (idempotencySnap.data().requestFingerprint !== checkoutFingerprint) {
                    throw new Error('Checkout idempotency key was already used for a different cart.');
                }
                const existingBookingId = idempotencySnap.data().bookingId;
                const existingBookingSnap = existingBookingId
                    ? await transaction.get(db.collection('publicBookings').doc(existingBookingId))
                    : null;
                if (existingBookingSnap?.exists) {
                    const existingBooking = existingBookingSnap.data();
                    if (['expired', 'failed'].includes(existingBooking.paymentStatus)) {
                        throw new Error(`Previous checkout attempt is ${existingBooking.paymentStatus}; start a new checkout attempt.`);
                    }
                    return {
                        existingBooking: true,
                        bookingId: existingBookingId,
                        paymentUrl: existingBooking.paymentStatus === 'pending'
                            ? existingBooking.paymentUrl || null : null,
                        paymentStatus: existingBooking.paymentStatus,
                        paymentMode: existingBooking.paymentMode || 'paper_id',
                        totalAmount: existingBooking.totalAmount,
                        lockExpiresAt: existingBooking.lockExpiresAt?.toDate
                            ? existingBooking.lockExpiresAt.toDate().toISOString()
                            : existingBooking.lockExpiresAt || null,
                    };
                }
                throw new Error('Checkout idempotency record is incomplete and requires reconciliation.');
            }
            const [currentEventDoc, settingsDoc] = await Promise.all([
                transaction.get(eventRef), transaction.get(globalSettingsRef()),
            ]);
            const currentSettings = settingsDoc.data() || {};
            const currentSale = salesSelection(currentSettings);
            requireSaleBinding(currentSale, eventId, sale.revision);
            if (!currentEventDoc.exists) throw new Error('Event no longer exists.');
            const currentEventData = currentEventDoc.data();
            assertAvailable(currentSale, currentEventData);
            const currentAllowedTiers = allowedTiersToday(ticketEligibility(currentSettings, currentEventData));
            if (bookingType !== 'winner' && currentAllowedTiers && !currentAllowedTiers.includes('Public')) {
                throw new Error('Public ticket sales are closed today.');
            }
            const currentRegistrantDoc = registrantRef ? await transaction.get(registrantRef) : null;
            const currentAssignmentDoc = assignmentRef ? await transaction.get(assignmentRef) : null;
            const capacitySnap = capacityRef ? await transaction.get(capacityRef) : null;
            // Existing events may predate the transactional capacity record. Read historical bookings
            // only during that one-time migration; all later checkout requests use the counter record.
            const sessionBookingsSnap = capacityRef && !capacitySnap.exists
                ? await transaction.get(db.collection('publicBookings')
                    .where('eventId', '==', eventId)
                    .where('venue', '==', venue)
                    .where('date', '==', date)
                    .where('session', '==', session))
                : { docs: [] };

            const seatRefs = (selectedSeatIds && selectedSeatIds.length > 0)
                ? selectedSeatIds.map(id => db.collection(`seats${eventId}`).doc(id))
                : [];
            
            const allSeatRefs = seatRefs;
            let allSeatDocs = [];
            if (allSeatRefs.length > 0) {
                allSeatDocs = await transaction.getAll(...allSeatRefs);
            }
            const physicalKeys = allSeatDocs.map(seat => seat.exists ? physicalSeatKey(eventId, seat.data()) : null);
            if (physicalKeys.some(key => !key) || new Set(physicalKeys).size !== physicalKeys.length) {
                throw new Error('A physical seat can only be selected once per booking.');
            }
            const ownershipRefs = physicalKeys.map(key => db.collection(SEAT_OWNERSHIP_COLLECTION).doc(safeDocumentId(key)));
            const ownershipDocs = ownershipRefs.length ? await transaction.getAll(...ownershipRefs) : [];
            const physicalAliases = await Promise.all(allSeatDocs.map(seatDoc => {
                if (!seatDoc.exists) return Promise.resolve({ docs: [] });
                const seat = seatDoc.data();
                return transaction.get(db.collection(`seats${eventId}`)
                    .where('venueId', '==', seat.venueId)
                    .where('sessionId', '==', seat.sessionId)
                    .where('row', '==', seat.row)
                    .where('number', '==', seat.number));
            }));

            // --- VALIDATION & WRITE PREP PHASE ---
            
            if (registrantId) {
                const currentRegistration = currentRegistrantDoc?.exists ? currentRegistrantDoc.data() : null;
                const currentAward = ticketingAward(currentRegistration);
                const assignmentKey = `${venue}_${date}_${session}`;
                const currentEntry = currentAssignmentDoc?.data()?.assignments?.[assignmentKey]?.find(entry => entry.registrantId === registrantId);
                const stillAssigned = currentAssignmentDoc?.exists
                    && !(currentAssignmentDoc.data().attendanceOnlyRegistrantIds || []).includes(registrantId)
                    && (currentAssignmentDoc.data().assignments?.[assignmentKey] || [])
                        .some(entry => entry.registrantId === registrantId);
                if (!registrationMatchesAssignment(currentRegistration, eventId, currentEntry) || !stillAssigned
                    || !currentAward || ['Fail', 'N/A'].includes(currentAward)
                    || (bookingType === 'winner' && currentAllowedTiers && !currentAllowedTiers.includes(currentAward))
                    || (bookingType === 'winner' && Math.max(1, (currentRegistration.performers || []).length) !== performerCount)) {
                    throw new Error('Performance assignment or eligibility changed. Please refresh checkout.');
                }
            }
            if (addOnIds?.includes('documentation')
                && currentEventData.addOns?.find(item => item.id === 'documentation')?.price !== documentationPrice) {
                throw new AppError('Documentation pricing changed. Refresh checkout.', 409);
            }
            const currentSessionType = getAuthoritativeSessionType(currentEventData, venue, date, session);
            if (currentSessionType.type === 'competition' && !competitionSalesOpen(currentEventData)) {
                throw new Error('Competition ticket sales are not ready.');
            }
            if (currentSessionType.type !== authoritativeSession.type || currentSessionType.session?.id !== authoritativeSession.session?.id) {
                throw new Error('Session configuration changed. Please review your purchase.');
            }
            const currentVenue = (currentEventData.venues || []).find(item => item.id === venue);
            if (!currentVenue || (!generalAdmission && currentSessionType.type !== 'orchestra'
                && !(currentVenue.sessions?.[date] || []).includes(session))) {
                throw new Error('Selected venue session is unavailable.');
            }
            // Orchestra admission capacity is staff-managed: the numbered competition layout is not its ceiling.
            const currentAdmission = admissionFor(currentEventData);
            if (generalAdmission && (!currentAdmission || currentSessionType.type !== 'general_admission'
                || currentAdmission.price !== admission.price || currentAdmission.cap !== admission.cap)) throw changed();
            const capacityCounts = generalAdmission ? { [ADMISSION_TIER]: currentAdmission.cap }
                : isAuthoritativeOrchestra ? null : getPaidCapacityByTier(currentVenue);
            const migratedReservedByTier = getReservedCapacityByTier(sessionBookingsSnap.docs.map(doc => doc.data()));
            const reservedByTier = capacitySnap?.exists
                ? (capacitySnap.data().reservedByTier || {}) : migratedReservedByTier;
            const blockedByTier = capacitySnap?.data()?.blockedByTier || {};
            if (capacityCounts) {
                Object.entries(ticketQuantities).forEach(([tierId, quantity]) => {
                    const capacity = (capacityCounts[tierId] || 0) - Number(blockedByTier[tierId] || 0);
                    if (quantity + (reservedByTier[tierId] || 0) > capacity) {
                        throw Object.assign(new AppError(
                            `Not enough ${tierId} capacity remains for this session. Please go back to ticket selection and choose a different ticket quantity or category.`,
                            409,
                        ), { code: 'TICKET_CAPACITY_UNAVAILABLE' });
                    }
                });
            }

            // 2. Validate and Lock Seats
            const selectedByTier = {};
            for (let i = 0; i < allSeatDocs.length; i++) {
                const seatDoc = allSeatDocs[i];
                if (!seatDoc.exists) {
                    throw new Error(`Seat ${seatDoc.id} does not exist.`);
                }
                const seatData = seatDoc.data();

                if (seatData.status !== 'available') {
                    throw seatUnavailableError(seatData.seatLabel);
                }
                const ownershipDoc = ownershipDocs[i];
                if (ownershipDoc?.exists && ownershipDoc.data().active !== false
                    && ownershipDoc.data().bookingId !== bookingId) {
                    throw seatUnavailableError(seatData.seatLabel);
                }
                const occupiedAlias = (physicalAliases[i]?.docs || []).find(alias => alias.id !== seatDoc.id
                    && ['locked', 'booked', 'reserved', 'blocked'].includes(String(alias.data().status || '').toLowerCase())
                    && alias.data().lockedByBookingId !== bookingId && alias.data().bookingId !== bookingId);
                if (occupiedAlias) {
                    throw seatUnavailableError(seatData.seatLabel);
                }
                if (i < seatRefs.length) {
                    const tierId = String(seatData.areaType || '').toLowerCase();
                    selectedByTier[tierId] = (selectedByTier[tierId] || 0) + 1;
                    if (seatData.eventId !== eventId || seatData.venueId !== venue
                        || seatData.sessionId !== `${date}_${session}` || !ticketQuantities[tierId]
                        || selectedByTier[tierId] > ticketQuantities[tierId]) {
                        throw new Error('Selected seat does not match the purchased competition session and tier.');
                    }
                }

                transaction.update(seatDoc.ref, {
                    status: 'locked',
                    lockedAt: lockedAt,
                    lockedByBookingId: bookingId,
                });
                transaction.set(ownershipRefs[i], {
                    eventId, physicalSeatKey: physicalKeys[i], bookingId,
                    seatId: seatDoc.id, status: 'locked', active: true, updatedAt: lockedAt,
                });
            }

            if (capacityRef) {
                const updatedReservedByTier = { ...reservedByTier };
                Object.entries(ticketQuantities).forEach(([tierId, quantity]) => {
                    updatedReservedByTier[tierId] = Number(updatedReservedByTier[tierId] || 0) + quantity;
                });
                // Orchestra counters remain an accurate transactional headcount without a ceiling.
                const capacityData = {
                    eventId, venue, date, session, pool: 'paid', capacityByTier: capacityCounts,
                    capacityPolicy: generalAdmission ? 'general_admission' : capacityCounts ? 'numbered_layout' : 'staff_managed',
                    reservedByTier: updatedReservedByTier, updatedAt: lockedAt,
                };
                if (capacitySnap?.exists) transaction.update(capacityRef, capacityData);
                else transaction.set(capacityRef, capacityData);
            }

            // --- FINALIZE WRITE PHASE ---
            // Create the booking document
            transaction.set(bookingRef, {
                eventId: eventId,
                ticketingVersion: 2,
                ...(eventData.ticketSaleSetup ? { eventTitle: eventData.title } : {}),
                venueName: venueMap[venue],
                performerCount,
                orchestraAttendanceTickets: ['public_orchestra', 'public_competition_legacy', 'general_admission'].includes(bookingType) ? 0 : ticketsQty,
                bookingType,
                paymentMode,
                seatingMode: documentationOnly ? 'none' : generalAdmission ? 'general_admission' : isAuthoritativeOrchestra ? 'free' : 'numbered',
                registrantId: registrantId || '',
                registrantName: verifiedRegistrantName,
                buyerName,
                userName: buyerName, // For backwards compatibility
                userEmail,
                userPhone,
                venue,
                date,
                session,
                orchestraSessionId: orchestraSessionId || '',
                isOrchestra: isAuthoritativeOrchestra,
                isMasterclass: isAuthoritativeMasterclass,
                tickets: Object.entries(ticketQuantities).map(([id, quantity]) => ({ id, quantity, name: generalAdmission ? 'General admission' : (eventData.ticketTiers || []).find(tier => tier.id === id)?.name || id, priceEach: tierPriceMap[id] })),
                selectedSeatIds: selectedSeatIds || [],
                orchestraSelectedSeatIds: orchestraSelectedSeatIds || [],
                physicalSeatKeys: physicalKeys,
                performanceSeatLabels: allSeatDocs.map(doc => doc.data().seatLabel || `${doc.data().row}${doc.data().number}`),
                orchestraSeatLabels: orchestraSeatLabels || [],
                addOnIds: addOnIds || [],
                ...(addOnIds?.includes('documentation') ? {
                    documentationAmount: documentationPrice * addOnIds.filter(id => id === 'documentation').length,
                } : {}),
                freeMasterclassCount: 0,
                totalAmount,
                paymentCurrency: 'IDR',
                complimentaryTickets: 0,
                personalWinnerBonus: 0,
                winnerClaimId: '',
                capacityReservation: capacityRef ? { capacityId: capacityRef.id, byTier: ticketQuantities } : null,
                idempotencyKey: normalizedIdempotencyKey || null,
                paymentStatus: 'pending',
                seatsSelected: (selectedSeatIds || []).length > 0,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                lockExpiresAt: lockExpiresAt,
            });
            if (idempotencyRef) transaction.set(idempotencyRef, {
                bookingId, eventId, requestFingerprint: checkoutFingerprint, createdAt: lockedAt,
            });
            return { existingBooking: false };
        });

        if (transactionResult.existingBooking) {
            response = transactionResult;
        } else {
            logger.info(`Public booking ${bookingId} created. Seats locked: ${(selectedSeatIds || []).join(', ')}`);

            if (paymentMode === 'manual') {
                response = { bookingId, paymentMode, paymentStatus: 'pending', totalAmount, lockExpiresAt: null };
            } else {

                // --- 5. Create Paper.id invoice ---
                // Format deadline string for display in invoice notes
                const deadlineStr = lockExpiresAt.toLocaleString('id-ID', {
                    timeZone: 'Asia/Jakarta',
                    day: '2-digit', month: 'long', year: 'numeric',
                    hour: '2-digit', minute: '2-digit',
                }) + ' WIB (UTC+7)';

                const invoiceBody = {
                    externalId: bookingId,
                    user: {
                        name: buyerName,
                        email: userEmail,
                        phone: userPhone.replace('+', ''),
                    },
                    items: lineItems,
                    notes: documentationOnly
                        ? `Documentation only for ${verifiedRegistrantName}. No admission included. Please pay before ${deadlineStr}.`
                        : `Buyer: ${buyerName}${verifiedRegistrantName ? ` | Performance: ${verifiedRegistrantName}` : ''}\n\nPlease complete payment before ${deadlineStr}. After this local deadline, APCS will request invoice cancellation; seats remain held until Paper.id confirms payment or cancellation.`,
                };

                // Use PaperRepository directly (same pattern it already uses)
                invoiceCreationAttempted = true;
                const paperResult = await new Promise((resolve, reject) => {
                    Promise.resolve(PaperRepository.createInvoice(invoiceBody, (err, result) => {
                        invoiceId = result?.invoiceId || err?.invoiceId || invoiceId;
                        if (err) reject(err);
                        else resolve(result);
                    })).catch(error => {
                        invoiceId = error?.invoiceId || invoiceId;
                        reject(error);
                    });
                });
                // Store the invoiceId on the booking
                await bookingRef.update({
                    invoiceId: paperResult.invoiceId,
                    paymentUrl: paperResult.paymentUrl,
                    invoiceCreatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });

                // A local deadline requests cancellation; inventory remains locked until Paper confirms it.
                setTimeout(async () => {
                    try {
                        await expirePublicTicketBooking(bookingId);
                    } catch (timeoutErr) {
                        logger.error(`Error in expiry timeout for booking ${bookingId}: ${timeoutErr.message}`);
                    }
                }, LOCK_DURATION_MS + 2000); // add 2s buffer to ensure it is fully expired

                response = {
                    bookingId,
                    paymentUrl: paperResult.paymentUrl,
                    paymentMode,
                    totalAmount,
                    lockExpiresAt: lockExpiresAt.toISOString(),
                };
            }
        }

    } catch (error) {
        logger.error(`createPublicTicketBooking failed: ${error.message}`);

        // Failed transactions persist no booking, so this helper makes no changes.
        if (bookingRef) {
            try {
                await failPublicTicketBooking(bookingRef.id, {
                    reason: error.message,
                    invoiceId,
                    invoiceCreationAttempted,
                });
            } catch (cleanupError) {
                logger.error(`Checkout cleanup failed for booking ${bookingRef.id}: ${cleanupError.message}`);
            }
        }
        return callback(error);
    }
    // Outside the error boundary: a caller exception must not trigger rollback.
    return callback(null, response);
};

const paymentError = (message, code) => Object.assign(new Error(message), { code });

/**
 * Applies a Paper.id paid notification to a public booking (seats locked → booked, booking PAID).
 * A booking without a saved invoice ID, or a failed checkout whose inventory is still held, is
 * recovered only with `options.verifiedInvoice` from the authenticated provider invoice API.
 * `options.receiptRef` marks the durable payment receipt processed in the same transaction.
 * Returns the booking data plus `alreadyPaid` for the caller's confirmation email decision.
 */
const handlePublicTicketWebhookPaid = async (bookingId, payloadData, options = {}) => {
    const bookingRef = db.collection('publicBookings').doc(bookingId);
    const receiptRef = options.receiptRef || null;
    const outcome = await db.runTransaction(async transaction => {
        const bookingSnap = await transaction.get(bookingRef);
        if (!bookingSnap.exists) throw paymentError(`Public booking ${bookingId} not found.`, 'BOOKING_NOT_FOUND');
        const booking = bookingSnap.data();
        if (booking.paymentStatus === 'archived_test') {
            throw paymentError('This test booking was archived during schedule reset.', 'ARCHIVED_TEST');
        }
        const providerInvoiceId = payloadData?.invoice?.id;
        const verified = options.verifiedInvoice?.paymentStatus === 'paid' && providerInvoiceId
            && options.verifiedInvoice.invoiceId === providerInvoiceId ? options.verifiedInvoice : null;
        if (booking.paymentStatus === 'failed') {
            if (booking.checkoutFailure?.cleanupStatus === 'complete') {
                throw paymentError(`Booking ${bookingId} inventory was released before payment confirmation.`, 'BOOKING_RELEASED');
            }
            if (!verified) {
                throw paymentError(`Booking ${bookingId} checkout failed; payment requires reconciliation.`, 'PROVIDER_VERIFICATION_REQUIRED');
            }
        }
        if (!providerInvoiceId || (booking.invoiceId && providerInvoiceId !== booking.invoiceId)) {
            throw paymentError(`Payment invoice does not match booking ${bookingId}.`, 'PAYMENT_INVOICE_MISMATCH');
        }
        if (!booking.invoiceId && !verified) {
            throw paymentError(`Payment invoice does not match booking ${bookingId}.`, 'AWAITING_INVOICE_IDENTITY');
        }
        const providerCurrency = payloadData?.invoice?.currency || payloadData?.invoice?.currency_code;
        if (providerCurrency && String(providerCurrency).toUpperCase() !== String(booking.paymentCurrency || 'IDR').toUpperCase()) {
            throw paymentError(`Payment currency does not match booking ${bookingId}.`, 'PAYMENT_CURRENCY_MISMATCH');
        }
        if (booking.paymentStatus === 'PAID' || booking.paymentStatus === 'paid') {
            if (receiptRef) transaction.update(receiptRef, { status: 'processed', reason: 'already_paid', processedAt: admin.firestore.FieldValue.serverTimestamp() });
            return { booking, alreadyPaid: true };
        }
        if (booking.paymentStatus === 'expired') {
            throw paymentError(`Booking ${bookingId} was canceled before payment confirmation.`, 'BOOKING_CANCELED');
        }

        const invoice = payloadData?.invoice || {};
        const reportedAmounts = [invoice.total_amount, invoice.amount]
            .filter(value => value !== undefined && value !== null && value !== '');
        const amountPaid = Number(reportedAmounts[0]);
        if (!reportedAmounts.length || reportedAmounts.some(value =>
            !Number.isFinite(Number(value)) || Number(value) !== Number(booking.totalAmount))
            || (verified && Number(verified.total) !== Number(booking.totalAmount))) {
            throw paymentError(`Payment amount does not match booking ${bookingId}.`, 'PAYMENT_AMOUNT_MISMATCH');
        }

        if (booking.bookingType === 'general_admission') {
            const reservation = booking.capacityReservation;
            const capacity = reservation?.capacityId
                ? await transaction.get(db.collection(CAPACITY_COLLECTION).doc(reservation.capacityId)) : null;
            const count = reservation?.byTier?.[ADMISSION_TIER];
            if (!Number.isSafeInteger(count) || count < 1 || capacity?.data()?.eventId !== booking.eventId
                || (capacity?.data()?.reservedByTier?.[ADMISSION_TIER] || 0) < count) {
                throw paymentError('This booking no longer has its admission reservation.', 'BOOKING_RELEASED');
            }
        }

        const seatIds = [...new Set([...(booking.selectedSeatIds || []), ...(booking.orchestraSelectedSeatIds || [])])];
        const seatRefs = seatIds.map(seatId => db.collection(`seats${booking.eventId}`).doc(seatId));
        const seats = seatRefs.length ? await transaction.getAll(...seatRefs) : [];
        const ownershipRefs = (booking.physicalSeatKeys || []).map(key =>
            db.collection(SEAT_OWNERSHIP_COLLECTION).doc(safeDocumentId(key)));
        const ownershipDocs = ownershipRefs.length ? await transaction.getAll(...ownershipRefs) : [];
        for (const seat of seats) {
            if (!seat.exists || seat.data().status !== 'locked' || seat.data().lockedByBookingId !== bookingId) {
                throw paymentError(`Booking ${bookingId} no longer owns every selected seat.`, 'SEAT_OWNERSHIP_LOST');
            }
        }

        for (const seat of seats) {
            transaction.update(seat.ref, {
                status: 'booked', bookingId,
                lockedAt: admin.firestore.FieldValue.delete(),
                lockedByBookingId: admin.firestore.FieldValue.delete(),
                assignedTo: {
                    userName: booking.userName || '', userEmail: booking.userEmail || '',
                    registrantName: booking.registrantName || '',
                },
            });
        }
        for (let i = 0; i < ownershipDocs.length; i++) {
            const ownership = ownershipDocs[i];
            if (!ownership.exists || ownership.data().bookingId !== bookingId) {
                throw paymentError(`Booking ${bookingId} no longer owns every physical seat.`, 'SEAT_OWNERSHIP_LOST');
            }
            transaction.update(ownership.ref, {
                status: 'booked', active: true, updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
        transaction.update(bookingRef, {
            paymentStatus: 'PAID', paidAt: admin.firestore.FieldValue.serverTimestamp(),
            amountPaid, paymentDetails: payloadData,
            ...(booking.invoiceId ? {} : { invoiceId: providerInvoiceId }),
            ...(verified ? {
                paymentVerification: {
                    source: 'paper_sales_invoice_api', invoiceId: providerInvoiceId,
                    recoveredFromStatus: booking.paymentStatus, verifiedAt: verified.verifiedAt || null,
                },
            } : {}),
            ...(receiptRef ? { paymentReceipt: { receiptId: receiptRef.id, status: 'processed', reason: 'paid' } } : {}),
        });
        if (receiptRef) transaction.update(receiptRef, { status: 'processed', reason: 'paid', processedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { booking, alreadyPaid: false };
    });
    if (!outcome.alreadyPaid) logger.info(`Booking ${bookingId} marked PAID. Seats permanently reserved.`);

    return { id: bookingId, ...outcome.booking, alreadyPaid: outcome.alreadyPaid };
};

const markManualBookingPaid = async (bookingId, actor) => {
    const bookingRef = db.collection('publicBookings').doc(bookingId);
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(bookingRef);
        if (!snapshot.exists) throw new Error('Booking not found.');
        const booking = snapshot.data();
        if (booking.paymentMode !== 'manual' || booking.invoiceId || booking.paymentUrl) {
            throw new Error('This booking does not use manual payment.');
        }
        if (booking.paymentStatus === 'PAID' || booking.paymentStatus === 'paid') {
            return { id: bookingId, ...booking, alreadyPaid: true };
        }
        if (booking.paymentStatus !== 'pending') throw new Error('Only a pending booking can be marked paid.');
        if (!booking.eventId || !Number.isFinite(Number(booking.totalAmount))) {
            throw new Error('Booking payment details need reconciliation.');
        }

        if (booking.bookingType === 'documentation_only') {
            if (!booking.registrantId || booking.seatingMode !== 'none' || booking.capacityReservation
                || booking.tickets?.length !== 0 || booking.selectedSeatIds?.length || booking.orchestraSelectedSeatIds?.length
                || booking.addOnIds?.length !== 1 || booking.addOnIds[0] !== 'documentation'
                || !(booking.documentationAmount > 0) || booking.documentationAmount !== booking.totalAmount) {
                throw new Error('Documentation order needs reconciliation.');
            }
        } else {
            const capacityId = booking.capacityReservation?.capacityId;
            if (!capacityId) throw new Error('Booking capacity reservation is missing.');
            const capacityRef = db.collection(CAPACITY_COLLECTION).doc(capacityId);
            const capacitySnap = await transaction.get(capacityRef);
            if (!capacitySnap.exists) throw new Error('Booking capacity reservation needs reconciliation.');
            for (const [tier, quantity] of Object.entries(booking.capacityReservation.byTier || {})) {
                if (Number(capacitySnap.data().reservedByTier?.[tier] || 0) < Number(quantity)) {
                    throw new Error(`Booking ${tier} capacity needs reconciliation.`);
                }
            }
        }

        const seatIds = [...new Set([...(booking.selectedSeatIds || []), ...(booking.orchestraSelectedSeatIds || [])])];
        if (seatIds.length !== (booking.physicalSeatKeys || []).length) {
            throw new Error('Booking seat ownership needs reconciliation.');
        }
        const seatRefs = seatIds.map(id => db.collection(`seats${booking.eventId}`).doc(id));
        const seats = seatRefs.length ? await transaction.getAll(...seatRefs) : [];
        const ownershipRefs = (booking.physicalSeatKeys || []).map(key =>
            db.collection(SEAT_OWNERSHIP_COLLECTION).doc(safeDocumentId(key)));
        const ownership = ownershipRefs.length ? await transaction.getAll(...ownershipRefs) : [];
        for (let index = 0; index < seats.length; index++) {
            const seat = seats[index];
            const owner = ownership[index];
            if (!seat.exists || seat.data().status !== 'locked' || seat.data().lockedByBookingId !== bookingId
                || physicalSeatKey(booking.eventId, seat.data()) !== booking.physicalSeatKeys[index]
                || !owner?.exists || owner.data().bookingId !== bookingId || owner.data().active === false) {
                throw new Error('Booking seat ownership needs reconciliation.');
            }
        }

        for (let index = 0; index < seats.length; index++) {
            transaction.update(seats[index].ref, {
                status: 'booked', bookingId,
                lockedAt: admin.firestore.FieldValue.delete(),
                lockedByBookingId: admin.firestore.FieldValue.delete(),
                assignedTo: {
                    userName: booking.userName || '', userEmail: booking.userEmail || '',
                    registrantName: booking.registrantName || '',
                },
            });
            transaction.update(ownership[index].ref, {
                status: 'booked', active: true, updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
        transaction.update(bookingRef, {
            paymentStatus: 'PAID', paidAt: admin.firestore.FieldValue.serverTimestamp(),
            amountPaid: Number(booking.totalAmount),
            manualPaymentConfirmedBy: { uid: actor.uid || '', email: actor.email || '' },
            manualPaymentConfirmedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return { id: bookingId, ...booking, paymentStatus: 'PAID', alreadyPaid: false };
    });
};

/**
 * Returns the list of eligible winners who can purchase tickets today.
 * Joins sessionAssignments + Registrants2025 + systemSettings (date-based schedule).
 * Only returns registrants who:
 *   (a) are assigned to a session in SessionAssignmentManager
 *   (b) have a finalAward matching today's allowed tiers (or all if no schedule)
 */
const getEligibleWinners = async (query, callback) => {
    try {
        const { settings, sale, event: eventSnap } = await getSalesContext(query);
        const eventId = sale.eventId;
        assertAvailable(sale, eventSnap.data());
        const allowedTiers = allowedTiersToday(ticketEligibility(settings, eventSnap.data()));
        if (admissionFor(eventSnap.data()) || !competitionSalesOpen(eventSnap.data())) {
            return callback(null, { winners: [], allowedTiers: allowedTiers || [], eligibilityEnabled: !!allowedTiers });
        }

        // 1. Fetch session assignments
        const assignmentsDoc = await db.collection('sessionAssignments').doc(eventId).get();
        if (!assignmentsDoc.exists) {
            return callback(null, { winners: [], allowedTiers: allowedTiers || [], eligibilityEnabled: !!allowedTiers });
        }
        const assignmentsData = assignmentsDoc.data().assignments || {};
        // Published attendance-only members have no competition performance; dual members stay ticketable.
        const attendanceOnly = new Set(assignmentsDoc.data().attendanceOnlyRegistrantIds || []);

        // 2. Build a map of registrantId → session info from assignments
        //    Assignment shape: { [sessionId]: [ { registrantId, name, ... }, ... ] }
        const registrantSessionMap = {};
        Object.keys(assignmentsData).forEach(sessionId => {
            // Session ID format: "Venue_uuid_2026-07-01_09:00-10:00"
            const parts = sessionId.split('_');
            const time = parts.pop() || '';
            const date = parts.pop() || '';
            const venue = parts.join('_') || '';

            (assignmentsData[sessionId] || []).forEach(entry => {
                if (entry.registrantId && !attendanceOnly.has(entry.registrantId)) {
                    registrantSessionMap[entry.registrantId] = {
                        sourceEventId: entry.sourceEventId,
                        sessionId,
                        venue,
                        date,
                        time,
                    };
                }
            });
        });

        const assignedRegistrantIds = Object.keys(registrantSessionMap);
        if (assignedRegistrantIds.length === 0) {
            return callback(null, { winners: [], allowedTiers: allowedTiers || [], eligibilityEnabled: !!allowedTiers });
        }

        // 3. Fetch registrant docs (Firestore 'in' supports max 30 at a time)
        const winners = [];
        const batchSize = 30;
        for (let i = 0; i < assignedRegistrantIds.length; i += batchSize) {
            const batch = assignedRegistrantIds.slice(i, i + batchSize);
            const snap = await db.collection('Registrants2025')
                .where(admin.firestore.FieldPath.documentId(), 'in', batch)
                .get();

            snap.docs.forEach(doc => {
                const data = doc.data();
                if (!registrationMatchesAssignment(data, eventId, registrantSessionMap[doc.id])) return;
                const award = ticketingAward(data);

                // Filter by allowed tiers if eligibility is enabled
                if (query?.buyerType !== 'public' && allowedTiers && !allowedTiers.includes(award)) {
                    return; // skip
                }

                // Skip non-winners (Fail or N/A)
                if (!award || award === 'Fail' || award === 'N/A') {
                    return;
                }

                const performer = data.performers?.[0];
                const defaultName = performer
                    ? (typeof performer === 'string' ? performer.trim()
                        : performer.fullName || `${performer.firstName || ''} ${performer.lastName || ''}`.trim() || performer.name || 'Unknown')
                    : (data.name || 'Unknown');
                const email = performer?.email || data.email || '';

                const isEnsemble = (data.PerformanceCategory || '').trim().toLowerCase() === 'ensemble'
                    || (data.competitionCategory || '').toLowerCase().includes('ensemble')
                    || (data.performers || []).length > 1
                    || (data.totalPerformer || 0) > 1;

                const performerNames = (data.performers || [])
                    .map(p => {
                        if (!p) return '';
                        if (typeof p === 'string') return p.trim();
                        return (p.fullName || `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.name || '').trim();
                    })
                    .filter(Boolean);

                winners.push({
                    registrantId: doc.id,
                    name: defaultName,
                    email: query?.buyerType === 'public' ? '' : email,
                    finalAward: award,
                    competitionCategory: data.competitionCategory || '',
                    performanceCategory: data.PerformanceCategory || '',
                    isEnsemble: !!isEnsemble,
                    performerNames: performerNames.length > 0 ? performerNames : (defaultName ? [defaultName] : []),
                    teacherName: data.teacherName || '',
                    repertoireTitle: data.repertoireTitle || '',
                    session: registrantSessionMap[doc.id],
                });
            });
        }

        // Sort by name
        winners.sort((a, b) => a.name.localeCompare(b.name));
        callback(null, {
            winners,
            allowedTiers: allowedTiers || [],
            eligibilityEnabled: !!allowedTiers,
        });
    } catch (error) {
        logger.error(`getEligibleWinners failed: ${error.message}`);
        callback(error);
    }
};

module.exports = {
    getPublicTicketEventData,
    createPublicTicketBooking,
    handlePublicTicketWebhookPaid,
    getPublicTicketSeats,
    getEligibleWinners,
    markManualBookingPaid,
    physicalSeatKey,
    safeDocumentId,
    SEAT_OWNERSHIP_COLLECTION,
    capacityDocumentId,
    getPaidCapacityByTier,
    getReservedCapacityByTier,
};

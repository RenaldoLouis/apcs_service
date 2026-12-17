const { randomUUID } = require('node:crypto');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');
const { hash, isSingleRecipientEmail, LEASE_MS } = require('./GroupAnnouncementCampaignService');
const { getTemplate } = require('./EmailTemplateService');

const CAMPAIGN_COLLECTION = 'groupAnnouncementCampaigns';
const DUMMY_EMAIL = 'renaldolouis555@gmail.com';
const FROM = '"APCS Music" <hello@apcsmusic.com>';
const DEFAULT_EVENT_ID = 'APCS2026';
const CHUNK_SIZE = 100;
const MAX_RECIPIENTS = 10000;
const SEND_GAP_MS = 1000;
const ISSUE_LIMIT = 20;

const scheduleUpdate = {
    subject: 'Important Schedule Update – Orchestra & Awarding | 15 November 2026',
    body: [
        'Dear Guests, Participants and Parents,',
        'Please be informed that the *Orchestra & Awarding sessions on 15 November 2026 will start 30 minutes earlier* than previously announced.',
        'Here is the updated schedule:',
        '*NEW SCHEDULE*\n- Session 1: 3:00 PM – 5:30 PM (WIB)\n- Session 2: 7:00 PM – 10:00 PM (WIB)',
        '*PREVIOUS SCHEDULE*\n- Session 1: 3:30 PM – 5:30 PM (WIB)\n- Session 2: 7:30 PM – 9:45 PM (WIB)',
        'Kindly adjust your schedules accordingly and take note of the new timings.',
        'Thank you for your understanding. We look forward to seeing you!',
        'Warm regards,\n*APCS Music Team*',
    ].join('\n\n'),
};

const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function renderAnnouncement(subject, body) {
    const content = body.split(/\n{2,}/).map(paragraph => '<p>'
        + escapeHtml(paragraph).replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')
        + '</p>').join('');
    return {
        subject,
        text: body.replace(/\*([^*\n]+)\*/g, '$1'),
        html: getTemplate('brandedMessage', { title: escapeHtml(subject), content }),
    };
}

function mailAccepted(result, email) {
    return result?.accepted?.some(address => String(address).toLowerCase() === email.toLowerCase())
        && !result.rejected?.length;
}

function validateEventId(eventId) {
    if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 128
        || eventId.includes('/') || ['.', '..'].includes(eventId) || /^__.*__$/.test(eventId)) {
        throw new AppError('Select a valid event.', 400);
    }
}

function normalizeDraft(input) {
    const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
    const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : '';
    if (!subject || subject.length > 200 || /[\x00-\x1f\x7f]/.test(subject) || !body || body.length > 10000) {
        throw new AppError('Enter a single-line subject and an announcement body within the displayed limits.', 400);
    }
    return { subject, body };
}

function campaignView(data) {
    if (!data) return null;
    const { subject, total, processed, accepted, failed, uncertain, recentIssues, active, createdAt, skipped } = data;
    return { subject, total, processed, accepted, failed, uncertain, recentIssues, active, createdAt, skipped };
}

function createTicketAnnouncementService({ db, sendMail, workerEnabled, now = Date.now }) {
    const campaigns = db.collection(CAMPAIGN_COLLECTION);
    const eventPointer = eventId => campaigns.doc(`ticket_event_${hash(eventId)}`);

    const dummyRef = (eventId, contentKey) => campaigns.doc(`ticket_dummy_${hash([eventId, contentKey])}`);

    async function readAudience(eventId) {
        const event = await db.collection('events').doc(eventId).get();
        if (!event.exists) throw new AppError('The selected event could not be found.', 404);
        // Reuse the event/paymentStatus index and read only the address and product type.
        const bookings = await db.collection('publicBookings').where('eventId', '==', eventId)
            .where('paymentStatus', 'in', ['paid', 'PAID']).select('userEmail', 'bookingType').get();
        const ticketBookings = bookings.docs.filter(doc => doc.data().bookingType !== 'documentation_only');
        const unique = new Map();
        const skippedBookingIds = [];
        for (const booking of ticketBookings) {
            const { userEmail } = booking.data();
            const email = typeof userEmail === 'string' ? userEmail.trim() : '';
            if (!isSingleRecipientEmail(email)) {
                skippedBookingIds.push(booking.id);
                continue;
            }
            const key = email.toLowerCase();
            if (!unique.has(key) || email < unique.get(key)) unique.set(key, email);
        }
        const recipients = [...unique.values()].sort();
        skippedBookingIds.sort();
        return { recipients, skippedBookingIds, paidBookings: ticketBookings.length };
    }

    async function status({ eventId }) {
        validateEventId(eventId);
        const pointer = (await eventPointer(eventId).get()).data();
        const data = pointer?.latestCampaignId ? (await campaigns.doc(pointer.latestCampaignId).get()).data() : null;
        return { workerEnabled, dummyEmail: DUMMY_EMAIL, campaign: campaignView(data), defaultDraft: eventId === DEFAULT_EVENT_ID ? scheduleUpdate : null };
    }

    async function preview(input) {
        const { eventId } = input;
        validateEventId(eventId);
        const draft = normalizeDraft(input);
        const audience = await readAudience(eventId);
        const mail = renderAnnouncement(draft.subject, draft.body);
        const contentKey = hash(mail);
        const receipt = (await dummyRef(eventId, contentKey).get()).data();
        return {
            ...mail,
            contentKey,
            dummyAccepted: receipt?.status === 'accepted',
            recipientCount: audience.recipients.length,
            paidBookings: audience.paidBookings,
            skippedBookingIds: audience.skippedBookingIds.slice(0, ISSUE_LIMIT),
            skipped: audience.skippedBookingIds.length,
            reviewKey: hash([eventId, draft, audience]),
        };
    }

    async function test(input, actor) {
        const { eventId, contentKey } = input;
        validateEventId(eventId);
        if (!actor?.uid) throw new AppError('Sign in as staff to send a dummy email.', 403);
        if (!workerEnabled) throw new AppError('Email delivery is disabled in this environment.', 409);
        const draft = normalizeDraft(input);
        const mail = renderAnnouncement(draft.subject, draft.body);
        if (contentKey !== hash(mail)) throw new AppError('Review the current email content before sending a dummy.', 409);
        if (!(await db.collection('events').doc(eventId).get()).exists) {
            throw new AppError('The selected event could not be found.', 404);
        }

        const ref = dummyRef(eventId, contentKey);
        const attemptId = randomUUID();
        const messageId = `<apcs-ticket-dummy-${attemptId}@apcsmusic.com>`;
        const started = await db.runTransaction(async transaction => {
            const prior = (await transaction.get(ref)).data();
            if (prior?.status === 'accepted') return false;
            const timestamp = now();
            if (prior?.status === 'sending' && prior.leaseUntil > timestamp) {
                throw new AppError('A dummy send is already in progress. Check the mailbox and refresh the preview.', 409);
            }
            transaction.set(ref, { eventId, contentKey, attemptId, messageId, status: 'sending',
                leaseUntil: timestamp + LEASE_MS, startedAt: timestamp, actorUid: actor.uid, recipient: DUMMY_EMAIL });
            return true;
        });
        if (!started) return { dummyAccepted: true };

        let accepted = false;
        try {
            const result = await sendMail({ from: FROM, to: DUMMY_EMAIL, ...mail, subject: `[TEST] ${mail.subject}`, messageId });
            accepted = mailAccepted(result, DUMMY_EMAIL);
        } catch (_) { /* A transport error can follow acceptance. */ }

        await db.runTransaction(async transaction => {
            const current = (await transaction.get(ref)).data();
            if (current?.attemptId !== attemptId) {
                throw new AppError('Dummy send status changed. Check the mailbox and refresh the preview.', 409);
            }
            transaction.update(ref, { status: accepted ? 'accepted' : 'unconfirmed', finishedAt: now() });
        });
        if (!accepted) throw new AppError('The mail server did not confirm the dummy email. Check the mailbox before retrying.', 502);
        return { dummyAccepted: true };
    }

    async function queue(input, actor) {
        const { eventId, reviewKey } = input;
        validateEventId(eventId);
        const draft = normalizeDraft(input);
        if (!actor?.uid || typeof reviewKey !== 'string' || !/^[a-f0-9]{64}$/.test(reviewKey)) {
            throw new AppError('Review the announcement before queueing it.', 400);
        }
        if (!workerEnabled) throw new AppError('Background email delivery is disabled in this environment.', 409);

        // The same announcement can only be queued once per event, including after a lost response.
        const ref = campaigns.doc(`ticket_campaign_${hash([eventId, draft])}`);
        const existing = (await ref.get()).data();
        if (existing) return campaignView(existing);

        const audience = await readAudience(eventId);
        if (reviewKey !== hash([eventId, draft, audience])) {
            throw new AppError('The announcement or paid buyer list changed. Review it again before queueing.', 409);
        }
        const { recipients } = audience;
        if (!recipients.length || recipients.length > MAX_RECIPIENTS) {
            throw new AppError(`Queueing requires between 1 and ${MAX_RECIPIENTS} valid buyer email addresses.`, 400);
        }

        const pointerRef = eventPointer(eventId);
        const mail = renderAnnouncement(draft.subject, draft.body);
        const testRef = dummyRef(eventId, hash(mail));
        return db.runTransaction(async transaction => {
            const current = (await transaction.get(ref)).data();
            if (current) return campaignView(current);
            if ((await transaction.get(testRef)).data()?.status !== 'accepted') {
                throw new AppError('Send a successful dummy email for the current subject and message before queueing.', 409);
            }
            const pointer = (await transaction.get(pointerRef)).data();
            if (pointer?.latestCampaignId && (await transaction.get(campaigns.doc(pointer.latestCampaignId))).data()?.active) {
                throw new AppError('Wait for the current announcement to finish before queueing another.', 409);
            }
            const campaign = {
                kind: 'ticket_announcement', eventId, ...draft, ...mail,
                active: true, total: recipients.length, processed: 0, accepted: 0, failed: 0, uncertain: 0,
                skipped: audience.skippedBookingIds.length, recentIssues: [], inFlight: null, nextAttemptAt: 0,
                createdAt: now(), createdByUid: actor.uid,
            };
            transaction.set(ref, campaign);
            transaction.set(pointerRef, { latestCampaignId: ref.id });
            for (let offset = 0; offset < recipients.length; offset += CHUNK_SIZE) {
                transaction.set(ref.collection('chunks').doc(String(offset / CHUNK_SIZE)), {
                    emails: recipients.slice(offset, offset + CHUNK_SIZE),
                });
            }
            return campaignView(campaign);
        });
    }

    function saveOutcome(transaction, ref, campaign, flight, outcome, reason) {
        const processed = campaign.processed + 1;
        const updatedAt = now();
        const issue = { email: flight.email, messageId: flight.messageId, status: outcome, reason };
        transaction.update(ref.collection('deliveries').doc(String(campaign.processed)), {
            status: outcome, reason, finishedAt: updatedAt,
        });
        transaction.update(ref, {
            processed, [outcome]: campaign[outcome] + 1, active: processed < campaign.total,
            recentIssues: reason ? [...campaign.recentIssues, issue].slice(-ISSUE_LIMIT) : campaign.recentIssues,
            inFlight: null, nextAttemptAt: updatedAt + SEND_GAP_MS, updatedAt,
        });
    }

    async function processOne(ref) {
        if (!workerEnabled) return false;
        const claim = await db.runTransaction(async transaction => {
            const campaign = (await transaction.get(ref)).data();
            const timestamp = now();
            if (campaign?.kind !== 'ticket_announcement' || !campaign.active || campaign.nextAttemptAt > timestamp) return null;
            if (campaign.inFlight) {
                if (campaign.inFlight.leaseUntil <= timestamp) {
                    saveOutcome(transaction, ref, campaign, campaign.inFlight, 'uncertain',
                        'The worker stopped before saving the send result.');
                }
                return null;
            }
            const chunk = await transaction.get(ref.collection('chunks').doc(String(Math.floor(campaign.processed / CHUNK_SIZE))));
            const email = chunk.data()?.emails?.[campaign.processed % CHUNK_SIZE];
            if (!email) throw new Error('Ticket announcement recipient snapshot is incomplete.');
            const messageId = `<apcs-ticket-${ref.id}-${campaign.processed}@apcsmusic.com>`;
            const flight = { email, messageId, attemptId: randomUUID(), leaseUntil: timestamp + LEASE_MS };
            transaction.set(ref.collection('deliveries').doc(String(campaign.processed)), {
                ...flight, startedAt: timestamp, status: 'sending',
            });
            transaction.update(ref, { inFlight: flight, updatedAt: timestamp });
            return { flight, messageId, subject: campaign.subject, text: campaign.text, html: campaign.html };
        });
        if (!claim) return false;

        const { flight, ...mail } = claim;
        let outcome = 'uncertain';
        let reason = 'The mail server did not confirm acceptance. Check the provider before resending.';
        try {
            const result = await sendMail({ from: FROM, to: flight.email, ...mail });
            if (mailAccepted(result, flight.email)) {
                outcome = 'accepted';
                reason = null;
            } else if (result?.rejected?.length && !result.accepted?.length) {
                outcome = 'failed';
                reason = 'The mail server rejected the recipient.';
            }
        } catch (error) {
            if (error?.code === 'EENVELOPE' && error.rejected?.length) {
                outcome = 'failed';
                reason = 'The mail server rejected the recipient.';
            }
        }

        await db.runTransaction(async transaction => {
            const campaign = (await transaction.get(ref)).data();
            if (campaign?.inFlight?.attemptId === flight.attemptId) {
                saveOutcome(transaction, ref, campaign, flight, outcome, reason);
            }
        });
        return true;
    }

    return { status, preview, test, queue, processOne };
}

module.exports = { createTicketAnnouncementService, CAMPAIGN_COLLECTION };

const { AppError } = require('../middlewares/ErrorHandlerMiddleware');
const { eventKey, setupIssues } = require('./TicketEventDrafts');
const { salesSelection, saleAvailability, todayInJakarta, admissionFor } = require('./TicketSales');

const fail = (message, status = 400) => new AppError(message, status);

function openingIssues(event, eventId, selection) {
    if (!event) return ['Prepare the event from its draft first.'];
    if (!event.ticketSaleSetup && eventId !== selection.legacyEventId) {
        return ['This event has no managed ticket sale setup.'];
    }
    const issues = [];
    const admission = admissionFor(event);
    if (admission) {
        if (event.ticketSaleSetup.salesEnd < todayInJakarta() || admission.date < todayInJakarta()) {
            issues.push('The sale or event date has passed.');
        }
        if (!Number.isSafeInteger(admission.cap) || admission.cap < 1 ||
            !Number.isSafeInteger(admission.price) || admission.price < 1) issues.push('Set the admission capacity and price.');
        return issues;
    }
    const state = event.competitionScheduleState;
    if (state?.resetInProgress || ((event.ticketSaleSetup || state) && state?.status !== 'ready')) {
        issues.push('Publish the competition plan, generate seats, and choose Verify seats and mark ready in Session Assignment.');
    }
    if (event.ticketSaleSetup) {
        if (event.ticketSaleSetup.salesEnd < todayInJakarta()) issues.push('The sale end date has passed.');
        for (const venue of event.venues || []) {
            for (const area of new Set((venue.seatConfig || []).map(row => row.areaType.toLowerCase()))) {
                const price = event.ticketTiers?.find(tier => tier.id === area)?.venuePrices?.[venue.id];
                if (!Number.isSafeInteger(price) || price < 0) issues.push(`Set the ${area} price for ${venue.label}.`);
            }
        }
    }
    return issues;
}

function createTicketSalesAdmin({ db, timestamp }) {
    const settingsRef = db.collection('systemSettings').doc('global');
    const events = db.collection('events');
    const drafts = db.collection('ticketEventDrafts');

    return {
        async inspect(id) {
            const settings = (await settingsRef.get()).data();
            const selection = salesSelection(settings);
            const eventId = id ? eventKey(id) : selection.eventId;
            const event = eventId ? (await events.doc(eventId).get()).data() : null;
            return {
                eventId, selection, prepared: Boolean(event), title: event?.title || eventId,
                activeAvailability: eventId === selection.eventId && event ? saleAvailability(selection, event) : null,
                openingIssues: openingIssues(event, eventId, selection),
            };
        },
        async prepare(id, revision) {
            const eventId = eventKey(id);
            return db.runTransaction(async transaction => {
                const ref = events.doc(eventId);
                const planRef = db.collection('competitionSessionPlans').doc(eventId);
                const [draftSnap, eventSnap, planSnap] = await Promise.all([
                    transaction.get(drafts.doc(eventId)), transaction.get(ref), transaction.get(planRef),
                ]);
                if (!draftSnap.exists) throw fail('Event draft not found.', 404);
                const draft = draftSnap.data();
                const competition = draft.preset === 'competition';
                if (revision !== draft.revision) throw fail('The draft changed. Reload it before preparing the event.', 409);
                if (eventSnap.exists) {
                    if (eventSnap.data().ticketSaleSetup?.draftRevision === revision) return { eventId };
                    throw fail('This event ID already exists.', 409);
                }
                const [assignments, seats, bookings] = await Promise.all([
                    transaction.get(db.collection('sessionAssignments').doc(eventId)),
                    transaction.get(db.collection(`seats${eventId}`).limit(1)),
                    transaction.get(db.collection('publicBookings').where('eventId', '==', eventId).limit(1)),
                ]);
                if (planSnap.exists || assignments.exists || seats.docs.length || bookings.docs.length) {
                    throw fail('A competition plan, seat inventory or booking already uses this event ID.', 409);
                }
                const settings = draft.settings;
                const issues = setupIssues(draft.preset, settings);
                if (settings.salesEnd && settings.salesEnd < todayInJakarta()) issues.push('The sale end date has passed.');
                if (issues.length) throw fail(issues.join(' '), 409);
                transaction.set(ref, {
                    title: settings.title,
                    venues: settings.venues.map(venue => ({ ...venue, sessions: {} })),
                    ticketTiers: settings.ticketTiers,
                    addOns: [],
                    orchestraSessions: [],
                    ...(competition ? { competitionScheduleState: { status: 'draft', revision: 0 } } : {}),
                    ticketSaleSetup: {
                        preset: draft.preset,
                        ...(!competition ? { admission: {
                            venueId: settings.venues[0].id, date: settings.admissionDate, time: settings.admissionTime,
                            cap: settings.admissionCap, price: settings.admissionPrice,
                        } } : {}),
                        draftRevision: revision, salesStart: settings.salesStart, salesEnd: settings.salesEnd,
                        brandingUrl: settings.brandingUrl, buyerCopy: settings.buyerCopy,
                        ticketEligibility: { enabled: settings.eligibility.length > 0, schedule: settings.eligibility },
                    },
                });
                if (competition) transaction.set(planRef, { eventId, status: 'draft', revision: 0, draftSlots: [] });
                return { eventId };
            });
        },
        async change(body, actor) {
            const { action, revision, selectedEventId } = body;
            if (!['open', 'pause'].includes(action)) throw fail('Choose Open or Pause.');
            if (!actor?.uid) throw fail('An admin identity is required.', 403);
            const eventId = action === 'open' ? eventKey(body.eventId) : null;
            return db.runTransaction(async transaction => {
                const settings = (await transaction.get(settingsRef)).data();
                const current = salesSelection(settings);
                if (revision !== current.revision || selectedEventId !== current.eventId) {
                    throw fail('Ticket sales changed. Refresh the sales controls before continuing.', 409);
                }
                const target = eventId || current.eventId;
                if (!target) throw fail('No selling event is configured.', 409);
                if (action === 'open') {
                    const event = (await transaction.get(events.doc(target))).data();
                    const issues = openingIssues(event, target, current);
                    if (issues.length) throw fail(issues.join(' '), 409);
                }
                const selection = {
                    eventId: target, status: action === 'open' ? 'open' : 'paused', revision: current.revision + 1,
                    legacyEventId: current.legacyEventId, updatedBy: actor.uid, updatedAt: timestamp(),
                };
                // Replace the field without modifying the registration/staff event or legacy eligibility.
                transaction.set(settingsRef, { ticketSales: selection }, { mergeFields: ['ticketSales'] });
                return { eventId: selection.eventId, status: selection.status, revision: selection.revision };
            });
        },
    };
}

module.exports = { createTicketSalesAdmin };

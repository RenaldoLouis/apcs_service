const { AppError } = require('../middlewares/ErrorHandlerMiddleware');

const GENERAL_ADMISSION = 'general_admission';
const ADMISSION_TIER = 'admission';
const capacityDocumentId = (eventId, venue, date, session) =>
    encodeURIComponent(`${eventId}|${venue}|${date}|${session}|paid`).replace(/%/g, '_');
const admissionFor = event => event?.ticketSaleSetup?.preset === GENERAL_ADMISSION ? event.ticketSaleSetup.admission : null;

const todayInJakarta = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const salesError = (message, code = 'TICKET_SALES_CHANGED') =>
    Object.assign(new AppError(message, 409), { code });
const changed = () => salesError('The ticket sale changed. Refresh the page to review the current event.');

function salesSelection(settings = {}) {
    return settings.ticketSales || {
        eventId: settings.currentEventId || null,
        status: 'open',
        revision: 0,
        legacyEventId: settings.currentEventId || null,
    };
}

function saleAvailability(sales, event, today = todayInJakarta()) {
    if (sales.status !== 'open') return { available: false, message: 'Ticket sales are paused.' };
    const setup = event?.ticketSaleSetup;
    if (setup && sales.revision === 0) return { available: false, message: 'Ticket sales have not opened.' };
    if (setup && (today < setup.salesStart || today > setup.salesEnd)) {
        return { available: false, message: 'Ticket sales are outside the scheduled dates.' };
    }
    if (setup?.preset === GENERAL_ADMISSION && today > setup.admission?.date) {
        return { available: false, message: 'This event has ended.' };
    }
    if (setup && setup.preset !== GENERAL_ADMISSION && (event.competitionScheduleState?.status !== 'ready' || event.competitionScheduleState?.resetInProgress)) {
        return { available: false, message: 'Competition ticket sales are not ready.' };
    }
    return { available: true, message: '' };
}

function ticketEligibility(settings, event) {
    return event.ticketSaleSetup ? event.ticketSaleSetup.ticketEligibility : settings.ticketEligibility || null;
}

function allowedTiersToday(eligibility, today = todayInJakarta()) {
    if (!eligibility?.enabled) return null;
    return [...new Set((eligibility.schedule || []).filter(day => day.date === today).flatMap(day => day.allowedTiers || []))];
}

function requireSaleBinding(sales, eventId, revision, checkout = false) {
    // Legacy clients can use an implicit event before the first explicit changeover.
    if ((checkout && sales.revision > 0 && (!eventId || revision === undefined)) ||
        (eventId !== undefined && eventId !== sales.eventId) ||
        (revision !== undefined && (revision === null || revision === '' ||
            !['number', 'string'].includes(typeof revision) || String(revision) !== String(sales.revision)))) {
        throw changed();
    }
}

function assertAvailable(sales, event) {
    const availability = saleAvailability(sales, event);
    if (!availability.available) throw salesError(availability.message, 'TICKET_SALES_CLOSED');
}

module.exports = { GENERAL_ADMISSION, ADMISSION_TIER, capacityDocumentId, admissionFor, todayInJakarta, salesSelection, saleAvailability, ticketEligibility,
    allowedTiersToday, requireSaleBinding, assertAvailable, changed };

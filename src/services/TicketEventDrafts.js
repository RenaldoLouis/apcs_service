const { capacityDocumentId, ADMISSION_TIER } = require('./TicketSales');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');

const COLLECTION = 'ticketEventDrafts';
const TIERS = ['Sapphire', 'Diamond', 'Gold', 'Silver', 'Public'];
const AREAS = ['Presto', 'Allegro', 'Lento'];
const fail = (message, status = 400) => new AppError(message, status);
const asObject = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function text(value, label, max, required = false) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw fail(`Enter a valid ${label}.`);
    return value.trim();
}

function eventKey(value, label = 'event ID') {
    const key = text(value, label, 48, true).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(key)) throw fail(`Enter a valid ${label} using letters, digits, hyphens or underscores.`);
    return key;
}

function identifier(value, label) {
    const key = text(value, label, 48, true);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key)) throw fail(`Enter a valid ${label}.`);
    return key;
}

function list(value, label, maximum) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > maximum) throw fail(`Enter up to ${maximum} ${label}.`);
    return value;
}

function unique(items, key, label) {
    if (new Set(items.map(key)).size !== items.length) throw fail(`Use unique ${label}.`);
    return items;
}

function optionalInteger(value, label, upper, lower = 1) {
    if (value === undefined || value === null || value === '') return null;
    if (!Number.isSafeInteger(value) || value < lower || value > upper) throw fail(`Enter a valid ${label}.`);
    return value;
}

function isoDate(value, label) {
    const date = text(value, label, 10);
    if (!date) return '';
    const time = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time.getTime()) ||
        time.toISOString().slice(0, 10) !== date) throw fail(`Enter a valid ${label} in YYYY-MM-DD format.`);
    return date;
}

function httpsUrl(value, label) {
    const url = text(value, label, 1500);
    if (!url) return '';
    let parsed;
    try { parsed = new URL(url); } catch { throw fail(`Enter an HTTPS ${label}.`); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw fail(`Enter an HTTPS ${label}.`);
    return parsed.href;
}

function normalizeSettings(raw, preset) {
    if (!raw || raw !== asObject(raw)) throw fail('Enter valid event settings.');
    const competition = preset === 'competition';
    const salesStart = isoDate(raw.salesStart, 'sale start date');
    const salesEnd = isoDate(raw.salesEnd, 'sale end date');
    if (salesStart && salesEnd && salesEnd < salesStart) throw fail('The sale end date must be on or after the start date.');
    const venues = unique(list(raw.venues, 'venues', competition ? 30 : 1).map(value => {
        const venue = asObject(value);
        const seatConfig = competition ? unique(list(venue.seatConfig, 'seat rows per venue', 100).map(item => {
            const row = asObject(item);
            const rowId = text(row.row, 'row label', 10, true).toUpperCase();
            const seatCount = optionalInteger(row.seatCount, 'row capacity', 100);
            if (!/^[A-Z]+$/.test(rowId) || !AREAS.includes(row.areaType) || seatCount === null) {
                throw fail('Use row letters, a supported tier and a capacity from 1 to 100.');
            }
            return { row: rowId, seatCount, areaType: row.areaType };
        }), row => row.row, 'row labels within each venue') : [];
        return {
            id: identifier(venue.id, 'venue ID'), label: text(venue.label, 'venue name', 150, true),
            imageUrl: httpsUrl(venue.imageUrl, 'venue image URL'), seatConfig,
        };
    }), venue => venue.id, 'venue IDs');
    const venueIds = new Set(venues.map(venue => venue.id));
    const ticketTiers = competition ? unique(list(raw.ticketTiers, 'ticket tiers', 24).map(value => {
        const tier = asObject(value);
        const rows = Array.isArray(tier.prices) ? tier.prices : Object.entries(asObject(tier.venuePrices))
            .map(([venueId, amount]) => ({ venueId, amount }));
        const prices = unique(list(rows, 'prices per tier', 30).map(value => {
            const price = asObject(value);
            const venueId = identifier(price.venueId, 'price venue ID');
            const amount = optionalInteger(price.amount, 'IDR price', 100000000, 0);
            if (!venueIds.has(venueId) || amount === null) throw fail('Assign each price to an existing draft venue.');
            return [venueId, amount];
        }), row => row[0], 'venues per price tier');
        return { id: identifier(tier.id, 'tier ID').toLowerCase(), name: text(tier.name, 'tier name', 100, true),
            description: text(tier.description, 'tier description', 500), venuePrices: Object.fromEntries(prices) };
    }), tier => tier.id, 'ticket tier IDs') : [];
    const eligibility = competition ? unique(list(raw.eligibility, 'eligibility days', 120).map(value => {
        const entry = asObject(value);
        const date = isoDate(entry.date, 'eligibility date');
        const allowedTiers = list(entry.allowedTiers, 'eligible categories', TIERS.length);
        if (!date || !allowedTiers.length || allowedTiers.some(tier => !TIERS.includes(tier)) ||
            (salesStart && date < salesStart) || (salesEnd && date > salesEnd)) {
            throw fail('Choose eligible categories and keep eligibility dates within the sale dates.');
        }
        return { date, allowedTiers: [...new Set(allowedTiers)] };
    }), entry => entry.date, 'eligibility dates') : [];
    const admissionDate = competition ? '' : isoDate(raw.admissionDate, 'event date');
    const admissionTime = competition ? '' : text(raw.admissionTime, 'event time', 5);
    if (admissionTime && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(admissionTime)) throw fail('Enter the event time in HH:mm format.');
    if (admissionDate && salesEnd && salesEnd > admissionDate) throw fail('Sales must end on or before the event date.');
    return {
        admissionDate, admissionTime,
        title: text(raw.title, 'event title', 150, true), salesStart, salesEnd,
        brandingUrl: httpsUrl(raw.brandingUrl, 'branding URL'),
        buyerCopy: text(raw.buyerCopy, 'buyer message', 2000),
        venues, ticketTiers, eligibility,
        admissionCap: competition ? null : optionalInteger(raw.admissionCap, 'admission cap', 100000),
        admissionPrice: competition ? null : optionalInteger(raw.admissionPrice, 'IDR admission price', 100000000, 0),
    };
}

function copySetup(source, preset) {
    const raw = source.settings || source;
    const competition = preset === 'competition';
    if ((source.preset && source.preset !== preset) || (!source.preset && !competition)) {
        throw fail('Choose a source with the same preset. Existing competition events can only seed a competition draft.');
    }
    return {
        brandingUrl: raw.brandingUrl || '',
        venues: (raw.venues || []).map(({ id, label, imageUrl, seatConfig }) => ({ id, label, imageUrl, seatConfig })),
        ticketTiers: competition ? (raw.ticketTiers || []).map(({ id, name, description, venuePrices }) => ({
            id, name, description, venuePrices,
        })) : [],
        admissionCap: raw.admissionCap,
        admissionPrice: raw.admissionPrice,
    };
}

function setupIssues(preset, settings) {
    const issues = [];
    if (!settings.salesStart || !settings.salesEnd) issues.push('Enter the sale start and end dates.');
    if (!settings.venues.length) issues.push('Add a venue.');
    if (preset === 'general_admission') {
        if (!settings.admissionDate || !settings.admissionTime) issues.push('Enter the event date and time.');
        if (settings.admissionCap === null) issues.push('Enter an admission cap.');
        if (!settings.admissionPrice) issues.push('Enter a positive admission price.');
    } else {
        if (!settings.ticketTiers.length) issues.push('Add at least one ticket tier.');
        for (const venue of settings.venues) {
            if (!venue.seatConfig.length) issues.push(`Add numbered rows for ${venue.label}.`);
            for (const area of new Set(venue.seatConfig.map(row => row.areaType.toLowerCase()))) {
                const tier = settings.ticketTiers.find(item => item.id === area);
                if (!tier || !has(tier.venuePrices, venue.id)) issues.push(`Add the ${area} price for ${venue.label}.`);
            }
        }
    }
    return issues;
}

function createTicketEventDraftService({ db, documentId }) {
    const drafts = db.collection(COLLECTION);
    const events = db.collection('events');
    const summary = data => ({ eventId: data.eventId, title: data.settings.title, preset: data.preset, revision: data.revision });
    const response = data => ({ ...data, setupIssues: setupIssues(data.preset, data.settings) });

    return {
        async list(cursor) {
            let query = drafts.orderBy(documentId).limit(21);
            if (cursor) query = query.startAfter(eventKey(cursor));
            const snapshot = await query.get();
            const items = snapshot.docs.slice(0, 20).map(item => summary(item.data()));
            return { items, nextCursor: snapshot.docs.length > 20 ? items.at(-1).eventId : null };
        },
        async get(id) {
            const eventId = eventKey(id);
            const [snapshot, live] = await Promise.all([drafts.doc(eventId).get(), events.doc(eventId).get()]);
            if (!snapshot.exists) throw fail('Event draft not found.', 404);
            return { ...response(snapshot.data()), prepared: live.exists };
        },
        async create(body) {
            const eventId = eventKey(body.eventId);
            const { preset } = body;
            if (!['competition', 'general_admission'].includes(preset)) throw fail('Select an event preset.');
            const sourceEventId = body.sourceEventId ? eventKey(body.sourceEventId, 'source event ID') : null;
            if (sourceEventId === eventId) throw fail('Choose a different source event.');
            const ref = drafts.doc(eventId);
            return db.runTransaction(async txn => {
                const [current, live] = await Promise.all([txn.get(ref), txn.get(events.doc(eventId))]);
                if (current.exists || live.exists) throw fail('This event ID already exists.', 409);
                let sourceSettings = preset === 'competition'
                    ? { ticketTiers: AREAS.map(name => ({ id: name.toLowerCase(), name })) }
                    : {};
                if (sourceEventId) {
                    const sourceDraft = await txn.get(drafts.doc(sourceEventId));
                    const source = sourceDraft.exists ? sourceDraft : await txn.get(events.doc(sourceEventId));
                    if (!source.exists) throw fail('Source event not found.', 404);
                    sourceSettings = copySetup(source.data(), preset);
                }
                const settings = normalizeSettings({ ...sourceSettings, title: body.title }, preset);
                const draft = { eventId, preset, sourceEventId, settings, revision: 1 };
                txn.set(ref, draft);
                return response(draft);
            });
        },
        async update(id, body) {
            const eventId = eventKey(id);
            if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw fail('A saved draft revision is required.');
            const ref = drafts.doc(eventId);
            return db.runTransaction(async txn => {
                const [snapshot, live] = await Promise.all([txn.get(ref), txn.get(events.doc(eventId))]);
                if (!snapshot.exists) throw fail('Event draft not found.', 404);
                const current = snapshot.data();
                if (body.revision !== current.revision) throw fail('This draft changed. Reload it and review before saving.', 409);
                if (live.exists && !live.data().ticketSaleSetup) {
                    throw fail('This ID is in use by an event. Draft settings cannot overwrite it.', 409);
                }
                const description = asObject(body.settings);
                const settings = normalizeSettings(live.exists ? {
                    ...current.settings, title: description.title, salesStart: description.salesStart,
                    salesEnd: description.salesEnd, brandingUrl: description.brandingUrl,
                    buyerCopy: description.buyerCopy, eligibility: description.eligibility,
                    ...(current.preset === 'general_admission' ? {
                        admissionCap: description.admissionCap, admissionPrice: description.admissionPrice,
                    } : {}),
                } : body.settings, current.preset);
                const draft = { ...current, settings, revision: current.revision + 1 };
                if (live.exists) {
                    if (!settings.salesStart || !settings.salesEnd) throw fail('Enter the sale start and end dates.');
                    const globalRef = db.collection('systemSettings').doc('global');
                    const sale = (await txn.get(globalRef)).data()?.ticketSales;
                    const setup = live.data().ticketSaleSetup;
                    let admission = setup.admission;
                    if (admission) {
                        if (settings.admissionCap === null || settings.admissionPrice === null || settings.admissionPrice === 0) {
                            throw fail('Enter an admission cap and a positive price.');
                        }
                        const capacityId = capacityDocumentId(eventId, admission.venueId, admission.date, admission.time);
                        const capacity = await txn.get(db.collection('ticketCapacity').doc(capacityId));
                        const reserved = capacity.data()?.reservedByTier?.[ADMISSION_TIER] || 0;
                        if (settings.admissionCap < reserved) throw fail('The cap cannot be lower than current paid and held tickets.', 409);
                        admission = { ...admission, cap: settings.admissionCap, price: settings.admissionPrice };
                        if (capacity.exists) txn.update(capacity.ref, { capacityByTier: { [ADMISSION_TIER]: admission.cap } });
                    }
                    txn.update(events.doc(eventId), { title: settings.title, ticketSaleSetup: {
                        ...setup, ...(admission ? { admission } : {}), salesStart: settings.salesStart, salesEnd: settings.salesEnd,
                        brandingUrl: settings.brandingUrl, buyerCopy: settings.buyerCopy,
                        ticketEligibility: { enabled: settings.eligibility.length > 0, schedule: settings.eligibility },
                    } });
                    if (sale?.eventId === eventId) txn.update(globalRef, { 'ticketSales.revision': sale.revision + 1 });
                }
                txn.set(ref, draft);
                return live.exists ? { ...response(draft), prepared: true } : response(draft);
            });
        },
    };
}

module.exports = { createTicketEventDraftService, eventKey, setupIssues };

const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { createTicketSalesAdmin } = require('../src/services/TicketSalesAdmin');
const { createTicketEventDraftService } = require('../src/services/TicketEventDrafts');

function fixture(seed = {}) {
    const documents = new Map(Object.entries(seed));
    const mutations = [];
    let tail = Promise.resolve();
    const snap = path => ({
        exists: documents.has(path),
        data: () => structuredClone(documents.get(path)),
    });
    function query(name, cursor = '', size = Infinity) {
        return {
            limit: limit => query(name, cursor, limit),
            startAfter: after => query(name, after, size),
            get: async () => ({ docs: [...documents.keys()]
                .filter(path => path.startsWith(`${name}/`) && path.slice(name.length + 1) > cursor)
                .sort().slice(0, size).map(snap) }),
        };
    }
    const db = {
        collection(name) {
            return {
                doc(id) { const path = `${name}/${id}`; return { path, get: async () => snap(path) }; },
                orderBy: () => query(name),
                limit: size => query(name, '', size),
                where: (key, operator, value) => ({ limit: size => ({
                    get: async () => ({ docs: [...documents.entries()]
                        .filter(([path, doc]) => path.startsWith(`${name}/`) && operator === '==' && doc[key] === value)
                        .slice(0, size).map(([path]) => snap(path)) }),
                }) }),
            };
        },
        runTransaction(callback) {
            const next = tail.then(async () => {
                const writes = [];
                const result = await callback({
                    get: async ref => ref.path ? snap(ref.path) : ref.get(),
                    set: (ref, data, options) => writes.push([ref.path, structuredClone(data), Boolean(options)]),
                    update: (ref, data) => writes.push([ref.path, structuredClone(data), true]),
                });
                for (const [path, data, merge] of writes) {
                    mutations.push(path);
                    const next = merge ? structuredClone(documents.get(path) || {}) : {};
                    for (const [key, value] of Object.entries(data)) {
                        if (key === 'ticketSales.revision') next.ticketSales.revision = value;
                        else next[key] = value;
                    }
                    documents.set(path, next);
                }
                return result;
            });
            tail = next.catch(() => {});
            return next;
        },
    };
    return { drafts: createTicketEventDraftService({ db, documentId: '__name__' }), sales: createTicketSalesAdmin({ db, timestamp: () => 'now' }), documents, mutations };
}

const gala = { eventId: 'gala2027', title: 'Gala 2027', preset: 'general_admission' };
const competition = { eventId: 'APCS2027', title: 'APCS 2027', preset: 'competition' };
const venue = { id: 'main', label: 'Main Hall', seatConfig: [{ row: 'A', areaType: 'Presto', seatCount: 40 }] };
const tier = { id: 'presto', name: 'Presto', venuePrices: { main: 300000 } };

test('copies only reusable competition configuration and keeps production records untouched', async () => {
    const { drafts, mutations, documents } = fixture({
        'events/APCS2026': {
            venues: [{ ...venue, sessions: { '2026-11-07': ['10:00-11:00'] } }],
            ticketTiers: [tier], orchestraSessions: [{ sold: 6 }], sessionsSeatsGenerated: ['main'],
            ticketEligibility: { enabled: true }, bookingHistory: ['OLD'],
        },
        'systemSettings/global': { currentEventId: 'APCS2026' },
        'publicBookings/OLD': { eventId: 'APCS2026' },
    });
    const result = await drafts.create({ ...competition, sourceEventId: 'APCS2026' });
    assert.equal(result.revision, 1);
    assert.deepEqual(result.settings.venues, [{ ...venue, imageUrl: '' }]);
    assert.equal(result.settings.ticketTiers[0].venuePrices.main, 300000);
    assert.equal(result.settings.salesStart, '');
    assert.deepEqual(result.settings.eligibility, []);
    assert.equal(result.settings.orchestraSessions, undefined);
    assert.equal(result.settings.bookingHistory, undefined);
    assert.deepEqual(mutations, ['ticketEventDrafts/APCS2027']);
    assert.equal(documents.get('systemSettings/global').currentEventId, 'APCS2026');
    assert.equal(documents.get('publicBookings/OLD').eventId, 'APCS2026');
});

test('general admission needs a capacity and price and excludes competition settings', async () => {
    const { drafts } = fixture();
    const created = await drafts.create(gala);
    assert.equal(created.eventId, 'GALA2027');
    assert.ok(created.setupIssues.includes('Enter an admission cap.'));
    const saved = await drafts.update(created.eventId, { revision: created.revision, settings: {
        title: gala.title, salesStart: '2027-01-02', salesEnd: '2027-01-03', admissionDate: '2027-01-03', admissionTime: '18:30', venues: [venue],
        ticketTiers: [tier], eligibility: [{ date: '2027-01-02', allowedTiers: ['Sapphire'] }],
        admissionCap: 400, admissionPrice: 125000,
    } });
    assert.deepEqual(saved.setupIssues, []);
    assert.deepEqual(saved.settings.eligibility, []);
    assert.deepEqual(saved.settings.ticketTiers, []);
    assert.deepEqual(saved.settings.venues[0].seatConfig, []);
    assert.deepEqual(await drafts.get('GALA2027'), { ...saved, prepared: false });
});

test('concurrent creation and saves reject conflicts, including existing live IDs', async () => {
    const { drafts } = fixture({ 'events/APCS2026': {} });
    await assert.rejects(drafts.create({ ...competition, eventId: 'APCS2026' }), { statusCode: 409 });
    const creations = await Promise.allSettled([drafts.create(competition), drafts.create(competition)]);
    assert.deepEqual(creations.map(r => r.status), ['fulfilled', 'rejected']);
    assert.equal(creations[1].reason.statusCode, 409);
    const edits = await Promise.allSettled(['First', 'Second'].map(title => drafts.update(competition.eventId,
        { revision: 1, settings: { title } })));
    assert.equal(edits[1].reason.statusCode, 409);
    assert.equal((await drafts.get(competition.eventId)).settings.title, 'First');
});

test('validates sale days, capacities, duplicate rows and tier price venue references', async () => {
    const { drafts } = fixture({ 'events/APCS2026': {} });
    await assert.rejects(drafts.create({ ...gala, sourceEventId: 'APCS2026' }), { statusCode: 400 });
    await drafts.create(competition);
    for (const fields of [
        { salesStart: '2027-02-31' }, { salesStart: '2027-02-03', salesEnd: '2027-02-02' },
        { eligibility: [{ date: '2027-02-10', allowedTiers: ['Public'] }], salesEnd: '2027-02-09' },
        { venues: [{ ...venue, seatConfig: [...venue.seatConfig, ...venue.seatConfig] }] },
        { venues: [{ ...venue, seatConfig: [{ row: 'AA', areaType: 'Presto', seatCount: 101 }] }] },
        { ticketTiers: [tier] },
    ]) {
        await assert.rejects(drafts.update(competition.eventId, { revision: 1, settings: { title: 'Test', ...fields } }), { statusCode: 400 });
    }
});

test('lists summaries with a stable cursor and no operational data', async () => {
    const { drafts } = fixture();
    for (let n = 1; n <= 22; n += 1) await drafts.create({ ...gala, eventId: `GALA-${String(n).padStart(2, '0')}` });
    const first = await drafts.list();
    const next = await drafts.list(first.nextCursor);
    assert.equal(first.items.length, 20);
    assert.equal(first.nextCursor, 'GALA-20');
    assert.deepEqual(next.items.map(item => item.eventId), ['GALA-21', 'GALA-22']);
    assert.equal(next.nextCursor, null);
    assert.ok([...first.items, ...next.items].every(item => item.settings === undefined));
});

test('all draft endpoints require the existing admin whitelist middleware', () => {
    const source = readFileSync(require.resolve('../src/routes/PaymentRoute'), 'utf8');
    for (const [method, path] of [['get', ''], ['get', '/:eventId'], ['post', ''], ['put', '/:eventId']]) {
        assert.ok(source.includes(`router.${method}('/ticket-event-drafts${path}', requireTicketingAdmin,`));
    }
});

test('competition prepare freezes the reusable blueprint and changeover affects only new sales', async () => {
    const { drafts, sales, documents } = fixture({
        'events/APCS2026': { title: 'Previous event' },
        'systemSettings/global': { currentEventId: 'APCS2026', isRegistrationEnabled: true },
        'publicBookings/OLD': { eventId: 'APCS2026', paymentStatus: 'pending' },
    });
    await drafts.create(competition);
    const settings = { title: 'APCS 2027', salesStart: '2027-01-01', salesEnd: '2099-12-31',
        venues: [venue], ticketTiers: [tier], eligibility: [{ date: '2027-01-01', allowedTiers: ['Public'] }] };
    await drafts.update('APCS2027', { revision: 1, settings });
    await assert.rejects(sales.prepare('APCS2027', 1), { statusCode: 409 });
    documents.set('publicBookings/ALREADY-THERE', { eventId: 'APCS2027' });
    await assert.rejects(sales.prepare('APCS2027', 2), { statusCode: 409 });
    documents.delete('publicBookings/ALREADY-THERE');
    await sales.prepare('APCS2027', 2);
    await sales.prepare('APCS2027', 2);
    const prepared = documents.get('events/APCS2027');
    assert.deepEqual(prepared.venues[0].sessions, {});
    assert.equal(documents.get('competitionSessionPlans/APCS2027').status, 'draft');
    assert.equal((await drafts.get('APCS2027')).prepared, true);
    const open = { action: 'open', eventId: 'APCS2027', revision: 0, selectedEventId: 'APCS2026' };
    const actor = { uid: 'test-admin' };
    await assert.rejects(sales.change(open, actor), { statusCode: 409 });
    prepared.competitionScheduleState.status = 'ready';
    const race = await Promise.allSettled([sales.change(open, actor), sales.change(open, actor)]);
    assert.deepEqual(race.map(result => result.status), ['fulfilled', 'rejected']);
    let global = documents.get('systemSettings/global');
    assert.equal(global.currentEventId, 'APCS2026');
    assert.equal(global.ticketSales.eventId, 'APCS2027');
    assert.equal(global.isRegistrationEnabled, true);
    assert.equal(documents.get('publicBookings/OLD').eventId, 'APCS2026');
    await drafts.update('APCS2027', { revision: 2, settings: { ...settings, venues: [], buyerCopy: 'New message' } });
    assert.equal(documents.get('events/APCS2027').venues[0].id, 'main');
    assert.equal(documents.get('events/APCS2027').ticketSaleSetup.buyerCopy, 'New message');
    global = documents.get('systemSettings/global');
    assert.equal(global.ticketSales.revision, 2);
    await sales.change({ action: 'pause', revision: 2, selectedEventId: 'APCS2027' }, actor);
    assert.equal(documents.get('systemSettings/global').ticketSales.status, 'paused');
});

test('sales endpoints use the ticketing admin middleware and incomplete admission setup stays a draft', async () => {
    const { drafts, sales } = fixture();
    await drafts.create(gala);
    await assert.rejects(sales.prepare('GALA2027', 1), { statusCode: 409 });
    const routes = readFileSync(require.resolve('../src/routes/PaymentRoute'), 'utf8');
    assert.equal((routes.match(/router\.(get|post)\('\/ticket-sales[^']*', requireTicketingAdmin,/g) || []).length, 3);
});

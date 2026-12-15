const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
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
            };
        },
        runTransaction(callback) {
            const next = tail.then(async () => {
                const writes = [];
                const result = await callback({
                    get: async ref => snap(ref.path),
                    set: (ref, data) => writes.push([ref.path, structuredClone(data)]),
                });
                for (const [path, data] of writes) {
                    mutations.push(path);
                    documents.set(path, data);
                }
                return result;
            });
            tail = next.catch(() => {});
            return next;
        },
    };
    return { drafts: createTicketEventDraftService({ db, documentId: '__name__' }), documents, mutations };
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
        title: gala.title, salesStart: '2027-01-02', salesEnd: '2027-01-03', venues: [venue],
        ticketTiers: [tier], eligibility: [{ date: '2027-01-02', allowedTiers: ['Sapphire'] }],
        admissionCap: 400, admissionPrice: 125000,
    } });
    assert.deepEqual(saved.setupIssues, []);
    assert.deepEqual(saved.settings.eligibility, []);
    assert.deepEqual(saved.settings.ticketTiers, []);
    assert.deepEqual(saved.settings.venues[0].seatConfig, []);
    assert.deepEqual(await drafts.get('GALA2027'), saved);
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

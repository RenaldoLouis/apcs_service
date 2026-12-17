const test = require('node:test');
const assert = require('node:assert/strict');
const { createTicketAnnouncementService } = require('../src/services/TicketAnnouncementService');
const { LEASE_MS } = require('../src/services/GroupAnnouncementCampaignService');
const { memoryDb } = require('./helpers/group-email-memory-db.cjs');

const eventId = 'APCS2026';
const dummyEmail = 'renaldolouis555@gmail.com';
const admin = { uid: 'staff' };
const draft = { eventId, subject: 'Schedule', body: '*Dear Guests*,\n\n<Updated times>' };

function setup({ workerEnabled = true, deliver = mail => ({ accepted: [mail.to] }) } = {}) {
    const { db, records } = memoryDb(new Map([
        ['events/APCS2026', { title: 'APCS' }],
        ['publicBookings/a', { eventId, paymentStatus: 'paid', userEmail: '  buyer@example.test ' }],
        ['publicBookings/b', { eventId, paymentStatus: 'PAID', userEmail: 'BUYER@example.test' }],
        ['publicBookings/c', { eventId, paymentStatus: 'PAID', userEmail: 'guest@example.test' }],
        ['publicBookings/no-valid-email', { eventId, paymentStatus: 'PAID', userEmail: 'x@example.test, y@example.test' }],
        ['publicBookings/unpaid', { eventId, paymentStatus: 'pending', userEmail: 'unpaid@example.test' }],
        ['publicBookings/other-event', { eventId: 'APCS2025', paymentStatus: 'paid', userEmail: 'wrong@example.test' }],
        ['publicBookings/doc', { eventId, bookingType: 'documentation_only', paymentStatus: 'PAID', userEmail: 'online-doc@example.test' }],
        ['documentationCustomers/paid', { eventId, paymentStatus: 'paid', userEmail: 'doc@example.test' }],
    ]));
    let timestamp = 10000;
    const sends = [];
    const dummySends = [];
    const restart = () => createTicketAnnouncementService({
        db, workerEnabled, now: () => timestamp,
        sendMail: async mail => {
            (mail.to === dummyEmail ? dummySends : sends).push(mail);
            return deliver(mail);
        },
    });
    const campaignRef = () => db.collection('groupAnnouncementCampaigns').doc([...records]
        .find(([, data]) => data.kind === 'ticket_announcement')[0].split('/').pop());
    return { service: restart(), restart, db, records, sends, dummySends, campaignRef, advance: ms => { timestamp += ms; } };
}

async function reviewAndQueue(service, message = draft) {
    const { reviewKey, contentKey, dummyAccepted } = await service.preview(message);
    if (!dummyAccepted) await service.test({ ...message, contentKey }, admin);
    return service.queue({ ...message, reviewKey }, admin);
}

test('preloads the supplied schedule and previews branded, escaped copy for unique paid buyer addresses', async () => {
    const { service, sends } = setup();
    const { defaultDraft } = await service.status({ eventId });
    assert.equal(defaultDraft.subject, 'Important Schedule Update – Orchestra & Awarding | 15 November 2026');
    for (const time of ['3:00 PM – 5:30 PM', '7:00 PM – 10:00 PM', '3:30 PM – 5:30 PM', '7:30 PM – 9:45 PM']) {
        assert.ok(defaultDraft.body.includes(time));
    }
    assert.equal((await service.status({ eventId: 'APCS2025' })).defaultDraft, null);
    const preview = await service.preview(draft);
    assert.equal(preview.recipientCount, 2);
    assert.equal(preview.paidBookings, 4);
    assert.deepEqual(preview.skippedBookingIds, ['no-valid-email']);
    assert.match(preview.html, /alt="APCS Logo"/);
    assert.match(preview.html, /class="footer"/);
    assert.match(preview.html, /<strong>Dear Guests<\/strong>/);
    assert.match(preview.html, /&lt;Updated times&gt;/);
    assert.equal(preview.text, 'Dear Guests,\n\n<Updated times>');
    assert.equal(sends.length, 0);
});

test('rejects stale audience/composition, invalid subjects, and queueing with delivery disabled', async () => {
    const { service, records } = setup();
    const { reviewKey } = await service.preview(draft);
    await assert.rejects(service.queue({ ...draft, body: 'Edited', reviewKey }, admin), /changed/);
    records.set('publicBookings/new', { eventId, paymentStatus: 'paid', userEmail: 'new@example.test' });
    await assert.rejects(service.queue({ ...draft, reviewKey }, admin), /changed/);
    await assert.rejects(service.preview({ ...draft, subject: 'Header\nBcc: injected@example.test' }), /single-line/);
    await assert.rejects(reviewAndQueue(setup({ workerEnabled: false }).service), /disabled/);
});

test('commits snapshots once, fences concurrent workers, and resumes remaining buyers with the original content after restart', async () => {
    const { service, restart, campaignRef, sends, records, advance } = setup();
    const { reviewKey, contentKey } = await service.preview(draft);
    await service.test({ ...draft, contentKey }, admin);
    const results = await Promise.all([
        service.queue({ ...draft, reviewKey }, admin),
        service.queue({ ...draft, reviewKey }, admin),
    ]);
    assert.deepEqual(results[0], results[1]);
    assert.equal(sends.length, 0);
    await assert.rejects(reviewAndQueue(service, { ...draft, subject: 'A different message' }), /current announcement/);

    const ref = campaignRef();
    records.delete('publicBookings/c');
    await Promise.all([service.processOne(ref), restart().processOne(ref)]);
    assert.equal(sends.length, 1);
    advance(1100);
    const resumed = restart();
    await resumed.processOne(ref);
    assert.deepEqual(sends.map(mail => mail.to), ['BUYER@example.test', 'guest@example.test']);
    assert.ok(sends.every(mail => mail.subject === draft.subject && !mail.bcc && !mail.cc));
    assert.equal((await resumed.status({ eventId })).campaign.accepted, 2);
    assert.equal((await resumed.status({ eventId })).campaign.active, false);
    await reviewAndQueue(resumed);
    await resumed.processOne(ref);
    assert.equal(sends.length, 2);
});

test('an interrupted settlement becomes uncertain and remaining recipients continue without resending', async () => {
    const { service, restart, campaignRef, sends, db, advance } = setup({
        deliver: mail => mail.to === 'guest@example.test' ? { rejected: [mail.to] } : { accepted: [mail.to] },
    });
    await reviewAndQueue(service);
    const ref = campaignRef();
    db.commitHook = writes => {
        if (writes.some(write => write.data.status === 'accepted')) throw new Error('Worker interrupted after SMTP');
    };
    await assert.rejects(service.processOne(ref), /interrupted/);
    db.commitHook = null;
    const resumed = restart();
    assert.equal(await resumed.processOne(ref), false);
    advance(LEASE_MS + 1);
    await resumed.processOne(ref);
    advance(1100);
    await resumed.processOne(ref);
    const { campaign } = await resumed.status({ eventId });
    assert.equal(sends.length, 2);
    assert.equal(campaign.accepted, 0);
    assert.equal(campaign.failed, 1);
    assert.equal(campaign.uncertain, 1);
    assert.equal(campaign.recentIssues[0].messageId, sends[0].messageId);
    assert.equal(campaign.processed, 2);
    assert.equal(campaign.active, false);
});

test('dummy sends only to the configured address and gates bulk on the same branded message', async () => {
    const { service, restart, sends, dummySends, records } = setup();
    const { contentKey, reviewKey, html, text, dummyAccepted } = await service.preview(draft);
    assert.equal((await service.status({ eventId })).dummyEmail, dummyEmail);
    assert.equal(dummyAccepted, false);
    await assert.rejects(service.queue({ ...draft, reviewKey, dummyAccepted: true }, admin), /successful dummy/);
    await assert.rejects(service.test({ ...draft, body: 'Changed', contentKey }, admin), /review/i);

    const request = { ...draft, contentKey, to: 'override@example.test', recipient: 'override@example.test' };
    assert.deepEqual(await service.test(request, admin), { dummyAccepted: true });
    assert.deepEqual(await restart().test(request, admin), { dummyAccepted: true });
    assert.equal(dummySends.length, 1);
    assert.equal(dummySends[0].to, dummyEmail);
    assert.equal(dummySends[0].subject, '[TEST] Schedule');
    assert.equal(dummySends[0].html, html);
    assert.equal(dummySends[0].text, text);
    assert.equal(sends.length, 0);
    assert.equal((await service.status({ eventId })).campaign, null);

    const edited = { ...draft, subject: 'Changed schedule' };
    const editedPreview = await service.preview(edited);
    assert.equal(editedPreview.dummyAccepted, false);
    await assert.rejects(service.queue({ ...edited, reviewKey: editedPreview.reviewKey }, admin), /successful dummy/);

    records.set('publicBookings/new', { eventId, paymentStatus: 'paid', userEmail: 'new@example.test' });
    const refreshed = await restart().preview(draft);
    assert.equal(refreshed.dummyAccepted, true);
    assert.equal((await service.queue({ ...draft, reviewKey: refreshed.reviewKey }, admin)).total, 3);
});

test('unconfirmed dummy deliveries leave bulk locked and a concurrent dummy request cannot send twice', async () => {
    let finishSend;
    const response = new Promise(resolve => { finishSend = resolve; });
    const { service, dummySends } = setup({ deliver: () => response });
    const { contentKey, reviewKey } = await service.preview(draft);
    const request = { ...draft, contentKey };
    const first = service.test(request, admin);
    const duplicate = assert.rejects(service.test(request, admin), /in progress/);
    await duplicate;
    finishSend({ rejected: [dummyEmail] });
    await assert.rejects(first, /did not confirm/);
    assert.equal(dummySends.length, 1);
    assert.equal((await service.preview(draft)).dummyAccepted, false);
    await assert.rejects(service.queue({ ...draft, reviewKey }, admin), /successful dummy/);
});

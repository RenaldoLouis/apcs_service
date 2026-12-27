const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createWebsiteContentService } = require('../src/services/WebsiteContent');

function setup() {
    let doc;
    const ref = { async get() { return { data: () => structuredClone(doc) }; } };
    const db = {
        collection(name) {
            assert.equal(name, 'websiteContent');
            return { doc(key) { assert.equal(key, 'site'); return ref; } };
        },
        async runTransaction(callback) {
            let next;
            const result = await callback({
                get: async () => ref.get(),
                set: (target, value) => { assert.equal(target, ref); next = structuredClone(value); },
            });
            if (next) doc = next;
            return result;
        },
    };
    const uploads = [];
    return {
        uploads,
        service: createWebsiteContentService({
            db, async uploadImage(file) { uploads.push(file); return 'https://media.example/image.png'; },
        }),
    };
}

test('drafts stay private and publish replaces the public snapshot atomically', async () => {
    const { service } = setup();
    const content = { heroHeading: { en: 'Welcome', id: 'Selamat datang' }, popupEnabled: false };
    assert.deepEqual(await service.publicContent(), { content: {} });
    assert.equal((await service.update({ action: 'save', revision: 0, content })).revision, 1);
    assert.deepEqual(await service.publicContent(), { content: {} });
    assert.deepEqual((await service.adminContent()).draft, content);
    assert.equal((await service.update({ action: 'publish', revision: 1, content })).revision, 2);
    assert.deepEqual(await service.publicContent(), { content });
});

test('restore swaps published content and retains the saved draft', async () => {
    const { service } = setup();
    const first = { featuredEvents: [] };
    const second = { sponsors: [] };
    const draft = { popupEnabled: true };
    await service.update({ action: 'publish', revision: 0, content: first });
    await service.update({ action: 'publish', revision: 1, content: second });
    await service.update({ action: 'save', revision: 2, content: draft });
    const restored = await service.update({ action: 'restore', revision: 3 });
    assert.deepEqual(restored.draft, draft);
    assert.deepEqual(await service.publicContent(), { content: first });
    await service.update({ action: 'restore', revision: 4 });
    assert.deepEqual(await service.publicContent(), { content: second });
});

test('restore supports the initial bundled content and checks the revision', async () => {
    const { service } = setup();
    await assert.rejects(service.update({ action: 'restore', revision: 0 }), { statusCode: 409 });
    await service.update({ action: 'publish', revision: 0, content: { email: 'info@example.org' } });
    await assert.rejects(service.update({ action: 'publish', revision: 0, content: {} }), { statusCode: 409 });
    await service.update({ action: 'restore', revision: 1 });
    assert.deepEqual(await service.publicContent(), { content: {} });
});

test('invalid schemes, unsafe paths, unknown fields and duplicated navigation fail validation', async () => {
    const { service } = setup();
    const badContent = [
        { popupLink: 'javascript:alert(1)' }, { popupLink: '//example.com' }, { popupLink: '/x\\y' },
        { popupLink: 'https://name:secret@example.com/' },
        { heroHeading: { fr: 'Unknown language' } }, { otherSetting: true },
        { navigation: [{ key: 'about' }, { key: 'about' }] }, { navigation: [{ key: 'adminDashboard' }] },
        { desktopHero: { url: 'data:image/svg+xml;base64,abcd' } }, { sponsors: Array(25).fill({}) },
    ];
    for (const content of badContent) {
        await assert.rejects(service.update({ action: 'publish', revision: 0, content }), { statusCode: 400 });
    }
    assert.equal((await service.adminContent()).revision, 0);
});

test('upload restricts size, MIME type and file signature before calling storage', async () => {
    const { service, uploads } = setup();
    const data = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    await assert.rejects(service.image({ type: 'image/jpeg', data }), { statusCode: 400 });
    await assert.rejects(service.image({ type: 'image/png', data: 'A'.repeat(934001) }), { statusCode: 400 });
    assert.equal(uploads.length, 0);
    assert.deepEqual(await service.image({ type: 'image/png', data }), { url: 'https://media.example/image.png' });
    assert.equal(uploads[0].extension, 'png');
});

test('all admin content routes use whitelist middleware', () => {
    const routes = readFileSync(require.resolve('../src/routes/PaymentRoute'), 'utf8');
    assert.match(routes, /router\.get\('\/website-content', WebsiteContentController\.publicContent\)/);
    for (const path of ['admin', 'admin/image', 'admin/sponsor-image', 'admin/gallery-cover-video', 'admin/diamond-preview']) {
        assert.ok(routes.includes(`'/website-content/${path}', requireTicketingAdmin,`));
    }
});

test('stores stable built-in images for curated lists and accepts alt-only overrides for existing section images', async () => {
    const { service } = setup();
    const content = {
        desktopHero: { alt: { en: 'Stage and orchestra' } },
        featuredEvents: [{ image: { asset: 'eventBanner2' }, link: '/gallery', galleryEvent: 'THE SOUND OF ASIA' }],
        juries: [{ image: { asset: 'juryPortrait1' } }],
    };
    await service.update({ action: 'publish', revision: 0, content });
    assert.deepEqual(await service.publicContent(), { content });
    for (const invalid of [
        { desktopHero: { asset: 'eventBanner2' } },
        { featuredEvents: [{ image: { asset: 'unknown' } }] },
        { featuredEvents: [{ image: { asset: 'eventBanner2', url: 'https://example.org/photo' } }] },
    ]) {
        await assert.rejects(service.update({ action: 'publish', revision: 1, content: invalid }), { statusCode: 400 });
    }
});

test('publishes About and Contact overrides without changing Home content or the public draft', async () => {
    const { service } = setup();
    const current = { heroHeading: { en: 'Home' } };
    const next = {
        ...current,
        aboutStoryFirst: { en: 'Our story', id: 'Cerita kami' },
        aboutJurists: [{
            title: { en: 'Christine Utomo', id: 'Christine Utomo' },
            role: { en: 'Jurist' },
            body: { id: 'Kutipan' },
            countries: ['IDN', 'New Zealand'],
            image: { asset: 'aboutJurist1' },
        }],
        aboutEnsembles: [],
        contactSuccess: { en: 'Thank you' },
        contactWhatsapp: 'https://example.org/whatsapp',
    };
    await service.update({ action: 'publish', revision: 0, content: current });
    const draft = { ...next, aboutJurists: [{ ...next.aboutJurists[0], countries: ['IDN', '  New Zealand  '] }] };
    await service.update({ action: 'save', revision: 1, content: draft });
    assert.deepEqual((await service.adminContent()).draft, next);
    assert.deepEqual(await service.publicContent(), { content: current });
    await service.update({ action: 'publish', revision: 2, content: next });
    assert.deepEqual(await service.publicContent(), { content: next });
});

test('rejects invalid About profiles and Contact destinations', async () => {
    const { service } = setup();
    for (const content of [
        { aboutGuests: [{ image: { asset: 'aboutGuest5' } }] },
        { aboutJurists: [{ title: { en: 'Name' }, countries: ['  '] }] },
        { aboutGuests: [{ title: { en: 'Name' }, countries: ['IDN', ' IDN '] }] },
        { aboutEnsembles: [{ countries: [42] }] },
        { aboutJurists: [{ title: { en: 'Name' }, image: { asset: 'aboutJurist99' } }] },
        { contactWhatsapp: 'javascript:alert(1)' },
    ]) {
        await assert.rejects(service.update({ action: 'publish', revision: 0, content }), { statusCode: 400 });
    }
});

test('publishes gallery media, public achiever profiles and registration presentation in one snapshot', async () => {
    const { service } = setup();
    const content = {
        galleryAlbums: [{ id: 'THE SOUND OF ASIA', label: { en: 'Sound of Asia' }, year: '2025',
            photos: [{ url: 'https://media.example/photo.jpg', caption: { id: 'Konser' } }] }],
        achieverSapphire: [{ title: { en: 'Sapphire profile' }, image: { asset: 'sapphirePortrait1' }, events: ['2025 The Sound of Asia'] }],
        achieverDiamond: [],
        achieverAwardLinks: [{ group: 'Sound of Asia', label: { en: 'Gold' }, link: 'https://example.org/gold' }],
        registrationDocuments: [{ category: 'Piano', rules: 'https://example.org/rules', showFees: true, fees: 'https://example.org/fees' }],
        registrationClosedHeading: { en: 'New public notice' },
    };
    await service.update({ action: 'save', revision: 0, content });
    assert.deepEqual(await service.publicContent(), { content: {} });
    await service.update({ action: 'publish', revision: 1, content });
    assert.deepEqual(await service.publicContent(), { content });
});

test('rejects ambiguous albums, missing photo URLs and attempts to publish operational registration fields', async () => {
    const { service } = setup();
    for (const content of [
        { galleryAlbums: [{ id: 'a' }, { id: 'a' }] },
        { galleryAlbums: [{ id: 'a', label: { en: 'Album' }, photos: [{}] }] },
        { galleryAlbums: [{ id: 'a', label: { en: 'Album' }, video: 'javascript:alert(1)' }] },
        { registrationDocuments: [{ category: 'Piano' }, { category: 'Piano' }] },
        { isRegistrationEnabled: true },
        { registrationPrice: 0 },
    ]) {
        await assert.rejects(service.update({ action: 'publish', revision: 0, content }), { statusCode: 400 });
    }
});

test('Diamond sync projects finalized winners and keeps private submission data out', async () => {
    const { previewDiamondAchievers } = require('../src/services/DiamondAchieverSync');
    const eventId = 'APCS2026';
    const registration = { eventId, finalAward: 'Diamond', averageScore: 95, videoPenaltyConfigRevision: 2,
        performers: [{ fullName: 'Finalist', city: 'Jakarta', email: 'private@example.com' }],
        videoPerformanceS3Link: 's3://private/submission.mp4', youtubeLink: 'https://youtu.be/example' };
    const rows = {
        Registrants2025: {
            diamond: registration,
            gold: { ...registration, finalAward: 'Gold' },
            otherEvent: { ...registration, eventId: 'APCS2025' },
            unfinished: registration,
            outdated: { ...registration, videoPenaltyConfigRevision: 1 },
            privateVideo: { ...registration, youtubeLink: undefined, performers: [{ firstName: 'Another', lastName: 'Finalist' }] },
        },
        JuryScores2025: {
            first: { registrantId: 'diamond', isFinalized: true },
            second: { registrantId: 'unfinished', isFinalized: false },
            third: { registrantId: 'privateVideo', isFinalized: true },
        },
    };
    const collection = (name, filters = []) => ({
        doc: () => ({ get: async () => ({ exists: true, data: () => ({ videoPenaltyConfig: { revision: 2 } }) }) }),
        where: (field, operator, value) => {
            assert.equal(operator, '==');
            return collection(name, [...filters, [field, value]]);
        },
        get: async () => ({ docs: Object.entries(rows[name]).filter(([, row]) =>
            filters.every(([field, value]) => row[field] === value)).map(([id, row]) => ({ id, data: () => row })) }),
    });
    const db = { collection };
    const result = await previewDiamondAchievers(db, eventId);
    assert.deepEqual(result, await previewDiamondAchievers(db, eventId));
    assert.equal(result.excludedRegistrations, 2);
    assert.deepEqual(result.profiles.map(profile => profile.title.en), ['Another Finalist', 'Finalist']);
    assert.equal(result.profiles[0].link, undefined);
    assert.equal(result.profiles[1].link, registration.youtubeLink);
    assert.ok(!JSON.stringify(result).includes('private'));
    const { service } = setup();
    const content = { achieverDiamond: result.profiles };
    await service.update({ action: 'save', revision: 0, content });
    assert.deepEqual(await service.publicContent(), { content: {} });
    await service.update({ action: 'publish', revision: 1, content });
    assert.deepEqual(await service.publicContent(), { content });
});

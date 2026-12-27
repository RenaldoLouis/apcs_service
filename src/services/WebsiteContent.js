const { AppError } = require('../middlewares/ErrorHandlerMiddleware');

const fields = {
    galleryFeaturing: 'localized',
    achieverHero: 'image',
    achieverLogo: 'image',
    achieverDiamondLogo: 'image',
    achieverAwardLogo: 'image',
    achieverHighlightLabel: 'localized',
    achieverHighlightTitle: 'localized',
    achieverWatchButton: 'localized',
    achieverVideoLink: 'link',
    achieverSapphireHeading: 'localized',
    achieverSapphireSubtitle: 'localized',
    achieverSapphireIntro: 'localized',
    achieverSapphireDetail: 'localized',
    achieverSapphireClosing: 'localized',
    achieverDiamondHeading: 'localized',
    achieverDiamondSubtitle: 'localized',
    achieverDiamondIntro: 'localized',
    achieverDiamondDetail: 'localized',
    achieverDiamondClosing: 'localized',
    achieverAwardHeading: 'localized',
    registrationHeading: 'localized',
    registrationPoster: 'image',
    registrationDeadline: 'localized',
    registrationInstructions: 'localized',
    registrationNotesHeading: 'localized',
    registrationAgeNote: 'localized',
    registrationResidence: 'localized',
    registrationDisclaimer: 'localized',
    registrationClosedHeading: 'localized',
    registrationClosedMessage: 'localized',
    registrationClosedButton: 'localized',
    registrationHelpLink: 'link',
    registrationPaymentHeading: 'localized',
    registrationPaymentHelp: 'localized',
    registrationPaymentSuccess: 'localized',
    registrationPaymentComplete: 'localized',
    registrationInvoiceButton: 'localized',
    loginBadge: 'localized',
    loginHeading: 'localized',
    loginSubtitle: 'localized',
    loginFormHeading: 'localized',
    loginFormSubtitle: 'localized',
    galleryAlbums: 'albums', achieverSapphire: 'achievers', achieverDiamond: 'diamondAchievers',
    achieverAwardLinks: 'awardLinks', registrationDocuments: 'registrationDocs',
    aboutHero: 'image',
    aboutHeroLogo: 'image',
    aboutLogo: 'image',
    aboutIntro: 'localized',
    aboutStoryLead: 'localized',
    aboutStoryHeading: 'localized',
    aboutFounderName: 'localized',
    aboutFounderRole: 'localized',
    aboutFounderImage: 'image',
    aboutStoryFirst: 'localized',
    aboutStorySecond: 'localized',
    aboutStoryThird: 'localized',
    aboutAchieversHeading: 'localized',
    aboutAchieversSubheading: 'localized',
    aboutAchieversCopy: 'localized',
    aboutAchieversImage: 'image',
    aboutAchieversLogo: 'image',
    aboutAchieversButton: 'localized',
    aboutAchieversLink: 'link',
    aboutJuristsHeading: 'localized',
    aboutGuestsHeading: 'localized',
    aboutContactHeading: 'localized',
    aboutContactImage: 'image',
    aboutContactButton: 'localized',
    aboutContactLink: 'link',
    contactHeading: 'localized',
    contactInstructions: 'localized',
    contactBackground: 'image',
    contactPromptImage: 'image',
    contactWhatsappLabel: 'localized',
    contactWhatsapp: 'url',
    contactName: 'localized',
    contactEmailLabel: 'localized',
    contactCountry: 'localized',
    contactPhone: 'localized',
    contactQuestion: 'localized',
    contactSend: 'localized',
    contactSuccess: 'localized',
    contactError: 'localized',
    aboutGuests: 'profiles', aboutEnsembles: 'profiles', aboutJurists: 'profiles',
    logo: 'image', footerLogo: 'image', landingArtwork: 'image', desktopHero: 'image', mobileHero: 'image',
    homeLogo: 'image', desktopBelieveImage: 'image', mobileBelieveImage: 'image',
    desktopExperienceImage: 'image', mobileExperienceImage: 'image', popupImage: 'image',
    desktopGuideImage: 'image', mobileGuideImage: 'image', guideHeadingImage: 'image', guideSubtitleImage: 'image',
    believeHeadingImage: 'image', believeHeadingImageId: 'image',
    email: 'email', phoneLabel: 'shortText', whatsapp: 'url', instagram: 'url', youtube: 'url',
    copyright: 'localized', title: 'localized', description: 'localized',
    heroHeading: 'localized', heroBody: 'localized', believeHeading: 'localized',
    desktopBelieveBody: 'localized', mobileBelieveBody: 'localized', believeButton: 'localized',
    believeLink: 'link', experienceHeading: 'localized', experienceBody: 'localized',
    experienceDetail: 'localized', experienceButton: 'localized', experienceLink: 'link',
    eventsHeading: 'localized', sponsorsHeading: 'localized', popupHeading: 'localized',
    popupBody: 'localized', popupButton: 'localized', popupLink: 'link', popupEnabled: 'boolean',
    registrationBanner: 'localized', registrationButton: 'localized',
    navigation: 'navigation', legalLinks: 'links', featuredEvents: 'cards', juries: 'cards', sponsors: 'cards',
};
const navKeys = ['home', 'about', 'gallery', 'achievers', 'contactUs', 'register'];
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const invalid = (field) => new AppError(`Invalid website content field: ${field}.`, 400);
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const text = (value, key, max) => {
    if (typeof value !== 'string' || value.length > max) throw invalid(key);
    return value.trim();
};

function validate(value, type, key) {
    if (type === 'boolean') {
        if (typeof value !== 'boolean') throw invalid(key);
        return value;
    }
    if (type === 'localized') return checkedRecord(value, { en: 'text', id: 'text' }, key);
    if (type === 'image') {
        const image = checkedRecord(value, { url: 'imageUrl', alt: 'localized', asset: 'asset' }, key);
        if ((!image.url && !image.alt && !image.asset) || (image.url && image.asset) ||
            (image.asset && !/^(featuredEvents|juries|aboutGuests|aboutEnsembles|aboutJurists|galleryAlbums|achieverSapphire|achieverDiamond)\.\d+\.image$/.test(key))) throw invalid(key);
        return image;
    }
    if (type === 'countries') {
        if (!Array.isArray(value) || value.length > 8) throw invalid(key);
        const countries = value.map((country, index) => validate(country, 'shortText', `${key}.${index}`));
        if (countries.some(country => !country) || new Set(countries).size !== countries.length) throw invalid(key);
        return countries;
    }
    if (type === 'events') {
        if (!Array.isArray(value) || value.length > 35) throw invalid(key);
        return value.map((item, index) => text(item, `${key}.${index}`, 160));
    }
    const achiever = { title: 'localized', city: 'shortText', country: 'shortText', events: 'events', image: 'image', link: 'link' };
    const rowSchemas = {
        albums: { id: 'shortText', year: 'shortText', label: 'localized', heading: 'localized', subtitle: 'localized',
            featuring: 'localized', image: 'image', video: 'url', hideVideo: 'boolean', photos: 'photos' },
        photos: { url: 'url', caption: 'localized' },
        achievers: achiever,
        diamondAchievers: { ...achiever, syncEvent: 'shortText', syncKey: 'shortText' },
        awardLinks: { group: 'shortText', label: 'localized', link: 'link' },
        registrationDocs: { category: 'shortText', rules: 'link', fees: 'link', showFees: 'boolean' },
    };
    if (own(rowSchemas, type)) {
        const limits = { albums: 48, photos: 500, achievers: 500, diamondAchievers: 500, awardLinks: 100, registrationDocs: 30 };
        if (!Array.isArray(value) || value.length > limits[type]) throw invalid(key);
        const rows = value.map((row, index) => checkedRecord(row, rowSchemas[type], `${key}.${index}`));
        const identity = type === 'albums' ? 'id' : type === 'registrationDocs' ? 'category' : null;
        if (identity && (rows.some(row => !row[identity]) || new Set(rows.map(row => row[identity])).size !== rows.length)) {
            throw invalid(key);
        }
        return rows;
    }
    if (type === 'profiles') {
        if (!Array.isArray(value) || value.length > 64) throw invalid(key);
        return value.map((row, index) => checkedRecord(row, {
            title: 'localized', role: 'localized', body: 'localized', image: 'image', countries: 'countries', link: 'link',
        }, `${key}.${index}`));
    }
    if (type === 'navigation' || type === 'links' || type === 'cards') {
        if (!Array.isArray(value) || value.length > (type === 'navigation' ? navKeys.length : key === 'sponsors' ? 100 : 24)) throw invalid(key);
        const schema = type === 'navigation' ? { key: 'navKey', label: 'localized', hidden: 'boolean' }
            : type === 'links' ? { label: 'localized', link: 'link' }
                : { title: 'localized', body: 'localized', image: 'image', link: 'link', galleryEvent: 'shortText' };
        const rows = value.map((row, index) => checkedRecord(row, schema, `${key}.${index}`));
        if (type === 'navigation' && (rows.some(row => !row.key) || new Set(rows.map(row => row.key)).size !== rows.length)) {
            throw invalid(key);
        }
        return rows;
    }
    const result = text(value, key, type === 'text' ? 2000 : type === 'shortText' ? 80 : 1200);
    if (type === 'asset' && !/^(eventBanner[1234678]|juryPortrait[1-5]|aboutGuest(?:[1-9]|1[0-9])|aboutEnsemble[1-4]|aboutJurist(?:[0-9]|[12][0-9]|3[01])|sapphirePortrait(?:[1-9]|[12][0-9]|3[0-7]))$/.test(result)) throw invalid(key);
    if (type === 'navKey' && !navKeys.includes(result)) throw invalid(key);
    if (type === 'email' && !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(result)) throw invalid(key);
    if (type === 'url' || type === 'link' || type === 'imageUrl') {
        if (/[\\\s]/.test(result)) throw invalid(key);
        if (type === 'link' && /^\/(?![\/\\])[^\\\s]*$/.test(result)) return result;
        let url;
        try { url = new URL(result); }
        catch { throw invalid(key); }
        if (url.username || url.password) throw invalid(key);
        if (type === 'imageUrl' && process.env.APCS_FIRESTORE_MODE === 'emulator' &&
            url.hostname === '127.0.0.1' && url.host === process.env.FIREBASE_STORAGE_EMULATOR_HOST &&
            url.protocol === 'http:' && result.startsWith('http://') &&
            /^\/v0\/b\/apcs-profile\.appspot\.com\/o\/website-content%2F[\da-f-]+\.(jpg|png|webp)$/.test(url.pathname)) {
            return url.href;
        }
        if (url.protocol !== 'https:' || !result.startsWith('https://')) throw invalid(key);
        return url.href;
    }
    return result;
}

function checkedRecord(value, schema, prefix = '') {
    if (!isRecord(value)) throw invalid(prefix || 'content');
    const result = {};
    for (const [name, item] of Object.entries(value)) {
        const key = prefix ? `${prefix}.${name}` : name;
        if (!own(schema, name)) throw invalid(key);
        result[name] = validate(item, schema[name], key);
    }
    return result;
}

function createWebsiteContentService({ db, uploadImage, uploadSponsorImage }) {
    const ref = db.collection('websiteContent').doc('site');
    const publicView = ({ published } = {}) => ({ content: published || {} });
    const adminView = ({ draft, published, previous, revision } = {}) => ({
        draft: draft || published || {}, published: published || {},
        hasPrevious: previous !== undefined, revision: revision || 0,
    });
    return {
        async publicContent() { return publicView((await ref.get()).data()); },
        async adminContent() { return adminView((await ref.get()).data()); },
        async update({ action, revision, content } = {}) {
            if (!['save', 'publish', 'restore'].includes(action) || !Number.isSafeInteger(revision) || revision < 0) {
                throw invalid('action or revision');
            }
            const nextContent = action === 'restore' ? undefined : checkedRecord(content, fields);
            if (action === 'publish') {
                if (nextContent.galleryAlbums?.some(album => !(album.label?.en || album.label?.id) ||
                    album.photos?.some(photo => !photo.url))) {
                    throw new AppError('Each gallery album needs a label and each listed photo needs a URL.', 400);
                }
                for (const key of ['achieverSapphire', 'achieverDiamond']) {
                    if (nextContent[key]?.some(row => !row.title?.en && !row.title?.id)) {
                        throw new AppError('Each achiever profile needs a name.', 400);
                    }
                }
                if (nextContent.achieverAwardLinks?.some(row => !row.group || !row.link || !(row.label?.en || row.label?.id))) {
                    throw new AppError('Each award link needs an event name, label and destination.', 400);
                }

                for (const key of ['aboutGuests', 'aboutEnsembles', 'aboutJurists']) {
                    if (nextContent[key]?.some(row => !row.title?.en && !row.title?.id)) {
                        throw new AppError('Each About profile needs a name.', 400);
                    }
                }
                if (nextContent.legalLinks?.some(row => !row.link || !row.label?.en || !row.label?.id)) {
                    throw new AppError('Each legal link needs a destination and a label in both languages.', 400);
                }
                for (const key of ['featuredEvents', 'juries', 'sponsors']) {
                    if (nextContent[key]?.some(row => !(row.image?.url || row.image?.asset || (row.title?.en && row.title?.id)))) {
                        throw new AppError('Each homepage item needs an image or a title in both languages.', 400);
                    }
                }
            }
            if (nextContent && Buffer.byteLength(JSON.stringify(nextContent), 'utf8') > 220000) {
                throw new AppError('Website content exceeds the size limit. Shorten copy or remove some entries.', 400);
            }
            return db.runTransaction(async transaction => {
                const current = (await transaction.get(ref)).data() || {};
                if ((current.revision || 0) !== revision) throw new AppError('Website content changed. Reload before saving.', 409);
                const next = { ...current, revision: revision + 1 };
                if (action === 'save') next.draft = nextContent;
                if (action === 'publish') {
                    next.previous = current.published || {};
                    next.published = nextContent;
                    next.draft = nextContent;
                }
                if (action === 'restore') {
                    if (current.previous === undefined) throw new AppError('There is no previous published version.', 409);
                    next.published = current.previous;
                    next.previous = current.published || {};
                }
                transaction.set(ref, next);
                return adminView(next);
            });
        },
        async image({ type, data, purpose = 'website' } = {}) {
            if (purpose !== 'website' && purpose !== 'sponsor') throw invalid('image purpose');
            const types = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
            if (!own(types, type) || typeof data !== 'string' || data.length > 934000 ||
                !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid('image');
            const buffer = Buffer.from(data, 'base64');
            const detected = buffer.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
                : buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
                    : buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : '';
            if (buffer.length > 700000 || types[type] !== detected) throw invalid('image type or size');
            const upload = purpose === 'sponsor' ? uploadSponsorImage : uploadImage;
            return { url: await upload({ buffer, type, extension: detected }) };
        },
    };
}

module.exports = { createWebsiteContentService };

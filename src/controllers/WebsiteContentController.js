const { randomUUID } = require('node:crypto');
const { getDownloadURL } = require('firebase-admin/storage');
const { admin, db } = require('../configs/firebase-init');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');
const { uploadSponsorImage } = require('../repositories/FirebaseRepository');
const { createWebsiteContentService } = require('../services/WebsiteContent');

const service = createWebsiteContentService({
    db,
    uploadSponsorImage,
    async uploadImage({ buffer, type, extension }) {
        if (process.env.APCS_FIRESTORE_MODE === 'emulator' && !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
            throw new AppError('Start the Storage emulator before uploading an image.', 503);
        }
        const file = admin.storage().bucket('apcs-profile.appspot.com').file(`website-content/${randomUUID()}.${extension}`);
        await file.save(buffer, {
            resumable: false,
            metadata: { contentType: type, metadata: { firebaseStorageDownloadTokens: randomUUID() } },
        });
        return getDownloadURL(file);
    },
});

const handle = (operation, purpose) => async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.json(await service[operation](purpose ? { ...req.body, purpose } : req.body));
    } catch (error) { next(error); }
};

module.exports = {
    publicContent: handle('publicContent'),
    adminContent: handle('adminContent'),
    update: handle('update'),
    image: handle('image', 'website'),
    sponsorImage: handle('image', 'sponsor'),
};

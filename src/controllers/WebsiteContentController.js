const { db } = require('../configs/firebase-init');
const { uploadSponsorImage } = require('../repositories/FirebaseRepository');
const { createWebsiteContentService } = require('../services/WebsiteContent');
const { uploadWebsiteImage, uploadWebsiteVideo } = require('../services/PublicMediaStorage');

const { previewDiamondAchievers } = require('../services/DiamondAchieverSync');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');

async function coverVideo(req, res, next) {
    try {
        const buffer = req.body;
        if (!req.is('video/mp4') || !Buffer.isBuffer(buffer) || buffer.length < 16 ||
            buffer.toString('ascii', 4, 8) !== 'ftyp') {
            throw new AppError('Choose a valid MP4 video.', 400);
        }
        const url = await uploadWebsiteVideo({ buffer, type: 'video/mp4', extension: 'mp4' });
        res.set('Cache-Control', 'no-store').json({ url });
    } catch (error) { next(error); }
}

async function diamondPreview(req, res, next) {
    try {
        res.set('Cache-Control', 'no-store').json(await previewDiamondAchievers(db, req.body?.eventId));
    } catch (error) { next(error); }
}

const service = createWebsiteContentService({
    db,
    uploadSponsorImage,
    uploadImage: uploadWebsiteImage,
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
    coverVideo,
    diamondPreview,
    sponsorImage: handle('image', 'sponsor'),
};

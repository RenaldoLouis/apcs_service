const { db } = require('../configs/firebase-init');
const { uploadSponsorImage } = require('../repositories/FirebaseRepository');
const { createWebsiteContentService } = require('../services/WebsiteContent');
const { uploadWebsiteImage } = require('../services/PublicMediaStorage');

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
    sponsorImage: handle('image', 'sponsor'),
};

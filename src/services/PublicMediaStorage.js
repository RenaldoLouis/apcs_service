const { randomUUID } = require('node:crypto');
const { PutObjectCommand, S3Client } = require('@aws-sdk/client-s3');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');

const DEFAULT_BUCKET = 'apcsgalery';
const WEBSITE_PREFIX = 'apcs-media/website/';
const VENUE_PREFIX = 'apcs-media/venues/';
const bucket = process.env.APCS_MEDIA_S3_BUCKET || DEFAULT_BUCKET;
const region = process.env.AWS_REGION;
const origin = `https://${bucket}.s3.${region}.amazonaws.com`;
const s3 = new S3Client({
    region,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID_admin,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY_admin,
    },
});

async function upload(prefix, { buffer, type, extension }) {
    if (process.env.APCS_FIRESTORE_MODE === 'emulator' && bucket === DEFAULT_BUCKET) {
        throw new AppError('Configure a test S3 bucket before uploading local media.', 503);
    }
    const key = `${prefix}${randomUUID()}.${extension}`;
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: type,
        CacheControl: 'public, max-age=31536000, immutable',
        ...(type === 'image/svg+xml' ? { ContentDisposition: 'attachment' } : {}),
    }));
    return `${origin}/${key}`;
}

function isVenueImageUrl(value) {
    if (!region || typeof value !== 'string' || !value.startsWith(`${origin}/${VENUE_PREFIX}`)) return false;
    const filename = value.slice(origin.length + 1 + VENUE_PREFIX.length);
    return /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(svg|jpg|png|webp|gif)$/.test(filename);
}

module.exports = {
    uploadWebsiteImage: image => upload(WEBSITE_PREFIX, image),
    uploadWebsiteVideo: video => upload(WEBSITE_PREFIX, video),
    uploadVenueImage: image => upload(VENUE_PREFIX, image),
    isVenueImageUrl,
};

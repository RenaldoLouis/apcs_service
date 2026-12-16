const pool = require('../configs/DbConfig');
const { logger } = require('../utils/Logger');
const { randomUUID } = require('node:crypto');
const { S3Client, ListObjectsV2Command, PutObjectCommand, paginateListObjectsV2 } = require("@aws-sdk/client-s3");

const s3 = new S3Client({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});

const getGaleries = async (params, callback) => {
    const { eventName } = params;
    const normalizedNameEvent = eventName.replace(/\s+/g, '').toLowerCase()

    //AWS
    const bucketName = "apcsgalery";

    const command = new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: normalizedNameEvent,
    });

    const response = await s3.send(command);

    // Extract folder names from CommonPrefixes
    const files = response.Contents?.map(file => `https://${bucketName}.s3.${process.env.AWS_REGION}.amazonaws.com/${file.Key}`) || [];
    files.shift();

    return callback(null, files);
};

const sponsorWriter = new S3Client({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID_admin,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY_admin,
    },
});
const SPONSOR_BUCKET = 'sponsorlogo';
const SPONSOR_UPLOAD_PREFIX = 'website-content/';
const sponsorUrl = key => `https://${SPONSOR_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key.split('/').map(encodeURIComponent).join('/')}`;

async function uploadSponsorImage({ buffer, type, extension }) {
    const key = `${SPONSOR_UPLOAD_PREFIX}${randomUUID()}.${extension}`;
    await sponsorWriter.send(new PutObjectCommand({ Bucket: SPONSOR_BUCKET, Key: key, Body: buffer, ContentType: type }));
    return sponsorUrl(key);
}

const getSponsors = async (params, callback) => {
    const files = [];
    try {
        const pages = paginateListObjectsV2({ client: s3 }, { Bucket: SPONSOR_BUCKET });
        for await (const page of pages) {
            for (const { Key: key } of page.Contents || []) {
                if (key && !key.startsWith(SPONSOR_UPLOAD_PREFIX)) files.push(sponsorUrl(key));
            }
        }
    } catch (error) {
        return callback(error);
    }
    files.shift();
    return callback(null, files);
};

const getVideos = async (params, callback) => {
    // const { eventName } = params;
    // const normalizedNameEvent = eventName.replace(/\s+/g, '').toLowerCase()

    //AWS
    const bucketName = "apcsgalery";

    const command = new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: "videos",
    });

    const response = await s3.send(command);

    let returnObject = []

    response.Contents?.shift()
    response.Contents?.forEach((eachVideo) => {
        const fileName = eachVideo.Key
        let cleanPath = fileName.replace(/^videos\//, "");

        const link = `https://${bucketName}.s3.${process.env.AWS_REGION}.amazonaws.com/${fileName}`

        // Remove the extension
        let withoutExtension = cleanPath.replace(/\.[^/.]+$/, "");

        // Extract the number inside parentheses
        let match = withoutExtension.match(/\((\d+)\)$/);
        let order = match ? parseInt(match[1]) : 1;

        // Remove the number in parentheses from the name
        let cleanName = withoutExtension.replace(/\(\d+\)$/, "");

        let tempObject = {
            name: cleanName,
            order: order,
            video: link
        }

        returnObject.push(tempObject)
    })

    return callback(null, returnObject);
};

module.exports = {
    getGaleries,
    getVideos,
    getSponsors,
    uploadSponsorImage
}
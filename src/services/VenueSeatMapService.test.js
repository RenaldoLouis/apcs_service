const mockGet = jest.fn();
const mockSend = jest.fn();
jest.mock('../configs/firebase-init', () => ({
    db: { collection: jest.fn(() => ({ doc: jest.fn(() => ({ get: mockGet })) })) },
}));
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(() => ({ send: mockSend })),
    PutObjectCommand: jest.fn(input => ({ input })),
}));

const originalRegion = process.env.AWS_REGION;
const originalBucket = process.env.APCS_MEDIA_S3_BUCKET;
process.env.AWS_REGION = 'ap-southeast-1';
process.env.APCS_MEDIA_S3_BUCKET = 'apcs-media-test';

const { getVenueSeatMap, isFirebaseStorageUrl, uploadVenueImage } = require('./VenueSeatMapService');
const { uploadWebsiteImage } = require('./PublicMediaStorage');

afterAll(() => {
    if (originalRegion === undefined) delete process.env.AWS_REGION;
    else process.env.AWS_REGION = originalRegion;
    if (originalBucket === undefined) delete process.env.APCS_MEDIA_S3_BUCKET;
    else process.env.APCS_MEDIA_S3_BUCKET = originalBucket;
});

const storageUrl = 'https://firebasestorage.googleapis.com/v0/b/apcs-profile.appspot.com/o/venues%2FBehring.svg?alt=media&token=t';
const svgFile = { contentType: 'image/svg+xml', body: Buffer.from('<svg viewBox="0 0 1 1"></svg>') };
const eventWith = venues => ({ exists: true, data: () => ({ venues }) });

beforeEach(() => {
    mockGet.mockReset();
    mockSend.mockReset();
});

test('returns the SVG text of the venue image stored in the event', async () => {
    mockGet.mockResolvedValue(eventWith([{ id: 'V1', label: 'Behring Theatre', imageUrl: storageUrl }]));
    const fetchFile = jest.fn().mockResolvedValue(svgFile);
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' }, { fetchFile }))
        .resolves.toEqual({ venueId: 'V1', venueLabel: 'Behring Theatre', svg: '<svg viewBox="0 0 1 1"></svg>' });
    expect(fetchFile).toHaveBeenCalledWith(storageUrl);
});

test('rejects invalid ids before reading Firestore', async () => {
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'a/b' })).rejects.toMatchObject({ statusCode: 400 });
    expect(mockGet).not.toHaveBeenCalled();
});

test('reports a missing event or venue', async () => {
    mockGet.mockResolvedValueOnce({ exists: false });
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' })).rejects.toMatchObject({ statusCode: 404 });
    mockGet.mockResolvedValueOnce(eventWith([{ id: 'other' }]));
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' })).rejects.toMatchObject({ statusCode: 404 });
});

test.each([
    'https://example.com/map.svg',
    'https://apcs-media-test.s3.ap-southeast-1.amazonaws.com/apcs-media/website/00000000-0000-0000-0000-000000000000.svg',
    'https://apcs-media-test.s3.ap-southeast-1.amazonaws.com/apcs-media/venues/00000000-0000-0000-0000-000000000000.svg?redirect=true',
])('never fetches an image URL outside supported venue paths (%s)', async imageUrl => {
    mockGet.mockResolvedValue(eventWith([{ id: 'V1', imageUrl }]));
    const fetchFile = jest.fn();
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' }, { fetchFile }))
        .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('no uploaded seat map') });
    expect(fetchFile).not.toHaveBeenCalled();
    expect(isFirebaseStorageUrl('http://firebasestorage.googleapis.com/v0/b/x/o/y')).toBe(false);
    expect(isFirebaseStorageUrl('https://firebasestorage.googleapis.com.evil.com/v0/b/x/o/y')).toBe(false);
});

test('uploads an SVG to S3 and can export the saved venue URL', async () => {
    const { url } = await uploadVenueImage(svgFile.body, svgFile.contentType);
    const key = new URL(url).pathname.slice(1);
    expect(key).toMatch(/^apcs-media\/venues\/[\da-f-]+\.svg$/);
    expect(mockSend).toHaveBeenCalledWith({ input: expect.objectContaining({
        Bucket: 'apcs-media-test', Key: key, Body: svgFile.body,
        ContentType: 'image/svg+xml', ContentDisposition: 'attachment',
    }) });

    mockGet.mockResolvedValue(eventWith([{ id: 'V1', imageUrl: url }]));
    const fetchFile = jest.fn().mockResolvedValue(svgFile);
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' }, { fetchFile }))
        .resolves.toMatchObject({ svg: svgFile.body.toString() });
    expect(fetchFile).toHaveBeenCalledWith(url);
});

test('rejects mislabeled and oversized venue images before writing to S3', async () => {
    await expect(uploadVenueImage(Buffer.from('<html><svg></svg></html>'), 'image/svg+xml'))
        .rejects.toMatchObject({ statusCode: 400 });
    await expect(uploadVenueImage(Buffer.alloc(2 * 1024 * 1024 + 1), 'image/png'))
        .rejects.toMatchObject({ statusCode: 400 });
    expect(mockSend).not.toHaveBeenCalled();
});

test('writes general website images to their own S3 prefix', async () => {
    const buffer = Buffer.from('89504e470d0a1a0a', 'hex');
    const url = await uploadWebsiteImage({ buffer, type: 'image/png', extension: 'png' });
    expect(url).toMatch(/^https:\/\/apcs-media-test\.s3\.ap-southeast-1\.amazonaws\.com\/apcs-media\/website\/[\da-f-]+\.png$/);
    expect(mockSend).toHaveBeenCalledWith({ input: expect.objectContaining({
        Bucket: 'apcs-media-test', Key: new URL(url).pathname.slice(1), Body: buffer, ContentType: 'image/png',
    }) });
});

test('rejects a non-SVG venue image such as an old JPEG', async () => {
    mockGet.mockResolvedValue(eventWith([{ id: 'V1', imageUrl: storageUrl }]));
    const fetchFile = jest.fn().mockResolvedValue({ contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8]) });
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' }, { fetchFile }))
        .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('not an SVG') });
});

test('turns a download failure into a retryable gateway error', async () => {
    mockGet.mockResolvedValue(eventWith([{ id: 'V1', imageUrl: storageUrl }]));
    const fetchFile = jest.fn().mockRejectedValue(new Error('timeout'));
    await expect(getVenueSeatMap({ eventId: 'APCS2026', venueId: 'V1' }, { fetchFile }))
        .rejects.toMatchObject({ statusCode: 502 });
});

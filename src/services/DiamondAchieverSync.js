const { createHash } = require('node:crypto');
const { AppError } = require('../middlewares/ErrorHandlerMiddleware');
const { performerName } = require('./ScoringResultEmailContent');

function youtubeLink(value) {
    if (typeof value !== 'string' || value.length > 1200) return undefined;
    try {
        const url = new URL(value.trim());
        const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'];
        if (url.protocol === 'https:' && hosts.includes(url.hostname) && !url.username && !url.password) {
            return url.href;
        }
    } catch { /* An invalid submission link needs review in the draft. */ }
    return undefined;
}

const shortText = value => typeof value === 'string' ? value.trim().slice(0, 80) : '';

async function previewDiamondAchievers(db, eventId) {
    if (typeof eventId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(eventId)) {
        throw new AppError('Select a valid event.', 400);
    }
    const event = await db.collection('events').doc(eventId).get();
    if (!event.exists) throw new AppError('Event configuration was not found.', 404);

    const revision = Number(event.data().videoPenaltyConfig?.revision) || null;
    const snapshot = await db.collection('Registrants2025').where('eventId', '==', eventId)
        .where('finalAward', '==', 'Diamond').get();
    const profiles = [];
    let excludedRegistrations = 0;

    for (let offset = 0; offset < snapshot.docs.length; offset += 6) {
        const registrations = snapshot.docs.slice(offset, offset + 6);
        const batches = await Promise.all(registrations.map(async doc => {
            const row = doc.data();
            if (!Number.isFinite(row.averageScore) || (Number(row.videoPenaltyConfigRevision) || null) !== revision) return [];
            const result = await db.collection('JuryScores2025').where('registrantId', '==', doc.id).get();
            const scores = result.docs.map(score => score.data());
            if (!scores.length || scores.some(score => score.isFinalized !== true ||
                (score.eventId && score.eventId !== eventId) ||
                (score.competitionCategory && score.competitionCategory !== row.competitionCategory))) return [];

            const link = youtubeLink(row.youtubeLink);
            const performers = Array.isArray(row.performers) ? row.performers : [];
            return performers.flatMap((performer, index) => {
                const name = performerName(performer).slice(0, 2000);
                if (!name) return [];
                const city = shortText(performer.city);
                const country = shortText(performer.country);
                const syncKey = createHash('sha256').update(JSON.stringify([doc.id, index])).digest('hex');
                return [{
                    syncEvent: eventId, syncKey,
                    title: { en: name, id: name }, events: [eventId],
                    ...(city ? { city } : {}), ...(country ? { country } : {}), ...(link ? { link } : {}),
                }];
            });
        }));
        for (const batch of batches) {
            if (batch.length) profiles.push(...batch);
            else excludedRegistrations++;
        }
    }
    profiles.sort((a, b) => a.title.en.localeCompare(b.title.en) || a.syncKey.localeCompare(b.syncKey));
    return { profiles, excludedRegistrations };
}

module.exports = { previewDiamondAchievers };

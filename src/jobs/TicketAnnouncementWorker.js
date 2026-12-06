const { db } = require('../configs/firebase-init');
const { service, workerEnabled } = require('../services/TicketAnnouncementRuntime');
const { CAMPAIGN_COLLECTION } = require('../services/TicketAnnouncementService');
const { logger } = require('../utils/Logger');

function startTicketAnnouncementWorker() {
    if (!workerEnabled) return;
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            const { docs } = await db.collection(CAMPAIGN_COLLECTION)
                .where('kind', '==', 'ticket_announcement').where('active', '==', true).get();
            for (const { ref } of docs) {
                try {
                    for (let index = 0; index < 10; index += 1) {
                        if (!(await service.processOne(ref))) break;
                        await new Promise(resolve => setTimeout(resolve, 1100));
                    }
                } catch (error) {
                    logger.error(`[TICKET_ANNOUNCEMENT] Campaign ${ref.id} processing failed: ${error.message}`);
                }
            }
        } catch (error) {
            logger.error(`[TICKET_ANNOUNCEMENT] Background scan failed: ${error.message}`);
        } finally {
            running = false;
        }
    };
    const interval = setInterval(run, 5000);
    interval.unref?.();
    return () => clearInterval(interval);
}

module.exports = { startTicketAnnouncementWorker };

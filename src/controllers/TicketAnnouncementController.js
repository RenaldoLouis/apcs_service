const { service } = require('../services/TicketAnnouncementRuntime');

for (const operation of ['preview', 'test', 'queue', 'status']) {
    exports[operation] = async (req, res, next) => {
        try {
            const result = await service[operation](req.body || {}, req.ticketingAdmin);
            res.status(operation === 'queue' ? 202 : 200).json(result);
        } catch (error) {
            next(error);
        }
    };
}

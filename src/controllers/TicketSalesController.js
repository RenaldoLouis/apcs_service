const { db, admin } = require('../configs/firebase-init');
const { createTicketSalesAdmin } = require('../services/TicketSalesAdmin');

const service = createTicketSalesAdmin({ db, timestamp: () => admin.firestore.FieldValue.serverTimestamp() });

function handle(action) {
    return async (req, res, next) => {
        try {
            res.set('Cache-Control', 'no-store');
            res.json(await action(req));
        } catch (error) {
            next(error);
        }
    };
}

module.exports = {
    inspect: handle(req => service.inspect(req.query.eventId)),
    prepare: handle(req => service.prepare(req.params.eventId, req.body?.revision)),
    change: handle(req => service.change(req.body || {}, req.ticketingAdmin)),
};

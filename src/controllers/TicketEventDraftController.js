const { db, admin } = require('../configs/firebase-init');
const { createTicketEventDraftService } = require('../services/TicketEventDrafts');

const service = createTicketEventDraftService({ db, documentId: admin.firestore.FieldPath.documentId() });

function handle(operation, input, status = 200) {
    return async (req, res, next) => {
        try {
            res.set('Cache-Control', 'no-store');
            res.status(status).json(await service[operation](...input(req)));
        } catch (error) {
            next(error);
        }
    };
}

module.exports = {
    list: handle('list', req => [req.query.cursor]),
    get: handle('get', req => [req.params.eventId]),
    create: handle('create', req => [req.body || {}], 201),
    update: handle('update', req => [req.params.eventId, req.body || {}]),
};

const nodemailer = require('nodemailer');
const { db } = require('../configs/firebase-init');
const { smtpConfig } = require('../configs/emailConfig');
const { createTicketAnnouncementService } = require('./TicketAnnouncementService');

const workerEnabled = process.env.APCS_FIRESTORE_MODE !== 'emulator';
const transport = nodemailer.createTransport({
    ...smtpConfig, pool: false, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 45000,
});
const service = createTicketAnnouncementService({ db, workerEnabled, sendMail: options => transport.sendMail(options) });

module.exports = { service, workerEnabled };

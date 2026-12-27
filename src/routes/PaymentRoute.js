const express = require('express')
const router = express.Router();
const paymentController = require("../controllers/PaymentController");
const EmailController = require("../controllers/EmailController");
const FirebaseController = require("../controllers/FirebaseController");
const RegisterController = require("../controllers/RegisterController");
const JuryController = require("../controllers/JuryController");
const BookingController = require("../controllers/BookingController");
const TicketController = require('../controllers/TicketController')

const rateLimit = require('express-rate-limit')

const registerLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 5, message: { error: 'Too many registration attempts, please try again later.' } })
const initUploadLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 10, message: { error: 'Too many upload initiations, please try again later.' } })
const partUploadLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 300, message: { error: 'Too many chunk uploads, please try again later.' } })
const completeUploadLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 10, message: { error: 'Too many complete requests, please try again later.' } })
const signedUrlLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 30, message: { error: 'Too many signed URL requests, please try again later.' } });
const PublicTicketController = require("../controllers/PublicTicketController");
const SystemSettingsController = require("../controllers/SystemSettingsController");
const { paymentValidation } = require('../utils/ValidationUtil');
const { multipartUploadValidation, partUploadValidation, completeUploadValidation, abortUploadValidation } = require('../middlewares/ValidationMiddleware');
const { requireTicketingAdmin } = require('../middlewares/TicketingAdminMiddleware');
const GroupAnnouncementEmailController = require('../controllers/GroupAnnouncementEmailController');
for (const operation of ['preview', 'test', 'send', 'status', 'resend', 'sendToAddress']) {
    router.post(`/group-announcement-emails/${operation}`, requireTicketingAdmin, GroupAnnouncementEmailController[operation]);
}
const RegistrantAttendanceController = require('../controllers/RegistrantAttendanceController');
router.post('/registrant-attendance/preview', requireTicketingAdmin, RegistrantAttendanceController.preview);
router.post('/registrant-attendance/apply', requireTicketingAdmin, RegistrantAttendanceController.apply);
const TicketEventDraftController = require('../controllers/TicketEventDraftController');
router.get('/ticket-event-drafts', requireTicketingAdmin, TicketEventDraftController.list);
router.get('/ticket-event-drafts/:eventId', requireTicketingAdmin, TicketEventDraftController.get);
router.post('/ticket-event-drafts', requireTicketingAdmin, TicketEventDraftController.create);
router.put('/ticket-event-drafts/:eventId', requireTicketingAdmin, TicketEventDraftController.update);

const VenueController = require('../controllers/VenueController');
router.post('/venue-settings/image', requireTicketingAdmin,
    express.raw({ type: 'image/*', limit: VenueController.MAX_SEAT_MAP_BYTES }), VenueController.uploadImage);
router.post('/venue-settings/:eventId/:venueId/metadata', requireTicketingAdmin, VenueController.updateMetadata);
router.post('/venue-settings/:eventId/:venueId/layout', requireTicketingAdmin, VenueController.updateLayout);
router.get('/venue-settings/:eventId/:venueId/seat-map', requireTicketingAdmin, VenueController.getSeatMap);

router.post('/createPayment', paymentValidation, paymentController.createPayment)

router.post('/sendEmail', EmailController.sendEmail)
router.post('/sendEmailJuryReminderDummy', EmailController.sendEmailJuryReminderDummy)
router.post('/sendEmailFail', EmailController.sendEmailFail)
router.post('/sendEmailAnnouncement', EmailController.sendEmailAnnouncement)
router.post('/sendEmailAnnouncementJson', EmailController.sendEmailAnnouncementJson)
router.post('/sendEmailSessionWinner', EmailController.sendEmailSessionWinner)
router.post('/sendEmailPaymentRequest', EmailController.sendEmailPaymentRequest)
router.post('/sendEmailPaymentRequestPaynow', EmailController.sendEmailPaymentRequestPaynow)
router.post('/sendSeatBookingEmail', EmailController.sendSeatBookingEmail)
router.post('/sendGeneralSeatingEmail', EmailController.sendGeneralSeatingEmail);
router.post('/sendTeamEntryPassEmail', EmailController.sendTeamEntryPassEmail);
router.post('/sendSponsorEntryPassEmail', EmailController.sendSponsorEntryPassEmail);
router.post('/sendEmailNotifyApcs', EmailController.sendEmailNotifyApcs)
router.post('/sendEmailNotifyBulkUpdateRegistrant', EmailController.sendEmailNotifyBulkUpdateRegistrant)
router.post('/sendEmailStageReschedule', EmailController.sendEmailStageReschedule)
router.post('/sendEmailGalaConcertUpdate', EmailController.sendEmailGalaConcertUpdate)
router.post('/sendEmailGalaWinnerAnnouncement', EmailController.sendEmailGalaWinnerAnnouncement)
router.post('/sendEmailPerformanceInvitation', EmailController.sendEmailPerformanceInvitation)
router.post('/sendEmailSoundOfAsia2026Invite', EmailController.sendEmailSoundOfAsia2026Invite)
router.post('/sendEmailPaymentInfoOptions', EmailController.sendEmailPaymentInfoOptions)
router.post('/sendEmailGalaConcert2026ConfirmationFromCSV', EmailController.sendEmailGalaConcert2026ConfirmationFromCSV)

const PaperController = require("../controllers/PaperController");
router.post('/resendConfirmationEmail', PaperController.resendConfirmationEmail)


router.get('/getGaleries', FirebaseController.getGaleries)
router.get('/getVideos', FirebaseController.getVideos)
router.get('/getSponsors', FirebaseController.getSponsors)
router.post('/updatePrices', FirebaseController.updatePrices)
router.post('/migrateEventId', FirebaseController.migrateEventId)
router.post('/saveSessionAssignments', requireTicketingAdmin, FirebaseController.saveSessionAssignments)
router.get('/getSessionAssignments/:eventId', FirebaseController.getSessionAssignments)

router.post('/register', registerLimiter, RegisterController.postRegistrant)
router.post('/signed-url-images', signedUrlLimiter, RegisterController.getUploadUrl)
router.post('/initiateMultipartUpload', initUploadLimiter, multipartUploadValidation, RegisterController.initiateMultipartUpload);
router.post('/getPartUploadUrl', partUploadLimiter, partUploadValidation, RegisterController.getPartUploadUrl);
router.post('/completeMultipartUpload', completeUploadLimiter, completeUploadValidation, RegisterController.completeMultipartUpload);
router.post('/abortMultipartUpload', abortUploadValidation, RegisterController.abortMultipartUpload);
router.post('/download-files-aws', RegisterController.downloadFilesAws)
router.post('/download-all-files-aws', RegisterController.downloadAllFiles)
router.post('/getPublicVideoLinkAws', RegisterController.getPublicVideoLinkAws)

router.post('/createJury', JuryController.createJury)
router.put('/updateJury/:uid', JuryController.updateJury)
router.delete('/deleteJury/:uid', JuryController.deleteJury)
router.post('/sendEmailJuryAccountCreation', EmailController.sendEmailJuryAccountCreation)

router.get('/verifyTicker', TicketController.verifyTicket)
router.post('/saveSeatBookProfileInfo', TicketController.saveSeatBookProfileInfo)
// Verifies the token when the user first lands on the page
router.post('/verify-seat-token', TicketController.verifySeatSelectionToken);
// Saves the user's final seat selection
router.post('/confirm-seats', TicketController.confirmSeatSelection);

// --- Public Ticket Booking (self-service, Paper.id integrated) ---
router.get('/public-ticket/event-data',       PublicTicketController.getPublicTicketEventData);
router.get('/public-ticket/seats',            PublicTicketController.getPublicTicketSeats);
router.get('/public-ticket/eligible-winners', PublicTicketController.getEligibleWinners);
router.get('/public-ticket/booking-status/:bookingId', PublicTicketController.getBookingStatus);
router.post('/public-ticket/booking',         PublicTicketController.createPublicTicketBooking);
router.post('/public-ticket/webhook',         PublicTicketController.handlePublicTicketWebhook);
router.post('/public-ticket/resend-email',    PublicTicketController.resendPublicTicketEmail);
router.post('/public-ticket/admin/send-email-to-address', requireTicketingAdmin, PublicTicketController.sendPublicTicketEmailToAddress);
const TicketAnnouncementController = require('../controllers/TicketAnnouncementController');
for (const operation of ['preview', 'test', 'queue', 'status']) {
    router.post(`/public-ticket/admin/announcements/${operation}`, requireTicketingAdmin, TicketAnnouncementController[operation]);
}
router.post('/public-ticket/admin/update-buyer-contact', requireTicketingAdmin, PublicTicketController.updatePendingBuyerContact);
router.post('/public-ticket/admin/import-orchestra', requireTicketingAdmin,
    require('../controllers/OrchestraImportController').importPaidOrchestraBookings);
router.post('/public-ticket/admin/release-booking', requireTicketingAdmin, PublicTicketController.releasePublicTicketBooking);
router.post('/public-ticket/admin/mark-manual-paid', requireTicketingAdmin, PublicTicketController.markManualBookingPaid);
router.post('/public-ticket/admin/reconcile-expired-payment', requireTicketingAdmin, PublicTicketController.reconcileExpiredPayment);
router.post('/public-ticket/admin/resend-manual-instructions', requireTicketingAdmin, PublicTicketController.resendManualPaymentInstructions);
router.post('/public-ticket/admin/assign-seats', requireTicketingAdmin, PublicTicketController.assignPaidBookingSeats);
router.post('/public-ticket/admin/reassign-seats', requireTicketingAdmin, PublicTicketController.reassignPaidBookingSeats);
router.post('/public-ticket/admin/seat-change-options', requireTicketingAdmin, PublicTicketController.getSeatChangeOptions);
router.post('/public-ticket/admin/upgrade-seat', requireTicketingAdmin, PublicTicketController.upgradePaidBookingSeat);
router.post('/public-ticket/admin/resolve-seat-upgrade', requireTicketingAdmin, PublicTicketController.resolveSeatUpgradePayment);
router.post('/public-ticket/admin/seats/generate', requireTicketingAdmin, PublicTicketController.generateSeatLayout);
router.post('/public-ticket/admin/seats/block', requireTicketingAdmin, PublicTicketController.setSeatBlock);

const TicketRedemptionController = require('../controllers/TicketRedemptionController');
const { redemptionLimiter } = require('../middlewares/TicketRedemptionTraffic');
router.use('/public-ticket/admin/redemption', redemptionLimiter);
router.post('/public-ticket/admin/redemption/list', requireTicketingAdmin, TicketRedemptionController.list);
router.post('/public-ticket/admin/redemption/detail', requireTicketingAdmin, TicketRedemptionController.detail);
router.post('/public-ticket/admin/redemption/claim', requireTicketingAdmin, TicketRedemptionController.claim);
router.post('/public-ticket/admin/redemption/attendance/list', requireTicketingAdmin, TicketRedemptionController.listAttendance);
router.post('/public-ticket/admin/redemption/attendance/candidates', requireTicketingAdmin, TicketRedemptionController.attendanceCandidates);
router.post('/public-ticket/admin/redemption/attendance/mark-present', requireTicketingAdmin, TicketRedemptionController.markPresent);

const WebsiteContentController = require('../controllers/WebsiteContentController');
router.get('/website-content', WebsiteContentController.publicContent);
router.post('/website-content/admin/diamond-preview', requireTicketingAdmin, WebsiteContentController.diamondPreview);
router.get('/website-content/admin', requireTicketingAdmin, WebsiteContentController.adminContent);
router.post('/website-content/admin', requireTicketingAdmin, WebsiteContentController.update);
router.post('/website-content/admin/image', requireTicketingAdmin, WebsiteContentController.image);
router.post('/website-content/admin/gallery-cover-video', requireTicketingAdmin,
    express.raw({ type: 'video/mp4', limit: 25000000, inflate: false }), WebsiteContentController.coverVideo);
router.post('/website-content/admin/sponsor-image', requireTicketingAdmin, WebsiteContentController.sponsorImage);

const TicketSalesController = require('../controllers/TicketSalesController');
router.get('/ticket-sales', requireTicketingAdmin, TicketSalesController.inspect);
router.post('/ticket-sales', requireTicketingAdmin, TicketSalesController.change);
router.post('/ticket-sales/:eventId/prepare', requireTicketingAdmin, TicketSalesController.prepare);

// --- System Settings ---
router.get('/systemSettings/global', SystemSettingsController.getGlobalSettings);
router.post('/systemSettings/global', (req, res, next) => {
    const adminFields = [
        'currentEventId', 'isRegistrationEnabled', 'ticketEligibility',
        'registrationClosedHeading', 'registrationClosedMessage',
        'homePopupEnabled', 'homePopupHeading', 'homePopupMessage', 'homePopupButtonLabel', 'copyrightText',
    ];
    if (adminFields.some((field) => req.body?.[field] !== undefined)) {
        return requireTicketingAdmin(req, res, next);
    }
    return next();
}, SystemSettingsController.updateGlobalSettings);


const OrchestraAssignmentController = require('../controllers/OrchestraAssignmentController');
router.post('/public-ticket/admin/orchestra/list', requireTicketingAdmin, OrchestraAssignmentController.list);
router.post('/public-ticket/admin/orchestra/assign', requireTicketingAdmin, OrchestraAssignmentController.assign);
router.post('/public-ticket/admin/orchestra/notify', requireTicketingAdmin, OrchestraAssignmentController.notify);
router.post('/public-ticket/admin/orchestra/import-preview', requireTicketingAdmin, OrchestraAssignmentController.previewImport);
router.post('/public-ticket/admin/orchestra/import-apply', requireTicketingAdmin, OrchestraAssignmentController.applyImport);
router.post('/public-ticket/admin/orchestra/session', requireTicketingAdmin, OrchestraAssignmentController.saveSession);

router.post('/public-ticket/admin/orchestra/sessions', requireTicketingAdmin, OrchestraAssignmentController.sessions);
router.post('/public-ticket/admin/orchestra/session-tiers', requireTicketingAdmin, OrchestraAssignmentController.sessionTiers);

const CompetitionPlanningController = require('../controllers/CompetitionPlanningController');
router.post('/competition-planning/:eventId/groups', requireTicketingAdmin, CompetitionPlanningController.saveGroup);
router.post('/competition-planning/:eventId/draft', requireTicketingAdmin, CompetitionPlanningController.saveDraft);
router.post('/competition-planning/:eventId/reorder', requireTicketingAdmin, CompetitionPlanningController.reorderPublished);
router.post('/competition-planning/:eventId/display-time', requireTicketingAdmin, CompetitionPlanningController.saveDisplayTime);
router.delete('/competition-planning/:eventId/groups/:groupId', requireTicketingAdmin, CompetitionPlanningController.deleteGroup);
router.post('/competition-planning/:eventId/slots', requireTicketingAdmin, CompetitionPlanningController.saveSlot);
router.post('/competition-planning/:eventId/slots/:slotId/delete', requireTicketingAdmin, CompetitionPlanningController.deleteSlot);
router.get('/competition-planning/:eventId', requireTicketingAdmin, CompetitionPlanningController.getPlanningState);
router.post('/competition-planning/:eventId/preview', requireTicketingAdmin, CompetitionPlanningController.previewPublication);
router.post('/competition-planning/:eventId/publish', requireTicketingAdmin, CompetitionPlanningController.publish);
router.post('/competition-planning/:eventId/ready', requireTicketingAdmin, CompetitionPlanningController.markReady);

module.exports = router;

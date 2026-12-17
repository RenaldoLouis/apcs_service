const { escapeHtml: escapeTicketHtml, attendanceHtml, assignmentEmail } = require('./OrchestraEmailDetails');
const nodemailer = require("nodemailer");
const { logger } = require('../utils/Logger');
const jwt = require('jsonwebtoken');
const path = require('path');
const xlsx = require('xlsx');
const fs = require('fs');
const { smtpConfig } = require("../configs/emailConfig");
const { getTemplate } = require("./EmailTemplateService");
const SystemSettingsService = require("./SystemSettingsService");

// Create a nodemailer transporter with TLS enforced
const transporter = nodemailer.createTransport(smtpConfig);

// Verify SMTP connection once on startup
transporter.verify((error, success) => {
    if (error) {
        logger.error("SMTP Connection Error on startup:", error);
    } else {
        logger.info("SMTP Connection Successful on startup!");
    }
});

const ATTACHMENT_FILE_PATH = path.join(__dirname, 'attachments/APCS_WINNER_ANNOUNCEMENT_2026.pdf');
const ATTACHMENT_FILE_PATH_2025 = path.join(__dirname, 'attachments/APCS_WINNER_ANNOUNCEMENT.pdf');
const ATTACHMENT_FILENAME = 'APCS_WINNER_ANNOUNCEMENT.pdf';
const ATTACHMENT_SESSION_FILE_PATH = path.join(__dirname, 'attachments/RUNDOWN APCS THE SOUND OF ASIA 2025 (1&2 NOVEMBER 2025).pdf');
const ATTACHMENT_SESSION = 'RUNDOWN APCS THE SOUND OF ASIA 2025 (1&2 NOVEMBER 2025).pdf';
const EXCEL_TEAM_LIST = path.join(__dirname, 'attachments/emailTeam.csv');
const EXCEL_SPONSOR_LIST = path.join(__dirname, 'attachments/emailSponsor.csv');
const TNC_APCS_TICKETING = path.join(__dirname, 'attachments/TNCAPCSTICKETING.pdf');
const PERFORMANCE_INVITATION_PDF = path.join(__dirname, 'attachments/PERFORMANCE_INVITATION_2026.pdf');

const ANNOUNCEMENT_DUMMY_LIST = path.join(__dirname, 'attachments/2026_harp_list.csv');
const LIST_FAILED = path.join(__dirname, 'attachments/emailFailCert.csv');
const GALA_CONCERT_2026_CONFIRMATION_LIST = path.join(__dirname, 'attachments/DESIGN-WINNER ANNOUNCEMENT - RENALD-MASTER.csv');

// This is the path to the main folder you downloaded from Google Drive
const LOCAL_FILES_PATH = path.join(__dirname, 'student_files');

function getAttachmentsForStudent(studentName) {
    const trimmedStudentName = studentName.trim();
    const lowerCaseStudentName = trimmedStudentName.toLowerCase();

    // 1. Read all directory names from the local path
    const allFolderNames = fs.readdirSync(LOCAL_FILES_PATH, { withFileTypes: true })
        .filter(dirent => dirent.isDirectory())
        .map(dirent => dirent.name);

    // 2. Find the matching folder name, ignoring case
    const foundFolderName = allFolderNames.find(folderName =>
        folderName.toLowerCase() === lowerCaseStudentName
    );

    // 3. Check if a folder was actually found
    if (!foundFolderName) {
        throw new Error(`Folder not found for: ${trimmedStudentName}`);
    }

    // 4. Use the *original*, correctly-cased folder name (from the file system) to build the path
    const studentFolderPath = path.join(LOCAL_FILES_PATH, foundFolderName);

    // Read all files in the folder
    const files = fs.readdirSync(studentFolderPath);

    // Filter out system files like .DS_Store (common on Macs)
    const validFiles = files.filter(file => !file.startsWith('.'));

    // if (validFiles.length < 2) {
    //     throw new Error(`Expected 2 files in folder, but found ${validFiles.length} for ${trimmedStudentName}`);
    // }

    // Create the attachments array for Nodemailer
    return validFiles.slice(0, 2).map(fileName => {
        const extension = path.extname(fileName);
        return {
            filename: `${studentName}${extension}`,
            path: path.join(studentFolderPath, fileName) // Nodemailer can read the file directly from this path
        };
    });
}

const sendEmailFail = async () => {
    console.log("Starting sendEmailFail...");
    try {
        const workbook = xlsx.readFile(LIST_FAILED);
        const sheetName = workbook.SheetNames[0];
        const recipients = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (recipients.length === 0) {
            console.log("No recipients found in the file. Exiting.");
            return;
        }

        for (const recipient of recipients) {
            let recipientName = recipient.Name; // Use the exact header from your CSV
            const recipientEmail = recipient.Email;

            if (!recipientName || !recipientEmail) {
                continue;
            }

            try {
                console.log(`Processing ${recipientName} <${recipientEmail}>...`);

                // 1. Find the local files for this student
                const attachments = getAttachmentsForStudent(recipientName);
                console.log(`  Found ${attachments.length} files to attach.`);

                if (recipientName === "Gretchendell Agfinia Thendean young") {
                    recipientName = "Gretchendell Agfinia Thendean"
                }

                // B. Get HTML Template
                const { subject, html } = getTemplate('CERTIFICATE_FAIL', {
                    name: recipientName
                });

                // 2. Send the email with the attachments
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: recipientEmail,
                    subject: subject,
                    html: html,
                    attachments: attachments // Attach the array of files
                };

                await transporter.sendMail(mailOptions);
                console.log(`Email sent successfully to ${recipientEmail}.`);
                logger.info(`Successfully sent email to ${recipientEmail} for ${recipientName}`);

                // Add a short delay to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 500));

            } catch (error) {
                console.error(`Failed to process ${recipientName}:`, error.message);
            }
        }
        console.log("Campaign finished!");

    } catch (error) {
        logger.error(`Failed to send email to: ${error.message}`);
        console.error("An error occurred during the campaign:", error);
    }
}

async function sendEmailAnnouncement(req) {
    logger.info("sending email Announcement Winner/Fail...");

    const workbook = xlsx.readFile(ANNOUNCEMENT_DUMMY_LIST);
    const sheetName = workbook.SheetNames[0];
    const winners = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

    try {
        if (winners.length === 0) {
            logger.info("No winners found. Exiting.");
            return;
        }

        logger.info(`Found ${winners.length} winners to email.`);

        // Loop through each winner and send an email
        for (const winner of winners) {
            const winnerName = winner['Name'];
            const winnerEmail = winner['Email'];
            const winnerAwards = winner['AWARDS'];

            const data = {
                name: winnerName,
                email: winnerEmail,
                award: winnerAwards
            }

            console.log('data', data)

            if (data) {
                const winner = data.name;
                const to = data.email;
                const award = data.award;
                const isFail = award === "FAIL"

                let templateType;
                let templateData = { winner, award };
                let attachments = [];

                if (isFail) {
                    templateType = 'FAIL_ANNOUNCEMENT';
                } else {
                    templateType = 'WINNER_ANNOUNCEMENT_WITHOUT_VENUE';
                    // Only add attachment for winners
                    attachments.push({
                        filename: ATTACHMENT_FILENAME,
                        path: ATTACHMENT_FILE_PATH
                    });
                }

                // 1. Get HTML Content
                const { subject, html } = getTemplate(templateType, templateData);

                // 2. Construct Email
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html,
                    attachments: attachments
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550)); // 1-second delay
            }
        }
        console.log("Email announcement finished!");
        logger.info("Email announcement finished!");

    } catch (error) {
        logger.error(`Failed to send email to: ${error.message}`);
    }
}

async function sendEmailAnnouncementJson(registrants) {
    logger.info("sending email Announcement Winner/Fail from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No winners provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} winners to email.`);

        // Loop through each winner and send an email
        for (const data of registrants) {
            if (data && data.name && data.email && data.award) {
                const winnerName = data.name;
                const to = data.email;
                const award = data.award;
                const isFail = award === "FAIL"

                let templateType;
                let templateData = { winner: winnerName, award };
                let attachments = [];

                if (isFail) {
                    templateType = 'FAIL_ANNOUNCEMENT';
                } else {
                    templateType = 'WINNER_ANNOUNCEMENT_WITHOUT_VENUE';
                    // Only add attachment for winners
                    attachments.push({
                        filename: ATTACHMENT_FILENAME,
                        path: ATTACHMENT_FILE_PATH
                    });
                }

                // 1. Get HTML Content
                const { subject, html } = getTemplate(templateType, templateData);

                // 2. Construct Email
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html,
                    attachments: attachments
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550)); // 1-second delay
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        console.log("Email announcement finished!");
        logger.info("Email announcement finished!");

    } catch (error) {
        logger.error(`Failed to send email to: ${error.message}`);
    }
}

const sendEmailGalaConcertUpdateJson = async (registrants) => {
    logger.info("sending email Gala Concert Update 2026 from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No registrants provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} registrants to email.`);

        for (const data of registrants) {
            if (data && data.name && data.email) {
                const recipientName = data.name;
                const to = data.email;

                // 1. Get HTML Content
                const { subject, html } = getTemplate('GALA_CONCERT_UPDATE_2026', { name: recipientName });

                // 2. Construct Email
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent Gala Update email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550));
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        logger.info("Gala Concert Update email campaign finished!");
    } catch (error) {
        logger.error(`Failed to send Gala Update email: ${error.message}`);
    }
}

const sendEmailFunc = async (data) => {
    logger.info(`Processing email: ${data.email}`);
    const participant = data.name
    const to = data.email
    try {
        const globalSettings = await SystemSettingsService.getGlobalSettings();
        const mailOptions = {
            from: "hello@apcsmusic.com",
            to: to,
            subject: "APCS Registration Confirmation",
            html: `<!DOCTYPE html>
            <html xmlns:v="
            urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">

            <head>
                <title></title>
                <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0"><!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch><o:AllowPNG/></o:OfficeDocumentSettings></xml><![endif]--><!--[if !mso]><!-->
                <link href="https://fonts.googleapis.com/css?family=Open+Sans" rel="stylesheet" type="text/css"><!--<![endif]-->
                <style>
                    * {
                        box-sizing: border-box;
                    }

                    body {
                        margin: 0;
                        padding: 0;
                    }

                    a[x-apple-data-detectors] {
                        color: inherit !important;
                        text-decoration: inherit !important;
                    }

                    #MessageViewBody a {
                        color: inherit;
                        text-decoration: none;
                    }

                    p {
                        line-height: inherit
                    }

                    .desktop_hide,
                    .desktop_hide table {
                        mso-hide: all;
                        display: none;
                        max-height: 0px;
                        overflow: hidden;
                    }

                    .image_block img+div {
                        display: none;
                    }

                    sup,
                    sub {
                        font-size: 75%;
                        line-height: 0;
                    }

                    .menu_block.desktop_hide .menu-links span {
                        mso-hide: all;
                    }

                    @media (max-width:700px) {

                        .desktop_hide table.icons-inner,
                        .social_block.desktop_hide .social-table {
                            display: inline-block !important;
                        }

                        .icons-inner {
                            text-align: center;
                        }

                        .icons-inner td {
                            margin: 0 auto;
                        }

                        .mobile_hide {
                            display: none;
                        }

                        .row-content {
                            width: 100% !important;
                        }

                        .stack .column {
                            width: 100%;
                            display: block;
                        }

                        .stackFooter{
                            width: 50% !important;
                            display: table-cell !important
                        }

                        .mobile_hide {
                            min-height: 0;
                            max-height: 0;
                            max-width: 0;
                            overflow: hidden;
                            font-size: 0px;
                        }

                        .desktop_hide,
                        .desktop_hide table {
                            display: table !important;
                            max-height: none !important;
                        }

                        .reverse {
                            display: table;
                            width: 100%;
                        }

                        .reverse .column.first {
                            display: table-footer-group !important;
                        }

                        .reverse .column.last {
                            display: table-header-group !important;
                        }

                        .row-5 td.column.first .border {
                            padding: 0;
                            border-top: 0;
                            border-right: 0px;
                            border-bottom: 0;
                            border-left: 0;
                        }

                        .row-5 td.column.last .border {
                            padding: 25px 0 0;
                            border-top: 0;
                            border-right: 0px;
                            border-bottom: 0;
                            border-left: 0;
                        }
                    }
                </style><!--[if mso ]><style>sup, sub { font-size: 100% !important; } sup { mso-text-raise:10% } sub { mso-text-raise:-10% }</style> <![endif]-->
            </head>

            <body class="body" style="background-color: #fbfcfc; margin: 0; padding: 0; -webkit-text-size-adjust: none; text-size-adjust: none;">
                <table class="nl-container" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #fbfcfc;">
                    <tbody>
                        <tr>
                            <td>
                                <table class="row row-4" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td class="column column-1" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-top: 30px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="paragraph_block block-1" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#393d47;font-family:Georgia,Times,'Times New Roman',serif;font-size:24px;line-height:120%;text-align:left;mso-line-height-alt:28.799999999999997px;">
                                                                                <div style="max-width: 126.667px;"><img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; border-radius:16px; height: auto; border: 0; width: 100%;" width="126.667" alt="APCS Logo" title="APCS Logo" height="auto"></div>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="paragraph_block block-3" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-top:4px;">
                                                                            <div style="color:#393d47;font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:14px;line-height:1.6;text-align:left;">
                                                                                <p style="margin: 0 0 16px 0;"><em>Dear <strong>${participant}</strong>,</em></p>

                                                                                <p style="margin: 0 0 16px 0; text-align:justify;">
                                                                                    Welcome to the APCS Family! We are pleased to confirm your registration for <strong>The Sound of Asia</strong>. 
                                                                                    We look forward to seeing you on the APCS stage as we celebrate music, culture, and extraordinary talent from around the world.
                                                                                </p>

                                                                                <p style="margin: 0 0 16px 0; text-align-last:justify; text-align:justify;">
                                                                                    All winners will be notified via email, so please stay tuned. <strong>The Sapphire Winner</strong> will be announced live on stage during the APCS event, 
                                                                                    and we’re excited to celebrate every outstanding performance.
                                                                                </p>

                                                                                <p style="margin: 0 0 16px 0;">
                                                                                    Thank you for being a part of this incredible experience.<br><br>
                                                                                    We can’t wait to welcome you at the event!
                                                                                </p>

                                                                                <p style="margin: 0;">
                                                                                    Warm regards,<br>
                                                                                    <strong>The APCS Team</strong>
                                                                                </p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                                <table class="row row-9" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stackFooter" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: black; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td class="column column-1" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-bottom: 10px; padding-left: 10px; padding-right: 20px; padding-top: 10px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="image_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-right:30px;padding-top:10px;width:100%;">
                                                                            <div class="alignment" align="left" style="line-height:10px;text-align:left;">
                                                                                <div style="max-width: 126.667px;"><img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; border-radius:16px; height: auto; border: 0; width: 100%;" width="126.667" alt="APCS Logo" title="APCS Logo" height="auto"></div>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="social_block block-2" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-left:0px;">
                                                                            <div class="alignment" align="left">
                                                                                <table class="social-table" width="108px" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; display: inline-block;">
                                                                                    <tr>
                                                                                        <td style="padding:0px 4px 0px 0px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://www.youtube.com/@apcsmusic" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-youtubewhite.png" width="32" height="auto" alt="YouTube" title="youtube" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                        <td style="padding:0px 4px 0px 4px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://www.instagram.com/apcs.music" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-instagram.png" width="32" height="auto" alt="Instagram" title="instagram" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                        <td style="padding:0px 4px 0px 4px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://api.whatsapp.com/send/?phone=6282213002686" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-whatsapp.png" width="32" height="auto" alt="WhatsApp" title="whatsapp" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                    </tr>
                                                                                </table>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                            <td class="column column-2" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-bottom: 30px; padding-left: 10px; padding-right: 10px; padding-top: 20px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="paragraph_block block-1" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#ffffff;font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:14px;line-height:120%; mso-line-height-alt:16.8px;">
                                                                                <p style="margin: 0; word-break: break-word;"><span style="word-break: break-word;"><strong><span style="word-break: break-word;">Contact Us</span></strong></span></p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="paragraph_block block-2" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#393d47;font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:12px;line-height:120%;mso-line-height-alt:14.399999999999999px;">
                                                                                <p style="margin: 0; word-break: break-word;">
                                                                                    <a href="https://www.apcsmusic.com/" style="color: #ffffff; text-decoration: none;" target="_blank">
                                                                                        apcsmusic.com
                                                                                    </a>
                                                                                </p>                                                                                
                                                                                <p style="margin: 0; word-break: break-word;">
                                                                                    <a href="mailto:hello@apcsmusic.com" style="color: #ffffff; text-decoration: none;">
                                                                                        hello@apcsmusic.com
                                                                                    </a>
                                                                                </p>                                                                                
                                                                                <p style="margin: 0;margin-top:4px; word-break: break-word;"><span style="word-break: break-word; color: #ffffff;">(+62) 822-1300-2686</span></p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                                <table class="row row-9" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stackFooter" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: black; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td colspan="1" width="100%" align="left" style="padding: 0px 0px 10px 10px; text-align: left; color: #ffffff; font-family: Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif; font-size: 12px; line-height: 1.5;">
                                                                ${globalSettings?.copyrightText || "©️ 2026 APCS Music. All Rights Reserved."}
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>
                    </tbody>
                </table><!-- End -->
            </body>

            </html>`,
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent email to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send email to ${to}: ${error.message}`);
        throw error; // rethrow to allow Bull to handle retries
    }
}

const sendEmailWinnerSessionFunc = async (data) => {
    logger.info(`Processing email Winner: ${data.email}`);
    const winner = data.name;
    const to = data.email;

    let mailOptions;

    try {
        mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: to,
            subject: "APCS The Sound of Asia – Rundown (1–2 November 2025)",
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">
                    <style>
                        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; color:#000000; }
                        .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                        .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                        .header { line-height: 0; }
                        .content { padding: 30px; line-height: 1.6; }
                        .content p { margin: 0 0 16px 0; }
                        .content strong { color: #333333; }
                        .info-box { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin: 25px 0; }
                        .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                    </style>
                </head>
                <body>
                    <div class="email-wrapper">
                        <div class="email-container">
                            <div class="header">
                                <div style="width: 100%; background: black;">
                                    <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;" alt="APCS Logo" title="APCS Logo">
                                </div>
                            </div>
                            <div class="content">
                                <p>Dear <strong>${winner}</strong>,</p>
                                <p>
                                    Thank you for confirming your participation in the APCS Stage.
                                    Please find attached the Rundown for APCS The Sound of Asia (1–2 November 2025).                               
                                </p>
                                <p>
                                    We look forward to welcoming you and celebrating your achievements at the APCS Gala Concert 2025, which will be held at Jakarta Intercultural School.
                                </p>
                                <p>
                                    <strong>Best regards,</strong> <br><strong>APCS Team</strong> 
                                </p>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                            </div>
                        </div>
                    </div>
                </body>
                </html>`,
            attachments: [
                {
                    filename: ATTACHMENT_SESSION,
                    path: ATTACHMENT_SESSION_FILE_PATH
                }
            ]
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent email to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send email to ${to}: ${error.message}`);
        throw error;
    }
}

const sendEmailPaymentRequest = async (data) => {
    logger.info(`Sending payment request to: ${data.email}`);
    const registrantName = data.name;
    const to = data.email;
    const price = data.price ?? "Please Check PDF on website"
    const feeNote = data.feeNote || '';

    try {
        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: to,
            subject: `Payment Instructions – APCS Music Competition`, // Updated Subject
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">
                    <style>
                        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                        .email-wrapper { width: 100%; background-color: #f4f4f4; }
                        .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                        .header {color: #333333; text-align: center; }
                        .header h1 { margin: 0; font-size: 24px; }
                        .content { padding: 30px; line-height: 1.6; color: #555555; }
                        .content p { margin: 0 0 20px 0; }
                        .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; border-bottom: 1px solid #eeeeee; padding-bottom: 5px; }
                        .payment-details { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin-bottom: 25px; }
                        .payment-details div { margin-bottom: 10px; }
                        .payment-details strong { color: #333333; width: 180px; display: inline-block; }
                        .important-notes ul { padding-left: 20px; }
                        .important-notes li { margin-bottom: 10px; }
                        .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        .ps-note { font-size: 12px; color: #7f8c8d; }
                    </style>
                </head>
                <body>
                    <div class="email-wrapper">
                        <div class="email-container">
                              <div class="header">
                                <div style="color:#393d47;font-family:Georgia,Times,'Times New Roman',serif;font-size:24px;line-height:120%;text-align:left;mso-line-height-alt:28.799999999999997px;">

                                    <div style="width: 100%;background: black;">

                                        <img
                                            src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png"
                                            style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;"
                                            alt="APCS Logo"
                                            title="APCS Logo">

                                    </div>
                                </div>
                            </div>
                            <div class="content">
                                <p>Dear <strong>${registrantName}</strong>,</p>
                                <p>Thank you for registering for the APCS Music Competition.</p>
                                <p>To complete your registration, please proceed with the payment. The fee for your category is listed in the <strong>Registration Guide PDF</strong> available on our <a href="https://www.apcsmusic.com/register" target="_blank" style="color: #3498db;">website</a>.</p>
                                
                                <h3>Payment Details</h3>
                                <div class="payment-details">
                                    <div><strong>Bank Name:</strong> Bank Central Asia (BCA)</div>
                                    <div><strong>Account Number:</strong> 8200409915</div>
                                    <div><strong>Account Holder Name:</strong> Michaela Sutejo</div>
                                    <div><strong>SWIFT CODE:</strong> CENAIDJA</div>
                                    <div><strong>Branch Address:</strong> BCA KCU Pematang Siantar, Indonesia</div>
                                    <div><strong>Category:</strong> ${data.competitionCategory}</div>
                                    <div><strong>Amount:</strong> ${price}</div>
                                    <div><strong>Payment Reference:</strong> ${data.paymentReferenceOverride || `${registrantName} – ${data.instrumentCategory || data.competitionCategory}`}</div>
                                    <div style="color: #7f8c8d; font-size: 13px; font-style: italic; margin-top: 4px;">Example: Jason Smith – Violin</div>
                                </div>

                                <h3>Important Notes</h3>
                                <div class="important-notes">
                                    <ul>
                                        <li>Please double-check that the bank transfer details are entered correctly before making the payment.</li>
                                        <li>Kindly ensure that the payment amount is correct and that the transaction is completed successfully.</li>
                                        <li>For international transfers, ensure all associated bank fees are covered so we receive the full amount.</li>
                                        ${feeNote ? `<li style="color: #3498db; font-size: 13px; font-weight: bold; margin-top: 10px;">Registration Fee: ${price} (${feeNote})</li>` : ''}
                                    </ul>
                                </div>

                                <h3>What's Next?</h3>
                                <p>Once you've completed the transfer, kindly reply to this email with your payment proof (transfer receipt).</p>
                                <p>If you have any questions, feel free to contact us.</p>
                                <p>Best regards,<br>APCS Music Team</p>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                            </div>
                        </div>
                    </div>
                </body>
                </html>
                `
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent payment request to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send payment request to ${to}: ${error.message}`);
        throw error;
    }
}

const sendEmailPaymentRequestPaynow = async (data) => {
    logger.info(`Sending PayNow payment request to: ${data.email}`);
    const registrantName = data.name;
    const to = data.email;
    const price = data.price ?? "Please Check PDF on website";
    const feeNote = data.feeNote || '';

    try {
        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: to,
            subject: `Payment Instructions – APCS Music Competition`,
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">
                    <style>
                        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                        .email-wrapper { width: 100%; background-color: #f4f4f4; }
                        .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                        .header {color: #333333; text-align: center; }
                        .header h1 { margin: 0; font-size: 24px; }
                        .content { padding: 30px; line-height: 1.6; color: #555555; }
                        .content p { margin: 0 0 20px 0; }
                        .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; border-bottom: 1px solid #eeeeee; padding-bottom: 5px; }
                        .payment-details { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin-bottom: 25px; }
                        .payment-details div { margin-bottom: 10px; }
                        .payment-details strong { color: #333333; width: 180px; display: inline-block; }
                        .important-notes ul { padding-left: 20px; }
                        .important-notes li { margin-bottom: 10px; }
                        .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        .ps-note { font-size: 12px; color: #7f8c8d; }
                    </style>
                </head>
                <body>
                    <div class="email-wrapper">
                        <div class="email-container">
                              <div class="header">
                                <div style="color:#393d47;font-family:Georgia,Times,'Times New Roman',serif;font-size:24px;line-height:120%;text-align:left;mso-line-height-alt:28.799999999999997px;">

                                    <div style="width: 100%;background: black;">

                                        <img
                                            src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png"
                                            style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;"
                                            alt="APCS Logo"
                                            title="APCS Logo">

                                    </div>
                                </div>
                            </div>
                            <div class="content">
                                <p>Dear <strong>${registrantName}</strong>,</p>
                                <p>Thank you for registering for the APCS Music Competition.</p>
                                <p>To complete your registration, please proceed with the payment. The fee for your category is listed in the <strong>Registration Guide PDF</strong> available on our <a href="https://www.apcsmusic.com/register" target="_blank" style="color: #3498db;">website</a>.</p>
                                
                                <h3>Payment Details</h3>
                                <div class="payment-details">
                                    <div><strong>PayNow Account:</strong> +65 9127 0871</div>
                                    <div><strong>Name:</strong> Winarta Prawira</div>
                                    <div><strong>Category:</strong> ${data.competitionCategory}</div>
                                    <div><strong>Amount:</strong> ${price}</div>
                                    <div><strong>Payment Reference:</strong> ${data.paymentReferenceOverride || `${registrantName} – ${data.instrumentCategory || data.competitionCategory}`}</div>
                                    <div style="color: #7f8c8d; font-size: 13px; font-style: italic; margin-top: 4px;">Example: Jason Smith – Violin</div>
                                </div>

                                <h3>Important Notes</h3>
                                <div class="important-notes">
                                    <ul>
                                        <li>Please double-check that the PayNow details are entered correctly before making the payment.</li>
                                        <li>Kindly ensure that the payment amount is correct and that the transaction is completed successfully.</li>
                                        ${feeNote ? `<li style="color: #3498db; font-size: 13px; font-weight: bold; margin-top: 10px;">Registration Fee: ${price} (${feeNote})</li>` : ''}
                                    </ul>
                                </div>

                                <h3>What's Next?</h3>
                                <p>Once you've completed the transfer, kindly reply to this email with your payment proof (transfer receipt).</p>
                                <p>If you have any questions, feel free to contact us.</p>
                                <p>Best regards,<br>APCS Music Team</p>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                            </div>
                        </div>
                    </div>
                </body>
                </html>
                `
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent PayNow payment request to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send PayNow payment request to ${to}: ${error.message}`);
        throw error;
    }
}

const sendSeatBookingEmail = async (data) => {
    logger.info(`Sending seat booking email to: ${data.userEmail}`);
    const registrantName = data.userName;
    const to = data.userEmail;
    const isAddson = data.addOns.length > 0

    // First, calculate the total number of seats the user wants to manually select.
    const totalSeatSelection = data.tickets.reduce((total, ticket) => total + (ticket.seatQuantity || 0), 0);
    const totalTicket = data.tickets.reduce((total, ticket) => total + (ticket.quantity || 0), 0);

    const ticketSummary = data.tickets.map(ticket => `${ticket.quantity}x ${ticket.name} Ticket`).join(', ');
    const seatSelectionLink = `https://www.apcsmusic.com/select-seat?token=${data.seatSelectionToken}`;

    let mailOptions;


    const ticketAdsonSummary = data.tickets
        .filter(ticket => ticket.seatQuantity > 0)
        .map(ticket => `${ticket.seatQuantity}x Seat Selection for ${ticket.name}`)
        .join(', ');
    try {
        if (totalTicket <= 0 && isAddson) {
            mailOptions = {
                from: '"APCS Music" <hello@apcsmusic.com>',
                to: to,
                subject: `Your APCS Performance Details`,
                html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <style>
                            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                            .email-wrapper { width: 100%; background-color: #f4f4f4; }
                            .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                            .header {color: #333333; text-align: center; }
                            .content { padding: 30px; line-height: 1.6; color: #555555; }
                            .content p { margin: 0 0 20px 0; }
                            .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; border-bottom: 1px solid #eeeeee; padding-bottom: 5px; }
                            .booking-details { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin-bottom: 25px; }
                            .booking-details div { margin-bottom: 10px; }
                            .booking-details strong { color: #333333; width: 120px; display: inline-block; }
                            .cta-button { display: inline-block; background-color: #e5cc92; color: #2c3e50; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; }
                            .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        </style>
                    </head>
                    <body>
                        <div class="email-wrapper">
                            <div class="email-container">
                                <div class="header">
                                    <div style="width: 100%;background: black;">
                                        <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;" alt="APCS Logo" title="APCS Logo">
                                    </div>
                                </div>
                                <div class="content">
                                    <p>Dear <strong>${registrantName}</strong>,</p>
                                    <p>Thank you for your booking! We have successfully received your order details and are excited for you to join us at the event.</p>
                                    
                                    <h3>Your Performance Details</h3>
                                    <div class="booking-details">
                                        <div><strong>Venue:</strong> ${data.venue === "Venue1" ? "Jatayu" : "Melati"}</div>
                                        <div><strong>Date:</strong> ${data.date ? new Date(data.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'N/A'}</div>
                                        <div><strong>Session:</strong> ${data.session || 'N/A'}</div>
                                        ${isAddson ? (
                        `<div><strong>Documentation:</strong> Yes</div>`) : (
                        ``)
                    }
                                        ${ticketSummary ? `<div><strong>Tickets:</strong> ${ticketSummary}</div>` : ''}
                                       ${ticketAdsonSummary ? `<div><strong>Seating Tickets:</strong> ${ticketAdsonSummary}</div>` : ''}
                                    </div>

                                    <p>The documentation file will be sent to you via WhatsApp by the admin within 3 weeks after the event.</p>
                                    
                                    <p style="margin-top: 30px;">If you have any questions, please don't hesitate to contact us.</p>
                                    <p>Best regards,<br>The APCS Music Team</p>
                                </div>
                                <div class="footer">
                                    <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                </div>
                            </div>
                        </div>
                    </body>
                    </html>
                    `
            };

        } else if (totalSeatSelection > 0) {
            // --- CASE 1: User WANTS to select their seats ---
            // The email will contain the "Select Your Seat" button.

            mailOptions = {
                from: '"APCS Music" <hello@apcsmusic.com>',
                to: to,
                subject: `Your APCS Booking Confirmation & Seat Selection`,
                html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <style>
                            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                            .email-wrapper { width: 100%; background-color: #f4f4f4; }
                            .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                            .header {color: #333333; text-align: center; }
                            .content { padding: 30px; line-height: 1.6; color: #555555; }
                            .content p { margin: 0 0 20px 0; }
                            .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; border-bottom: 1px solid #eeeeee; padding-bottom: 5px; }
                            .booking-details { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin-bottom: 25px; }
                            .booking-details div { margin-bottom: 10px; }
                            .booking-details strong { color: #333333; width: 120px; display: inline-block; }
                            .cta-button { display: inline-block; background-color: #e5cc92; color: #2c3e50; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; }
                            .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        </style>
                    </head>
                    <body>
                        <div class="email-wrapper">
                            <div class="email-container">
                                <div class="header">
                                    <div style="width: 100%;background: black;">
                                        <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;" alt="APCS Logo" title="APCS Logo">
                                    </div>
                                </div>
                                <div class="content">
                                    <p>Dear <strong>${registrantName}</strong>,</p>
                                    <p>Thank you for your booking! We have successfully received your order details and are excited for you to join us at the event.</p>
                                    
                                    <h3>Your Booking Details</h3>
                                    <div class="booking-details">
                                        <div><strong>Venue:</strong> ${data.venue === "Venue1" ? "Jatayu" : "Melati"}</div>
                                        <div><strong>Date:</strong> ${data.date ? new Date(data.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'N/A'}</div>
                                        <div><strong>Session:</strong> ${data.session || 'N/A'}</div>
                                        ${isAddson ? (
                        `<div><strong>Documentation:</strong> Yes</div>`) : (
                        ``)
                    }
                                        ${ticketSummary ? `<div><strong>Tickets:</strong> ${ticketSummary}</div>` : ''}
                                       ${ticketAdsonSummary ? `<div><strong>Seating Tickets:</strong> ${ticketAdsonSummary}</div>` : ''}
                                    </div>

                                    <h3>Select Your Seats</h3>
                                    <p>As part of your order, you've chosen to select your specific seats. Please click the button below to open the seating map and make your selection. This will ensure you get the best spot available!</p>
                                    <p style="text-align:center; margin-top: 30px; margin-bottom: 30px;">
                                        <a href="${seatSelectionLink}" target="_blank" class="cta-button">
                                            Click Here to Select Your Seat
                                        </a>
                                    </p>
                                    <p style="font-size: 12px; text-align: center; color: #777;">Please note: This link is unique to you and will expire in 2 days.</p>
                                    
                                    <p style="margin-top: 30px;">If you have any questions, please don't hesitate to contact us.</p>
                                    <p>Best regards,<br>The APCS Music Team</p>
                                </div>
                                <div class="footer">
                                    <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                </div>
                            </div>
                        </div>
                    </body>
                    </html>
                    `
            };

        } else {
            // --- CASE 2: User does NOT want to select seats ---
            // A new version of the email is sent.

            mailOptions = {
                from: '"APCS Music" <hello@apcsmusic.com>',
                to: to,
                subject: `Your APCS Booking Confirmation & Seat Selection`,
                html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <style>
                            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                            .email-wrapper { width: 100%; background-color: #f4f4f4; }
                            .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                            .header {color: #333333; text-align: center; }
                            .content { padding: 30px; line-height: 1.6; color: #555555; }
                            .content p { margin: 0 0 20px 0; }
                            .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; border-bottom: 1px solid #eeeeee; padding-bottom: 5px; }
                            .booking-details { background-color: #f9f9f9; border: 1px solid #eeeeee; padding: 20px; border-radius: 5px; margin-bottom: 25px; }
                            .booking-details div { margin-bottom: 10px; }
                            .booking-details strong { color: #333333; width: 120px; display: inline-block; }
                            .cta-button { display: inline-block; background-color: #e5cc92; color: #2c3e50; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; }
                            .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        </style>
                    </head>
                    <body>
                        <div class="email-wrapper">
                            <div class="email-container">
                                <div class="header">
                                    <div style="width: 100%;background: black;">
                                        <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;" alt="APCS Logo" title="APCS Logo">
                                    </div>
                                </div>
                                <div class="content">
                                    <p>Dear <strong>${registrantName}</strong>,</p>
                                    <p>Thank you for your booking! We have successfully received your order details and are excited for you to join us at the event.</p>
                                    
                                    <h3>Your Booking Details</h3>
                                    <div class="booking-details">
                                        <div><strong>Venue:</strong> ${data.venue === "Venue1" ? "Jatayu" : "Melati"}</div>
                                        <div><strong>Date:</strong> ${data.date ? new Date(data.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'N/A'}</div>
                                        <div><strong>Session:</strong> ${data.session || 'N/A'}</div>
                                            ${isAddson ? (
                        `<div><strong>Documentation:</strong> Yes</div>`) : (
                        ``)
                    }
                                        ${ticketSummary ? `<div><strong>Tickets:</strong> ${ticketSummary}</div>` : ''}
                                        ${ticketAdsonSummary ? `<div><strong>Seating Tickets:</strong> ${ticketAdsonSummary}</div>` : ''}
                                    </div>

                                    <h3>Your Seat Assignment</h3>
                                    <p>Your seat(s) will be assigned to you automatically. You will receive a separate email for your seat number(s) on <strong>October 30, 2025</strong>.</p>
                                    
                                    <p style="margin-top: 30px;">If you have any questions, please don't hesitate to contact us.</p>
                                    <p>Best regards,<br>The APCS Music Team</p>
                                </div>
                                <div class="footer">
                                    <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                </div>
                            </div>
                        </div>
                    </body>
                    </html>
                    `
            };
        }

        // Send whichever email was prepared
        await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent booking email to ${to}`);

    } catch (error) {
        logger.error(`Failed to send booking email to ${to}: ${error.message}`);
        throw error;
    }
}

const sendEmailConfirmSeatSelection = async (bookingId, bookingData, selectedSeatLabels) => {
    logger.info(`Sending seat confirmation email to: ${bookingData.userEmail}`);

    try {
        const registrantName = bookingData.userName;
        const to = bookingData.userEmail;
        const seatSummary = selectedSeatLabels?.join(', ');
        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: to,
            subject: `Your E-Ticket for the APCS Event is Here!`,
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">
                    <style>
                        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                        .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                        .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                        .header { line-height: 0; }
                        .content { padding: 30px; line-height: 1.6; color: #555555; }
                        .content p { margin: 0 0 20px 0; }
                        .content h3 { color: #333333; margin-top: 30px; margin-bottom: 15px; }
                        .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        
                        /* --- UPDATED E-TICKET STYLES --- */
                        .e-ticket {
                            border: 2px dashed #EBBC64;
                            border-radius: 8px;
                            margin-top: 30px;
                            background-color: #1E1E1E; /* Dark background for the ticket */
                            color: #ffffff; /* White text for contrast */
                            padding: 20px;
                            text-align: left;
                        }
                        .e-ticket h2 {
                            text-align: center;
                            color: #EBBC64; /* Golden color for the title */
                            margin-top: 0;
                            margin-bottom: 20px;
                            font-size: 20px;
                            font-weight: bold;
                        }
                        .e-ticket .booking-details div {
                            margin-bottom: 12px;
                            font-size: 16px;
                            color: #ffffff !important;
                        }
                        .e-ticket .booking-details strong {
                            color: #aaa; /* Lighter gray for labels */
                            width: 120px;
                            display: inline-block;
                        }
                        .e-ticket .seats-confirmed strong {
                            color: #aaa; /* Keep labels consistent */
                        }
                        .e-ticket .seats-confirmed {
                            font-size: 18px;
                            font-weight: bold;
                            color: #ffffff;
                        }
                        .e-ticket a {
                            color: #EBBC64 !important;
                            text-decoration: underline !important;
                        }
                    </style>
                </head>
                <body>
                    <div class="email-wrapper">
                        <div class="email-container">
                            <div class="header">
                                <div style="width: 100%;background: black;">
                                    <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;" alt="APCS Logo">
                                </div>
                            </div>
                            <div class="content">
                                <p>Dear <strong>${registrantName}</strong>,</p>
                                <p>Your seat selection is confirmed! This email is your official E-Ticket. Please present it at the venue entrance for verification.</p>
                                
                                <div class="e-ticket">
                                    <h2>APCS ENTRY PASS PARTICIPANTS & AUDIENCE</h2>
                                    <div class="booking-details">
                                        <div><strong>Booking ID:</strong> ${bookingId}</div>
                                        <div><strong>Name:</strong> ${registrantName}</div>
                                        <hr style="border: 0; border-top: 1px solid #444; margin: 15px 0;">
                                        <div><strong>Venue:</strong> ${bookingData.venue === "Venue1" ? "Jatayu" : "Melati"}</div>
                                        <div><strong>Date:</strong> ${bookingData.date ? new Date(bookingData.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'N/A'}</div>
                                        <div><strong>Session:</strong> ${bookingData.session || 'N/A'}</div>
                                        <div class="seats-confirmed"><strong>Seats:</strong> ${seatSummary}</div>
                                    </div>
                                </div>
                                
                                <p style="margin-top: 30px;">We look forward to seeing you at the event!</p>
                                <p>Best regards,<br>The APCS Music Team</p>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                            </div>
                        </div>
                    </div>
                </body>
                </html>
            `
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent E-Ticket to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send E-Ticket to ${to}: ${error.message}`);
        throw error;
    }
}

const sendGeneralSeatingEmail = async (bookingData) => {
    logger.info(`Sending E-Ticket email to: ${bookingData.userEmail}`);
    const registrantName = bookingData.userName;
    const to = bookingData.userEmail;

    let subject = 'Your APCS Gala Concert E-Ticket & Seating Information';
    let seatingInfoText = '';

    // Check if specific seats have been assigned
    if (bookingData.selectedSeats && bookingData.selectedSeats.length > 0) {
        subject = '✅ Your APCS Gala Concert Seats are Confirmed!';
        seatingInfoText = bookingData.selectedSeats.map(seatId => {
            return seatId.split('_')[0].split('-').slice(1).join('-');
        }).join(', ');
    } else {
        seatingInfoText = 'General Seating';
    }

    try {
        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: to,
            subject: subject,
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">
                    <style>
                        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                        .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                        .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                        .header { line-height: 0; }
                        .content { padding: 30px; line-height: 1.6; color: #555555; }
                        .content p { margin: 0 0 16px 0; }
                        .content h3 { color: #333333; margin-top: 25px; margin-bottom: 15px; }
                        .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                        
                        /* --- UPDATED E-TICKET STYLES --- */
                        .e-ticket {
                            border: 2px dashed #EBBC64;
                            border-radius: 8px;
                            margin-top: 30px;
                            background-color: #1E1E1E; /* Dark background */
                            color: #ffffff;           /* White text */
                            padding: 20px;
                            text-align: left;
                        }
                        .e-ticket h2 {
                            text-align: center;
                            color: #EBBC64; /* Golden color for the title */
                            margin-top: 0;
                            margin-bottom: 20px;
                            font-size: 20px;
                            font-weight: bold;
                        }
                        .e-ticket .booking-details div {
                            margin-bottom: 12px;
                            font-size: 16px;
                            color: #ffffff !important;
                        }
                        .e-ticket .booking-details strong {
                            color: #aaa; /* Lighter gray for labels */
                            width: 120px;
                            display: inline-block;
                        }
                        .e-ticket .seats-info {
                            font-size: 18px;
                            font-weight: bold;
                            color: #ffffff; /* Make the seat info bright white */
                        }
                        .e-ticket .seats-info strong {
                            color: #aaa; /* Keep label color consistent */
                        }
                        .e-ticket a {
                            color: #EBBC64 !important;
                            text-decoration: underline !important;
                        }
                    </style>
                </head>
                <body>
                    <div class="email-wrapper">
                        <div class="email-container">
                            <div class="header">
                                <div style="width: 100%; background: black;">
                                    <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" alt="APCS Logo" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;">
                                </div>
                            </div>
                            <div class="content">
                                <p>Dear <strong>${registrantName}</strong>,</p>
                                <p>Your tickets for the APCS Gala Concert are confirmed! This email is your official E-Ticket. Please present it at the venue entrance for verification.</p>
                                
                                <div class="e-ticket">
                                    <h2>APCS ENTRY PASS PARTICIPANTS & AUDIENCE</h2>
                                    <div class="booking-details">
                                        <div><strong>Booking ID:</strong> ${bookingData.id}</div>
                                        <div><strong>Name:</strong> ${registrantName}</div>
                                        <hr style="border: 0; border-top: 1px solid #444; margin: 15px 0;">
                                        <div><strong>Venue:</strong> ${bookingData.venue === "Venue1" ? "Jatayu" : "Melati"}</div>
                                        <div><strong>Date:</strong> ${new Date(bookingData.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
                                        <div><strong>Session:</strong> ${bookingData.session}</div>
                                        <div class="seats-info"><strong>Seats:</strong> ${seatingInfoText}</div>
                                    </div>
                                </div>
                                
                                <p style="margin-top: 30px;">We look forward to seeing you at the event!</p>
                                <p>Best regards,<br>The APCS Music Team</p>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                            </div>
                        </div>
                    </div>
                </body>
                </html>
            `,
            attachments: [
                {
                    filename: 'TNC APCS TICKETING.pdf',
                    path: TNC_APCS_TICKETING
                },
            ]
        };

        await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent E-Ticket to ${to}`);
        return true;
    } catch (error) {
        logger.error(`Failed to send E-Ticket to ${to}: ${error.message}`);
        return false;
    }
}

const sendTeamEntryPassEmail = async () => {
    console.log("Starting send Team E-Pass...");
    try {
        const workbook = xlsx.readFile(EXCEL_TEAM_LIST);
        const sheetName = workbook.SheetNames[0];
        const recipients = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (recipients.length === 0) {
            console.log("No recipients found in the file. Exiting.");
            return;
        }

        for (const recipient of recipients) {
            let recipientName = recipient.Name; // Use the exact header from your CSV
            const recipientEmail = recipient.Email;

            if (!recipientName || !recipientEmail) {
                // console.warn(`Skipping row due to missing Name or Email:`, recipient);
                continue;
            }

            try {
                console.log(`Processing ${recipientName} <${recipientEmail}>...`);

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: recipientEmail,
                    subject: `Your APCS Gala Concert - Staff Entry Pass`,
                    html: `
                        <!DOCTYPE html>
                            <html>
                            <head>
                                <meta charset="utf-8">
                                <style>
                                    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                                    .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                                    .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                                    .header { line-height: 0; }
                                    .content { padding: 30px; line-height: 1.6; color: #555555; }
                                    .content p { margin: 0 0 16px 0; }
                                    .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }

                                    /* --- UPDATED E-TICKET STYLES (BRIGHT YELLOW) --- */
                                    .e-ticket {
                                        border: 2px solid #a88a4a; /* Darker gold/brown border */
                                        border-radius: 8px;
                                        margin-top: 30px;
                                        background-color: #EBBC64; /* Bright yellow/gold background */
                                        color: #1E1E1E;           /* Dark text */
                                        padding: 20px;
                                        text-align: left;
                                    }
                                    .e-ticket h2 {
                                        text-align: center;
                                        color: #1E1E1E; /* Dark title */
                                        margin-top: 0;
                                        margin-bottom: 20px;
                                        font-size: 20px;
                                        font-weight: bold;
                                    }
                                    .e-ticket .booking-details div {
                                        margin-bottom: 12px;
                                        font-size: 16px;
                                        color: #1E1E1E !important; /* Force all text to be dark */
                                    }
                                    .e-ticket .booking-details strong {
                                        color: #59442a; /* Darker brown/gold for labels */
                                        width: 120px;
                                        display: inline-block;
                                    }
                                    .e-ticket a {
                                        color: #0000FF !important; /* Standard blue for links, high contrast */
                                        text-decoration: underline !important;
                                    }
                                </style>
                            </head>
                            <body>
                                <div class="email-wrapper">
                                    <div class="email-container">
                                        <div class="header">
                                            <div style="width: 100%; background: black;">
                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" alt="APCS Logo" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;">
                                            </div>
                                        </div>
                                        <div class="content">
                                            <p>Dear <strong>${recipientName}</strong>,</p>
                                            <p>Thank you for being a core part of the APCS Gala Concert. This email is your official Staff Entry Pass. Please present it to security at the venue entrance.</p>
                                            
                                            <div class="e-ticket">
                                                <h2>APCS STAFF & TEAM PASS</h2>
                                                <div class="booking-details">
                                                    <div><strong>Name:</strong> ${recipientName}</div>
                                                    <div><strong>Access:</strong> All Access</div>
                                                    <hr style="border: 0; border-top: 1px solid #a88a4a; margin: 15px 0;">
                                                    <div><strong>Venue:</strong> All Venues (Jatayu & Melati)</div>
                                                    <div><strong>Date:</strong> 01-02 November 2025</div>
                                                    <div><strong>Session:</strong> All Sessions</div>
                                                </div>
                                            </div>
                                            
                                            <p style="margin-top: 30px;">We're excited to make this event a huge success with you!</p>
                                            <p>Best regards,<br>The APCS Music Team</p>
                                        </div>
                                        <div class="footer">
                                            <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                        </div>
                                    </div>
                                </div>
                            </body>
                        </html>
                        `
                };

                await transporter.sendMail(mailOptions);
                console.log(`  ✅ Email sent successfully to ${recipientEmail}.`);

                // Add a short delay to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 500));

            } catch (error) {
                console.error(`  ❌ Failed to process ${recipientName}:`, error.message);
            }
        }
        console.log("🎉 Team Email finished!");

    } catch (error) {
        console.error("An error occurred during the Team Email:", error);
    }
}

const sendSponsorEntryPassEmail = async () => {
    // TODO: this was used for sponosr and guest pass CHANGE THE SUBJECT
    console.log("Starting send Sponsor E-Pass...");
    try {
        const workbook = xlsx.readFile(EXCEL_SPONSOR_LIST);
        const sheetName = workbook.SheetNames[0];
        const recipients = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (recipients.length === 0) {
            console.log("No recipients found in the file. Exiting.");
            return;
        }

        for (const recipient of recipients) {
            let recipientName = recipient.Name; // Use the exact header from your CSV
            const recipientEmail = recipient.Email;

            if (!recipientName || !recipientEmail) {
                // console.warn(`Skipping row due to missing Name or Email:`, recipient);
                continue;
            }

            try {
                console.log(`Processing ${recipientName} <${recipientEmail}>...`);

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: recipientEmail,
                    subject: `Your APCS Gala Concert - Sponsor Entry Pass`,
                    html: `
                    <!DOCTYPE html>
                        <html>
                        <head>
                            <meta charset="utf-8">
                            <style>
                                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                                .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                                .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                                .header { line-height: 0; }
                                .content { padding: 30px; line-height: 1.6; color: #555555; }
                                .content p { margin: 0 0 16px 0; }
                                .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                                
                                /* --- UPDATED E-TICKET STYLES (YELLOWISH) --- */
                                .e-ticket {
                                    border: 2px dashed #EBBC64; /* Golden dashed border */
                                    border-radius: 8px;
                                    margin-top: 30px;
                                    background-color: #455c88;
                                    color: #ffffff;           /* White text */
                                    padding: 20px;
                                    text-align: left;
                                }
                                .e-ticket h2 {
                                    text-align: center;
                                    color: #EBBC64; /* Golden title */
                                    margin-top: 0;
                                    margin-bottom: 20px;
                                    font-size: 20px;
                                    font-weight: bold;
                                }
                                .e-ticket .booking-details div {
                                    margin-bottom: 12px;
                                    font-size: 16px;
                                    color: #ffffff !important;
                                }
                                .e-ticket .booking-details strong {
                                    color: #EBBC64; /* New: Light beige/tan for labels */
                                    width: 120px;
                                    display: inline-block;
                                }
                                .e-ticket a {
                                    color: #EBBC64 !important; /* Golden for links */
                                    text-decoration: underline !important;
                                }
                            </style>
                        </head>
                            <body>
                                <div class="email-wrapper">
                                    <div class="email-container">
                                        <div class="header">
                                            <div style="width: 100%; background: black;">
                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" alt="APCS Logo" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;">
                                            </div>
                                        </div>
                                        <div class="content">
                                            <p>Dear <strong>${recipientName}</strong>,</p>
                                            <p>Thank you for partnering with us for the APCS Gala Concert. This email is your official pass for venue entry and setup.</p>
                                            
                                            <div class="e-ticket">
                                                <h2>APCS TENANT & SPONSOR PASS</h2>
                                                <div class="booking-details">
                                                    <div><strong>Name:</strong>${recipientName}</div>
                                                    <div><strong>Access:</strong>TENANT & SPONSOR PASS</div>
                                                    <hr style="border: 0; border-top: 1px solid #7A5B49; margin: 15px 0;">
                                                    <div><strong>Venue:</strong> All Venues (Jatayu & Melati)</div>
                                                    <div><strong>Date:</strong> 01-02 November 2025</div>
                                                </div>
                                            </div>

                                            <div class="instructions">
                                                <h3>Important Information</h3>
                                                <ul>
                                                    <li>Please show this pass to security upon entry.</li>
                                                    <li>Loading-in times are: <Strong>Oct 31 (19:00 - 21:00)</Strong> or <Strong> Nov 1 (starting at 07:00)</Strong>.</li>
                                                    <li>All guest performers must enter via the <strong>JIS SIMATUPANG GATE</strong>.</li>
                                                    <li><a href="https://share.google/ZEvJc04a2iBOPtxZD" target="_blank">Click here for the gate location on Google Maps</a>.</li>
                                                </ul>
                                            </div>
                                            
                                            <p style="margin-top: 30px;">We look forward to a successful event with you!</p>
                                            <p>Best regards,<br>The APCS Music Team</p>
                                        </div>
                                        <div class="footer">
                                            <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                        </div>
                                    </div>
                                </div>
                            </body>
                    </html>
                    `
                };

                await transporter.sendMail(mailOptions);
                console.log(`  ✅ Email sent successfully to ${recipientEmail}.`);

                // Add a short delay to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 500));

            } catch (error) {
                console.error(`  ❌ Failed to process ${recipientName}:`, error.message);
            }
        }
        console.log("🎉 Team Email finished!");

    } catch (error) {
        console.error("An error occurred during the Team Email:", error);
    }
}

const sendGuestStarEntryPassEmail = async () => {
    // TODO: this was used for sponosr and guest pass CHANGE THE SUBJECT
    console.log("Starting send Sponsor E-Pass...");
    try {
        const workbook = xlsx.readFile(EXCEL_SPONSOR_LIST);
        const sheetName = workbook.SheetNames[0];
        const recipients = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (recipients.length === 0) {
            console.log("No recipients found in the file. Exiting.");
            return;
        }

        for (const recipient of recipients) {
            let recipientName = recipient.Name; // Use the exact header from your CSV
            const recipientEmail = recipient.Email;

            if (!recipientName || !recipientEmail) {
                // console.warn(`Skipping row due to missing Name or Email:`, recipient);
                continue;
            }

            try {
                console.log(`Processing ${recipientName} <${recipientEmail}>...`);

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: recipientEmail,
                    subject: `Your APCS Gala Concert - Guest Performer Entry Pass`,
                    html: `
                    <!DOCTYPE html>
                        <html>
                        <head>
                            <meta charset="utf-8">
                            <style>
                                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; }
                                .email-wrapper { width: 100%; background-color: #f4f4f4; padding: 20px 0; }
                                .email-container { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
                                .header { line-height: 0; }
                                .content { padding: 30px; line-height: 1.6; color: #555555; }
                                .content p { margin: 0 0 16px 0; }
                                .footer { text-align: center; font-size: 12px; color: #7f8c8d; padding: 20px; }
                                
                                /* --- UPDATED E-TICKET STYLES (YELLOWISH) --- */
                                .e-ticket {
                                    border: 2px dashed #EBBC64; /* Golden dashed border */
                                    border-radius: 8px;
                                    margin-top: 30px;
                                    background-color: #455c88;
                                    color: #ffffff;           /* White text */
                                    padding: 20px;
                                    text-align: left;
                                }
                                .e-ticket h2 {
                                    text-align: center;
                                    color: #EBBC64; /* Golden title */
                                    margin-top: 0;
                                    margin-bottom: 20px;
                                    font-size: 20px;
                                    font-weight: bold;
                                }
                                .e-ticket .booking-details div {
                                    margin-bottom: 12px;
                                    font-size: 16px;
                                    color: #ffffff !important;
                                }
                                .e-ticket .booking-details strong {
                                    color: #EBBC64; /* New: Light beige/tan for labels */
                                    width: 120px;
                                    display: inline-block;
                                }
                                .e-ticket a {
                                    color: #EBBC64 !important; /* Golden for links */
                                    text-decoration: underline !important;
                                }
                            </style>
                        </head>
                            <body>
                                <div class="email-wrapper">
                                    <div class="email-container">
                                        <div class="header">
                                            <div style="width: 100%; background: black;">
                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" alt="APCS Logo" style="display: block; height: auto; border: 0; width: 50%; max-width: 400px; margin: 0 auto;">
                                            </div>
                                        </div>
                                        <div class="content">
                                            <p>Dear <strong>${recipientName}</strong>,</p>
                                            <p>Thank you for being part of the APCS Gala Concert! This email is your official pass for venue entry.</p>
                                            
                                            <div class="e-ticket">
                                                <h2>APCS GUEST PERFORMER</h2>
                                                <div class="booking-details">
                                                    <div><strong>Name:</strong>${recipientName}</div>
                                                    <div><strong>Access:</strong>Guest Performer</div>
                                                    <hr style="border: 0; border-top: 1px solid #7A5B49; margin: 15px 0;">
                                                    <div><strong>Venue:</strong> All Venues (Jatayu & Melati)</div>
                                                    <div><strong>Date:</strong> 01-02 November 2025</div>
                                                </div>
                                            </div>

                                            <div class="instructions">
                                                <h3>Important Information</h3>
                                                <ul>
                                                    <li>Please show this pass to security upon entry.</li>
                                                    <li>All guest performers must enter via the <strong>JIS SIMATUPANG GATE</strong>.</li>
                                                    <li><a href="https://share.google/ZEvJc04a2iBOPtxZD" target="_blank">Click here for the gate location on Google Maps</a>.</li>
                                                </ul>
                                            </div>
                                            
                                            <p style="margin-top: 30px;">We look forward to a successful event with you!</p>
                                            <p>Best regards,<br>The APCS Music Team</p>
                                        </div>
                                        <div class="footer">
                                            <p>&copy; ${new Date().getFullYear()} APCS Music</p>
                                        </div>
                                    </div>
                                </div>
                            </body>
                    </html>
                    `
                };

                await transporter.sendMail(mailOptions);
                console.log(`  ✅ Email sent successfully to ${recipientEmail}.`);

                // Add a short delay to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 500));

            } catch (error) {
                console.error(`  ❌ Failed to process ${recipientName}:`, error.message);
            }
        }
        console.log("🎉 Team Email finished!");

    } catch (error) {
        console.error("An error occurred during the Team Email:", error);
    }
}

const sendEmailNotifyApcs = async (data) => {
    logger.info(`Sending internal notification for: ${data.name}`);

    try {
        const mailOptions = {
            from: '"APCS Registration System" <hello@apcsmusic.com>', // Sender name is helpful
            to: "hello@apcsmusic.com", // Sending to your own company
            subject: `New Registration: ${data.name} - ${data.competitionCategory}`,
            html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <style>
                            /* Basic styles for email clients */
                            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
                            .container { width: 100%; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f9f9f9; border-radius: 8px; }
                            .header { background-color: #2c3e50; color: #ffffff; padding: 20px; text-align: center; border-radius: 8px 8px 0 0; }
                            .content { padding: 30px; background-color: #ffffff; }
                            .info-item { margin-bottom: 15px; font-size: 16px; }
                            .info-item strong { color: #34495e; }
                            .footer { text-align: center; font-size: 12px; color: #7f8c8d; margin-top: 20px;}
                        </style>
                    </head>
                    <body>
                        <div class="container">
                            <div class="header">
                                <h1>New Event Registration</h1>
                            </div>
                            <div class="content">
                                <p style="font-size: 18px;">A new participant has registered for an APCS 2026 event.</p>
                                <hr>
                                <div class="info-item">
                                    <strong>Participant Name:</strong> ${data.name}
                                </div>
                                <div class="info-item">
                                    <strong>Email:</strong> <a href="mailto:${data.email}" style="color: #3498db;">${data.email}</a>
                                </div>
                                <div class="info-item">
                                    <strong>Competition Category:</strong> ${data.competitionCategory || 'N/A'}
                                </div>
                                <div class="info-item">
                                    <strong>Instrument:</strong> ${data.instrumentCategory || 'N/A'}
                                </div>
                                <div class="info-item">
                                    <strong>Registration Time:</strong> ${new Date().toUTCString()}
                                </div>
                            </div>
                            <div class="footer">
                                <p>&copy; ${new Date().getFullYear()} APCS Music. This is an automated notification.</p>
                            </div>
                        </div>
                    </body>
                    </html>
                    `
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent internal notification for ${data.name}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send internal notification: ${error.message}`);
        throw error;
    }
};

const sendEmailJuryAccountCreationFunc = async (data) => {
    logger.info(`Sending Jury Account Creation email to: ${data.email}`);

    try {
        // 1. Get HTML Template
        const { subject, html } = getTemplate('JURY_ACCOUNT_CREATION', {
            name: data.name,
            email: data.email,
            password: data.password,
            competitionCategory: data.competitionCategory
        });

        // 2. Construct Email
        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: data.email,
            subject: subject,
            html: html
        };

        // 3. Send
        const result = await transporter.sendMail(mailOptions);
        logger.info(`✅ Jury account email sent successfully to ${data.email}`);
        return result;

    } catch (error) {
        logger.error(`❌ Failed to send jury email to ${data.email}: ${error.message}`);
        throw error;
    }
};

const sendEmailNotifyBulkUpdateRegistrant = async (data) => {
    const globalSettings = await SystemSettingsService.getGlobalSettings();
    // --- NEW LOGIC TO HANDLE SINGLE OR MULTIPLE NAMES ---
    let greetingName = 'Participant';
    const teacherName = data.teacherName;
    const to = data.email

    console.log("data.names", data.names)

    // if (data.names && data.names.length > 1) {
    // If there are multiple names, create a list
    greetingName = 'Teacher/Parent'; // Or a more generic greeting
    const participantListHtml = `
        <p style="margin: 0 0 16px 0; text-align:justify;">
            Welcome to the APCS Family! We are pleased to confirm your registration for The Sound of Asia. We look forward to seeing you on the APCS stage as we celebrate music, culture, and extraordinary talent from around the world.
        </p>
        <p style="margin: 0 0 16px 0; text-align:justify;">
            <strong>Registered Students</strong>:
        </p>
        <ul style="padding-left: 20px;">
            ${data.names.map(name => `<li>${name}</li>`).join('')}
        </ul>
    `;
    // } else {
    //     // If there is only one name, use it directly
    //     greetingName = data.names[0] || 'Participant';
    //     participantListHtml = `
    //         <p style="margin: 0 0 16px 0; text-align:justify;">
    //             Welcome to the APCS Family! We are pleased to confirm your registration for <strong>The Sound of Asia</strong>. 
    //         </p>
    //     `;
    // }
    // --- END OF NEW LOGIC ---

    try {
        const mailOptions = {
            from: "hello@apcsmusic.com",
            to: to,
            subject: "APCS Registration Confirmation",
            html: `<!DOCTYPE html>
            <html xmlns:v="
            urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">

            <head>
                <title></title>
                <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0"><!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch><o:AllowPNG/></o:OfficeDocumentSettings></xml><![endif]--><!--[if !mso]><!-->
                <link href="https://fonts.googleapis.com/css?family=Open+Sans" rel="stylesheet" type="text/css"><!--<![endif]-->
                <style>
                    * {
                        box-sizing: border-box;
                    }

                    body {
                        margin: 0;
                        padding: 0;
                    }

                    a[x-apple-data-detectors] {
                        color: inherit !important;
                        text-decoration: inherit !important;
                    }

                    #MessageViewBody a {
                        color: inherit;
                        text-decoration: none;
                    }

                    p {
                        line-height: inherit
                    }

                    .desktop_hide,
                    .desktop_hide table {
                        mso-hide: all;
                        display: none;
                        max-height: 0px;
                        overflow: hidden;
                    }

                    .image_block img+div {
                        display: none;
                    }

                    sup,
                    sub {
                        font-size: 75%;
                        line-height: 0;
                    }

                    .menu_block.desktop_hide .menu-links span {
                        mso-hide: all;
                    }

                    @media (max-width:700px) {

                        .desktop_hide table.icons-inner,
                        .social_block.desktop_hide .social-table {
                            display: inline-block !important;
                        }

                        .icons-inner {
                            text-align: center;
                        }

                        .icons-inner td {
                            margin: 0 auto;
                        }

                        .mobile_hide {
                            display: none;
                        }

                        .row-content {
                            width: 100% !important;
                        }

                        .stack .column {
                            width: 100%;
                            display: block;
                        }

                        .stackFooter{
                            width: 50% !important;
                            display: table-cell !important
                        }

                        .mobile_hide {
                            min-height: 0;
                            max-height: 0;
                            max-width: 0;
                            overflow: hidden;
                            font-size: 0px;
                        }

                        .desktop_hide,
                        .desktop_hide table {
                            display: table !important;
                            max-height: none !important;
                        }

                        .reverse {
                            display: table;
                            width: 100%;
                        }

                        .reverse .column.first {
                            display: table-footer-group !important;
                        }

                        .reverse .column.last {
                            display: table-header-group !important;
                        }

                        .row-5 td.column.first .border {
                            padding: 0;
                            border-top: 0;
                            border-right: 0px;
                            border-bottom: 0;
                            border-left: 0;
                        }

                        .row-5 td.column.last .border {
                            padding: 25px 0 0;
                            border-top: 0;
                            border-right: 0px;
                            border-bottom: 0;
                            border-left: 0;
                        }
                    }
                </style><!--[if mso ]><style>sup, sub { font-size: 100% !important; } sup { mso-text-raise:10% } sub { mso-text-raise:-10% }</style> <![endif]-->
            </head>

            <body class="body" style="background-color: #fbfcfc; margin: 0; padding: 0; -webkit-text-size-adjust: none; text-size-adjust: none;">
                <table class="nl-container" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #fbfcfc;">
                    <tbody>
                        <tr>
                            <td>
                                <table class="row row-4" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td class="column column-1" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-top: 30px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="paragraph_block block-1" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#393d47;font-family:Georgia,Times,'Times New Roman',serif;font-size:24px;line-height:120%;text-align:left;mso-line-height-alt:28.799999999999997px;">
                                                                                <div style="max-width: 126.667px;"><img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; border-radius:16px; height: auto; border: 0; width: 100%;" width="126.667" alt="APCS Logo" title="APCS Logo" height="auto"></div>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="paragraph_block block-3" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-top:4px;">
                                                                            <div style="font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:14px;line-height:1.6;text-align:left;">
                                                                                <p style="margin: 0 0 16px 0;"><em>Dear <strong>${teacherName}</strong>,</em></p>

                                                                                ${participantListHtml}

                                                                                <p style="margin: 0 0 16px 0; text-align-last:justify; text-align:justify;">
                                                                                    (Kindly review the list and let us know if any names or spellings need updating.)<br><br>
                                                                                    All winners will be notified via email, so please stay tuned. <strong>The Sapphire Winner</strong> will be announced live on stage during the APCS event, and we’re excited to celebrate every outstanding performance.
                                                                                </p>  

                                                                                <p style="margin: 0 0 16px 0;">
                                                                                    Thank you for being a part of this incredible experience.
                                                                                </p>  

                                                                                <p style="margin: 0 0 16px 0;">
                                                                                    We can’t wait to welcome you at the event!
                                                                                </p>  
                                                                                <p style="margin: 0;">Warm regards,<br><strong>The APCS Team</strong></p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                                <table class="row row-9" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stackFooter" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: black; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td class="column column-1" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-bottom: 10px; padding-left: 10px; padding-right: 20px; padding-top: 10px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="image_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-right:30px;padding-top:10px;width:100%;">
                                                                            <div class="alignment" align="left" style="line-height:10px;text-align:left;">
                                                                                <div style="max-width: 126.667px;"><img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/apcs_logo_white_background_black.png" style="display: block; border-radius:16px; height: auto; border: 0; width: 100%;" width="126.667" alt="APCS Logo" title="APCS Logo" height="auto"></div>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="social_block block-2" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                                    <tr>
                                                                        <td class="pad" style="padding-left:0px;">
                                                                            <div class="alignment" align="left">
                                                                                <table class="social-table" width="108px" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; display: inline-block;">
                                                                                    <tr>
                                                                                        <td style="padding:0px 4px 0px 0px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://www.youtube.com/@apcsmusic" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-youtubewhite.png" width="32" height="auto" alt="YouTube" title="youtube" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                        <td style="padding:0px 4px 0px 4px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://www.instagram.com/apcs.music" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-instagram.png" width="32" height="auto" alt="Instagram" title="instagram" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                        <td style="padding:0px 4px 0px 4px; background:transparent; border-radius:35px;">
                                                                                            <a href="https://api.whatsapp.com/send/?phone=6282213002686" target="_blank">
                                                                                                <img src="https://apcsgalery.s3.ap-southeast-1.amazonaws.com/assets/icon-whatsapp.png" width="32" height="auto" alt="WhatsApp" title="whatsapp" style="border-radius:35px;display: block; height: auto; border: 0;">
                                                                                            </a>
                                                                                        </td>
                                                                                    </tr>
                                                                                </table>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                            <td class="column column-2" width="50%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-bottom: 30px; padding-left: 10px; padding-right: 10px; padding-top: 20px; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                                <table class="paragraph_block block-1" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#ffffff;font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:14px;line-height:120%; mso-line-height-alt:16.8px;">
                                                                                <p style="margin: 0; word-break: break-word;"><span style="word-break: break-word;"><strong><span style="word-break: break-word;">Contact Us</span></strong></span></p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                                <table class="paragraph_block block-2" width="100%" border="0" cellpadding="10" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                                    <tr>
                                                                        <td class="pad">
                                                                            <div style="color:#393d47;font-family:Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif;font-size:12px;line-height:120%;mso-line-height-alt:14.399999999999999px;">
                                                                                <p style="margin: 0; word-break: break-word;">
                                                                                    <a href="https://www.apcsmusic.com/" style="color: #ffffff; text-decoration: none;" target="_blank">
                                                                                        apcsmusic.com
                                                                                    </a>
                                                                                </p>                                                                                
                                                                                <p style="margin: 0; word-break: break-word;">
                                                                                    <a href="mailto:hello@apcsmusic.com" style="color: #ffffff; text-decoration: none;">
                                                                                        hello@apcsmusic.com
                                                                                    </a>
                                                                                </p>                                                                                
                                                                                <p style="margin: 0;margin-top:4px; word-break: break-word;"><span style="word-break: break-word; color: #ffffff;">(+62) 822-1300-2686</span></p>
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </table>
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                                <table class="row row-9" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                    <tbody>
                                        <tr>
                                            <td>
                                                <table class="row-content stackFooter" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: black; color: #000000; width: 680px; margin: 0 auto;" width="680">
                                                    <tbody>
                                                        <tr>
                                                            <td colspan="1" width="100%" align="left" style="padding: 0px 0px 10px 10px; text-align: left; color: #ffffff; font-family: Open Sans, Helvetica Neue, Helvetica, Arial, sans-serif; font-size: 12px; line-height: 1.5;">
                                                                ${globalSettings?.copyrightText || "©️ 2026 APCS Music. All Rights Reserved."}
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>
                    </tbody>
                </table><!-- End -->
            </body>

            </html>`,
        };

        const result = await transporter.sendMail(mailOptions);
        logger.info(`Successfully sent email to ${to}`);
        return result;
    } catch (error) {
        logger.error(`Failed to send email to ${to}: ${error.message}`);
        throw error; // rethrow to allow Bull to handle retries
    }
};

async function generateTicketToken(registrantId, eventId) {
    const payload = {
        registrantId: registrantId,
        eventId: eventId,
    };

    // The token will be valid for 1 year. Adjust as needed.
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '365d' });

    return token;
};

async function sendETicketEmail(registrantData) {
    // 1. Generate the unique token
    const token = generateTicketToken(registrantData.id, "APCS2025");

    // 2. Create the check-in URL that the QR code will point to
    const checkinUrl = `https://www.yourwebsite.com/check-in?ticket=${token}`;

    try {
        // 3. Generate the QR code image from the URL
        const qrCodeDataUrl = await qrcode.toDataURL(checkinUrl);

        const mailOptions = {
            from: '"APCS Music" <hello@apcsmusic.com>',
            to: registrantData.email,
            subject: 'Your E-Ticket for the APCS Event',
            html: `
                <!DOCTYPE html>
                <html>
                <body>
                    <h1>Here is your E-Ticket</h1>
                    <p>Dear ${registrantData.name},</p>
                    <p>Please present this QR code at the event entrance for check-in.</p>
                    
                    <img src="${qrCodeDataUrl}" alt="Your E-Ticket QR Code">
                    
                    <p>We look forward to seeing you!</p>
                </body>
                </html>
            `
        };

        await transporter.sendMail(mailOptions);
        console.log(`E-Ticket sent successfully to ${registrantData.email}`);

    } catch (error) {
        console.error("Failed to send e-ticket:", error);
    }
};

async function sendEmail(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendEmailFunc(data);
            }
            logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        } else {
            logger.warn("No emails provided to enqueue");
        }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailSessionWinner(req) {
    const winners = req.body;

    logger.info("sending email winner Session...");

    try {
        if (winners.length === 0) {
            logger.info("No winners found. Exiting.");
            return;
        }

        logger.info(`Found ${winners.length} winners to email.`);

        // Loop through each winner and send an email
        for (const winner of winners) {
            const winnerName = winner['Name'];
            const winnerEmail = winner['Email'];

            const data = {
                name: winnerName,
                email: winnerEmail
            }

            console.log('data', data)

            if (data) {
                await sendEmailWinnerSessionFunc(data);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 250)); // 1-second delay
            }
        }

        logger.info("🎉 Email campaign finished!");

    } catch (error) {
        logger.error("An error occurred during the campaign:", error);
    }
}

async function sendEmailPaymentRequestFunc(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendEmailPaymentRequest(data);
            }
            logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        } else {
            logger.warn("No emails provided to enqueue");
        }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailPaymentRequestPaynowFunc(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendEmailPaymentRequestPaynow(data);
            }
            logger.info(`Enqueued ${emailsArray.length} PayNow email jobs successfully`);
        } else {
            logger.warn("No PayNow emails provided to enqueue");
        }
        return { message: "PayNow emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue PayNow email jobs: ${error.message}`);
        throw error;
    }
}

async function sendSeatBookingEmailFunc(req) {
    try {
        const emailsArray = req.body;
        logger.info(`sending seat link email to ${emailsArray.length}`);
        sendSeatBookingEmail(emailsArray);
        logger.info(`Send to ${emailsArray.userName} email successfully`);
        // if (Array.isArray(emailsArray) && emailsArray.length > 0) {
        //     for (const data of emailsArray) {
        //         sendSeatBookingEmail(data);
        //     }
        //     logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        // } else {
        //     logger.warn("No emails provided to enqueue");
        // }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailConfirmSeatSelectionFunc(bookingId, bookingData, selectedSeatLabels) {

    try {
        logger.info(`sending seat confirmation email to ${bookingData.userEmail}`);
        sendEmailConfirmSeatSelection(bookingId, bookingData, selectedSeatLabels);
        logger.info(`Send to ${bookingData.userEmail}.userName} email successfully`);
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendGeneralSeatingEmailFunc(req) {
    const bookingData = req.body;

    try {
        logger.info(`sending General seat confirmation email to ${bookingData.userEmail}`);
        sendGeneralSeatingEmail(bookingData);
        logger.info(`Send to ${bookingData.userEmail}.userName} email successfully`);
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

// async function sendTeamEntryPassEmailFunc(req) {
//     try {
//         const emailsArray = req.body;
//         if (Array.isArray(emailsArray) && emailsArray.length > 0) {
//             for (const data of emailsArray) {
//                 sendTeamEntryPassEmail(data);
//             }
//             logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
//         } else {
//             logger.warn("No emails provided to enqueue");
//         }
//         return { message: "Emails have been enqueued successfully" };
//     } catch (error) {
//         logger.error(`Failed to enqueue email jobs: ${error.message}`);
//         throw error;
//     }
// }

async function sendEmailETicketFunc(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendETicketEmail(data);
            }
            logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        } else {
            logger.warn("No emails provided to enqueue");
        }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailNotifyApcsFunc(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendEmailNotifyApcs(data);
            }
            logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        } else {
            logger.warn("No emails provided to enqueue");
        }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailNotifyBulkUpdateRegistrantFunc(req) {
    try {
        const emailsArray = req.body;
        if (Array.isArray(emailsArray) && emailsArray.length > 0) {
            for (const data of emailsArray) {
                sendEmailNotifyBulkUpdateRegistrant(data);
            }
            logger.info(`Enqueued ${emailsArray.length} email jobs successfully`);
        } else {
            logger.warn("No emails provided to enqueue");
        }
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailJuryAccountCreation(req) {
    try {
        const data = req.body;
        sendEmailJuryAccountCreationFunc(data);
        return { message: "Emails have been enqueued successfully" };
    } catch (error) {
        logger.error(`Failed to enqueue email jobs: ${error.message}`);
        throw error;
    }
}

async function sendEmailStageRescheduleJson(registrants) {
    logger.info("sending Reschedule Stage Update emails from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No registrants provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} registrants to email.`);

        for (const data of registrants) {
            if (data && data.name && data.email) {
                const { subject, html } = getTemplate('STAGE_RESCHEDULE_UPDATE', { winner: data.name });

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: data.email,
                    subject: subject,
                    html: html,
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent reschedule email to ${data.email}`);
                await new Promise(resolve => setTimeout(resolve, 550));
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        logger.info("Reschedule email campaign finished!");

    } catch (error) {
        logger.error(`Failed to send reschedule email: ${error.message}`);
        throw error;
    }
}

async function sendEmailGalaWinnerAnnouncementJson(registrants) {
    logger.info("sending email Gala Winner Announcement from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No winners provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} winners to email.`);

        // Loop through each winner and send an email
        for (const data of registrants) {
            if (data && data.name && data.email && data.award) {
                const winnerName = data.name;
                const to = data.email;
                const award = data.award;
                const isFail = award === "FAIL"

                let templateType;
                let templateData = { winner: winnerName, award };
                let attachments = [];

                if (isFail) {
                    templateType = 'FAIL_ANNOUNCEMENT';
                } else {
                    templateType = 'WINNER_ANNOUNCEMENT';
                    // Only add attachment for winners
                    attachments.push({
                        filename: ATTACHMENT_FILENAME,
                        path: ATTACHMENT_FILE_PATH
                    });
                }

                // 1. Get HTML Content
                const { subject, html } = getTemplate(templateType, templateData);

                // 2. Construct Email
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html,
                    attachments: attachments
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550)); // 0.5-second delay
            }
        }
        console.log("Gala Winner Email announcement finished!");
        logger.info("Gala Winner Email announcement finished!");

    } catch (error) {
        logger.error(`Failed to send email to: ${error.message}`);
    }
}

async function sendEmailPerformanceInvitationJson(registrants, confirmationDeadline, rundownReleaseDate) {
    logger.info("sending Performance Invitation emails from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No registrants provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} registrants to email.`);

        for (const data of registrants) {
            if (data && data.name && data.email) {
                const awardTier = data.award || '';

                if (!awardTier || awardTier.toLowerCase() === 'participant') {
                    logger.error(`Registrant ${data.name} (${data.email}) has no valid award. Skipping Performance Invitation.`);
                    continue;
                }

                const to = data.email;
                const templateData = {
                    name: data.name,
                    awardTier: awardTier,
                    confirmationDeadline: confirmationDeadline || '[Confirmation Deadline]',
                    rundownReleaseDate: rundownReleaseDate || '[Rundown Release Date]'
                };

                const { subject, html } = getTemplate('PERFORMANCE_INVITATION', templateData);

                let attachments = [];
                if (fs.existsSync(PERFORMANCE_INVITATION_PDF)) {
                    attachments.push({
                        filename: 'PERFORMANCE_INVITATION.pdf',
                        path: PERFORMANCE_INVITATION_PDF
                    });
                } else {
                    logger.warn(`PERFORMANCE_INVITATION_PDF not found at ${PERFORMANCE_INVITATION_PDF}. Sending without attachment.`);
                }

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html,
                    attachments: attachments
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent Performance Invitation email to ${to}`);

                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550));
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        logger.info("Performance Invitation email campaign finished!");
    } catch (error) {
        logger.error(`Failed to send Performance Invitation email: ${error.message}`);
    }
}

async function sendEmailSoundOfAsia2026InviteJson(registrants) {
    logger.info("sending Sound of Asia 2026 Invite email from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No registrants provided in payload. Exiting.");
            return;
        }

        // Deduplicate by email (case-insensitive) to avoid sending duplicates
        const seen = new Set();
        const uniqueRegistrants = registrants.filter(r => {
            const emailLower = (r.email || '').toLowerCase().trim();
            if (!emailLower || seen.has(emailLower)) return false;
            seen.add(emailLower);
            return true;
        });

        logger.info(`Found ${uniqueRegistrants.length} unique registrants to email (filtered from ${registrants.length}).`);

        for (const data of uniqueRegistrants) {
            if (data && data.email) {
                const to = data.email;

                // 1. Get HTML Content
                const { subject, html } = getTemplate('SOUND_OF_ASIA_2026_INVITE', {});

                // 2. Construct Email
                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent Sound of Asia 2026 Invite email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550));
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        logger.info("Sound of Asia 2026 Invite email campaign finished!");
    } catch (error) {
        logger.error(`Failed to send Sound of Asia 2026 Invite email: ${error.message}`);
    }
}

async function sendEmailPaymentInfoOptionsJson(registrants) {
    logger.info("sending Payment Info Options email from JSON...");

    try {
        if (!registrants || registrants.length === 0) {
            logger.info("No registrants provided in payload. Exiting.");
            return;
        }

        logger.info(`Found ${registrants.length} registrants to email.`);

        for (const data of registrants) {
            if (data && data.email && data.name) {
                const to = data.email;

                const { subject, html } = getTemplate('PAYMENT_INFO_OPTIONS', {
                    name: data.name,
                    price: data.price,
                    competitionCategory: data.competitionCategory,
                    paymentReferenceOverride: data.paymentReferenceOverride
                });

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: to,
                    subject: subject,
                    html: html
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent Payment Info Options email to ${to}`);
                // Add a short delay between emails to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550));
            } else {
                logger.warn(`Skipping invalid registrant data: ${JSON.stringify(data)}`);
            }
        }
        logger.info("Payment Info Options email campaign finished!");
    } catch (error) {
        logger.error(`Failed to send Payment Info Options email: ${error.message}`);
    }
}

const sendEmailGalaConcert2026ConfirmationFromCSV = async (testRegistrants = null) => {
    logger.info("Starting sendEmailGalaConcert2026ConfirmationFromCSV...");
    try {
        let recipients = [];
        if (testRegistrants && testRegistrants.length > 0) {
            recipients = testRegistrants;
            logger.info("Using test registrants payload instead of CSV file.");
        } else {
            const workbook = xlsx.readFile(GALA_CONCERT_2026_CONFIRMATION_LIST);
            const sheetName = workbook.SheetNames[0];
            recipients = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);
        }

        if (recipients.length === 0) {
            logger.info("No recipients found in the file. Exiting.");
            return { message: "No recipients found in the file." };
        }

        for (const recipient of recipients) {
            // Assuming the CSV has Name and Email columns
            const recipientName = recipient.Name || recipient.NAME || recipient.name;
            const recipientEmail = recipient.Email || recipient.EMAIL || recipient.email;

            if (!recipientName || !recipientEmail) {
                logger.warn(`Skipping row due to missing name or email: ${JSON.stringify(recipient)}`);
                continue;
            }

            try {
                logger.info(`Processing ${recipientName} <${recipientEmail}>...`);

                const { subject, html } = getTemplate('GALA_CONCERT_2026_CONFIRMATION', {
                    name: recipientName
                });

                const mailOptions = {
                    from: '"APCS Music" <hello@apcsmusic.com>',
                    to: recipientEmail,
                    subject: subject,
                    html: html
                };

                await transporter.sendMail(mailOptions);
                logger.info(`Successfully sent email to ${recipientEmail} for ${recipientName}`);

                // Add a short delay to avoid being flagged as spam
                await new Promise(resolve => setTimeout(resolve, 550));

            } catch (error) {
                logger.error(`Failed to process ${recipientName}: ${error.message}`);
            }
        }
        logger.info("Campaign sendEmailGalaConcert2026ConfirmationFromCSV finished!");
        return { message: "Campaign finished successfully" };
    } catch (error) {
        logger.error(`An error occurred during the campaign: ${error.message}`);
        throw error;
    }
}


const sendEmailJuryReminderDummyFunc = async (data) => {
    logger.info(`Processing dummy jury reminder email to: ${data.email}`);
    try {
        await sendJuryDeadlineReminderEmail({
            to: data.email,
            name: "Renaldo Louis",
            category: "Electone",
            pendingCount: 22,
            totalCount: 22,
            deadline: "5 September 2026 at 23:59 WIB (UTC+7)",
            eventId: "APCS2026",
            timeRemainingText: "in less than 24 hours"
        });
        logger.info(`Successfully sent dummy jury reminder email to ${data.email}`);
    } catch (error) {
        logger.error(`Failed to send dummy email to ${data.email}: ${error.message}`);
        throw error;
    }
};

async function sendEmailJuryReminderDummy(req) {
    try {
        const emailData = req.body;
        sendEmailJuryReminderDummyFunc(emailData);
        return { message: "Email enqueued successfully" };
    } catch (error) {
        throw error;
    }
}

module.exports = {
    sendEmailGalaConcert2026ConfirmationFromCSV,
    sendEmail,
    sendEmailJuryReminderDummy,
    sendEmailFunc,
    sendEmailAnnouncement,
    sendEmailAnnouncementJson,
    sendEmailSessionWinner,
    sendTeamEntryPassEmail,
    sendSponsorEntryPassEmail,
    sendEmailPaymentRequestFunc,
    sendEmailPaymentRequestPaynowFunc,
    sendSeatBookingEmailFunc,
    sendEmailConfirmSeatSelectionFunc,
    sendGeneralSeatingEmailFunc,
    sendEmailNotifyApcs,
    sendEmailNotifyApcsFunc,
    sendEmailNotifyBulkUpdateRegistrantFunc,
    sendEmailETicketFunc,
    sendEmailFail,
    sendEmailJuryAccountCreation,
    sendEmailJuryAccountCreationFunc,
    sendEmailGalaConcertUpdateJson,
    sendEmailStageRescheduleJson,
    sendEmailGalaWinnerAnnouncementJson,
    sendEmailPerformanceInvitationJson,
    sendEmailSoundOfAsia2026InviteJson,
    sendEmailPaymentInfoOptionsJson,
    sendPublicSeatHoldEmail,
    sendManualTicketPaymentInstructions,
    sendPublicBookingConfirmationEmail,
    sendOrchestraAssignmentEmail,
    sendJuryDeadlineReminderEmail
};

async function getTicketDisplayDetails(booking) {
    const { db } = require('../configs/firebase-init');
    const { getCompetitionDisplayTime } = require('../utils/competitionDisplayTime');
    // Resolve at send time, including resends of older bookings, using that booking's event.
    const event = booking.eventId
        ? (await db.collection('events').doc(booking.eventId).get()).data() : null;
    return {
        venueName: booking.venueName || (event?.venues || []).find(venue => venue.id === booking.venue)?.label || booking.venue,
        session: booking.isOrchestra || booking.isMasterclass || booking.bookingType === 'public_orchestra'
            ? booking.session : getCompetitionDisplayTime(event, booking.venue, booking.date, booking.session),
    };
}

async function sendManualTicketPaymentInstructions(booking) {
    const display = await getTicketDisplayDetails(booking);
    const ticketSummary = (booking.tickets || [])
        .map(ticket => `${Number(ticket.quantity || 0)}x ${ticket.name || ticket.id}`).join(', ');
    const amount = new Intl.NumberFormat('id-ID', {
        style: 'currency', currency: 'IDR', minimumFractionDigits: 0,
    }).format(Number(booking.totalAmount || 0));
    const { subject, html } = getTemplate('PAYMENT_INFO_OPTIONS', {
        ticketBooking: true,
        documentationOnly: booking.bookingType === 'documentation_only',
        eventTitle: escapeTicketHtml(booking.eventTitle),
        name: escapeTicketHtml(booking.buyerName || booking.userName || ''),
        price: escapeTicketHtml(amount),
        competitionCategory: escapeTicketHtml(`${booking.bookingType === 'documentation_only' ? booking.registrantName : ticketSummary} — ${display.venueName} | ${booking.date} ${display.session}`),
        paymentReferenceOverride: escapeTicketHtml(booking.id),
    });
    await transporter.sendMail({
        from: '"APCS Music" <hello@apcsmusic.com>',
        to: booking.userEmail,
        subject,
        html,
    });
}

async function sendPublicSeatHoldEmail({ to, name, registrantName, venueName, date, session, paymentUrl, lockExpiresAt, eventId, venue, bookingType, eventTitle, isOrchestra, isMasterclass }) {
    if (bookingType === 'documentation_only') {
        return transporter.sendMail({
            from: '"APCS Music" <hello@apcsmusic.com>', to,
            subject: 'APCS documentation order — complete payment within 30 minutes',
            text: `Documentation only for ${registrantName}. No admission or seats are included. Complete payment within 30 minutes of checkout using this link: ${paymentUrl}`,
        });
    }
    const display = await getTicketDisplayDetails({ eventId, venue, venueName, date, session, bookingType, isOrchestra, isMasterclass });
    const deadline = new Date(lockExpiresAt).toLocaleString('en-GB', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit', month: 'long', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
        hourCycle: 'h23',
    }) + ' WIB (UTC+7)';

    const html = getTemplate('publicSeatHold', {
        name: escapeTicketHtml(name),
        registrantName: escapeTicketHtml(registrantName),
        venueName: escapeTicketHtml(display.venueName),
        date: escapeTicketHtml(date),
        session: escapeTicketHtml(display.session),
        generalAdmission: bookingType === 'general_admission',
        eventTitle: escapeTicketHtml(eventTitle),
        paymentUrl,
        deadline
    });

    const mailOptions = {
        from: '"APCS Music" <hello@apcsmusic.com>',
        to,
        subject: eventTitle
            ? `Your ${eventTitle.replace(/[\r\n]/g, ' ')} tickets are held — complete payment within 30 minutes`
            : 'Your APCS 2026 Seat is Held – Complete Payment Within 30 Minutes',
        html
    };

    await transporter.sendMail(mailOptions);
    logger.info(`Seat-hold email sent to ${to}`);
}

async function sendPublicBookingConfirmationEmail(bookingData) {
    if (bookingData.bookingType === 'documentation_only') {
        const amount = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(bookingData.totalAmount);
        return transporter.sendMail({
            from: '"APCS Music" <hello@apcsmusic.com>', to: bookingData.userEmail,
            subject: 'Payment confirmed — APCS documentation only',
            text: `We received ${amount} for documentation of ${bookingData.registrantName} (${bookingData.date}). Booking ID: ${bookingData.id}. This purchase includes no admission, seats or orchestra places.`,
        });
    }
    const { db } = require('../configs/firebase-init');
    const { venueName, session } = await getTicketDisplayDetails(bookingData);
    let assignment = null;
    if (bookingData.ticketingVersion === 2 && bookingData.registrantId) {
        const snapshot = await db.collection('orchestraAssignments').doc(encodeURIComponent(`${bookingData.eventId}|${bookingData.registrantId}`)).get();
        assignment = snapshot.exists ? snapshot.data() : null;
    }
    const { userEmail, userName, buyerName, registrantName, date, selectedSeatIds, tickets, totalAmount, id: bookingId } = bookingData;

    const formatSeatIds = (seatIds) => {
        if (!seatIds || seatIds.length === 0) return '';
        return seatIds.map(id => {
            const prefix = id.split('_')[0]; // e.g., Venue1-Right-C-1
            const parts = prefix.split('-');
            if (parts.length > 3) {
                // Strip the venue prefix: "Venue1-Right-C-1" -> "Right-C-1"
                return parts.slice(1).join('-');
            }
            return prefix;
        }).join(', ');
    };

    const performanceSeatLabels = bookingData.performanceSeatLabels && bookingData.performanceSeatLabels.length > 0
        ? bookingData.performanceSeatLabels.join(', ')
        : formatSeatIds(selectedSeatIds);

    const orchestraSeatLabels = bookingData.orchestraSeatLabels && bookingData.orchestraSeatLabels.length > 0
        ? bookingData.orchestraSeatLabels.join(', ')
        : formatSeatIds(bookingData.orchestraSelectedSeatIds);

    const ticketSummary = (tickets || []).filter(t => t.quantity > 0).map(t => `${t.quantity}x ${t.name}`).join(', ');
    const totalAmountFormatted = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(totalAmount);

    const html = getTemplate('publicBookingConfirmation', {
        eventTitle: escapeTicketHtml(bookingData.eventTitle),
        userName: escapeTicketHtml(buyerName || userName),
        registrantName: escapeTicketHtml(registrantName),
        venueName: escapeTicketHtml(venueName),
        date: escapeTicketHtml(date), session: escapeTicketHtml(session),
        bookingId: escapeTicketHtml(bookingId),
        performanceSeatLabels: escapeTicketHtml(performanceSeatLabels),
        orchestraSeatLabels: escapeTicketHtml(orchestraSeatLabels),
        ticketSummary: escapeTicketHtml(ticketSummary), totalAmountFormatted,
        attendanceDetails: attendanceHtml(bookingData, assignment),
    });

    const mailOptions = {
        from: '"APCS Music" <hello@apcsmusic.com>',
        to: userEmail,
        subject: `Payment Confirmed — Your ${(bookingData.eventTitle || 'APCS 2026 Gala Concert').replace(/[\r\n]/g, ' ')} Tickets`,
        html
    };

    await transporter.sendMail(mailOptions);
    logger.info(`Booking confirmation email sent to ${userEmail}`);
}

async function sendJuryDeadlineReminderEmail({ to, name, category, pendingCount, totalCount, deadline, eventId, timeRemainingText }) {
    const displayEventName = eventId ? eventId.replace(/APCS(\d+)/i, 'APCS $1') : 'APCS 2026';

    const { subject, html } = getTemplate('JURY_DEADLINE_REMINDER', {
        name,
        competitionCategory: category,
        pendingCount,
        totalCount,
        deadline,
        copyrightText: `${displayEventName} The Sound of Asia`,
        displayEventName,
        timeRemainingText
    });

    const mailOptions = {
        from: '"APCS Music" <hello@apcsmusic.com>',
        to,
        subject,
        html
    };

    await transporter.sendMail(mailOptions);
    logger.info(`[JURY-REMINDER] Email sent to ${to} (${pendingCount}/${totalCount} pending)`);
}

async function sendOrchestraAssignmentEmail(booking, assignment) {
    await transporter.sendMail({
        from: '"APCS Music" <hello@apcsmusic.com>', to: booking.userEmail,
        subject: 'APCS Orchestra & Awarding Session Confirmation',
        html: assignmentEmail(booking, assignment),
    });
}

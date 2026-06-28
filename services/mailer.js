const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (!transporter) {
    if (process.env.SMTP_HOST && process.env.SMTP_PASS && process.env.SMTP_PASS !== 'your-gmail-app-password') {
      transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587', 10),
        secure: false,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
    } else {
      transporter = {
        sendMail: async (options) => {
          console.log('\n====== EMAIL (dev mode — not actually sent) ======');
          console.log(`To:      ${options.to}`);
          console.log(`CC:      ${options.cc || 'none'}`);
          console.log(`Subject: ${options.subject}`);
          console.log(`Body:\n${options.text}`);
          console.log('==================================================\n');
          return { messageId: 'dev-' + Date.now() };
        }
      };
      console.log('SMTP not configured — emails will be logged to console.');
    }
  }
  return transporter;
}

function formatServiceDate(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
}

async function sendDeaconReminder(toEmails, ccEmails, subject, deacon1Name, deacon2Name, serviceDate, bodyText, nextWeek) {
  const transport = getTransporter();
  const formattedDate = formatServiceDate(serviceDate);

  const nextWeekLine = nextWeek
    ? `Next week, ${nextWeek.deacon1Name} and ${nextWeek.deacon2Name} are scheduled to serve.`
    : '';

  const textContent = [
    `Dear ${deacon1Name} and ${deacon2Name},`,
    '',
    `You are scheduled to serve on ${formattedDate}.`,
    '',
    ...(nextWeekLine ? [nextWeekLine, ''] : []),
    bodyText
  ].join('\n');

  const nextWeekHtml = nextWeek
    ? `<p style="margin:12px 0;">Next week, <strong>${nextWeek.deacon1Name}</strong> and <strong>${nextWeek.deacon2Name}</strong> are scheduled to serve.</p>`
    : '';

  const bodyHtml = bodyText
    .split('\n')
    .map(line => line.trim() ? `<p style="margin:0 0 12px 0;">${line}</p>` : '')
    .join('');

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
      <div style="background:#1B3A5C;padding:20px 24px;border-radius:6px 6px 0 0;">
        <h2 style="color:#fff;margin:0;font-size:20px;">Duty Deacon Reminder</h2>
      </div>
      <div style="padding:24px;border:1px solid #dee2e6;border-top:none;border-radius:0 0 6px 6px;">
        <p>Dear <strong>${deacon1Name}</strong> and <strong>${deacon2Name}</strong>,</p>
        <div style="background:#f0f4f8;border-left:4px solid #C5963A;padding:14px 18px;margin:20px 0;border-radius:0 6px 6px 0;">
          You are scheduled to serve on <strong>${formattedDate}</strong>.
        </div>
        ${nextWeekHtml}
        ${bodyHtml}
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0;">
        <p style="color:#7f8c8d;font-size:13px;">
          McLean Presbyterian Church
        </p>
      </div>
    </div>
  `;

  await transport.sendMail({
    from: `"McLean Presbyterian Church" <${process.env.SMTP_USER || 'noreply@localhost'}>`,
    to: toEmails.join(', '),
    cc: ccEmails.length > 0 ? ccEmails.join(', ') : undefined,
    subject,
    text: textContent,
    html: htmlContent
  });
}

async function sendAdminInvite(email, token) {
  const transport = getTransporter();
  const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
  const inviteUrl = `${appUrl}/admin/accept-invite/${token}`;

  const textContent = [
    'You have been invited to be an administrator of the Duty Deacon Reminder system for McLean Presbyterian Church.',
    '',
    'Click the link below to set your password and activate your account:',
    inviteUrl,
    '',
    'This link will expire in 48 hours.',
    '',
    'If you did not expect this invitation, you can safely ignore this email.'
  ].join('\n');

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
      <div style="background:#1B3A5C;padding:20px 24px;border-radius:6px 6px 0 0;">
        <h2 style="color:#fff;margin:0;font-size:20px;">Duty Deacon Reminder — Admin Invite</h2>
      </div>
      <div style="padding:24px;border:1px solid #dee2e6;border-top:none;border-radius:0 0 6px 6px;">
        <p>You have been invited to be an administrator of the <strong>Duty Deacon Reminder</strong> system for McLean Presbyterian Church.</p>
        <p>Click the button below to set your password and activate your account:</p>
        <div style="text-align:center;margin:28px 0;">
          <a href="${inviteUrl}" style="background:#C5963A;color:#fff;padding:14px 32px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:16px;">
            Set Up Your Account
          </a>
        </div>
        <p style="color:#7f8c8d;font-size:13px;">This link will expire in 48 hours. If the button doesn't work, copy and paste this URL into your browser:</p>
        <p style="color:#7f8c8d;font-size:13px;word-break:break-all;">${inviteUrl}</p>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0;">
        <p style="color:#7f8c8d;font-size:13px;">McLean Presbyterian Church</p>
      </div>
    </div>
  `;

  await transport.sendMail({
    from: `"McLean Presbyterian Church" <${process.env.SMTP_USER || 'noreply@localhost'}>`,
    to: email,
    subject: 'Duty Deacon Reminder — Admin Invitation',
    text: textContent,
    html: htmlContent
  });
}

module.exports = { sendDeaconReminder, sendAdminInvite };

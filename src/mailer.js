import nodemailer from 'nodemailer';

const { SMTP_HOST, SMTP_PORT = '465', SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;
export const mailReady = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);
export const production = process.env.NODE_ENV === 'production';

const transport = mailReady && nodemailer.createTransport({
  host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465,
  auth: { user: SMTP_USER, pass: SMTP_PASS },
  connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
});

const send = (to, subject, text) =>
  transport.sendMail({ from: MAIL_FROM || `Bansal Garments <${SMTP_USER}>`, to, subject, text });

// Login codes must arrive, so failures are thrown to the caller.
export async function sendCode(email, code) {
  if (mailReady) return send(email, `${code} is your Bansal Garments code`,
    `Your verification code is ${code}.\n\nIt works for 10 minutes. If you didn't ask for it, ignore this email.`);
  if (production) throw new Error('Email is not configured (SMTP_* in .env)');
  console.log(`\n  [test mode] Verification code for ${email}: ${code}\n`);
}

// Alerts must never break the action that caused them.
export async function sendNotice(to, subject, text) {
  if (!to || !mailReady) return;
  await send(to, subject, text).catch(e => console.error('Email failed:', e.message));
}

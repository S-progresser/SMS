import nodemailer from 'nodemailer';
import { HttpError } from './errors.js';

export async function sendPasswordReset(email, token) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, APP_URL } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM || !APP_URL) {
    throw new HttpError(503, 'EMAIL_NOT_CONFIGURED', 'Password reset email is temporarily unavailable');
  }
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT || 587),
    secure: Number(SMTP_PORT || 587) === 465,
    requireTLS: Number(SMTP_PORT || 587) !== 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true
  });
  const resetUrl = new URL('/reset-password', APP_URL);
  resetUrl.searchParams.set('token', token);
  await transport.sendMail({
    from: SMTP_FROM,
    to: email,
    subject: 'Reset your College CMS password',
    text: `Use this link within 30 minutes to reset your password: ${resetUrl.toString()}`,
    html: `<p>Use this link within 30 minutes to reset your password:</p><p><a href="${resetUrl.toString()}">Reset password</a></p>`
  });
}

import nodemailer from 'nodemailer';
import { config, isTest } from '../config.js';

const inbox = [];
const transport = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass.replace(/\s+/g, '') } : undefined,
    })
  : null;

/**
 * Builds a proper "Name <address>" sender. Gmail rejects or rewrites mail whose From address isn't the
 * account that logged in, so when SMTP_USER is set it always supplies the address; MAIL_FROM only
 * supplies the display name (any address typed into it is ignored).
 */
export function senderFrom(mailFrom = config.mailFrom, smtpUser = config.smtp.user) {
  const name = (mailFrom || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\S+@\S+/g, '')
    .replace(/["']/g, '')
    .trim() || 'CalCorners';
  const address = smtpUser || (mailFrom.match(/<([^>]+)>/) || mailFrom.match(/(\S+@\S+)/) || [])[1] || 'no-reply@calcorners.local';
  return `"${name}" <${address}>`;
}

export const mailMode = () => (transport ? 'smtp' : 'dev');

/** Sends through SMTP when configured; otherwise keeps the message in a dev inbox and prints it. */
export async function sendMail({ to, subject, text }) {
  if (transport) {
    await transport.sendMail({ from: senderFrom(), to, subject, text });
    return;
  }
  inbox.unshift({ to, subject, text, sentAt: new Date().toISOString() });
  inbox.length = Math.min(inbox.length, 20);
  if (!isTest) console.log(`\n[mail] To: ${to}\n[mail] Subject: ${subject}\n${text}\n`);
}

export const devInbox = () => inbox;

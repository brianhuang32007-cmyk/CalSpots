import nodemailer from 'nodemailer';
import { config, isTest } from '../config.js';

const inbox = [];
const transport = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

export const mailMode = () => (transport ? 'smtp' : 'dev');

/** Sends through SMTP when configured; otherwise keeps the message in a dev inbox and prints it. */
export async function sendMail({ to, subject, text }) {
  if (transport) {
    await transport.sendMail({ from: config.mailFrom, to, subject, text });
    return;
  }
  inbox.unshift({ to, subject, text, sentAt: new Date().toISOString() });
  inbox.length = Math.min(inbox.length, 20);
  if (!isTest) console.log(`\n[mail] To: ${to}\n[mail] Subject: ${subject}\n${text}\n`);
}

export const devInbox = () => inbox;

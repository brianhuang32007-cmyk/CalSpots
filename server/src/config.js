import crypto from 'node:crypto';

const env = process.env.NODE_ENV || 'development';

export const isProd = env === 'production';
export const isTest = env === 'test';

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET must be set in production.');
  jwtSecret = crypto.randomBytes(32).toString('hex');
  if (!isTest) {
    console.warn('[config] JWT_SECRET is not set. Using a random one, so sessions end when the server restarts.');
  }
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret,
  // Empty in production unless set: the server then uses its own public address.
  clientOrigin: process.env.CLIENT_ORIGIN || (isProd ? '' : 'http://localhost:5173'),
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
  mailFrom: process.env.MAIL_FROM || 'CalCorners <no-reply@calcorners.local>',
  sessionDays: 7,
  resetMinutes: 30,
};

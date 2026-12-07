/*
 * Makes a student a CalSpots moderator (User.role = 'admin'), or takes it away.
 *   npm run make-admin -- <username>            (from the repo root or server/)
 *   npm run make-admin -- <username> --remove
 * Uses MONGODB_URI from server/.env, like the server. Admins can open /admin/reports.
 */
import { connectDb, disconnectDb } from '../src/db.js';
import { config } from '../src/config.js';
import { User } from '../src/models/User.js';

const args = process.argv.slice(2);
const remove = args.includes('--remove');
const username = args.find((a) => !a.startsWith('--'))?.trim().replace(/^@/, '');

if (!username) {
  console.error('Usage: npm run make-admin -- <username> [--remove]');
  process.exit(1);
}
if (!config.mongoUri) {
  console.error('MONGODB_URI is not set (server/.env). Without it there is no database to change.');
  process.exit(1);
}

await connectDb();
try {
  const user = await User.findOne({ usernameLower: username.toLowerCase() });
  if (!user) {
    console.error(`No account with the username "${username}".`);
    process.exitCode = 1;
  } else if (user.isDemo) {
    console.error(`@${user.username} is a demo student and can't be a moderator.`);
    process.exitCode = 1;
  } else {
    const role = remove ? 'user' : 'admin';
    await User.updateOne({ _id: user._id }, { $set: { role } });
    console.log(remove ? `@${user.username} is no longer a moderator.` : `@${user.username} is now a moderator. They can open /admin/reports.`);
  }
} finally {
  await disconnectDb();
}

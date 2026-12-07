import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Session, Notification, Feedback } from '../src/models/Activity.js';
import { Group, GroupMember, Message, StudySession, Poll, ChatFile } from '../src/models/Group.js';
import { RealtimeEvent } from '../src/realtime/store.js';
import { resetBus } from '../src/realtime/bus.js';
import { blockUser } from '../src/lib/friends.js';
import { addMember } from '../src/lib/groups.js';
import { sanitizeText, MESSAGES_PER_MINUTE } from '../src/lib/messages.js';
import { runTick } from '../src/lib/tick.js';
import {
  sniffType, stripJpegMetadata, stripPngMetadata, stripWebpMetadata, imageSize, safeFileName, readMultipart, useBlob,
} from '../src/lib/storage.js';
import {
  isPublicAddress, checkUrl, resolvePublic, fetchPreview, parsePreview, firstUrl, clearPreviewCache, PreviewError,
} from '../src/lib/linkPreview.js';

let mongo;
let app;
let spot;
let spot2;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li']];
const account = (n) => ({
  email: `msg${n}@berkeley.edu`, username: `msg_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Economics', acceptTerms: true,
});

/** Signs up student n → { agent, user, id }. */
async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  const user = await User.findOne({ usernameLower: `msg_${n}` });
  return { agent, user, id: String(user._id) };
}

/** A group owned by `owner` with the others as members. */
async function groupOf(owner, others = [], extra = {}) {
  const g = await Group.create({ name: 'Econ 101A Midterm Grind', topic: 'ECON 101A', privacy: 'public', createdBy: owner.user._id, ...extra });
  await GroupMember.create({ group: g._id, user: owner.user._id, role: 'owner', lastReadAt: new Date(Date.now() - 1000) });
  for (const o of others) await addMember(g, o.user._id, { system: null });
  await Group.updateOne({ _id: g._id }, { $set: { memberCount: others.length + 1 } });
  return Group.findById(g._id).lean();
}

const send = (s, gid, body) => s.agent.post(`/api/groups/${gid}/messages`).send(typeof body === 'string' ? { text: body } : body);
const ago = (ms) => new Date(Date.now() - ms);

beforeAll(async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN; // never touch the real Blob store from tests
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-messages-test'));
  resetBus();
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Session, Notification, Feedback, Group, GroupMember, Message, StudySession, Poll, ChatFile, Spot, RealtimeEvent].map((m) => m.deleteMany({})));
  await Promise.all([User.syncIndexes(), Message.syncIndexes(), GroupMember.syncIndexes(), Spot.syncIndexes()]);
  spot = await Spot.create({ name: 'Gardner Main Stacks', category: 'library', features: ['quiet', 'outlets'], location: { type: 'Point', coordinates: [-122.2595, 37.8722] }, hours: 'Open 24 hours', source: 'seed' });
  spot2 = await Spot.create({ name: 'Caffe Strada', category: 'cafe', features: ['wifi'], location: { type: 'Point', coordinates: [-122.2547, 37.8692] }, source: 'seed' });
  clearPreviewCache();
});

// ====================================================================== unit: sanitizer, storage, link preview

describe('sanitizeText', () => {
  it('strips control and bidi characters, normalizes newlines, trims and caps', () => {
    expect(sanitizeText('  hi\u0000 there‮\r\nnext​ line  ')).toBe('hi there\nnext line');
    expect(sanitizeText('a\n\n\n\n\n\nb')).toBe('a\n\n\nb');
    expect(sanitizeText('x'.repeat(5000))).toHaveLength(4000);
    expect(sanitizeText('<script>alert(1)</script>')).toBe('<script>alert(1)</script>'); // stored as text, rendered as text
    expect(sanitizeText(null)).toBe('');
    expect(sanitizeText('tab\tkept')).toBe('tab\tkept');
  });
});

/** A small JPEG-shaped buffer: SOI, APP0 (JFIF), APP1 (EXIF with "GPS"), SOF0 640x480, SOS, data, EOI. */
function jpegWithExif() {
  const seg = (marker, payload) => {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(payload.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
  };
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('MM\0*GPSLatitude 37.8722 SECRET-SERIAL', 'latin1')]);
  const sof = Buffer.from([8, 0x01, 0xe0, 0x02, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]); // h=480, w=640
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xe1, exif),
    seg(0xfe, Buffer.from('comment with name', 'latin1')),
    seg(0xc0, sof),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function pngWithText() {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(32, 0); ihdr.writeUInt32BE(24, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Author\0Jane', 'latin1')), chunk('eXIf', Buffer.from('MM\0*GPS', 'latin1')),
    chunk('IDAT', Buffer.from([1, 2, 3])), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function webpWithExif() {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(type, 'latin1'), len, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x08 | 0x04; vp8x.writeUIntLE(99, 4, 3); vp8x.writeUIntLE(49, 7, 3);
  const body = Buffer.concat([chunk('VP8X', vp8x), chunk('VP8 ', Buffer.alloc(10)), chunk('EXIF', Buffer.from('GPS secret')), chunk('XMP ', Buffer.from('<x/>'))]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

describe('storage checks', () => {
  it('uses the Mongo fallback when no Blob token is set', () => {
    expect(useBlob()).toBe(false);
  });

  it('decides the type from the bytes, not the name', () => {
    expect(sniffType(jpegWithExif(), 'x.png')).toBe('jpg');
    expect(sniffType(pngWithText(), 'photo.jpg')).toBe('png');
    expect(sniffType(webpWithExif(), 'a')).toBe('webp');
    expect(sniffType(Buffer.from('%PDF-1.7\n...'), 'notes.txt')).toBe('pdf');
    expect(sniffType(Buffer.from('just text'), 'fake.png')).toBe(null);
    expect(sniffType(Buffer.from('# Notes\nfine'), 'notes.md')).toBe('md');
    expect(sniffType(Buffer.from([0x68, 0x00, 0x69]), 'bin.txt')).toBe(null); // NUL byte: not text
    expect(sniffType(Buffer.from('<html><script>x</script>'), 'page.html')).toBe(null);
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('....[Content_Types].xml....word/document.xml')]);
    expect(sniffType(docx, 'essay.docx')).toBe('docx');
    expect(sniffType(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('random zip')]), 'a.docx')).toBe(null);
  });

  it('removes EXIF, comments and text metadata from JPEG, PNG and WebP', () => {
    const jpg = stripJpegMetadata(jpegWithExif());
    expect(jpg.includes(Buffer.from('Exif'))).toBe(false);
    expect(jpg.includes(Buffer.from('SECRET-SERIAL'))).toBe(false);
    expect(jpg.includes(Buffer.from('comment with name'))).toBe(false);
    expect(jpg.includes(Buffer.from('JFIF'))).toBe(true);
    expect(jpg.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    expect(imageSize(jpg, 'jpg')).toEqual({ width: 640, height: 480 });

    const png = stripPngMetadata(pngWithText());
    expect(png.includes(Buffer.from('Author'))).toBe(false);
    expect(png.includes(Buffer.from('eXIf'))).toBe(false);
    expect(png.includes(Buffer.from('IDAT'))).toBe(true);
    expect(imageSize(png, 'png')).toEqual({ width: 32, height: 24 });

    const webp = stripWebpMetadata(webpWithExif());
    expect(webp.includes(Buffer.from('GPS secret'))).toBe(false);
    expect(webp.readUInt32LE(4)).toBe(webp.length - 8);
    expect(webp[20] & 0x0c).toBe(0); // EXIF / XMP flags cleared
    expect(imageSize(webp, 'webp')).toEqual({ width: 100, height: 50 });

    // A broken file is left alone rather than mangled.
    const broken = Buffer.from([0xff, 0xd8, 0x00, 0x01, 0x02]);
    expect(stripJpegMetadata(broken)).toBe(broken);
  });

  it('cleans file names and reads one multipart file', () => {
    expect(safeFileName('../../etc/passwd', 'txt')).toBe('passwd.txt');
    expect(safeFileName('Problem set‮gpj.pdf', 'pdf')).toBe('Problem setgpj.pdf');
    expect(safeFileName('notes.exe', 'pdf')).toBe('notes.pdf');
    const body = Buffer.from('--b0\r\nContent-Disposition: form-data; name="file"; filename="ps 3.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 hi\r\n--b0--\r\n');
    const part = readMultipart(body, 'multipart/form-data; boundary=b0');
    expect(part.name).toBe('ps 3.pdf');
    expect(part.buffer.toString()).toBe('%PDF-1.4 hi');
  });
});

describe('link preview SSRF guard', () => {
  it('knows public from private addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::5', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001:db8::1']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '128.32.0.10', '2607:f140::1', '::ffff:8.8.8.8']) expect(isPublicAddress(ip), ip).toBe(true);
    expect(isPublicAddress('not-an-ip')).toBe(false);
  });

  it('rejects other schemes, private hosts, credentials and odd ports', () => {
    for (const u of ['file:///etc/passwd', 'ftp://example.com/x', 'javascript:alert(1)', 'http://localhost/', 'http://127.0.0.1/', 'http://0x7f000001/', 'http://2130706433/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'http://user:pw@example.com/', 'http://example.com:6379/', 'http://intranet/', 'http://printer.local/', 'nonsense']) {
      expect(() => checkUrl(u), u).toThrow(PreviewError);
    }
    expect(checkUrl('https://www.berkeley.edu/a#frag').toString()).toBe('https://www.berkeley.edu/a');
  });

  it('refuses a host whose DNS answer is private (rebinding guard)', async () => {
    const fake = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.7', family: 4 }];
    await expect(resolvePublic('sneaky.example.com', fake)).rejects.toThrow(PreviewError);
    const ok = async () => [{ address: '93.184.216.34', family: 4 }];
    await expect(resolvePublic('fine.example.com', ok)).resolves.toMatchObject({ address: '93.184.216.34' });
  });

  it('the endpoint blocks private targets without fetching them', async () => {
    const maya = await student(1);
    for (const u of ['http://127.0.0.1:4000/api/health', 'http://localhost/', 'http://169.254.169.254/', 'http://[::ffff:127.0.0.1]/', 'file:///etc/passwd']) {
      const res = await maya.agent.get('/api/links/preview').query({ url: u });
      expect(res.status, u).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
    expect((await request(app).get('/api/links/preview').query({ url: 'https://example.com' })).status).toBe(401);
  });

  it('parses Open Graph tags, caps the size and only takes HTML (local server, test-only override)', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/page') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>Fallback</title><meta property="og:title" content="Doe &amp; Moffitt hours"><meta name="description" content="Library hours for finals week"><meta property="og:image" content="/img.png"><meta property="og:site_name" content="UC Berkeley Library"></head></html>');
      } else if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/page' }); res.end();
      } else if (req.url === '/big') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<title>Big</title>${'x'.repeat(600 * 1024)}`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end('binary');
      }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const p = await fetchPreview(`${base}/page`, { allowPrivate: true });
      expect(p).toMatchObject({ title: 'Doe & Moffitt hours', description: 'Library hours for finals week', siteName: 'UC Berkeley Library', image: null }); // http image dropped (mixed content)
      const viaRedirect = await fetchPreview(`${base}/redirect`, { allowPrivate: true });
      expect(viaRedirect.title).toBe('Doe & Moffitt hours');
      expect(viaRedirect.url).toBe(`${base}/redirect`);
      const big = await fetchPreview(`${base}/big`, { allowPrivate: true });
      expect(big.title).toBe('Big');
      await expect(fetchPreview(`${base}/file.bin`, { allowPrivate: true })).rejects.toMatchObject({ code: 'no_preview' });
    } finally {
      server.close();
    }
    expect(parsePreview('<meta property="og:image" content="https://cdn.example.com/a.jpg">', 'https://example.com/x').image).toBe('https://cdn.example.com/a.jpg');
    expect(firstUrl('see https://example.com/a). thanks')).toBe('https://example.com/a');
  });
});

// ====================================================================== sending and reading

describe('messages', () => {
  it('sends, reads back in order with pagination, and is idempotent on clientId', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    const first = await send(maya, g._id, { clientId: 'c-1', text: '  Moffitt 4th floor at 7?\u0007 ' });
    expect(first.status).toBe(201);
    expect(first.body.message).toMatchObject({ type: 'text', text: 'Moffitt 4th floor at 7?', clientId: 'c-1', sender: { username: 'msg_1', name: 'Maya Okafor' }, blocked: false, deleted: false, edited: false, reactions: [] });
    const again = await send(maya, g._id, { clientId: 'c-1', text: 'Moffitt 4th floor at 7?' });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ duplicate: true, message: { id: first.body.message.id } });
    expect(await Message.countDocuments({ group: g._id })).toBe(1);

    for (let i = 0; i < 5; i += 1) expect((await send(jonah, g._id, `msg ${i}`)).status).toBe(201);
    const page = await maya.agent.get(`/api/groups/${g._id}/messages`).query({ limit: 3 });
    expect(page.status).toBe(200);
    expect(page.body.messages.map((m) => m.text)).toEqual(['msg 2', 'msg 3', 'msg 4']);
    expect(page.body.hasMore).toBe(true);
    const older = await maya.agent.get(`/api/groups/${g._id}/messages`).query({ limit: 3, before: page.body.messages[0].id });
    expect(older.body.messages.map((m) => m.text)).toEqual(['Moffitt 4th floor at 7?', 'msg 0', 'msg 1']);
    expect(older.body.hasMore).toBe(false);
    const newer = await maya.agent.get(`/api/groups/${g._id}/messages`).query({ after: older.body.messages[1].id });
    expect(newer.body.messages.map((m) => m.text)).toEqual(['msg 1', 'msg 2', 'msg 3', 'msg 4']);
    const around = await maya.agent.get(`/api/groups/${g._id}/messages`).query({ around: older.body.messages[2].id, limit: 3 });
    expect(around.body.messages.map((m) => m.text)).toEqual(['msg 0', 'msg 1', 'msg 2']);

    const lastMessage = (await Group.findById(g._id).lean()).lastMessage;
    expect(lastMessage.preview).toBe('msg 4');
  });

  it('validates input: empty, too long, unknown type, bad reply', async () => {
    const maya = await student(1);
    const g = await groupOf(maya);
    expect((await send(maya, g._id, '   ')).status).toBe(400);
    const long = await send(maya, g._id, 'x'.repeat(4001));
    expect(long.status).toBe(400);
    expect(long.body.code).toBe('too_long');
    expect((await send(maya, g._id, { type: 'session', text: 'x' })).status).toBe(400);
    expect((await send(maya, g._id, { text: 'hi', replyTo: new mongoose.Types.ObjectId().toString() })).status).toBe(400);
    expect((await send(maya, g._id, { type: 'spot', spotId: 'nope' })).status).toBe(400);
  });

  it('keeps private groups invisible and content members-only', async () => {
    const maya = await student(1);
    const outsider = await student(3);
    const secret = await groupOf(maya, [], { name: 'Moffitt crew', privacy: 'private' });
    const open = await groupOf(maya, [], { name: 'CS 61B Night Owls', privacy: 'public' });
    const missing = await outsider.agent.get(`/api/groups/${new mongoose.Types.ObjectId()}/messages`);
    const priv = await outsider.agent.get(`/api/groups/${secret._id}/messages`);
    expect(priv.status).toBe(404);
    expect(priv.body).toEqual(missing.body);
    expect((await send(outsider, secret._id, 'hi')).status).toBe(404);
    expect((await outsider.agent.get(`/api/groups/${secret._id}/shared`).query({ tab: 'photos' })).status).toBe(404);
    const pub = await outsider.agent.get(`/api/groups/${open._id}/messages`);
    expect(pub.status).toBe(403);
    expect(pub.body.code).toBe('not_member');
    expect((await request(app).get(`/api/groups/${open._id}/messages`)).status).toBe(401);
  });

  it('edits own text, deletes own or as admin, and empties deleted content', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    const m = (await send(jonah, g._id, 'Strada is packed')).body.message;
    expect((await maya.agent.patch(`/api/groups/${g._id}/messages/${m.id}`).send({ text: 'nope' })).status).toBe(403);
    const edited = await jonah.agent.patch(`/api/groups/${g._id}/messages/${m.id}`).send({ text: 'Strada is packed, try Free Speech Café' });
    expect(edited.status).toBe(200);
    expect(edited.body.message).toMatchObject({ text: 'Strada is packed, try Free Speech Café', edited: true });

    const other = (await send(maya, g._id, 'mine')).body.message;
    expect((await jonah.agent.delete(`/api/groups/${g._id}/messages/${other.id}`)).status).toBe(403); // member can't delete others
    const del = await maya.agent.delete(`/api/groups/${g._id}/messages/${m.id}`); // owner deletes Jonah's
    expect(del.status).toBe(200);
    expect(del.body.message).toMatchObject({ deleted: true, text: '', attachments: [], reactions: [] });
    expect((await jonah.agent.patch(`/api/groups/${g._id}/messages/${m.id}`).send({ text: 'x' })).status).toBe(409);
    const mine = await maya.agent.delete(`/api/groups/${g._id}/messages/${other.id}`);
    expect(mine.body.message.deleted).toBe(true);
    expect((await Group.findById(g._id).lean()).lastMessage.preview).toBe('Message deleted');
  });

  it('reacts (toggle), replies with a quote, pins with permission, forwards', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    const g2 = await groupOf(jonah, [], { name: 'Study buddies' });
    const m = (await send(maya, g._id, 'Main Stacks till close?')).body.message;

    const r1 = await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/reactions`).send({ emoji: 'thumbs_up' });
    expect(r1.body.message.reactions).toEqual([{ emoji: 'thumbs_up', count: 1, mine: true }]);
    await maya.agent.post(`/api/groups/${g._id}/messages/${m.id}/reactions`).send({ emoji: 'thumbs_up' });
    const r2 = await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/reactions`).send({ emoji: 'thumbs_up' });
    expect(r2.body.message.reactions).toEqual([{ emoji: 'thumbs_up', count: 1, mine: false }]);
    expect((await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/reactions`).send({ emoji: 'party' })).status).toBe(400);
    const who = await jonah.agent.get(`/api/groups/${g._id}/messages/${m.id}/reactions`);
    expect(who.body.reactions).toHaveLength(1);
    expect(who.body.reactions[0].users.map((u) => u.username)).toEqual(['msg_1']);
    // Room payloads carry no viewer-specific fields (mine, relationship); clients keep their own.
    const upd = await RealtimeEvent.findOne({ event: 'message:update', room: `group:${g._id}`, 'payload.message.id': m.id }).sort({ _id: -1 }).lean();
    expect(upd.payload.message.reactions).toEqual([{ emoji: 'thumbs_up', count: 1 }]);
    expect(upd.payload.message.sender).not.toHaveProperty('relationship');

    const reply = await send(jonah, g._id, { text: 'yes', replyTo: m.id });
    expect(reply.body.message.replyTo).toMatchObject({ id: m.id, senderName: 'Maya Okafor', preview: 'Main Stacks till close?', deleted: false });

    expect((await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/pin`)).status).toBe(403); // pin: admins by default
    const pinned = await maya.agent.post(`/api/groups/${g._id}/messages/${m.id}/pin`);
    expect(pinned.body.message.pinned).toBe(true);
    expect(await Message.exists({ group: g._id, type: 'system', 'system.kind': 'pinned' })).toBeTruthy();
    expect((await maya.agent.delete(`/api/groups/${g._id}/messages/${m.id}/pin`)).body.message.pinned).toBe(false);

    const fwd = await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/forward`).send({ toGroupIds: [String(g2._id)] });
    expect(fwd.status).toBe(201);
    expect(fwd.body.messages[0]).toMatchObject({ groupId: String(g2._id), text: 'Main Stacks till close?', forwarded: true, sender: { username: 'msg_2' } });
    // Can't forward into a group you're not in.
    expect((await maya.agent.post(`/api/groups/${g._id}/messages/${m.id}/forward`).send({ toGroupIds: [String(g2._id)] })).status).toBe(403);

    const rep = await jonah.agent.post(`/api/groups/${g._id}/messages/${m.id}/report`).send({ reason: 'Spam link' });
    expect(rep.status).toBe(201);
    expect(await Feedback.countDocuments({ kind: 'report' })).toBe(1);
  });

  it('shares spots and locations with the nearest spot found on the server', async () => {
    const maya = await student(1);
    const g = await groupOf(maya);
    const s = await send(maya, g._id, { type: 'spot', spotId: String(spot._id), text: 'here tonight' });
    expect(s.status).toBe(201);
    expect(s.body.message.spot).toMatchObject({ id: String(spot._id), name: 'Gardner Main Stacks', category: 'library', open: { status: 'open', label: 'Open 24 hours' }, lat: 37.8722, lng: -122.2595 });
    const loc = await send(maya, g._id, { type: 'location', location: { lat: 37.87221, lng: -122.25951, accuracy: 12, label: 'by the windows' } });
    expect(loc.body.message.location).toMatchObject({ lat: 37.87221, accuracy: 12, label: 'by the windows', nearestSpot: { id: String(spot._id), name: 'Gardner Main Stacks' } });
    const link = await send(maya, g._id, { type: 'link', text: 'look http://127.0.0.1/admin' });
    expect(link.body.message.link).toMatchObject({ url: 'http://127.0.0.1/admin', title: null }); // blocked target: link kept, nothing fetched
    const shared = await maya.agent.get(`/api/groups/${g._id}/shared`).query({ tab: 'spots' });
    expect(shared.body.items).toHaveLength(1);
    expect(shared.body.items[0]).toMatchObject({ senderName: 'Maya Okafor', spot: { name: 'Gardner Main Stacks' } });
    const links = await maya.agent.get(`/api/groups/${g._id}/shared`).query({ tab: 'links' });
    expect(links.body.items[0].link.url).toBe('http://127.0.0.1/admin');
  });

  it('searches by text, sender and type', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    await send(maya, g._id, 'Problem set 4 due Friday');
    await send(jonah, g._id, 'problem 3 is brutal (really)');
    await send(jonah, g._id, { type: 'spot', spotId: String(spot._id) });
    const q = await maya.agent.get(`/api/groups/${g._id}/search`).query({ q: 'problem' });
    expect(q.body.messages.map((m) => m.text)).toEqual(['problem 3 is brutal (really)', 'Problem set 4 due Friday']);
    expect((await maya.agent.get(`/api/groups/${g._id}/search`).query({ q: '(really' })).body.messages).toHaveLength(1); // regex chars escaped
    expect((await maya.agent.get(`/api/groups/${g._id}/search`).query({ q: 'problem', from: 'msg_2' })).body.messages).toHaveLength(1);
    expect((await maya.agent.get(`/api/groups/${g._id}/search`).query({ type: 'spot' })).body.messages).toHaveLength(1);
  });
});

// ====================================================================== reads, unread, mentions, notifications

describe('read receipts, unread counts and notifications', () => {
  it('counts unread, clears on read, reports readers and who has seen a message', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const g = await groupOf(maya, [jonah, priya]);
    const sent = [];
    for (const t of ['one', 'two', 'three']) sent.push((await send(jonah, g._id, t)).body.message);
    const u = await maya.agent.get('/api/chat/unread');
    expect(u.body).toMatchObject({ total: 3, groups: { [String(g._id)]: 3 } });
    const list = await maya.agent.get(`/api/groups/${g._id}/messages`);
    expect(list.body.firstUnreadId).toBe(sent[0].id);
    expect(list.body.readers[jonah.id]).toBe(sent[2].id); // the sender has read their own message

    const read1 = await maya.agent.post(`/api/groups/${g._id}/read`).send({ messageId: sent[1].id });
    expect(read1.body.unread).toBe(1);
    const read2 = await maya.agent.post(`/api/groups/${g._id}/read`).send({ messageId: sent[2].id });
    expect(read2.body.unread).toBe(0);
    // Reading an older message never moves the position back.
    expect((await maya.agent.post(`/api/groups/${g._id}/read`).send({ messageId: sent[0].id })).body.unread).toBe(0);
    expect((await maya.agent.get('/api/chat/unread')).body.total).toBe(0);
    const readEvents = await RealtimeEvent.find({ room: `group:${g._id}`, event: 'read' }).lean();
    expect(readEvents.map((e) => e.payload.messageId)).toEqual([sent[1].id, sent[2].id]);

    const seen = await jonah.agent.get(`/api/groups/${g._id}/messages/${sent[2].id}/seen`);
    expect(seen.body.users.map((x) => x.username)).toEqual(['msg_1']);

    // Muted chats still count but stay out of the total.
    await GroupMember.updateOne({ group: g._id, user: priya.user._id }, { $set: { mutedUntil: new Date(Date.now() + 3600e3) } });
    const pu = await priya.agent.get('/api/chat/unread');
    expect(pu.body.groups[String(g._id)]).toBe(3);
    expect(pu.body.total).toBe(0);
  });

  it('mentions resolve to members and notify even when muted; notify none stays silent', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const outsider = await student(4);
    const g = await groupOf(maya, [jonah, priya]);
    await GroupMember.updateOne({ group: g._id, user: jonah.user._id }, { $set: { mutedUntil: new Date('9999-12-31') } });
    await GroupMember.updateOne({ group: g._id, user: priya.user._id }, { $set: { notify: 'none' } });
    const res = await send(maya, g._id, { text: '@msg_2 @msg_3 @msg_4 are you at Doe?', mentions: [outsider.id] });
    expect(res.body.message.mentions.sort()).toEqual([jonah.id, priya.id].sort()); // outsider isn't a member
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'mentioned' })).toBe(1);
    expect(await Notification.findOne({ user: jonah.user._id })).toMatchObject({ title: 'Maya Okafor mentioned you in Econ 101A Midterm Grind', link: `/groups/${g._id}` });
    expect(await Notification.countDocuments({ user: priya.user._id })).toBe(0);
    expect(await Notification.countDocuments({ user: outsider.user._id })).toBe(0);
    const unread = await jonah.agent.get('/api/chat/unread');
    expect(unread.body.mentioned[String(g._id)]).toBe(true);
  });

  it('sends one new_message notification per group per burst', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    await send(maya, g._id, 'first');
    await send(maya, g._id, 'second');
    await send(maya, g._id, 'third');
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'new_message' })).toBe(1);
    expect(await Notification.findOne({ user: jonah.user._id })).toMatchObject({ title: 'New messages in Econ 101A Midterm Grind', body: 'Maya Okafor: first' });
    expect(await Notification.countDocuments({ user: maya.user._id })).toBe(0); // never notified about your own message
    await GroupMember.updateOne({ group: g._id, user: jonah.user._id }, { $set: { lastNotifiedAt: ago(3 * 60 * 1000) } });
    await send(maya, g._id, 'later');
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'new_message' })).toBe(2);
    // The global setting still applies.
    await User.updateOne({ _id: jonah.user._id }, { $set: { 'settings.notifications.types.new_message': { email: false, inApp: false } } });
    await GroupMember.updateOne({ group: g._id, user: jonah.user._id }, { $set: { lastNotifiedAt: ago(3 * 60 * 1000) } });
    await send(maya, g._id, 'even later');
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'new_message' })).toBe(2);
  });
});

// ====================================================================== rate limits and blocking

describe('slow mode, rate limit and blocking', () => {
  it('enforces slow mode for members (admins skip it) and 30 messages a minute', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah], { slowModeSec: 30 });
    expect((await send(jonah, g._id, 'one')).status).toBe(201);
    const slow = await send(jonah, g._id, 'two');
    expect(slow.status).toBe(429);
    expect(slow.body).toMatchObject({ code: 'slow_mode' });
    expect(slow.body.retryAfter).toBeGreaterThan(25);
    expect((await send(maya, g._id, 'a')).status).toBe(201);
    expect((await send(maya, g._id, 'b')).status).toBe(201);

    const g2 = await groupOf(maya, [], { name: 'Solo' });
    await Message.insertMany(Array.from({ length: MESSAGES_PER_MINUTE - 3 }, (_, i) => ({ group: g2._id, sender: maya.user._id, text: `x${i}`, createdAt: ago(10 * 1000) })));
    expect((await send(maya, g2._id, 'just under')).status).toBe(201);
    const limited = await send(maya, g2._id, 'over');
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('rate_limited');
    expect(limited.body.retryAfter).toBeGreaterThan(0);
  });

  it('shows messages from blocked people (either way) as placeholders, over REST and in published events', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const g = await groupOf(maya, [jonah, priya]);
    await blockUser(priya.user, jonah.user); // Priya blocked Jonah
    const sent = (await send(jonah, g._id, 'secret plan at Moffitt')).body.message;
    const asPriya = (await priya.agent.get(`/api/groups/${g._id}/messages`)).body.messages.find((m) => m.id === sent.id);
    expect(asPriya).toMatchObject({ blocked: true, text: '', sender: null, attachments: [], reactions: [] });
    const asMaya = (await maya.agent.get(`/api/groups/${g._id}/messages`)).body.messages.find((m) => m.id === sent.id);
    expect(asMaya).toMatchObject({ blocked: false, text: 'secret plan at Moffitt' });
    // Jonah (blocked by Priya) sees Priya's messages as placeholders too.
    const fromPriya = (await send(priya, g._id, 'hello all')).body.message;
    const asJonah = (await jonah.agent.get(`/api/groups/${g._id}/messages`)).body.messages.find((m) => m.id === fromPriya.id);
    expect(asJonah.blocked).toBe(true);

    // Socket copies: nothing with content in a room Priya is in.
    const events = await RealtimeEvent.find({ event: 'message:new', 'payload.message.id': sent.id }).lean();
    const toPriya = events.filter((e) => e.room === `user:${priya.id}` || e.room === `group:${g._id}`);
    expect(toPriya).toHaveLength(1);
    expect(toPriya[0].payload.message).toMatchObject({ blocked: true, text: '' });
    expect(events.find((e) => e.room === `user:${maya.id}`).payload.message.text).toBe('secret plan at Moffitt');
    // Priya's sync only returns her rooms, so no content leaks there either.
    const sync = await priya.agent.get('/api/chat/sync').query({ since: ago(60 * 1000).toISOString() });
    const synced = sync.body.events.filter((e) => e.payload?.message?.id === sent.id);
    expect(synced).toHaveLength(1);
    expect(synced[0].payload.message.text).toBe('');
    // No notification to Priya for Jonah's message, and it doesn't count as unread for her.
    expect(await Notification.countDocuments({ user: priya.user._id, body: /secret/ })).toBe(0);
    const unread = await priya.agent.get('/api/chat/unread');
    expect(unread.body.groups[String(g._id)] || 0).toBe(0);
  });

  it('turns off sending in a DM when either person blocked the other', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const dm = await Group.create({ name: '', isDirect: true, privacy: 'private', directKey: [maya.id, jonah.id].sort().join('_'), memberCount: 2 });
    await GroupMember.insertMany([{ group: dm._id, user: maya.user._id, role: 'member' }, { group: dm._id, user: jonah.user._id, role: 'member' }]);
    expect((await send(maya, dm._id, 'hey')).status).toBe(201);
    expect(await Notification.findOne({ user: jonah.user._id })).toMatchObject({ title: 'Maya Okafor sent you a message', body: 'hey' });
    await blockUser(jonah.user, maya.user);
    const res = await send(maya, dm._id, 'hello?');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('blocked');
  });

  it('sync only returns events from the viewer’s rooms', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const outsider = await student(3);
    const g = await groupOf(maya, [jonah]);
    await send(maya, g._id, 'members only');
    const since = ago(60 * 1000).toISOString();
    const mine = await jonah.agent.get('/api/chat/sync').query({ since });
    expect(mine.body.events.some((e) => e.event === 'message:new' && e.payload.message.text === 'members only')).toBe(true);
    const theirs = await outsider.agent.get('/api/chat/sync').query({ since });
    expect(theirs.body.events.some((e) => e.event === 'message:new')).toBe(false);
    expect((await jonah.agent.get('/api/chat/sync').query({ since: 'yesterday' })).status).toBe(400);
  });
});

// ====================================================================== uploads

describe('uploads and files', () => {
  it('strips EXIF from photos, serves bytes to members only, and sends up to 6 photos', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const outsider = await student(3);
    const g = await groupOf(maya, [jonah]);
    const up = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'IMG_2041.HEIC.jpg' }).set('Content-Type', 'image/jpeg').send(jpegWithExif());
    expect(up.status).toBe(201);
    expect(up.body.attachment).toMatchObject({ kind: 'photo', contentType: 'image/jpeg', width: 640, height: 480, name: 'IMG_2041.HEIC.jpg', url: `/api/files/${up.body.attachment.id}` });
    const stored = await ChatFile.findById(up.body.attachment.id).lean();
    expect(Buffer.from(stored.data.buffer || stored.data).includes(Buffer.from('SECRET-SERIAL'))).toBe(false);
    expect(stored.blobUrl).toBe(null);

    // Not sent yet: only the uploader can open it.
    expect((await maya.agent.get(up.body.attachment.url)).status).toBe(200);
    expect((await jonah.agent.get(up.body.attachment.url)).status).toBe(404);

    const msg = await send(maya, g._id, { type: 'photo', attachments: [{ id: up.body.attachment.id }], text: 'view from 3rd floor' });
    expect(msg.status).toBe(201);
    expect(msg.body.message).toMatchObject({ type: 'photo', text: 'view from 3rd floor', attachments: [{ kind: 'photo', width: 640, url: up.body.attachment.url }] });
    const file = await jonah.agent.get(up.body.attachment.url).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cache-control']).toBe('private, max-age=3600');
    expect(file.body.includes(Buffer.from('Exif'))).toBe(false);
    expect((await outsider.agent.get(up.body.attachment.url)).status).toBe(404);
    expect((await request(app).get(up.body.attachment.url)).status).toBe(401);

    // The same upload can't be sent twice; someone else's upload can't be sent at all.
    expect((await send(maya, g._id, { type: 'photo', attachments: [{ id: up.body.attachment.id }] })).status).toBe(400);
    const theirs = await jonah.agent.post(`/api/groups/${g._id}/uploads`).set('Content-Type', 'image/png').send(pngWithText());
    expect((await send(maya, g._id, { type: 'photo', attachments: [{ id: theirs.body.attachment.id }] })).status).toBe(400);
    expect((await send(maya, g._id, { type: 'photo', attachments: Array(7).fill({ id: theirs.body.attachment.id }) })).status).toBe(400);

    const photos = await jonah.agent.get(`/api/groups/${g._id}/shared`).query({ tab: 'photos' });
    expect(photos.body.items).toHaveLength(1);

    // Deleting the message deletes the stored file.
    await maya.agent.delete(`/api/groups/${g._id}/messages/${msg.body.message.id}`);
    expect(await ChatFile.exists({ _id: up.body.attachment.id })).toBe(null);
    expect((await jonah.agent.get(up.body.attachment.url)).status).toBe(404);
  });

  it('accepts files by their bytes (raw or multipart) and rejects disguised or oversized ones', async () => {
    const maya = await student(1);
    const g = await groupOf(maya);
    const pdf = await maya.agent.post(`/api/groups/${g._id}/uploads`).set('X-File-Name', encodeURIComponent('Problem Set 3.pdf')).set('Content-Type', 'application/octet-stream').send(Buffer.from('%PDF-1.7\n1 0 obj\n'));
    expect(pdf.status).toBe(201);
    expect(pdf.body.attachment).toMatchObject({ kind: 'file', name: 'Problem Set 3.pdf', contentType: 'application/pdf' });
    const sent = await send(maya, g._id, { type: 'file', attachments: [{ url: pdf.body.attachment.url }] });
    expect(sent.status).toBe(201);
    const dl = await maya.agent.get(pdf.body.attachment.url);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);

    const md = await maya.agent.post(`/api/groups/${g._id}/uploads`).attach('file', Buffer.from('# Midterm notes\n- elasticity'), 'notes.md');
    expect(md.status).toBe(201);
    expect(md.body.attachment).toMatchObject({ name: 'notes.md', contentType: 'text/markdown; charset=utf-8' });

    const fake = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'cat.png' }).set('Content-Type', 'image/png').send(Buffer.from('<svg onload=alert(1)>'));
    expect(fake.status).toBe(415);
    const exe = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'game.exe' }).set('Content-Type', 'application/octet-stream').send(Buffer.from('MZ\x90\x00'));
    expect(exe.status).toBe(415);
    const photoOnly = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'a.pdf', kind: 'photo' }).set('Content-Type', 'application/pdf').send(Buffer.from('%PDF-1.4'));
    expect(photoOnly.status).toBe(415);
    const big = Buffer.alloc(4 * 1024 * 1024 + 10, 0x41);
    big.write('%PDF-1.7', 0);
    const tooBig = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'big.pdf' }).set('Content-Type', 'application/pdf').send(big);
    expect(tooBig.status).toBe(413);
    const empty = await maya.agent.post(`/api/groups/${g._id}/uploads`).set('Content-Type', 'image/jpeg').send(Buffer.alloc(0));
    expect(empty.status).toBe(400);
  });

  it('limits uploads to 30 an hour', async () => {
    const maya = await student(1);
    const g = await groupOf(maya);
    await ChatFile.insertMany(Array.from({ length: 30 }, () => ({ owner: maya.user._id, group: g._id, kind: 'file', contentType: 'text/plain; charset=utf-8', name: 'a.txt', size: 1, data: Buffer.from('a') })));
    const res = await maya.agent.post(`/api/groups/${g._id}/uploads`).query({ name: 'b.txt' }).set('Content-Type', 'text/plain').send(Buffer.from('b'));
    expect(res.status).toBe(429);
  });
});

// ====================================================================== sessions, polls, live location, tick

describe('study sessions', () => {
  it('creates a session card, takes RSVPs, cancels, and lists public sessions for the map', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const g = await groupOf(maya, [jonah, priya]);
    const startsAt = new Date(Date.now() + 2 * 3600e3);
    const endsAt = new Date(startsAt.getTime() + 2 * 3600e3);
    const res = await jonah.agent.post(`/api/groups/${g._id}/sessions`).send({ spotId: String(spot._id), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), note: 'Bring the problem set' });
    expect(res.status).toBe(201);
    expect(res.body.message.type).toBe('session');
    expect(res.body.session).toMatchObject({ spot: { name: 'Gardner Main Stacks' }, note: 'Bring the problem set', counts: { going: 1, maybe: 0, no: 0 }, myRsvp: 'going', cancelled: false, createdBy: { username: 'msg_2' } });
    const sid = res.body.session.id;

    const rsvp = await maya.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'maybe' });
    expect(rsvp.body.session).toMatchObject({ counts: { going: 1, maybe: 1, no: 0 }, myRsvp: 'maybe' });
    expect((await maya.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'going' })).body.session.counts).toEqual({ going: 2, maybe: 0, no: 0 });
    expect((await maya.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'sure' })).status).toBe(400);
    const outsider = await student(4);
    expect((await outsider.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'going' })).status).toBe(403);

    const map = await outsider.agent.get('/api/sessions/upcoming').query({ scope: 'public-map' });
    expect(map.body.sessions).toHaveLength(1);
    expect(map.body.sessions[0]).toMatchObject({ spot: { name: 'Gardner Main Stacks' }, group: { name: 'Econ 101A Midterm Grind' }, goingCount: 2, note: '' });
    await Group.updateOne({ _id: g._id }, { $set: { privacy: 'private' } });
    expect((await outsider.agent.get('/api/sessions/upcoming').query({ scope: 'public-map' })).body.sessions).toHaveLength(0);
    expect((await maya.agent.get('/api/sessions/upcoming').query({ scope: 'mine' })).body.sessions).toHaveLength(1);

    expect((await priya.agent.delete(`/api/sessions/${sid}`)).status).toBe(403);
    const cancelled = await jonah.agent.delete(`/api/sessions/${sid}`);
    expect(cancelled.body.session.cancelled).toBe(true);
    expect((await maya.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'no' })).status).toBe(409);

    const bad = await jonah.agent.post(`/api/groups/${g._id}/sessions`).send({ spotId: String(spot._id), startsAt: endsAt.toISOString(), endsAt: startsAt.toISOString() });
    expect(bad.status).toBe(400);
    const past = await jonah.agent.post(`/api/groups/${g._id}/sessions`).send({ spotId: String(spot._id), startsAt: ago(3600e3).toISOString(), endsAt: new Date().toISOString() });
    expect(past.status).toBe(400);
  });

  it('the tick reminds going and maybe people once, up to 60 minutes ahead, respecting the per-group switch', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const g = await groupOf(maya, [jonah, priya]);
    const startsAt = new Date(Date.now() + 2 * 3600e3);
    const res = await maya.agent.post(`/api/groups/${g._id}/sessions`).send({ spotId: String(spot._id), startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 3600e3).toISOString() });
    const sid = res.body.session.id;
    await jonah.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'maybe' });
    await priya.agent.post(`/api/sessions/${sid}/rsvp`).send({ status: 'going' });
    await GroupMember.updateOne({ group: g._id, user: priya.user._id }, { $set: { sessionReminders: false } });

    expect((await runTick(new Date())).reminded).toBe(0); // 2 hours out: too early
    await StudySession.updateOne({ _id: sid }, { $set: { startsAt: new Date(Date.now() + 55 * 60e3) } }); // 60-minute look-ahead
    const t = await runTick(new Date());
    expect(t.reminded).toBe(2);
    const notes = await Notification.find({ type: 'group_session' }).lean();
    expect(notes.map((n) => String(n.user)).sort()).toEqual([maya.id, jonah.id].sort());
    expect(notes[0].title).toMatch(/^Study session at Gardner Main Stacks starts at \d{1,2}:\d{2} [AP]M$/);
    expect((await runTick(new Date())).reminded).toBe(0); // never twice
  });
});

describe('polls', () => {
  it('votes, changes votes, closes, and treats a passed closing time as closed before the tick runs', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    const res = await maya.agent.post(`/api/groups/${g._id}/polls`).send({ question: 'Where tonight?', options: [{ spotId: String(spot._id) }, { text: 'Strada', spotId: String(spot2._id) }, { text: 'Moffitt 5th' }] });
    expect(res.status).toBe(201);
    expect(res.body.poll).toMatchObject({ question: 'Where tonight?', multiple: false, closed: false, totalVoters: 0, options: [{ id: 'o1', text: 'Gardner Main Stacks', spot: { name: 'Gardner Main Stacks' }, votes: 0, mine: false }, { id: 'o2', text: 'Strada' }, { id: 'o3', spot: null }] });
    const pid = res.body.poll.id;
    expect((await jonah.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o1', 'o2'] })).status).toBe(400); // single choice
    expect((await jonah.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o9'] })).status).toBe(400);
    await jonah.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o1'] });
    const changed = await jonah.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o3'] });
    expect(changed.body.poll.options.map((o) => [o.votes, o.mine])).toEqual([[0, false], [0, false], [1, true]]);
    const both = await maya.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o3'] });
    expect(both.body.poll).toMatchObject({ totalVoters: 2 });
    expect(both.body.poll.options[2]).toMatchObject({ votes: 2, mine: true });
    // The chat message carries the poll too.
    const msgs = (await jonah.agent.get(`/api/groups/${g._id}/messages`)).body.messages;
    expect(msgs.find((m) => m.type === 'poll').poll.options[2]).toMatchObject({ votes: 2, mine: true });

    expect((await jonah.agent.post(`/api/polls/${pid}/close`)).status).toBe(403);
    expect((await maya.agent.post(`/api/polls/${pid}/close`)).body.poll.closed).toBe(true);
    expect((await jonah.agent.post(`/api/polls/${pid}/vote`).send({ optionIds: ['o1'] })).status).toBe(409);

    const timed = await maya.agent.post(`/api/groups/${g._id}/polls`).send({ question: 'Pizza after?', options: [{ text: 'Yes' }, { text: 'No' }], multiple: true, closesAt: new Date(Date.now() + 3600e3).toISOString() });
    const tid = timed.body.poll.id;
    expect((await jonah.agent.post(`/api/polls/${tid}/vote`).send({ optionIds: ['o1', 'o2'] })).body.poll.totalVoters).toBe(1);
    await Poll.updateOne({ _id: tid }, { $set: { closesAt: ago(1000) } });
    expect((await jonah.agent.get(`/api/polls/${tid}`)).body.poll.closed).toBe(true);
    expect((await jonah.agent.post(`/api/polls/${tid}/vote`).send({ optionIds: [] })).status).toBe(409);
    expect((await runTick(new Date())).pollsClosed).toBe(1);
    expect((await Poll.findById(tid).lean()).closedAt).toBeTruthy();

    expect((await maya.agent.post(`/api/groups/${g._id}/polls`).send({ question: 'One?', options: [{ text: 'A' }] })).status).toBe(400);
    expect((await maya.agent.post(`/api/groups/${g._id}/polls`).send({ question: 'Dupes?', options: [{ text: 'A' }, { text: 'a' }] })).status).toBe(400);
  });
});

describe('live location', () => {
  it('only the sender updates it, and it ends at its expiry on the server even before the tick', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const g = await groupOf(maya, [jonah]);
    const start = await maya.agent.post(`/api/groups/${g._id}/live`).send({ duration: '15m', lat: 37.8722, lng: -122.2595, accuracy: 20 });
    expect(start.status).toBe(201);
    const m = start.body.message;
    expect(m).toMatchObject({ type: 'live_location', live: { active: true, endedAt: null }, location: { lat: 37.8722, nearestSpot: { name: 'Gardner Main Stacks' } } });
    expect(new Date(m.live.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60e3);
    expect((await maya.agent.post(`/api/groups/${g._id}/live`).send({ duration: '3h', lat: 1, lng: 1 })).status).toBe(400);

    await Message.updateOne({ _id: m.id }, { $set: { 'live.updatedAt': ago(5000) } });
    const moved = await maya.agent.post(`/api/live/${m.id}`).send({ lat: 37.8693, lng: -122.2548 });
    expect(moved.status).toBe(200);
    expect(moved.body.message.location).toMatchObject({ lat: 37.8693, nearestSpot: { name: 'Caffe Strada' } });
    expect((await maya.agent.post(`/api/live/${m.id}`).send({ lat: 37.87, lng: -122.25 })).status).toBe(429); // 2 s between updates
    expect((await jonah.agent.post(`/api/live/${m.id}`).send({ lat: 0, lng: 0 })).status).toBe(403);

    await Message.updateOne({ _id: m.id }, { $set: { 'live.expiresAt': ago(1000), 'live.updatedAt': ago(10000) } });
    const late = await maya.agent.post(`/api/live/${m.id}`).send({ lat: 37.87, lng: -122.25 });
    expect(late.status).toBe(410);
    expect(late.body.code).toBe('ended');
    const seen = (await jonah.agent.get(`/api/groups/${g._id}/messages`)).body.messages.find((x) => x.id === m.id);
    expect(seen.live.active).toBe(false);
    expect((await runTick(new Date())).liveEnded).toBe(1);
    expect((await Message.findById(m.id).lean()).live.endedAt).toBeTruthy();

    // 'until_stopped' is capped at 8 hours; starting a new share ends the previous one; DELETE stops it.
    const a = (await maya.agent.post(`/api/groups/${g._id}/live`).send({ duration: 'until_stopped', lat: 37.87, lng: -122.25 })).body.message;
    expect(new Date(a.live.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(8 * 3600e3);
    const b = (await maya.agent.post(`/api/groups/${g._id}/live`).send({ duration: '1h', lat: 37.87, lng: -122.25 })).body.message;
    expect((await Message.findById(a.id).lean()).live.endedAt).toBeTruthy();
    const stopped = await maya.agent.delete(`/api/live/${b.id}`);
    expect(stopped.body.message.live.active).toBe(false);
  });
});

describe('cron tick endpoint', () => {
  it('needs the CRON_SECRET bearer token', async () => {
    const prev = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect((await request(app).get('/api/cron/tick').set('Authorization', 'Bearer ')).status).toBe(401);
      process.env.CRON_SECRET = 'test-secret-123';
      expect((await request(app).get('/api/cron/tick')).status).toBe(401);
      expect((await request(app).get('/api/cron/tick').set('Authorization', 'Bearer wrong-secret-12')).status).toBe(401);
      const ok = await request(app).get('/api/cron/tick').set('Authorization', 'Bearer test-secret-123');
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ ok: true, reminded: 0, liveEnded: 0, pollsClosed: 0 });
    } finally {
      if (prev === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prev;
    }
  });
});

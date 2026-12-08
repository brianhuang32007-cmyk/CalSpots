import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Spot } from '../models/Spot.js';
import { Image, Review, Feedback } from '../models/Activity.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { config, isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { notify } from '../lib/notify.js';
import { logEvent } from '../lib/events.js';
import { starRating } from '../lib/rating.js';
import { sendMail, mailMode } from '../lib/mailer.js';

const { ObjectId } = mongoose.Types;

// ---------------------------------------------------------------- Images
export const imagesRouter = Router();

imagesRouter.get('/:id', async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).end();
  const img = await Image.findById(req.params.id);
  // Screenshots attached to reports are private to the person who uploaded them.
  if (!img || (img.kind === 'screenshot' && !(req.user && img.owner?.equals(req.user._id)))) return res.status(404).end();
  res.set('Content-Type', img.contentType);
  res.set('Cache-Control', img.kind === 'screenshot' ? 'private, max-age=3600' : 'public, max-age=31536000, immutable');
  res.set('Cross-Origin-Resource-Policy', 'same-origin');
  res.send(img.data);
});

// ---------------------------------------------------------------- Reviews
export const reviewsRouter = Router();

const reviewSchema = z.object({
  rating: starRating(),
  text: z.string().trim().max(1000, 'Keep your review under 1,000 characters').optional().default(''),
  anonymous: z.boolean().optional(),
});

reviewsRouter.get('/spots/:id/reviews', async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const reviews = await Review.find({ spot: req.params.id }).sort({ createdAt: -1 }).limit(100).populate('user', 'username firstName lastName displayName blocked');
  const viewer = req.user;
  const visible = reviews.filter((r) => !(viewer && r.user && (viewer.blocked.some((b) => b.equals(r.user._id)) || r.user.blocked?.some((b) => b.equals(viewer._id)))));
  res.json({
    reviews: visible.map((r) => ({
      id: r._id.toString(), rating: r.rating, text: r.text, helpfulVotes: r.helpfulBy.length, createdAt: r.createdAt,
      author: !r.user ? 'Deleted user' : r.anonymous ? 'Anonymous student' : r.user.displayName || r.user.username,
      authorUsername: r.user && !r.anonymous ? r.user.username : null,
      mine: !!viewer && !!r.user && r.user._id.equals(viewer._id),
      markedHelpful: !!viewer && r.helpfulBy.some((id) => id.equals(viewer._id)),
    })),
  });
});

reviewsRouter.post('/spots/:id/reviews', requireAuth, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const spot = await Spot.findById(req.params.id);
  if (!spot || spot.inactive) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const parsed = reviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Check the highlighted fields.', fields: fieldErrors(parsed.error) });
  const anonymous = parsed.data.anonymous ?? req.user.resolvedSettings().privacy.anonymousReviews;
  const hasText = typeof req.body?.text === 'string';
  const review = await Review.findOneAndUpdate(
    { spot: spot._id, user: req.user._id },
    // A body without `text` is a rating-only update (star picker on posts): keep the viewer's existing text and anonymity.
    hasText || parsed.data.anonymous !== undefined
      ? { rating: parsed.data.rating, text: parsed.data.text, anonymous }
      : { $set: { rating: parsed.data.rating }, $setOnInsert: { text: '', anonymous } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await logEvent(req.user._id, spot._id, 'rate', { surface: 'details' });
  if (spot.createdBy && !spot.createdBy.equals(req.user._id)) {
    await notify(spot.createdBy, 'spot_reviewed', {
      title: `New review of ${spot.name}`,
      body: `${anonymous ? 'A student' : req.user.displayName || req.user.username} rated a spot you posted ${parsed.data.rating} out of 5.`,
      link: `/spots/${spot._id}`,
    });
  }
  res.status(201).json({ id: review._id.toString() });
});

reviewsRouter.post('/reviews/:id/helpful', requireAuth, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'That review doesn’t exist.' });
  const review = await Review.findById(req.params.id).populate('spot', 'name');
  if (!review) return res.status(404).json({ error: 'That review doesn’t exist.' });
  if (review.user?.equals(req.user._id)) return res.status(400).json({ error: 'You can’t mark your own review helpful.' });
  const already = review.helpfulBy.some((id) => id.equals(req.user._id));
  if (already) review.helpfulBy.pull(req.user._id);
  else review.helpfulBy.push(req.user._id);
  await review.save();
  if (!already && review.user) {
    await notify(review.user, 'review_helpful', { title: 'Your review was marked helpful', body: `Someone found your review of ${review.spot?.name || 'a spot'} helpful.`, link: `/spots/${review.spot?._id}` });
  }
  res.json({ helpful: !already, helpfulVotes: review.helpfulBy.length });
});

// ---------------------------------------------------------------- Feedback, problem reports, contact
export const feedbackRouter = Router();
const feedbackLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'You’ve sent a lot of messages. Try again in an hour.' } });

const feedbackSchema = z.object({
  kind: z.enum(['feedback', 'problem', 'report', 'contact']),
  message: z.string().trim().min(5, 'Write at least a few words').max(2000, 'Keep it under 2,000 characters'),
  subject: z.string().trim().max(120).optional().default(''),
  page: z.string().trim().max(300).optional().default(''),
  replyTo: z.union([z.literal(''), z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address')]).optional().default(''),
  screenshotId: z.union([z.string().regex(/^[a-f0-9]{24}$/), z.null()]).optional().default(null),
});

const LABELS = { feedback: 'Feedback', problem: 'Problem report', report: 'Report of a spot or user', contact: 'Message to the team' };

feedbackRouter.post('/', feedbackLimit, async (req, res) => {
  const parsed = feedbackSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Check the highlighted fields.', fields: fieldErrors(parsed.error) });
  const d = parsed.data;
  let screenshot = null;
  if (d.screenshotId) {
    const img = await Image.findOne({ _id: d.screenshotId, kind: 'screenshot', ...(req.user ? { owner: req.user._id } : { owner: null }) });
    if (!img) return res.status(400).json({ error: 'That screenshot couldn’t be found. Attach it again.' });
    screenshot = img._id;
  }
  const replyTo = d.replyTo || req.user?.email || '';
  const fb = await Feedback.create({ user: req.user?._id || null, kind: d.kind, message: d.message, subject: d.subject, page: d.page, replyTo, screenshot });
  // The team inbox is the account that sends CalSpots email.
  const team = config.smtp.user;
  if (team && mailMode() === 'smtp') {
    try {
      await sendMail({
        to: team,
        subject: `[CalSpots] ${LABELS[d.kind]}${d.subject ? `: ${d.subject}` : ''}`,
        text: [d.message, '', `From: ${req.user ? `@${req.user.username} (${req.user.email})` : 'signed-out visitor'}`, replyTo && `Reply to: ${replyTo}`, d.page && `Page: ${d.page}`, screenshot && `Screenshot saved (id ${screenshot})`, `Saved as feedback ${fb._id}`].filter(Boolean).join('\n'),
      });
    } catch (err) {
      console.error('[feedback] email failed:', err.message);
    }
  }
  res.status(201).json({ ok: true });
});

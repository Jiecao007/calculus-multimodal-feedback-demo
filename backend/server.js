/**
 * Local dev API for Learnvia Chatbot.
 * Exposes:
 *   POST /api/chat   – open-ended Socratic dialog (NEVER reveals the answer)
 *   POST /api/hint   – generates a single hint at the requested level (1/2/3)
 *
 * In production these can be deployed as Vercel serverless functions
 * (see /api/*.js mirrors).
 */
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleChat, handleHint, handleRetryFeedback } from './api/_handlers.js';
import { handleGuidedFeedback } from './api/guided-feedback.js';
import { handleVideoFeedback, needsVideoFeedbackGeneration } from './api/video-feedback.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.on('uncaughtException', (err) => {
  console.error('uncaught exception:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('unhandled rejection:', err);
});

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Parse an env-var style value as a positive integer, else return the fallback.
function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Build an Express middleware that rate-limits by client IP using in-memory
 * fixed-window buckets. Sets X-RateLimit-Limit / X-RateLimit-Remaining on every
 * response and starts an unref'd interval that evicts expired buckets, so state
 * is per-process and resets on restart.
 *
 * @param {object} options
 * @param {number} options.windowMs - Window length in milliseconds; also the cleanup cadence.
 * @param {number} options.max - Requests allowed per IP per window before rejecting.
 * @param {string} options.message - Error text returned in the 429 JSON body.
 * @returns {import('express').RequestHandler} Middleware that calls next() while under
 *          the limit and responds 429 {error: message} once the window's count exceeds max.
 */
function rateLimiter({ windowMs, max, message }) {
  const buckets = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  }, windowMs);
  cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) {
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

const apiLimiter = rateLimiter({
  windowMs: 10 * 60 * 1000,
  max: positiveInt(process.env.DEMO_API_LIMIT, 120),
  message: 'Too many demo API requests. Please try again later.',
});
const feedbackLimiter = rateLimiter({
  windowMs: 10 * 60 * 1000,
  max: positiveInt(process.env.DEMO_FEEDBACK_LIMIT, 12),
  message: 'Too many feedback generations. Please try again later.',
});
app.use('/api', apiLimiter);

// Socratic tutor chat. Body: {messages, problem, submission}; responds {content} or 500 {error}.
app.post('/api/chat', async (req, res) => {
  try {
    const out = await handleChat(req.body);
    res.json(out);
  } catch (err) {
    console.error('chat error:', err);
    res.status(500).json({ error: err.message || 'chat failed' });
  }
});

// One progressive hint. Body: {problem, level}; responds {title, hint, level} or 500 {error}.
app.post('/api/hint', async (req, res) => {
  try {
    const out = await handleHint(req.body);
    res.json(out);
  } catch (err) {
    console.error('hint error:', err);
    res.status(500).json({ error: err.message || 'hint failed' });
  }
});

// Guided feedback for a selected option. Body: {problem, selectedIndex};
// responds {source, knowledgeNeeded, reasoningPath} or 500 {error}.
app.post('/api/guided-feedback', async (req, res) => {
  try {
    const out = await handleGuidedFeedback(req.body);
    res.json(out);
  } catch (err) {
    console.error('guided feedback error:', err);
    res.status(500).json({ error: err.message || 'guided feedback failed' });
  }
});

/**
 * Middleware for POST /api/video-feedback: apply the strict feedback rate limit only
 * when the request would trigger fresh generation (cache miss). Cached responses — and
 * requests whose cache preflight itself fails — pass through under the general API limit.
 *
 * @param {import('express').Request} req - Body is the video-feedback payload
 *        ({problem, selectedIndex, studentResponse, feedbackVersion, variant}).
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>} Resolves after delegating to next() or to feedbackLimiter.
 */
async function limitOnlyNewFeedbackGeneration(req, res, next) {
  try {
    if (!(await needsVideoFeedbackGeneration(req.body))) return next();
  } catch (error) {
    console.warn('feedback cache preflight failed:', error.message);
    return next();
  }
  return feedbackLimiter(req, res, next);
}

// Full HTML feedback player (cached or freshly generated via the Python pipeline).
// Body: {problem, selectedIndex, studentResponse, feedbackVersion, variant};
// responds the feedback record ({html, format, cached, ...}) or 500 {error}.
app.post('/api/video-feedback', limitOnlyNewFeedbackGeneration, async (req, res) => {
  try {
    const out = await handleVideoFeedback(req.body);
    res.json(out);
  } catch (err) {
    console.error('video feedback error:', err);
    res.status(500).json({ error: err.message || 'video feedback failed' });
  }
});

// Judge a retry attempt inside the feedback player. Body: retry payload (question context,
// responses, stage); responds {generated, verdict, feedback} or 500 {error}.
app.post('/api/retry-feedback', async (req, res) => {
  try {
    const out = await handleRetryFeedback(req.body);
    res.json(out);
  } catch (err) {
    console.error('retry feedback error:', err);
    res.status(500).json({ error: err.message || 'retry feedback failed' });
  }
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

if (process.env.NODE_ENV === 'production') {
  const distDir = path.join(__dirname, '..', 'frontend', 'dist');
  app.use(express.static(distDir));
  app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

const PORT = process.env.PORT || 3002;
const HOST = process.env.HOST
  || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
app.listen(PORT, HOST, () => {
  console.log(`Learnvia Chatbot API → http://${HOST}:${PORT}`);
});

// Feedback cache read/write plus the process-wide in-flight dedup map. The map is shared
// mutable state between the generation core and the HTTP handlers — it lives ONLY here.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FEEDBACK_VERSION,
  ROUTE_PACK_DESIGN_VERSION,
  seedCacheDir,
} from './config.js';
import { cacheDirectoryFor } from './variants.js';

// cacheKey → Promise of the in-progress generation. Handlers set/delete entries so
// concurrent identical requests share one Python run instead of spawning duplicates.
export const inFlightGenerations = new Map();

/**
 * Read a cached feedback record from disk, checking the version's cache directory and then
 * (optionally) the read-only seed cache shipped with the repo. Entries must be HTML-format,
 * match the expected feedbackMode (when given), and carry an accepted designVersion; stale
 * or malformed entries are skipped. Read errors other than ENOENT are logged, not thrown.
 *
 * @param {string} cacheKey - Hex cache key; `${cacheKey}.json` is the file looked up.
 * @param {object} [options]
 * @param {?string} [options.feedbackMode] - Required 'correct'/'incorrect' tag, or null to
 *        accept either.
 * @param {number[]} [options.designVersions] - Accepted designVersion values
 *        (default: route-pack v3 only).
 * @param {string} [options.cacheDirectory] - Directory to read from (default: the default
 *        version's directory).
 * @param {boolean} [options.includeSeed] - Also fall back to the seed cache (default true).
 * @returns {Promise<?object>} The cached record spread with {source: 'feedback-cache',
 *          cached: true}, or null when no acceptable entry exists.
 */
export async function readCachedFeedback(cacheKey, {
  feedbackMode = null,
  designVersions = [ROUTE_PACK_DESIGN_VERSION],
  cacheDirectory = cacheDirectoryFor(DEFAULT_FEEDBACK_VERSION),
  includeSeed = true,
} = {}) {
  for (const directory of includeSeed ? [cacheDirectory, seedCacheDir] : [cacheDirectory]) {
    try {
      const raw = await fs.readFile(path.join(directory, `${cacheKey}.json`), 'utf8');
      const cached = JSON.parse(raw);
      if (
        cached?.format !== 'html'
        || typeof cached.html !== 'string'
        || (feedbackMode && cached.feedbackMode !== feedbackMode)
        || !designVersions.includes(cached.designVersion)
      ) continue;
      return { ...cached, source: 'feedback-cache', cached: true };
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`feedback cache read failed (${directory}):`, error.message);
      }
    }
  }
  return null;
}

/**
 * Persist a feedback record to the cache directory (created if missing). Writes
 * `${cacheKey}.json` via a temp file + rename so concurrent readers never see a partial
 * file, and mirrors HTML records to a `${cacheKey}.html` sibling for human review.
 *
 * @param {string} cacheKey - Hex cache key that names the files.
 * @param {object} feedback - Feedback record to serialize; when it has {format: 'html',
 *        html: string} the HTML mirror is also written.
 * @param {string} [cacheDirectory] - Target directory (default: the default version's).
 * @returns {Promise<void>} Resolves once both files are in place.
 */
export async function writeCachedFeedback(cacheKey, feedback, cacheDirectory = cacheDirectoryFor(DEFAULT_FEEDBACK_VERSION)) {
  await fs.mkdir(cacheDirectory, { recursive: true });
  const cachePath = path.join(cacheDirectory, `${cacheKey}.json`);
  const tempPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(feedback), 'utf8');
  await fs.rename(tempPath, cachePath);
  if (feedback?.format === 'html' && typeof feedback.html === 'string') {
    const htmlPath = path.join(cacheDirectory, `${cacheKey}.html`);
    const htmlTempPath = `${htmlPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(htmlTempPath, feedback.html, 'utf8');
    await fs.rename(htmlTempPath, htmlPath);
  }
}

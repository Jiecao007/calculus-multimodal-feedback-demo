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

export const inFlightGenerations = new Map();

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

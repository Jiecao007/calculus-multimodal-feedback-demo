// Problem/answer/image helpers: option labeling, correctness checks, and the source-image
// pipeline that feeds the Python generator.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_FEEDBACK_IMAGE_HOSTS,
  FEEDBACK_IMAGE_MIME_TYPES,
  MAX_FEEDBACK_IMAGE_BYTES,
  MAX_FEEDBACK_IMAGES_BYTES,
} from './config.js';

/**
 * Return the option object the student selected, or the synthetic free-response option
 * for free-response problems.
 *
 * @param {object} problem - Problem with `type`, `options`, and `freeResponseOption`.
 * @param {number} selectedIndex - Index into `problem.options` (ignored for free-response).
 * @returns {object|undefined} The selected option, or undefined when out of range.
 */
export function selectedOption(problem, selectedIndex) {
  if (problem?.type === 'free-response') return problem?.freeResponseOption;
  return problem?.options?.[selectedIndex];
}

// Map a 0-based option index to its display letter (0 → 'A').
function optionLetter(index) {
  return String.fromCharCode(65 + Number(index || 0));
}

/**
 * Text label for an answer option, for prompts and cache keys. Falls back to the option's
 * image alt text ("Option B — <alt>") when the option has no text label.
 *
 * @param {object} [option] - Option with `label` and optional `images` ({alt} entries).
 * @param {number} index - 0-based option index, used for the fallback letter.
 * @returns {string} Non-empty human-readable label.
 */
export function feedbackOptionLabel(option, index) {
  const text = String(option?.label || '').trim();
  if (text) return text;
  const visualDescription = (option?.images || [])
    .map((image) => String(image?.alt || '').trim())
    .filter(Boolean)
    .join(' ');
  return `Option ${optionLetter(index)} — ${visualDescription || '[image-only answer choice]'}`;
}

/**
 * The canonical correct-answer text for a problem: the free-response option label (or
 * `answer.value`) for free-response, else the labeled correct option.
 *
 * @param {object} problem - Problem with `type`, `options`/`correctIndex`, or
 *        `freeResponseOption`/`answer`.
 * @returns {string} Correct-answer text ('' when none is configured).
 */
export function correctAnswer(problem) {
  if (problem?.type === 'free-response') {
    return problem?.freeResponseOption?.label || problem?.answer?.value || '';
  }
  return feedbackOptionLabel(problem?.options?.[problem?.correctIndex], problem?.correctIndex);
}

/**
 * The student's answer as text: the free-response text itself, or the label of the chosen
 * multiple-choice option.
 *
 * @param {object} problem - Problem with `type` and `options`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @returns {string} Answer text ('' for an empty free response).
 */
export function studentResponseFor(problem, selectedIndex, studentResponse) {
  if (problem?.type === 'free-response') return studentResponse || '';
  return feedbackOptionLabel(selectedOption(problem, selectedIndex), selectedIndex);
}

/**
 * Lightweight local correctness check. Multiple choice compares indexes; free response
 * normalizes whitespace/minus signs/LaTeX noise and accepts an exact or substring match
 * against `answer.accepted` (or `answer.value`). The remote route classifier can override
 * this verdict for open responses.
 *
 * @param {object} problem - Problem with `type`, `correctIndex`, and `answer`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @returns {boolean} True when the response matches an accepted answer.
 */
export function isCorrectResponse(problem, selectedIndex, studentResponse) {
  if (problem?.type !== 'free-response') {
    return selectedIndex === problem?.correctIndex;
  }

  const normalize = (value) => String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[$\\{}\s]/g, '');
  const normalized = normalize(studentResponse);
  const accepted = problem?.answer?.accepted
    || [problem?.answer?.value].filter((answer) => answer != null);
  return accepted.some((answer) => {
    const expected = normalize(answer);
    return normalized === expected || normalized.includes(expected);
  });
}

/**
 * Labels for every answer option, in order, using the image-alt fallback labeling.
 *
 * @param {object} problem - Problem whose `options` are labeled.
 * @returns {string[]} One label per option ([] when there are none).
 */
export function optionLabels(problem) {
  return (problem?.options || []).map((option, index) => feedbackOptionLabel(option, index));
}

/**
 * Collect every question and option image reference on the problem, tagged with a stable
 * `field` id (e.g. 'question', 'option:2:image:1') and a human label for error messages.
 *
 * @param {object} problem - Problem with optional `questionImages` and per-option `images`.
 * @returns {{field: string, label: string, src: string}[]} Image sources in display order;
 *          entries without a `src` are skipped.
 */
export function feedbackImageSources(problem) {
  const sources = [];
  for (const [index, image] of (problem?.questionImages || []).entries()) {
    if (!image?.src) continue;
    sources.push({
      field: index === 0 ? 'question' : `question:image:${index}`,
      label: `Question figure${image.alt ? ` — ${image.alt}` : ''}`,
      src: image.src,
    });
  }
  for (const [optionIndex, option] of (problem?.options || []).entries()) {
    for (const [imageIndex, image] of (option?.images || []).entries()) {
      if (!image?.src) continue;
      sources.push({
        field: imageIndex === 0 ? `option:${optionIndex}` : `option:${optionIndex}:image:${imageIndex}`,
        label: `Option ${optionLetter(optionIndex)} figure${image.alt ? ` — ${image.alt}` : ''}`,
        src: image.src,
      });
    }
  }
  return sources;
}

// Default image hosts plus any set in FEEDBACK_IMAGE_HOST_ALLOWLIST (comma-separated).
function allowedFeedbackImageHosts() {
  const configured = String(process.env.FEEDBACK_IMAGE_HOST_ALLOWLIST || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_FEEDBACK_IMAGE_HOSTS, ...configured]);
}

/**
 * Validate and re-encode an image data URL (PNG/JPEG/WebP/GIF, ≤ 4 MB).
 *
 * @param {string} dataUrl - Candidate `data:image/...;base64,...` URL.
 * @returns {{dataUrl: string, byteLength: number}} Re-encoded data URL and its decoded size.
 * @throws {Error} When the URL is not an allowed image data URL or the size is out of range.
 */
function validateImageDataUrl(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error('Feedback images must be PNG, JPEG, WebP, or GIF data URLs.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_FEEDBACK_IMAGE_BYTES) {
    throw new Error('Each feedback source image must be between 1 byte and 4 MB.');
  }
  return { dataUrl: `data:${match[1]};base64,${bytes.toString('base64')}`, byteLength: bytes.length };
}

/**
 * Resolve one image source to a validated data URL. Data URLs are validated in place;
 * https URLs are fetched (15 s timeout, no redirects) but only from allow-listed hosts.
 *
 * @param {{field: string, label: string, src: string}} source - One feedbackImageSources
 *        entry; `label` is used in error messages.
 * @returns {Promise<{dataUrl: string, byteLength: number}>} Base64 data URL plus size.
 * @throws {Error} When the URL is invalid, the host is not allowed, the fetch fails or
 *         times out, or the content type/size is out of range.
 */
async function sourceImageAsDataUrl(source) {
  if (String(source.src).startsWith('data:')) return validateImageDataUrl(source.src);
  let url;
  try {
    url = new URL(source.src);
  } catch {
    throw new Error(`Invalid feedback source image URL for ${source.label}.`);
  }
  if (url.protocol !== 'https:' || !allowedFeedbackImageHosts().has(url.hostname.toLowerCase())) {
    throw new Error(`Feedback source image host is not allowed: ${url.hostname || source.src}`);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { redirect: 'error', signal: controller.signal });
    if (!response.ok) throw new Error(`Image request returned HTTP ${response.status}.`);
    const mimeType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!FEEDBACK_IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error(`Unsupported image content type: ${mimeType || 'unknown'}.`);
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_FEEDBACK_IMAGE_BYTES) throw new Error('Image is larger than 4 MB.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_FEEDBACK_IMAGE_BYTES) {
      throw new Error('Image must be between 1 byte and 4 MB.');
    }
    return {
      dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
      byteLength: bytes.length,
    };
  } catch (error) {
    throw new Error(`Could not load ${source.label}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch/validate every source image on the problem and encode them for the Python
 * generator. Performs network fetches for remote images (in parallel) and enforces the
 * 12 MB combined budget.
 *
 * @param {object} problem - Problem whose question/option images are collected.
 * @returns {Promise<{field: string, label: string, data_url: string}[]>} Encoded images
 *          in display order ([] when the problem has none).
 * @throws {Error} When any single image fails validation/fetch or the total exceeds 12 MB.
 */
export async function prepareFeedbackImages(problem) {
  const sources = feedbackImageSources(problem);
  if (!sources.length) return [];
  const encoded = await Promise.all(sources.map(async (source) => ({
    ...source,
    ...await sourceImageAsDataUrl(source),
  })));
  const totalBytes = encoded.reduce((sum, image) => sum + image.byteLength, 0);
  if (totalBytes > MAX_FEEDBACK_IMAGES_BYTES) {
    throw new Error('Feedback source images must total no more than 12 MB.');
  }
  return encoded.map(({ field, label, dataUrl }) => ({
    field,
    label,
    data_url: dataUrl,
  }));
}

/**
 * Write the encoded problem images to a temp JSON manifest for the Python generator's
 * --images-json flag. The caller is responsible for deleting the file afterwards.
 *
 * @param {object} problem - Problem whose images are prepared via prepareFeedbackImages.
 * @returns {Promise<?string>} Absolute manifest path, or null when the problem has no images.
 * @throws {Error} When image preparation fails (see prepareFeedbackImages).
 */
export async function writeFeedbackImagesManifest(problem) {
  const images = await prepareFeedbackImages(problem);
  if (!images.length) return null;
  const manifestPath = path.join(
    os.tmpdir(),
    `learnvia-feedback-images-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  await fs.writeFile(manifestPath, JSON.stringify(images));
  return manifestPath;
}

/**
 * Whitespace-normalized student answer text, used as the answer component of cache keys.
 *
 * @param {object} problem - Problem the answer belongs to.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @returns {string} Trimmed answer text with runs of whitespace collapsed to single spaces.
 */
export function normalizedStudentAnswer(problem, selectedIndex, studentResponse) {
  return String(studentResponseFor(problem, selectedIndex, studentResponse))
    .trim()
    .replace(/\s+/g, ' ');
}

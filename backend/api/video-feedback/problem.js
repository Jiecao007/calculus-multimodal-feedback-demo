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

export function selectedOption(problem, selectedIndex) {
  if (problem?.type === 'free-response') return problem?.freeResponseOption;
  return problem?.options?.[selectedIndex];
}

function optionLetter(index) {
  return String.fromCharCode(65 + Number(index || 0));
}

export function feedbackOptionLabel(option, index) {
  const text = String(option?.label || '').trim();
  if (text) return text;
  const visualDescription = (option?.images || [])
    .map((image) => String(image?.alt || '').trim())
    .filter(Boolean)
    .join(' ');
  return `Option ${optionLetter(index)} — ${visualDescription || '[image-only answer choice]'}`;
}

export function correctAnswer(problem) {
  if (problem?.type === 'free-response') {
    return problem?.freeResponseOption?.label || problem?.answer?.value || '';
  }
  return feedbackOptionLabel(problem?.options?.[problem?.correctIndex], problem?.correctIndex);
}

export function studentResponseFor(problem, selectedIndex, studentResponse) {
  if (problem?.type === 'free-response') return studentResponse || '';
  return feedbackOptionLabel(selectedOption(problem, selectedIndex), selectedIndex);
}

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

export function optionLabels(problem) {
  return (problem?.options || []).map((option, index) => feedbackOptionLabel(option, index));
}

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

function allowedFeedbackImageHosts() {
  const configured = String(process.env.FEEDBACK_IMAGE_HOST_ALLOWLIST || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_FEEDBACK_IMAGE_HOSTS, ...configured]);
}

function validateImageDataUrl(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error('Feedback images must be PNG, JPEG, WebP, or GIF data URLs.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_FEEDBACK_IMAGE_BYTES) {
    throw new Error('Each feedback source image must be between 1 byte and 4 MB.');
  }
  return { dataUrl: `data:${match[1]};base64,${bytes.toString('base64')}`, byteLength: bytes.length };
}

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

export function normalizedStudentAnswer(problem, selectedIndex, studentResponse) {
  return String(studentResponseFor(problem, selectedIndex, studentResponse))
    .trim()
    .replace(/\s+/g, ' ');
}

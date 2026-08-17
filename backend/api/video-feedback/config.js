// Env/model constants, design versions, and filesystem anchors shared by every
// video-feedback submodule.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// This module lives in api/video-feedback/, two levels below the backend root that
// holds feedback_generator/ and the caches.
export const projectRoot = path.resolve(__dirname, '..', '..');
export const generatorPath = path.join(projectRoot, 'feedback_generator', 'generate_feedback.py');
export const reviewCacheRoot = process.env.FEEDBACK_CACHE_DIR
  ? path.resolve(process.env.FEEDBACK_CACHE_DIR)
  : path.join(projectRoot, 'feedback_review_cache');
export const usesExplicitLegacyCacheDirectory = Boolean(process.env.FEEDBACK_CACHE_DIR);
export const seedCacheDir = path.join(projectRoot, 'feedback_cache_seed');
export const MAX_FEEDBACK_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_FEEDBACK_IMAGES_BYTES = 12 * 1024 * 1024;
export const FEEDBACK_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const DEFAULT_FEEDBACK_IMAGE_HOSTS = new Set(['d66ukmsdxccfj.cloudfront.net']);

// Route packs are the existing pre-generated players. Adaptive final feedback adds a
// response-specific Section 1 on top of a route pack, so it has its own cache version.
export const ROUTE_PACK_DESIGN_VERSION = 3;
export const ADAPTIVE_FEEDBACK_DESIGN_VERSION = 5;
export const CLAUDE_FEEDBACK_DESIGN_VERSION = 16;
export const OPENAI_FIVE_SECTION_DESIGN_VERSION = 22;
// The multi-agent comparison pipeline (Stage 1 diagnosis + Stage 2 four-agent fan-out) caches
// each provider/pattern combination separately, so it needs its own design version.
export const MULTI_AGENT_DESIGN_VERSION = 30;
export const DEFAULT_FEEDBACK_VERSION = 'openai-four-section';
export const FEEDBACK_VERSIONS = new Set([
  'openai-four-section',
  'openai-five-section',
  'claude-five-section',
  'multi-agent',
]);

// Default models for the multi-agent pipeline, resolved per stage provider. Kept independent
// of the single-path FEEDBACK_LLM_MODEL so the comparison grid stays stable and explicit.
// The optional *_STAGE2_MODEL overrides let Stage 1 (diagnosis, thinking-heavy) run a strong
// model while Stage 2 (section rendering from an authoritative blueprint) runs a cheaper one.
export const MULTIAGENT_OPENAI_MODEL = process.env.MULTIAGENT_OPENAI_MODEL || 'gpt-5.5';
export const MULTIAGENT_ANTHROPIC_MODEL = process.env.MULTIAGENT_ANTHROPIC_MODEL || 'claude-opus-5';
export const MULTIAGENT_OPENAI_STAGE2_MODEL =
  process.env.MULTIAGENT_OPENAI_STAGE2_MODEL || MULTIAGENT_OPENAI_MODEL;
export const MULTIAGENT_ANTHROPIC_STAGE2_MODEL =
  process.env.MULTIAGENT_ANTHROPIC_STAGE2_MODEL || MULTIAGENT_ANTHROPIC_MODEL;

/**
 * Resolve the Stage 1 (diagnosis) model id for a multi-agent stage provider.
 *
 * @param {string} provider - 'anthropic' or anything else (treated as OpenAI).
 * @returns {string} MULTIAGENT_ANTHROPIC_MODEL for 'anthropic', else MULTIAGENT_OPENAI_MODEL.
 */
export function multiAgentModelFor(provider) {
  return provider === 'anthropic' ? MULTIAGENT_ANTHROPIC_MODEL : MULTIAGENT_OPENAI_MODEL;
}

/**
 * Resolve the Stage 2 (section rendering) model id for a multi-agent stage provider.
 * Falls back to the Stage 1 model unless a *_STAGE2_MODEL env override is set.
 *
 * @param {string} provider - 'anthropic' or anything else (treated as OpenAI).
 * @returns {string} MULTIAGENT_ANTHROPIC_STAGE2_MODEL for 'anthropic',
 *          else MULTIAGENT_OPENAI_STAGE2_MODEL.
 */
export function multiAgentStage2ModelFor(provider) {
  return provider === 'anthropic' ? MULTIAGENT_ANTHROPIC_STAGE2_MODEL : MULTIAGENT_OPENAI_STAGE2_MODEL;
}

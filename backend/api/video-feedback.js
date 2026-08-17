// Barrel for the video-feedback subsystem. The implementation lives in ./video-feedback/;
// this file preserves the import surface used by server.js, the tests, and scripts/.
export {
  feedbackImageSources,
  feedbackOptionLabel,
  prepareFeedbackImages,
} from './video-feedback/problem.js';
export {
  adaptiveFeedbackCacheKey,
  legacyFeedbackCacheKey,
  multiAgentFeedbackCacheKey,
  normalizeFeedbackVersion,
  normalizeMultiAgentVariant,
  shouldBypassFeedbackCache,
} from './video-feedback/variants.js';
export { composeAdaptiveFeedbackHtml } from './video-feedback/generate.js';
export {
  default,
  handleVideoFeedback,
  needsVideoFeedbackGeneration,
  prewarmOpenResponseRoute,
} from './video-feedback/handlers.js';

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { fetchVideoFeedback } from '../api/videoFeedback';
import FeedbackFrame from './FeedbackFrame';

/**
 * Single embedded feedback player: owns the fetch of the generated HTML for a submitted
 * answer and renders it in the sandboxed FeedbackFrame, with loading and error states.
 * Refetches whenever the question, answer, version, or variant changes.
 *
 * @param {object} props
 * @param {?object} props.question - The problem being answered; null skips the fetch.
 * @param {?number} props.selectedIndex - Chosen option index (0 for free-response); null
 *   skips the fetch.
 * @param {string} [props.studentResponse] - Free-response text, when applicable.
 * @param {string} props.feedbackVersion - Pipeline id ('openai-four-section',
 *   'openai-five-section', 'multi-agent').
 * @param {?object} [props.variant=null] - Multi-agent variant descriptor; only set when
 *   rendered from the comparison grid.
 */
export default function VideoFeedbackPlayer({
  question,
  selectedIndex,
  studentResponse,
  feedbackVersion,
  variant = null,
}) {
  const [feedback, setFeedback] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');

  // A variant only exists for the multi-agent comparison grid; serialize it so the refetch
  // effect re-runs when the provider/pattern combination changes.
  const variantKey = useMemo(() => (variant ? JSON.stringify(variant) : ''), [variant]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setStatus('loading');
      setError('');
      setFeedback(null);

      try {
        const data = await fetchVideoFeedback({
          problem: question, selectedIndex, studentResponse, feedbackVersion, variant,
        });
        if (!cancelled) {
          setFeedback(data);
          setStatus('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Could not generate feedback.');
          setStatus('error');
        }
      }
    }

    if (question && selectedIndex != null) load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question, selectedIndex, studentResponse, feedbackVersion, variantKey]);

  return (
    <section className="video-feedback video-feedback--embedded">
      {status === 'loading' && (
        <div className="video-feedback__loading">
          Running the original Python feedback generator...
        </div>
      )}

      {status === 'error' && (
        <div className="video-feedback__error">
          <AlertCircle size={18} />
          <div>
            <strong>Original generator could not run.</strong>
            <p>{error}</p>
          </div>
        </div>
      )}

      {status === 'ready' && feedback?.format === 'html' && (
        <FeedbackFrame html={feedback.html} />
      )}
    </section>
  );
}

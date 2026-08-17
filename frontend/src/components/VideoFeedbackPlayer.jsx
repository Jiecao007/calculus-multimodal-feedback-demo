import { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { fetchVideoFeedback } from '../api/videoFeedback';
import FeedbackFrame from './FeedbackFrame';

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

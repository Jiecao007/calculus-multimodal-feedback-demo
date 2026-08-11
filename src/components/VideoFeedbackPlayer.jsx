import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { fetchVideoFeedback } from '../api/videoFeedback';

export default function VideoFeedbackPlayer({ question, selectedIndex, studentResponse, feedbackVersion }) {
  const [feedback, setFeedback] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setStatus('loading');
      setError('');
      setFeedback(null);

      try {
        const data = await fetchVideoFeedback({
          problem: question, selectedIndex, studentResponse, feedbackVersion,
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
  }, [question, selectedIndex, studentResponse, feedbackVersion]);

  function syncIframeHeight(event) {
    const iframe = event.currentTarget;
    const doc = iframe.contentDocument;
    if (!doc) return;

    iframe._feedbackResizeObserver?.disconnect();
    const resize = () => {
      const height = Math.max(
        720,
        doc.documentElement?.scrollHeight || 0,
        doc.body?.scrollHeight || 0,
      );
      iframe.style.height = `${height}px`;
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(doc.documentElement);
    iframe._feedbackResizeObserver = observer;
  }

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
        <iframe
          className="video-feedback__iframe"
          title="Generated video feedback"
          srcDoc={feedback.html}
          sandbox="allow-scripts allow-same-origin allow-forms"
          onLoad={syncIframeHeight}
        />
      )}
    </section>
  );
}

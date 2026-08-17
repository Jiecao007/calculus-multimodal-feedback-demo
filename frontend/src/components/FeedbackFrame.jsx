/**
 * The sandboxed feedback-player iframe, shared by the single player, the comparison card
 * preview, and the expand modal.
 *
 * @param {object} props
 * @param {string} props.html - Complete player document, injected via srcDoc.
 * @param {boolean} [props.autoGrow=true] - Size the iframe to its content (used
 *   full-width); the inline card preview turns it off and uses a fixed viewport height.
 * @param {string} [props.className=''] - Extra class(es) appended to the iframe.
 */
export default function FeedbackFrame({ html, autoGrow = true, className = '' }) {
  // Track the loaded document's height (min 720px) so the iframe never scrolls internally.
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
    <iframe
      className={`video-feedback__iframe ${className}`.trim()}
      title="Generated video feedback"
      srcDoc={html}
      sandbox="allow-scripts allow-same-origin allow-forms"
      onLoad={autoGrow ? syncIframeHeight : undefined}
    />
  );
}

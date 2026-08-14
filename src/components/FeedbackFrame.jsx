// The sandboxed feedback-player iframe, shared by the single player, the comparison card
// preview, and the expand modal. `autoGrow` sizes the iframe to its content (used full-width);
// the inline card preview turns it off and uses a fixed viewport height instead.
export default function FeedbackFrame({ html, autoGrow = true, className = '' }) {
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

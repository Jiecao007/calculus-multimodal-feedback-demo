import { useEffect } from 'react';
import { X } from 'lucide-react';

// Lightweight full-screen overlay used to expand a feedback variant or show its diagnosis.
export default function Modal({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div className="ma-modal" role="presentation" onClick={onClose}>
      <div
        className={`ma-modal__dialog${wide ? ' ma-modal__dialog--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="ma-modal__head">
          <strong>{title}</strong>
          <button type="button" className="ma-modal__close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="ma-modal__body">{children}</div>
      </div>
    </div>
  );
}

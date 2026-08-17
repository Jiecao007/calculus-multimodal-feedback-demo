import { useEffect } from 'react';
import { X } from 'lucide-react';

/**
 * Lightweight full-screen overlay used to expand a feedback variant or show its diagnosis.
 * Closes on Escape or backdrop click, and locks body scroll while open.
 *
 * @param {object} props
 * @param {string} props.title - Dialog header text.
 * @param {() => void} props.onClose - Called on Escape, backdrop click, or the X button.
 * @param {import('react').ReactNode} props.children - Dialog body content.
 * @param {boolean} [props.wide=false] - Use the wider dialog (for the expanded player).
 */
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

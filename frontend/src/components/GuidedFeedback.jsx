import { useEffect, useState } from 'react';
import { BookOpenCheck, Route, Sparkles } from 'lucide-react';
import MathText from './MathText';
import { fetchGuidedFeedback } from '../api/guidedFeedback';

// Canned per-question copy shown while loading and kept when the API is unavailable.
function getFallback(question) {
  if (question?.id?.includes('rewrite-fa')) {
    return {
      knowledgeNeeded: 'Function notation and substitution: $f(a)$ means replace every $x$ in $f(x)=5x+3$ with $a$, not with a number like $5$.',
      reasoningPath: 'Start from $f(x)=5x+3$. Keep the structure $5(\\text{input})+3$, then replace the input $x$ with $a$, giving $5a+3$.',
    };
  }

  if (question?.id?.includes('evaluate')) {
    return {
      knowledgeNeeded: 'Function evaluation for a quadratic function: to find $f(-3)$ in $f(x)=x^2-5x+1$, substitute $-3$ for every $x$, and keep parentheses around the negative input.',
      reasoningPath: 'Start from $f(x)=x^2-5x+1$. Replace each $x$ with $-3$: $(-3)^2-5(-3)+1$. Then evaluate the square and product before adding.',
    };
  }

  return {
    knowledgeNeeded: 'Use the specific function rule named in the problem and identify what input is being substituted.',
    reasoningPath: 'Replace the input variable with the requested value or symbol, then simplify the resulting expression step by step.',
  };
}

/**
 * "Knowledge needed / reasoning path" guided-feedback card shown after an answer is
 * submitted. Owns the fetch from /api/guided-feedback (seeded with, and falling back to,
 * canned per-question copy) and a toggle that reveals the full option explanation.
 *
 * @param {object} props
 * @param {object} props.question - The problem being answered.
 * @param {?number} props.selectedIndex - The chosen option index; null skips the fetch.
 * @param {object} props.selectedOption - The chosen option; its `explanation` renders in
 *   the "Reveal full explanation" section.
 */
export default function GuidedFeedback({ question, selectedIndex, selectedOption }) {
  const [feedback, setFeedback] = useState(() => getFallback(question));
  const [status, setStatus] = useState('idle');
  const [showFull, setShowFull] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setStatus('loading');
      setShowFull(false);
      const fallback = getFallback(question);
      try {
        const data = await fetchGuidedFeedback({ problem: question, selectedIndex });
        if (!cancelled) {
          setFeedback({ ...fallback, ...data });
          setStatus(data.source === 'fallback' ? 'fallback' : 'ready');
        }
      } catch {
        if (!cancelled) {
          setFeedback(fallback);
          setStatus('fallback');
        }
      }
    }

    if (question && selectedIndex != null) load();
    return () => {
      cancelled = true;
    };
  }, [question, selectedIndex]);

  return (
    <section className="guided-feedback">
      <div className="guided-feedback__head">
        <div>
          <p className="guided-feedback__eyebrow">Guided feedback</p>
          <h3>Knowledge and strategy</h3>
        </div>
        <span className="guided-feedback__badge">
          <Sparkles size={13} />
          {status === 'loading' ? 'Generating' : status === 'ready' ? 'OpenAI' : 'Guided'}
        </span>
      </div>

      <div className="guided-feedback__steps">
        <article className="guided-step">
          <BookOpenCheck size={17} />
          <div>
            <h4>Knowledge needed</h4>
            <p><MathText text={feedback.knowledgeNeeded} /></p>
          </div>
        </article>
        <article className="guided-step">
          <Route size={17} />
          <div>
            <h4>Reasoning path</h4>
            <p><MathText text={feedback.reasoningPath} /></p>
          </div>
        </article>
      </div>

      <button className="btn btn-ghost guided-feedback__reveal" onClick={() => setShowFull((value) => !value)}>
        {showFull ? 'Hide full explanation' : 'Reveal full explanation'}
      </button>

      {showFull && (
        <div className="guided-feedback__full">
          <MathText text={selectedOption.explanation} />
        </div>
      )}
    </section>
  );
}

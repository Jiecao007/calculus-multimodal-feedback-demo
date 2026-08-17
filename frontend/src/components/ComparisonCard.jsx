import { useEffect, useMemo, useState } from 'react';
import {
  Play, Maximize2, Stethoscope, Clock, AlertCircle, RotateCw,
} from 'lucide-react';
import { fetchVideoFeedback } from '../api/videoFeedback';
import FeedbackFrame from './FeedbackFrame';
import Modal from './Modal';
import DiagnosisView from './DiagnosisView';

// Format milliseconds as '1.2s'; em dash when unknown.
function secs(ms) {
  return ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`;
}

// Compact token-count label ('1.3k tok' / '820 tok'), or null when the total is unknown.
function tok(tokens) {
  const total = tokens?.total;
  if (total == null) return null;
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k tok` : `${total} tok`;
}

/**
 * One variant of the comparison grid: it owns its own fetch state, keeps an inline preview
 * playing, shows Stage 1 / Stage 2 timing, and offers Expand (full-screen) and Diagnosis
 * (the Stage 1 blueprint) modals. Fetches only once armed; disarming resets it to idle.
 *
 * @param {object} props
 * @param {object} props.question - The problem being answered.
 * @param {number} props.selectedIndex - The student's chosen option index.
 * @param {string} [props.studentResponse] - Free-response text, if any.
 * @param {object} props.variant - Variant descriptor sent to the API
 *   ({pattern, stage1Provider, stage2Provider, stage1N}).
 * @param {string} props.patternLabel - Human label for the Stage 1 pattern.
 * @param {string} props.stage1Label - Model label for Stage 1 (e.g. 'Claude').
 * @param {string} props.stage2Label - Model label for Stage 2.
 * @param {boolean} props.armed - Whether the card may fetch; false shows a Generate button.
 * @param {() => void} props.onArm - Called when the user arms the card.
 */
export default function ComparisonCard({
  question,
  selectedIndex,
  studentResponse,
  variant,
  patternLabel,
  stage1Label,
  stage2Label,
  armed,
  onArm,
}) {
  const [feedback, setFeedback] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // 'expand' | 'diagnosis' | null
  const [runId, setRunId] = useState(0); // bumped by the header button to force a re-run

  const variantKey = useMemo(() => JSON.stringify(variant), [variant]);

  const runCard = () => {
    if (status === 'loading') return;
    if (!armed) onArm();
    else setRunId((n) => n + 1);
  };

  useEffect(() => {
    let cancelled = false;

    if (!armed) {
      setStatus('idle');
      setFeedback(null);
      setError('');
      setModal(null);
      return undefined;
    }

    async function load() {
      setStatus('loading');
      setError('');
      setModal(null);
      try {
        const data = await fetchVideoFeedback({
          problem: question,
          selectedIndex,
          studentResponse,
          feedbackVersion: 'multi-agent',
          variant,
        });
        if (!cancelled) {
          setFeedback(data);
          setStatus('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Could not generate this variant.');
          setStatus('error');
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armed, runId, variantKey, question, selectedIndex, studentResponse]);

  const meta = feedback?.multiAgentMeta;

  return (
    <article className="feedback-compare__card">
      <header className="feedback-compare__label">
        <div className="feedback-compare__label-row">
          <span className="feedback-compare__pattern">{patternLabel}</span>
          <button
            type="button"
            className="ma-btn ma-btn--run"
            onClick={runCard}
            disabled={status === 'loading'}
            title={status === 'idle' ? 'Run this variant' : 'Re-run this variant'}
          >
            {status === 'idle'
              ? <><Play size={13} /> Run</>
              : <><RotateCw size={13} className={status === 'loading' ? 'ma-spin' : undefined} /> {status === 'loading' ? 'Running…' : 'Re-run'}</>}
          </button>
        </div>
        <span className="feedback-compare__flow">
          <span className="tag-model tag-model--s1">{stage1Label}</span>
          <span className="feedback-compare__arrow">
            diagnosis{tok(meta?.stage1?.tokens) ? ` (${tok(meta.stage1.tokens)})` : ''} →
          </span>
          <span className="tag-model tag-model--s2">{stage2Label}</span>
          <span className="feedback-compare__arrow">
            sections{tok(meta?.stage2?.tokens) ? ` (${tok(meta.stage2.tokens)})` : ''}
          </span>
        </span>
      </header>

      {status === 'idle' && (
        <button type="button" className="video-feedback__generate" onClick={onArm}>
          <Play size={16} />
          Generate this variant
        </button>
      )}

      {status === 'loading' && (
        <div className="video-feedback__loading">Running the multi-agent pipeline…</div>
      )}

      {status === 'error' && (
        <div className="video-feedback__error">
          <AlertCircle size={18} />
          <div>
            <strong>This variant could not run.</strong>
            <p>{error}</p>
          </div>
        </div>
      )}

      {status === 'ready' && feedback?.format === 'html' && (
        <>
          <div className="feedback-compare__toolbar">
            <span className="ma-timing" title="Generation time per stage">
              <Clock size={13} />
              S1 {secs(meta?.stage1?.ms)} · S2 {secs(meta?.stage2?.ms)} · Audio {secs(meta?.audio_ms)}
              {' · '}<strong>Total {secs(meta?.total_ms)}</strong>
              {meta?.stage1?.candidates > 1 ? ` · BoN×${meta.stage1.candidates}` : ''}
            </span>
            <span className="feedback-compare__actions">
              <button type="button" className="ma-btn" onClick={() => setModal('diagnosis')}>
                <Stethoscope size={14} /> Diagnosis
              </button>
              <button type="button" className="ma-btn" onClick={() => setModal('expand')}>
                <Maximize2 size={14} /> Expand
              </button>
            </span>
          </div>
          <div className="feedback-frame feedback-frame--inline">
            <FeedbackFrame html={feedback.html} autoGrow={false} className="video-feedback__iframe--inline" />
          </div>
        </>
      )}

      {modal === 'expand' && (
        <Modal
          title={`${patternLabel} · ${stage1Label} diagnosis → ${stage2Label} sections`}
          onClose={() => setModal(null)}
          wide
        >
          <div className="feedback-frame feedback-frame--modal">
            <FeedbackFrame html={feedback.html} />
          </div>
        </Modal>
      )}

      {modal === 'diagnosis' && (
        <Modal title="Stage 1 diagnosis blueprint" onClose={() => setModal(null)}>
          <DiagnosisView meta={meta} />
        </Modal>
      )}
    </article>
  );
}

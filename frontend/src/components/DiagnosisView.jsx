import { Scale, Clock } from 'lucide-react';
import MathText from './MathText';

const DIAGNOSIS_FIELDS = [
  ['response_reading', 'How it read the response'],
  ['productive_part', 'Productive part (kept)'],
  ['first_decisive_mismatch', 'First decisive mismatch'],
  ['teaching_hinge', 'Teaching hinge'],
  ['why_it_changes_reasoning', 'Why it changes the reasoning'],
  ['target_reasoning', 'Target reasoning'],
  ['inference_boundary', 'Inference boundary'],
];

// Format milliseconds as '1.2s'; em dash when unknown.
function secs(ms) {
  return ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`;
}

function providerLabel(provider) {
  return provider === 'anthropic' ? 'Claude' : 'ChatGPT';
}

// '1.2k tokens (0.9k in / 0.3k out)' label, or null when the total is unknown.
function tokDetail(tokens) {
  if (tokens?.total == null) return null;
  const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return `${fmt(tokens.total)} tokens (${fmt(tokens.input)} in / ${fmt(tokens.output)} out)`;
}

/**
 * Render the Stage 1 CORE_BLUEPRINT so you can see how the diagnosis was produced — the
 * exact reading, the decisive error, the teaching bridge, the planned sections/visual, and
 * (for Best-of-N) how many candidates ran and why the judge picked this one. Also shows
 * per-stage timing, model, and token usage.
 *
 * @param {object} props
 * @param {?object} props.meta - multiAgentMeta from the video-feedback response
 *   ({stage1, stage2, blueprint, audio_ms, total_ms}, or {error}). Missing meta renders an
 *   empty-state line; an error meta renders the error message.
 */
export default function DiagnosisView({ meta }) {
  if (!meta) return <p className="diagnosis-view__empty">No diagnosis metadata was returned.</p>;
  if (meta.error) return <p className="diagnosis-view__empty" style={{ color: '#dc2626' }}>Error: {meta.error}</p>;
  const blueprint = meta.blueprint || {};
  const diagnosis = blueprint.diagnosis || {};
  const visual = blueprint.visual_plan || {};
  const stage1 = meta.stage1 || {};
  const stage2 = meta.stage2 || {};

  return (
    <div className="diagnosis-view">
      <div className="diagnosis-view__timing">
        <span><Clock size={13} /> Stage 1 diagnosis <strong>{secs(stage1.ms)}</strong> · {providerLabel(stage1.provider)} ({stage1.model}){tokDetail(stage1.tokens) ? <> · {tokDetail(stage1.tokens)}</> : null}</span>
        <span><Clock size={13} /> Stage 2 sections <strong>{secs(stage2.ms)}</strong> · {providerLabel(stage2.provider)} ({stage2.model}){tokDetail(stage2.tokens) ? <> · {tokDetail(stage2.tokens)}</> : null}</span>
        <span><Clock size={13} /> Audio (TTS) <strong>{secs(meta.audio_ms)}</strong></span>
        <span><Clock size={13} /> Total <strong>{secs(meta.total_ms)}</strong></span>
      </div>

      {stage1.candidates > 1 && (
        <div className="diagnosis-view__judge">
          <Scale size={14} />
          <div>
            <strong>Best-of-{stage1.candidates} + Judge.</strong>{' '}
            {stage1.judge_reason
              ? <>The judge selected this blueprint: “{stage1.judge_reason}”</>
              : 'The judge selected this blueprint.'}
          </div>
        </div>
      )}

      {blueprint.title && <h4 className="diagnosis-view__title"><MathText text={blueprint.title} /></h4>}

      <dl className="diagnosis-view__grid">
        {DIAGNOSIS_FIELDS.map(([field, label]) => (
          diagnosis[field] ? (
            <div className="diagnosis-view__row" key={field}>
              <dt>{label}</dt>
              <dd><MathText text={diagnosis[field]} /></dd>
            </div>
          ) : null
        ))}
      </dl>

      {Array.isArray(blueprint.scenes) && blueprint.scenes.length > 0 && (
        <>
          <h5 className="diagnosis-view__subhead">Planned sections (Detect → Learn → Correct → Reveal)</h5>
          <ol className="diagnosis-view__scenes">
            {blueprint.scenes.map((scene) => (
              <li key={scene.id}>
                <strong>{scene.tag || scene.id}</strong>
                {scene.purpose ? <> — <MathText text={scene.purpose} /></> : null}
              </li>
            ))}
          </ol>
        </>
      )}

      {(visual.engine || visual.target_relationship) && (
        <>
          <h5 className="diagnosis-view__subhead">Task-native visual</h5>
          <p className="diagnosis-view__visual">
            <span className="tag-model">{visual.engine || 'visual'}</span>
            {visual.scene ? ` on ${visual.scene}` : ''}{visual.role ? ` · ${visual.role}` : ''}
            {visual.target_relationship ? <> — <MathText text={visual.target_relationship} /></> : null}
          </p>
        </>
      )}

      {blueprint.reveal_answer && (
        <p className="diagnosis-view__answer">
          <strong>Gated answer (Reveal only):</strong> <MathText text={blueprint.reveal_answer} />
        </p>
      )}
    </div>
  );
}

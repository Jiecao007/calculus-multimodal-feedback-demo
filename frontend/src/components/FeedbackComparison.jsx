import { useMemo, useState } from 'react';
import { Play, Layers } from 'lucide-react';
import ComparisonCard from './ComparisonCard';

// Friendly names for the two providers the grid compares.
const PROVIDER_LABEL = { openai: 'ChatGPT', anthropic: 'Claude' };
const STAGE_PROVIDERS = ['anthropic', 'openai'];
const PATTERNS = [
  { id: 'single', label: 'Single strong call' },
  { id: 'best-of-n', label: 'Best-of-N + Judge' },
];

/**
 * Build the eight comparison variants: Stage 1 pattern × Stage 1 provider × Stage 2
 * provider. Every variant renders the same Version 1 arc (Detect → Learn → Correct →
 * Reveal); only the models and the Stage 1 pattern change.
 *
 * @returns {Array<{key: string, patternLabel: string, stage1Label: string,
 *   stage2Label: string, variant: object}>} One card descriptor per variant; `variant`
 *   is the API payload ({pattern, stage1Provider, stage2Provider, stage1N: 3}).
 */
function buildVariants() {
  const variants = [];
  for (const pattern of PATTERNS) {
    for (const stage1Provider of STAGE_PROVIDERS) {
      for (const stage2Provider of STAGE_PROVIDERS) {
        variants.push({
          key: `${pattern.id}__${stage1Provider}__${stage2Provider}`,
          patternLabel: pattern.label,
          stage1Label: PROVIDER_LABEL[stage1Provider],
          stage2Label: PROVIDER_LABEL[stage2Provider],
          variant: {
            pattern: pattern.id,
            stage1Provider,
            stage2Provider,
            stage1N: 3,
          },
        });
      }
    }
  }
  return variants;
}

/**
 * The multi-agent comparison grid: one ComparisonCard per variant plus a "Generate all"
 * control. Owns the set of armed card keys — a card generates only after it is armed, so
 * mounting the grid never fires eight pipelines (and eight rate-limited requests) at once.
 *
 * @param {object} props
 * @param {object} props.question - The problem being answered.
 * @param {number} props.selectedIndex - The student's chosen option index.
 * @param {string} [props.studentResponse] - Free-response text, when applicable.
 */
export default function FeedbackComparison({ question, selectedIndex, studentResponse }) {
  const variants = useMemo(buildVariants, []);
  const [armed, setArmed] = useState(() => new Set());
  const arm = (key) => setArmed((prev) => new Set(prev).add(key));
  const armAll = () => setArmed(new Set(variants.map((item) => item.key)));

  return (
    <div className="feedback-compare">
      <div className="feedback-compare__head">
        <div className="feedback-compare__intro">
          <div className="feedback-compare__title">
            <Layers size={16} />
            <strong>Multi-agent comparison · Version 1 arc</strong>
          </div>
          <p>
            Every card teaches the same <strong>Detect → Learn → Correct → Reveal</strong> flow.
            They differ only in the Stage 1 diagnosis (single strong call vs Best-of-N + Judge)
            and which model runs each stage (Claude or ChatGPT). Generate a card, then use
            <em> Diagnosis</em> to see how Stage 1 reasoned and <em>Expand</em> for the full player.
          </p>
        </div>
        <button type="button" className="btn btn-primary feedback-compare__all" onClick={armAll}>
          <Play size={14} /> Generate all 8
        </button>
      </div>

      <div className="feedback-compare__grid">
        {variants.map((item) => (
          <ComparisonCard
            key={item.key}
            question={question}
            selectedIndex={selectedIndex}
            studentResponse={studentResponse}
            variant={item.variant}
            patternLabel={item.patternLabel}
            stage1Label={item.stage1Label}
            stage2Label={item.stage2Label}
            armed={armed.has(item.key)}
            onArm={() => arm(item.key)}
          />
        ))}
      </div>
    </div>
  );
}

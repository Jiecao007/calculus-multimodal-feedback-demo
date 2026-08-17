import { useMemo, useState } from 'react';
import QuestionPanel from './components/QuestionPanel';
import useTutorSession from './hooks/useTutorSession';
import learningByDoingQuestions from './data/learningByDoingQuestions.json';
import { Sigma, Trophy, Sparkles, ExternalLink } from 'lucide-react';

const FEEDBACK_VERSIONS = [
  {
    id: 'openai-four-section',
    name: 'Version 1 · Learn first',
    path: 'Detect → Learn → Correct → Reveal',
    description: 'The current four-section OpenAI feedback path.',
  },
  {
    id: 'openai-five-section',
    name: 'Version 2 · Correct first',
    path: 'Detect → Correct → (Learn → Re-correct → Reveal)',
    description: 'Stops after a correct first retry; teaches and retries again only when needed.',
  },
  {
    id: 'multi-agent-compare',
    name: 'Compare · Multi-agent',
    path: 'Stage 1 diagnosis × Stage 2 fan-out, on Claude or ChatGPT',
    description: 'Eight variants side by side: single vs Best-of-N diagnosis, each stage on Claude or ChatGPT.',
  },
];

// Compact top-bar label ('Version 1' / 'Version 2' / 'Compare') for a feedback version id.
function versionShortLabel(id) {
  if (id === 'multi-agent-compare') return 'Compare';
  return id === 'openai-five-section' ? 'Version 2' : 'Version 1';
}

/**
 * Application shell: renders the top bar with session stats, the QuestionPanel wired to
 * the tutor session hook, and the version-picker modal that gates the app until the user
 * chooses a feedback study condition. Owns the chosen feedbackVersion. Takes no props.
 */
export default function App() {
  const [feedbackVersion, setFeedbackVersion] = useState(null);
  const questions = useMemo(() => {
    return learningByDoingQuestions;
  }, []);

  const {
    questionIndex,
    currentQuestion,
    state,
    potentialScore,
    completedIds,
    stats,
    goTo,
    selectOption,
    setTextAnswer,
    submit,
    reset,
  } = useTutorSession({ questions });

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__brand">
          <div className="topbar__logo" aria-hidden>
            <Sigma size={22} />
          </div>
          <div>
            <h1>
              Learnvia <span className="topbar__brand-accent">Visual Feedback</span>
            </h1>
            <p>Calculus I multimodal answer feedback demo</p>
          </div>
        </div>

        <div className="topbar__stats">
          {feedbackVersion && (
            <button className="topbar__version" type="button" onClick={() => setFeedbackVersion(null)}>
              {versionShortLabel(feedbackVersion)}
              <span>Change</span>
            </button>
          )}
          <div className="stat">
            <Trophy size={16} className="stat__icon" />
            <div>
              <div className="stat__value">{stats.totalScore}</div>
              <div className="stat__label">/ {stats.maxPossible} pts</div>
            </div>
          </div>
          <div className="stat">
            <Sparkles size={16} className="stat__icon" />
            <div>
              <div className="stat__value">{stats.completed}</div>
              <div className="stat__label">/ {stats.total} done</div>
            </div>
          </div>
          <a
            className="topbar__cta"
            href="https://learnvia.org/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={14} />
            learnvia.org
          </a>
        </div>
      </header>

      <main className="layout layout--solo">
        <QuestionPanel
          question={currentQuestion}
          questionIndex={questionIndex}
          totalQuestions={questions.length}
          onPrev={() => goTo(questionIndex - 1)}
          onNext={() => goTo(questionIndex + 1)}
          onSelect={selectOption}
          onTextAnswer={setTextAnswer}
          onSubmit={submit}
          onReset={reset}
          selectedIndex={state.selectedIndex}
          textAnswer={state.textAnswer}
          submitted={state.submitted}
          isCorrect={state.isCorrect}
          earnedScore={state.earnedScore}
          potentialScore={potentialScore}
          hintsUsed={state.hintsUsed}
          completed={completedIds.has(currentQuestion?.id)}
          feedbackVersion={feedbackVersion}
        />
      </main>

      <footer className="footer">
        <span>Structured Desmos-style feedback for Calculus I answer review</span>
        <span className="footer__sep">·</span>
        <span>Standalone demo for Learnvia-style courseware</span>
      </footer>

      {!feedbackVersion && (
        <div className="version-modal" role="presentation">
          <section className="version-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="version-title">
            <div className="version-modal__eyebrow">Feedback study condition</div>
            <h2 id="version-title">Choose a learning path</h2>
            <p>Select the feedback version to use for this session.</p>
            <div className="version-modal__choices">
              {FEEDBACK_VERSIONS.map((version) => (
                <button
                  type="button"
                  className="version-card"
                  key={version.id}
                  onClick={() => setFeedbackVersion(version.id)}
                >
                  <strong>{version.name}</strong>
                  <span className="version-card__path">{version.path}</span>
                  <span>{version.description}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

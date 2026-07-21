import { useMemo } from 'react';
import QuestionPanel from './components/QuestionPanel';
import useTutorSession from './hooks/useTutorSession';
import demoQuestionSet from './data/demoQuestionSet';
import { Sigma, Trophy, Sparkles, ExternalLink } from 'lucide-react';

export default function App() {
  const questions = useMemo(() => {
    return demoQuestionSet;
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
        />
      </main>

      <footer className="footer">
        <span>Structured Desmos-style feedback for Calculus I answer review</span>
        <span className="footer__sep">·</span>
        <span>Standalone demo for Learnvia-style courseware</span>
      </footer>
    </div>
  );
}

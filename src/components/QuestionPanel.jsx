import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Tag,
  Trophy,
  RotateCcw,
} from 'lucide-react';
import MathText from './MathText';
import VideoFeedbackPlayer from './VideoFeedbackPlayer';
import FeedbackComparison from './FeedbackComparison';

// Frontend-only sentinel: fan the submission out to every multi-agent variant instead of
// requesting a single feedback player.
const MULTI_AGENT_COMPARE = 'multi-agent-compare';

const DIFFICULTY_BADGE = {
  easy: { label: 'Easy', className: 'pill pill-easy' },
  medium: { label: 'Medium', className: 'pill pill-medium' },
  hard: { label: 'Hard', className: 'pill pill-hard' },
};

function SourceImages({ images, compact = false }) {
  if (!images?.length) return null;
  return (
    <div className={`source-figures${compact ? ' source-figures--compact' : ''}`}>
      {images.map((image, index) => (
        <figure className="source-figure" key={`${image.src}-${index}`}>
          <img src={image.src} alt={image.alt || 'Question figure'} loading="lazy" />
        </figure>
      ))}
    </div>
  );
}

export default function QuestionPanel({
  question,
  questionIndex,
  totalQuestions,
  onPrev,
  onNext,
  onSelect,
  onTextAnswer,
  onSubmit,
  onReset,
  selectedIndex,
  textAnswer,
  submitted,
  isCorrect,
  earnedScore,
  potentialScore,
  hintsUsed,
  completed,
  feedbackVersion,
}) {
  if (!question) return null;

  const diff = DIFFICULTY_BADGE[(question.difficulty || 'easy').toLowerCase()] || DIFFICULTY_BADGE.easy;
  const isFreeResponse = question.type === 'free-response';
  const isLongResponse = Boolean(question.longResponse);
  const feedbackOption = isFreeResponse ? question.freeResponseOption : null;

  return (
    <section className="qp">
      <header className="qp__head">
        <div className="qp__crumbs">
          <span className="pill pill-course">Calculus 1</span>
          <span className="pill pill-question">{question.title || `Q${questionIndex + 1}`}</span>
          <span className="pill pill-topic"><Tag size={12} />{question.topic}</span>
          {question.primaryKSA && <span className="pill pill-ksa">{question.primaryKSA}</span>}
          {question.section && <span className="pill pill-section">{question.section}</span>}
          <span className={diff.className}>{diff.label}</span>
          {completed && <span className="pill pill-done"><CheckCircle2 size={12} />Done</span>}
        </div>
        <div className="qp__nav">
          <button className="iconbtn" onClick={onPrev} disabled={questionIndex === 0} aria-label="Previous">
            <ChevronLeft size={18} />
          </button>
          <span className="qp__counter">{questionIndex + 1} / {totalQuestions}</span>
          <button className="iconbtn" onClick={onNext} disabled={questionIndex === totalQuestions - 1} aria-label="Next">
            <ChevronRight size={18} />
          </button>
        </div>
      </header>

      <AnimatePresence mode="wait">
        <motion.div
          key={question.id}
          className="qp__body"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22 }}
        >
          <div className="qp__question">
            <MathText text={question.question} />
            <SourceImages images={question.questionImages} />
          </div>

          {!isFreeResponse && (
            <ul className="qp__options" role="radiogroup" aria-label="Answer options">
              {question.options.map((opt, idx) => {
              const isSelectedOption = selectedIndex === idx;
              const isCorrectOption = idx === question.correctIndex;
              let state = 'idle';

              if (submitted) {
                if (isSelectedOption && isCorrectOption) state = 'selected-review';
                else if (isSelectedOption) state = 'wrong';
                else state = 'review';
              } else if (isSelectedOption) {
                state = 'selected';
              }

                return (
                  <li key={idx}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSelectedOption}
                      onClick={() => onSelect(idx)}
                      className={`opt opt--${state}`}
                    >
                      <span className="opt__letter">{String.fromCharCode(65 + idx)}</span>
                      <div className="opt__text">
                        <MathText text={opt.label} />
                        <SourceImages images={opt.images} compact />
                      </div>
                      {state === 'selected-review' && <CheckCircle2 size={18} className="opt__icon" />}
                      {state === 'wrong' && <XCircle size={18} className="opt__icon" />}
                    </button>

                    {submitted && isSelectedOption && opt.visualExplanation && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="opt__visual"
                      >
                        {feedbackVersion === MULTI_AGENT_COMPARE ? (
                          <FeedbackComparison question={question} selectedIndex={idx} />
                        ) : (
                          <VideoFeedbackPlayer question={question} selectedIndex={idx} selectedOption={opt} feedbackVersion={feedbackVersion} />
                        )}
                      </motion.div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {isFreeResponse && (
            <div className="free-response">
              {isLongResponse ? (
                <textarea
                  className="free-response__input free-response__input--long"
                  value={textAnswer || ''}
                  onChange={(event) => onTextAnswer(event.target.value)}
                  disabled={submitted}
                  placeholder="Type answer here"
                  aria-label="Type answer here"
                />
              ) : (
                <input
                  className="free-response__input"
                  value={textAnswer || ''}
                  onChange={(event) => onTextAnswer(event.target.value)}
                  disabled={submitted}
                  placeholder="Type answer here"
                  aria-label="Type answer here"
                />
              )}
              {submitted && (
                <div className={`free-response__result ${isCorrect ? 'is-correct' : 'is-wrong'}`}>
                  {isCorrect ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
                  <span>{isCorrect ? 'Correct' : 'Not quite'}</span>
                </div>
              )}
              {submitted && feedbackOption?.visualExplanation && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="opt__visual free-response__visual"
                >
                  {feedbackVersion === MULTI_AGENT_COMPARE ? (
                    <FeedbackComparison question={question} selectedIndex={0} studentResponse={textAnswer} />
                  ) : (
                    <VideoFeedbackPlayer question={question} selectedIndex={0} selectedOption={feedbackOption} studentResponse={textAnswer} feedbackVersion={feedbackVersion} />
                  )}
                </motion.div>
              )}
            </div>
          )}

          <div className="qp__actions">
            <div className="qp__score">
              <Trophy size={16} className={earnedScore > 0 ? 'gold' : ''} />
              <span>
                {submitted ? (
                  <strong>{earnedScore} / 10 pts</strong>
                ) : (
                  <>Worth <strong>{potentialScore}</strong> pts {hintsUsed > 0 && <em className="muted">(-{hintsUsed * 3} for hints)</em>}</>
                )}
              </span>
            </div>
            {!submitted ? (
              <button
                className="btn btn-primary"
                disabled={isFreeResponse ? !textAnswer?.trim() : selectedIndex === null}
                onClick={onSubmit}
              >
                {isFreeResponse ? 'Check answer' : 'Submit answer'}
              </button>
            ) : (
              <button className="btn btn-ghost" onClick={onReset}>
                <RotateCcw size={14} /> Reset attempt
              </button>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

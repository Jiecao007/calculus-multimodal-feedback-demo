import { useCallback, useMemo, useRef, useState } from 'react';
import { fetchHint, sendChat } from '../api/tutor';

const MAX_SCORE = 10;
const HINT_COST = 3;
const MIN_AFTER_ALL_HINTS = 1; // 10 - 3*3 = 1

let __mid = 0;
const nextId = () => ++__mid;

// Canonicalize a free-response answer for lenient matching: lowercase, unify minus signs,
// and strip whitespace plus LaTeX wrappers ($, \, {, }).
const normalizeAnswer = (value) => String(value ?? '')
  .trim()
  .toLowerCase()
  .replace(/[−–—]/g, '-')
  .replace(/[$\\{}\s]/g, '');

// Build the tutor's initial greeting message for a question's chat history.
const greetingFor = (problem) => {
  const skill = problem?.skill || 'this calculus skill';
  return {
    id: nextId(),
    role: 'assistant',
    text:
      `Hi! I'm your **Learnvia Tutor** 👋 This problem focuses on **${skill.replace(/\.$/, '')}**. ` +
      `Tell me what you've tried, or what's confusing you, and I'll guide you with questions — not the answer. ` +
      `If you're really stuck, you can also reveal up to 3 progressive hints (each costs 3 points).`,
  };
};

/**
 * Manage the tutoring session: per-question state (chat history, hints used, selected /
 * typed answer, submission result) keyed by question id, plus aggregate totals across the
 * whole session. Grading happens locally; chat replies and hints are fetched from the
 * tutor API and appended to the active question's message list.
 *
 * @param {object} args
 * @param {Array<object>} args.questions - Ordered question objects, each with a stable
 *   `id` (plus type, options/answer, correctIndex, skill…).
 * @returns {{
 *   questionIndex: number,
 *   currentQuestion: object,
 *   state: {messages: Array<object>, hintsUsed: number, selectedIndex: ?number,
 *           textAnswer: string, submitted: boolean, isCorrect: boolean,
 *           earnedScore: number},
 *   potentialScore: number,
 *   isTyping: boolean,
 *   hintLoading: ?number,
 *   completedIds: Set<string>,
 *   stats: {completed: number, total: number, totalScore: number, maxPossible: number},
 *   goTo: (idx: number) => void,
 *   selectOption: (idx: number) => void,
 *   setTextAnswer: (value: string) => void,
 *   submit: () => void,
 *   reset: () => void,
 *   sendMessage: (text: string) => Promise<void>,
 *   requestHint: (level: number) => Promise<void>,
 * }} State for the current question plus session-level stats and actions. `hintLoading`
 *   is the hint level currently being fetched (1–3) or null; `potentialScore` is the
 *   points still available after hint penalties.
 */
export default function useTutorSession({ questions }) {
  const [questionIndex, setQuestionIndex] = useState(0);

  // Per-question state, indexed by question id.
  const [stateByQ, setStateByQ] = useState(() => ({}));

  const [totalScore, setTotalScore] = useState(0);
  const [completedIds, setCompletedIds] = useState(() => new Set());
  const [isTyping, setIsTyping] = useState(false);
  const [hintLoading, setHintLoading] = useState(null);

  const currentQuestion = questions[questionIndex];

  // Lazy-init state for the active question.
  const ensureState = useCallback((q) => {
    setStateByQ((prev) => {
      if (prev[q.id]) return prev;
      return {
        ...prev,
        [q.id]: {
          messages: [greetingFor(q)],
          hintsUsed: 0,
          selectedIndex: null,
          textAnswer: '',
          submitted: false,
          isCorrect: false,
          earnedScore: 0,
        },
      };
    });
  }, []);

  // Need to do it once for the initial question.
  const initRef = useRef(false);
  if (!initRef.current && currentQuestion) {
    ensureState(currentQuestion);
    initRef.current = true;
  }

  const cur = stateByQ[currentQuestion?.id];

  const potentialScore = cur
    ? Math.max(MIN_AFTER_ALL_HINTS, MAX_SCORE - cur.hintsUsed * HINT_COST)
    : MAX_SCORE;

  const updateCur = useCallback((updater) => {
    setStateByQ((prev) => {
      const id = currentQuestion?.id;
      if (!id || !prev[id]) return prev;
      return { ...prev, [id]: { ...prev[id], ...updater(prev[id]) } };
    });
  }, [currentQuestion]);

  const goTo = useCallback((idx) => {
    const clamped = Math.max(0, Math.min(questions.length - 1, idx));
    setQuestionIndex(clamped);
    ensureState(questions[clamped]);
  }, [questions, ensureState]);

  const selectOption = useCallback((idx) => {
    updateCur(() => ({ selectedIndex: idx }));
  }, [updateCur]);

  const setTextAnswer = useCallback((value) => {
    updateCur(() => ({ textAnswer: value }));
  }, [updateCur]);

  const submit = useCallback(() => {
    if (!cur || cur.submitted) return;

    const isFreeResponse = currentQuestion.type === 'free-response';
    if (!isFreeResponse && cur.selectedIndex == null) return;
    if (isFreeResponse && !cur.textAnswer?.trim()) return;

    const normalizedAnswer = normalizeAnswer(cur.textAnswer);
    const acceptedAnswers = currentQuestion.answer?.accepted || [currentQuestion.answer?.value].filter(Boolean);
    const isCorrect = isFreeResponse
      ? acceptedAnswers.some((answer) => {
        const normalizedAccepted = normalizeAnswer(answer);
        return normalizedAnswer === normalizedAccepted || normalizedAnswer.includes(normalizedAccepted);
      })
      : cur.selectedIndex === currentQuestion.correctIndex;
    const earned = isCorrect ? potentialScore : 0;
    updateCur(() => ({
      submitted: true,
      isCorrect,
      earnedScore: earned,
    }));
    if (earned > 0) setTotalScore((s) => s + earned);
    setCompletedIds((prev) => {
      const ns = new Set(prev);
      ns.add(currentQuestion.id);
      return ns;
    });
    // Bot post-submission message
    const note = isCorrect
      ? `Nice work! You earned **${earned} pts** on this one.${cur.hintsUsed ? ` (Used ${cur.hintsUsed} hint${cur.hintsUsed === 1 ? '' : 's'}.)` : ''}  Want to dig deeper — why the other options fail, or related techniques?`
      : `Not quite — the correct answer & worked solution are now on the left. Tell me which step felt off and we can unpack it together (no penalty for asking).`;
    updateCur((s) => ({
      messages: [...s.messages, { id: nextId(), role: 'assistant', text: note }],
    }));
  }, [cur, currentQuestion, potentialScore, updateCur]);

  const reset = useCallback(() => {
    if (!currentQuestion) return;
    // Subtract previously earned score so retry is fair.
    if (cur?.earnedScore) setTotalScore((s) => s - cur.earnedScore);
    setCompletedIds((prev) => {
      const ns = new Set(prev);
      ns.delete(currentQuestion.id);
      return ns;
    });
    setStateByQ((prev) => ({
      ...prev,
      [currentQuestion.id]: {
        messages: [greetingFor(currentQuestion)],
        hintsUsed: 0,
        selectedIndex: null,
        textAnswer: '',
        submitted: false,
        isCorrect: false,
        earnedScore: 0,
      },
    }));
  }, [currentQuestion, cur]);

  const sendMessage = useCallback(async (text) => {
    if (!cur) return;
    const userMsg = { id: nextId(), role: 'user', text };
    updateCur((s) => ({ messages: [...s.messages, userMsg] }));
    setIsTyping(true);
    try {
      const history = [...cur.messages, userMsg].map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.text,
      }));
      const submission = cur.submitted ? {
        submitted: true,
        isCorrect: cur.isCorrect,
        selectedIndex: cur.selectedIndex,
        hintsUsed: cur.hintsUsed,
        earnedScore: cur.earnedScore,
      } : null;
      const { content } = await sendChat({
        messages: history,
        problem: currentQuestion,
        submission,
      });
      updateCur((s) => ({
        messages: [...s.messages, { id: nextId(), role: 'assistant', text: content || '...' }],
      }));
    } catch (err) {
      updateCur((s) => ({
        messages: [...s.messages, {
          id: nextId(), role: 'assistant',
          text: `⚠️ Sorry, I had trouble reaching the tutor service: ${err.message}`,
        }],
      }));
    } finally {
      setIsTyping(false);
    }
  }, [cur, currentQuestion, updateCur]);

  const requestHint = useCallback(async (level) => {
    if (!cur || cur.submitted) return;
    if (cur.hintsUsed >= level) return; // already revealed
    setHintLoading(level);
    try {
      const { hint, title } = await fetchHint({ problem: currentQuestion, level });
      updateCur((s) => ({
        hintsUsed: Math.max(s.hintsUsed, level),
        messages: [...s.messages, {
          id: nextId(),
          role: 'assistant',
          kind: 'hint',
          title: `💡 ${title || `Hint ${level}`} · level ${level} · −${HINT_COST} pts`,
          text: hint || '(no hint returned)',
        }],
      }));
    } catch (err) {
      updateCur((s) => ({
        messages: [...s.messages, {
          id: nextId(), role: 'assistant',
          text: `⚠️ Couldn't fetch hint ${level}: ${err.message}`,
        }],
      }));
    } finally {
      setHintLoading(null);
    }
  }, [cur, currentQuestion, updateCur]);

  const stats = useMemo(() => ({
    completed: completedIds.size,
    total: questions.length,
    totalScore,
    maxPossible: questions.length * MAX_SCORE,
  }), [completedIds, questions.length, totalScore]);

  return {
    questionIndex,
    currentQuestion,
    state: cur || {
      messages: [], hintsUsed: 0, selectedIndex: null, textAnswer: '', submitted: false, isCorrect: false, earnedScore: 0,
    },
    potentialScore,
    isTyping,
    hintLoading,
    completedIds,
    stats,
    goTo,
    selectOption,
    setTextAnswer,
    submit,
    reset,
    sendMessage,
    requestHint,
  };
}

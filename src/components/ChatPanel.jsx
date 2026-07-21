import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, Sparkles, Bot, User, Lightbulb, Lock } from 'lucide-react';
import MathText from './MathText';

function TypingDots() {
  return (
    <div className="typing">
      <span /><span /><span />
    </div>
  );
}

function HintButton({ level, used, locked, onClick, isLoading }) {
  const cost = 3;
  return (
    <button
      type="button"
      className={`hintbtn ${used ? 'hintbtn--used' : ''} ${locked ? 'hintbtn--locked' : ''}`}
      onClick={onClick}
      disabled={used || locked || isLoading}
      title={used ? 'Already revealed' : locked ? 'Submit answer to lock score' : `Reveal hint ${level} (−${cost} pts)`}
    >
      <span className="hintbtn__icon">
        {used ? <Lightbulb size={16} fill="currentColor" /> : locked ? <Lock size={14} /> : <Lightbulb size={16} />}
      </span>
      <span className="hintbtn__body">
        <span className="hintbtn__title">Hint {level}</span>
        <span className="hintbtn__sub">{used ? 'revealed' : `−${cost} pts`}</span>
      </span>
    </button>
  );
}

function MessageBubble({ msg }) {
  const isUser = msg.role === 'user';
  return (
    <motion.div
      className={`bubble ${isUser ? 'bubble--user' : 'bubble--bot'} ${msg.kind === 'hint' ? 'bubble--hint' : ''}`}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <div className="bubble__avatar">
        {isUser ? <User size={16} /> : msg.kind === 'hint' ? <Lightbulb size={16} /> : <Bot size={16} />}
      </div>
      <div className="bubble__content">
        {msg.title && <p className="bubble__title">{msg.title}</p>}
        <div className="bubble__text">
          {msg.text.split('\n').map((line, i) => (
            <p key={i}><MathText text={line} /></p>
          ))}
        </div>
      </div>
    </motion.div>
  );
}

export default function ChatPanel({
  question,
  messages,
  onSendMessage,
  onRequestHint,
  hintsUsed,        // count of hints already used (max 3)
  hintLoading,      // null | 1 | 2 | 3 -> currently fetching that hint
  isTyping,
  potentialScore,
  submitted,
  isCorrect,
  totalScore,
  questionsCompleted,
  totalQuestions,
}) {
  const [input, setInput] = useState('');
  const endRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleSend = () => {
    const t = input.trim();
    if (!t) return;
    onSendMessage(t);
    setInput('');
    taRef.current?.focus();
  };

  const handleKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <aside className="cp">
      <header className="cp__head">
        <div className="cp__title">
          <div className="cp__avatar"><Bot size={18} /></div>
          <div>
            <h2>Learnvia Tutor</h2>
            <p className="cp__subtitle">Socratic AI · hints, never spoilers</p>
          </div>
        </div>
        <div className="cp__meta">
          <div className="cp__metaitem">
            <Sparkles size={14} />
            <span><strong>{totalScore}</strong> total pts</span>
          </div>
          <div className="cp__metaitem">
            <span className="muted">{questionsCompleted}/{totalQuestions} done</span>
          </div>
        </div>
      </header>

      <div className="cp__hintbar">
        <div className="cp__hintbar-label">
          <Lightbulb size={14} /> Stuck? Reveal a hint
          <span className="muted"> (each hint −3 pts, this Q worth <strong>{potentialScore}</strong>)</span>
        </div>
        <div className="cp__hintbar-row">
          {[1, 2, 3].map((lvl) => (
            <HintButton
              key={lvl}
              level={lvl}
              used={hintsUsed >= lvl}
              locked={submitted}
              isLoading={hintLoading === lvl}
              onClick={() => onRequestHint(lvl)}
            />
          ))}
        </div>
      </div>

      <div className="cp__messages">
        <AnimatePresence initial={false}>
          {messages.map((m) => <MessageBubble key={m.id} msg={m} />)}
        </AnimatePresence>
        {(isTyping || hintLoading) && (
          <motion.div className="bubble bubble--bot" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="bubble__avatar"><Bot size={16} /></div>
            <div className="bubble__content"><TypingDots /></div>
          </motion.div>
        )}
        <div ref={endRef} />
      </div>

      {submitted && (
        <div className={`cp__postnote ${isCorrect ? 'cp__postnote--ok' : 'cp__postnote--miss'}`}>
          {isCorrect
            ? "Answer revealed — ask anything you'd like to deepen your understanding (the spoiler rule is off for this question)."
            : "Answer revealed — no penalty for asking. Tell the tutor what's confusing and they'll walk through it with you."}
        </div>
      )}

      <div className="cp__input">
        <textarea
          ref={taRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKey}
          rows={2}
          placeholder={
            isTyping
              ? 'Tutor is replying…'
              : submitted
                ? (isCorrect
                    ? "Nice work! Ask a follow-up — why other options fail, related rules, harder variants…"
                    : "Ask anything about this problem — which step confused you?")
                : "Ask the tutor — describe what you've tried, or what's confusing you."
          }
          disabled={isTyping}
        />
        <button
          type="button"
          className="sendbtn"
          onClick={handleSend}
          disabled={!input.trim() || isTyping}
          aria-label="Send"
        >
          <Send size={18} />
        </button>
      </div>
    </aside>
  );
}

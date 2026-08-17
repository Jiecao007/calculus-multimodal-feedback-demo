import { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * MathText renders a string that may contain a mix of:
 *   • Explicit inline math:    $...$
 *   • Bare LaTeX runs:         x^4 \cdot \cos(x) \leq 1
 *   • LaTeX line breaks:       \\        (rendered as <br/>)
 *
 * Some of our problems come from CMU/Learnvia courseware where the original
 * author wrapped *part* of the math in $..$ but left another part bare. To be
 * resilient we tokenize the text into math / text / break segments so the
 * student always sees rendered formulas instead of `\leq`/`\cdot` slop.
 */

// A "math token" – allows \cmd{arg}, x^4, x_{i}, f(x), 5.2 and basic operators.
// IMPORTANT: a bare single letter does NOT count as a math token, otherwise English
// words ("to", "get", "we") would be sucked into a math run. Single letters only count
// when they carry a sub/sup script or a parenthesised argument.
const TOKEN_PARTS = [
  String.raw`\\[a-zA-Z]+(?:\{[^{}]*\})*(?:\([^()]*\))?`,                                           // \cos, \cos(x), \frac{a}{b}
  String.raw`[A-Za-z](?:_\{[^{}]*\}|_[A-Za-z0-9]|\^\{[^{}]*\}|\^[A-Za-z0-9])+(?:\([^()]*\))?`,    // x^4, x_i, x^4_i (must have at least one sub/sup)
  String.raw`[A-Za-z]\([^()]*\)`,                                                                  // f(x), g(x,y)
  String.raw`[0-9]+(?:\.[0-9]+)?`,                                                                 // 1, 3.14
  String.raw`[+\-*/=<>(),]`,                                                                       // operators
];
const TOKEN = TOKEN_PARTS.join('|');
// Sticky regex: only matches when starting exactly at lastIndex.
const STICKY_RUN_RE = new RegExp(`(?:${TOKEN})(?:\\s*(?:${TOKEN}))*`, 'y');
// We only treat a run as math if it actually contains a LaTeX command or sub/sup script.
// Otherwise tokens like "to" or "we" or "x = 5" would get sucked into KaTeX.
const HAS_LATEX_INDICATOR = /\\[a-zA-Z]|[\^_]/;
const DISPLAY_ENVIRONMENT = /\\begin\{(?:align\*?|aligned|gather\*?|equation\*?|multline\*?)\}/;

function isDisplayMath(latex) {
  return DISPLAY_ENVIRONMENT.test(latex);
}

// Return the math run starting exactly at pos, or null when there is none (or the run has
// no LaTeX command / sub-sup indicator, i.e. it is probably prose).
function tryMathRunAt(text, pos) {
  STICKY_RUN_RE.lastIndex = pos;
  const m = STICKY_RUN_RE.exec(text);
  if (m && HAS_LATEX_INDICATOR.test(m[0])) return m[0];
  return null;
}

/**
 * Split one line of mixed prose/LaTeX into render segments, honoring display environments,
 * $$…$$ / \[…\] / $…$ delimiters, LaTeX "\\" breaks, and implicit bare-math runs.
 *
 * @param {string} text - One line of source text (no '\n' handling beyond literals).
 * @returns {Array<{kind: 'math'|'text'|'br', body?: string, display?: boolean}>} Segments
 *   in source order; 'math' segments carry the LaTeX body and a display-mode flag.
 */
function tokenize(text) {
  const segs = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\n') {
      segs.push({ kind: 'br' });
      i += 1;
      continue;
    }
    if (text[i] === '\\' && text[i + 1] === 'n') {
      segs.push({ kind: 'br' });
      i += 2;
      continue;
    }
    // 1) A bare display-math environment from imported courseware.
    const environmentStart = text.slice(i).match(
      /^\\begin\{(align\*?|aligned|gather\*?|equation\*?|multline\*?)\}/,
    );
    if (environmentStart) {
      const endMarker = `\\end{${environmentStart[1]}}`;
      const end = text.indexOf(endMarker, i + environmentStart[0].length);
      if (end !== -1) {
        segs.push({
          kind: 'math',
          body: text.slice(i, end + endMarker.length),
          display: true,
        });
        i = end + endMarker.length;
        continue;
      }
    }
    // 2) Explicit display delimiters: $$...$$ or \[...\].
    if (text.startsWith('$$', i)) {
      const end = text.indexOf('$$', i + 2);
      if (end > i) {
        segs.push({ kind: 'math', body: text.slice(i + 2, end), display: true });
        i = end + 2;
        continue;
      }
    }
    if (text.startsWith('\\[', i)) {
      const end = text.indexOf('\\]', i + 2);
      if (end > i) {
        segs.push({ kind: 'math', body: text.slice(i + 2, end), display: true });
        i = end + 2;
        continue;
      }
    }
    // 3) LaTeX line break "\\"
    if (text[i] === '\\' && text[i + 1] === '\\') {
      segs.push({ kind: 'br' });
      i += 2;
      // swallow trailing whitespace so the next line starts cleanly
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
      continue;
    }
    // 4) Explicit $...$
    if (text[i] === '$') {
      const end = text.indexOf('$', i + 1);
      if (end > i) {
        const body = text.slice(i + 1, end);
        segs.push({ kind: 'math', body, display: isDisplayMath(body) });
        i = end + 1;
        continue;
      }
    }
    // 5) Implicit math run starting here?
    const run = tryMathRunAt(text, i);
    if (run) {
      segs.push({ kind: 'math', body: run });
      i += run.length;
      continue;
    }
    // 6) Otherwise consume plain text until we hit something interesting.
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === '$') break;
      if (text[j] === '\\' && text[j + 1] === '\\') break;
      if (tryMathRunAt(text, j)) break;
      j++;
    }
    segs.push({ kind: 'text', body: text.slice(i, j) });
    i = j;
  }
  return segs;
}

// Render latex through KaTeX into a keyed span; falls back to a <code> literal on failure.
function renderMath(latex, key, displayMode = false) {
  try {
    const html = katex.renderToString(latex, {
      throwOnError: false,
      displayMode,
      strict: 'ignore',
    });
    return (
      <span
        key={key}
        className={displayMode ? 'math-display' : 'math-inline'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return <code key={key}>{latex}</code>;
  }
}

// A line that IS entirely math: it starts with a LaTeX command and contains at least two
// commands overall. LLM blueprints often emit bare formula lines (with prose inside \text{})
// using constructs the shallow token regex cannot parse — nested {{...}}, escaped spaces "\ ",
// bracketed intervals, bare single letters. KaTeX handles all of those natively, so we hand
// the whole line to it instead of tokenizing.
const FULL_MATH_LINE_START = /^\s*\\[a-zA-Z]+/;
function isFullMathLine(line) {
  return FULL_MATH_LINE_START.test(line)
    && (line.match(/\\[a-zA-Z]+/g) || []).length >= 2;
}

/**
 * Render a mixed prose/LaTeX string as KaTeX spans (see the tokenizer notes above).
 * Splits on newlines, hands fully-mathematical lines to KaTeX whole, and tokenizes the
 * rest into math / text / break segments.
 *
 * @param {object} props
 * @param {string} props.text - Source text; may mix $…$, $$…$$, bare LaTeX runs, "\\"
 *   line breaks, and plain prose. Falsy renders an empty span.
 * @param {string} [props.className] - Class for the wrapping span.
 */
export default function MathText({ text, className }) {
  const nodes = useMemo(() => {
    if (!text) return [];
    const out = [];
    String(text).split('\n').forEach((line, li) => {
      if (li > 0) out.push(<br key={`ln${li}`} />);
      if (isFullMathLine(line)) {
        out.push(renderMath(line.trim(), `L${li}`, false));
        return;
      }
      tokenize(line).forEach((seg, idx) => {
        const key = `${li}-${idx}`;
        if (seg.kind === 'math') out.push(renderMath(seg.body, `m${key}`, seg.display));
        else if (seg.kind === 'br') out.push(<br key={`br${key}`} />);
        else out.push(<span key={`t${key}`}>{seg.body}</span>);
      });
    });
    return out;
  }, [text]);
  return <span className={className}>{nodes}</span>;
}

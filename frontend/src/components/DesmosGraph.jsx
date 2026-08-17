import { useEffect, useId, useRef, useState } from 'react';
import MathText from './MathText';

const DESMOS_SRC = 'https://www.desmos.com/api/v1.11/calculator.js?apiKey=learnvia-demo';
const SVG_WIDTH = 420;
const SVG_HEIGHT = 420;

let desmosScriptPromise;

function loadDesmosScript() {
  if (window.Desmos) return Promise.resolve();
  if (desmosScriptPromise) return desmosScriptPromise;

  desmosScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${DESMOS_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = DESMOS_SRC;
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });

  return desmosScriptPromise;
}

function cleanLatex(latex) {
  return latex
    .replace(/\\left\\\{.*$/, '')
    .replace(/\\right/g, '')
    .replace(/\\le/g, '<=')
    .replace(/\\sqrt\{([^}]+)\}/g, 'sqrt($1)')
    .replace(/\s+/g, '');
}

function toJsExpression(expr) {
  return expr
    .replace(/\^/g, '**')
    .replace(/sqrt/g, 'Math.sqrt')
    .replace(/([0-9])([xy(])/g, '$1*$2')
    .replace(/\)([xy0-9])/g, ')*$1');
}

function compileExpression(expr, variableName) {
  try {
    const jsExpr = toJsExpression(expr);
    return new Function(variableName, `return ${jsExpr};`);
  } catch {
    return null;
  }
}

function parsePoint(latex) {
  const match = cleanLatex(latex).match(/^\(([^,]+),([^)]+)\)$/);
  if (!match) return null;
  const fx = compileExpression(match[1], 'x');
  const fy = compileExpression(match[2], 'x');
  if (!fx || !fy) return null;
  try {
    return { x: Number(fx(0)), y: Number(fy(0)) };
  } catch {
    return null;
  }
}

function makeScaler(viewport) {
  const bounds = {
    left: viewport?.left ?? -5,
    right: viewport?.right ?? 5,
    bottom: viewport?.bottom ?? -5,
    top: viewport?.top ?? 5,
  };
  const sx = (x) => ((x - bounds.left) / (bounds.right - bounds.left)) * SVG_WIDTH;
  const sy = (y) => SVG_HEIGHT - ((y - bounds.bottom) / (bounds.top - bounds.bottom)) * SVG_HEIGHT;
  return { bounds, sx, sy };
}

function samplePath({ xFrom, xTo, samples = 160, fn, sx, sy }) {
  const points = [];
  for (let i = 0; i <= samples; i++) {
    const x = xFrom + ((xTo - xFrom) * i) / samples;
    const y = fn(x);
    if (Number.isFinite(y)) points.push(`${sx(x).toFixed(1)},${sy(y).toFixed(1)}`);
  }
  return points.join(' ');
}

function StaticGraph({ visual }) {
  const { bounds, sx, sy } = makeScaler(visual.viewport);
  const xAxis = bounds.bottom <= 0 && bounds.top >= 0 ? sy(0) : null;
  const yAxis = bounds.left <= 0 && bounds.right >= 0 ? sx(0) : null;

  const shapes = [];

  for (const expression of visual.expressions || []) {
    const latex = cleanLatex(expression.latex || '');
    const color = expression.color || '#2563eb';

    if (/^x=/.test(latex) && !latex.includes('y')) {
      const value = Number(latex.slice(2));
      if (Number.isFinite(value)) {
        shapes.push(
          <line
            key={expression.id}
            x1={sx(value)}
            x2={sx(value)}
            y1={0}
            y2={SVG_HEIGHT}
            stroke={color}
            strokeDasharray="7 7"
            strokeWidth="2"
          />
        );
      }
      continue;
    }

    if (/^y=/.test(latex)) {
      const fn = compileExpression(latex.slice(2), 'x');
      if (fn) {
        shapes.push(
          <polyline
            key={expression.id}
            points={samplePath({ xFrom: bounds.left, xTo: bounds.right, fn, sx, sy })}
            fill="none"
            stroke={color}
            strokeWidth={expression.lineWidth || 3}
            strokeDasharray={expression.lineStyle === 'DASHED' ? '7 7' : undefined}
          />
        );
      }
      continue;
    }

    if (/^x=/.test(latex) && latex.includes('y')) {
      const fn = compileExpression(latex.slice(2), 'y');
      if (fn) {
        const points = [];
        for (let i = 0; i <= 160; i++) {
          const y = bounds.bottom + ((bounds.top - bounds.bottom) * i) / 160;
          const x = fn(y);
          if (Number.isFinite(x)) points.push(`${sx(x).toFixed(1)},${sy(y).toFixed(1)}`);
        }
        shapes.push(
          <polyline
            key={expression.id}
            points={points.join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={expression.lineWidth || 3}
          />
        );
      }
      continue;
    }

    if (latex === 'x^2+y^2=4') {
      shapes.push(
        <circle
          key={expression.id}
          cx={sx(0)}
          cy={sy(0)}
          r={Math.abs(sx(2) - sx(0))}
          fill="none"
          stroke={color}
          strokeWidth={expression.lineWidth || 3}
        />
      );
      continue;
    }

    if (latex === 'y^2=x^2') {
      shapes.push(
        <g key={expression.id}>
          <line x1={sx(bounds.left)} y1={sy(bounds.left)} x2={sx(bounds.right)} y2={sy(bounds.right)} stroke={color} strokeWidth="3" />
          <line x1={sx(bounds.left)} y1={sy(-bounds.left)} x2={sx(bounds.right)} y2={sy(-bounds.right)} stroke={color} strokeWidth="3" />
        </g>
      );
      continue;
    }

    if (latex.startsWith('0<=y<=x+1')) {
      const left = Math.max(0, bounds.left);
      const right = Math.min(3, bounds.right);
      const topPath = samplePath({ xFrom: left, xTo: right, fn: (x) => x + 1, sx, sy, samples: 80 });
      shapes.push(
        <polygon
          key={expression.id}
          points={`${sx(left)},${sy(0)} ${topPath} ${sx(right)},${sy(0)}`}
          fill={color}
          opacity={expression.fillOpacity || 0.22}
        />
      );
    }
  }

  const pointShapes = (visual.expressions || []).map((expression) => {
    const point = parsePoint(expression.latex || '');
    if (!point) return null;
    return (
      <g key={`${expression.id}-point`}>
        <circle
          cx={sx(point.x)}
          cy={sy(point.y)}
          r={expression.pointStyle === 'OPEN' ? 7 : 6}
          fill={expression.pointStyle === 'OPEN' ? '#ffffff' : expression.color || '#f59e0b'}
          stroke={expression.color || '#f59e0b'}
          strokeWidth="3"
        />
        {expression.label && (
          <text x={sx(point.x) + 9} y={sy(point.y) - 9} fill="#0f172a" fontSize="14" fontWeight="700">
            {expression.label}
          </text>
        )}
      </g>
    );
  });

  return (
    <svg
      className="desmos-card__fallback"
      viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Static graph preview"
    >
      <rect width={SVG_WIDTH} height={SVG_HEIGHT} fill="#ffffff" />
      <g stroke="#e2e8f0" strokeWidth="1">
        {Array.from({ length: 11 }, (_, index) => {
          const x = (SVG_WIDTH * index) / 10;
          const y = (SVG_HEIGHT * index) / 10;
          return <g key={index}><line x1={x} x2={x} y1={0} y2={SVG_HEIGHT} /><line x1={0} x2={SVG_WIDTH} y1={y} y2={y} /></g>;
        })}
      </g>
      {xAxis !== null && <line x1={0} x2={SVG_WIDTH} y1={xAxis} y2={xAxis} stroke="#94a3b8" strokeWidth="2" />}
      {yAxis !== null && <line x1={yAxis} x2={yAxis} y1={0} y2={SVG_HEIGHT} stroke="#94a3b8" strokeWidth="2" />}
      {shapes}
      {pointShapes}
    </svg>
  );
}

export default function DesmosGraph({ visual }) {
  const rootRef = useRef(null);
  const calculatorRef = useRef(null);
  const graphId = useId();
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let cancelled = false;

    async function mountCalculator() {
      if (!visual || visual.kind !== 'desmos') return;
      setStatus('loading');

      try {
        await loadDesmosScript();
        if (cancelled || !rootRef.current || !window.Desmos) return;

        if (calculatorRef.current) calculatorRef.current.destroy();

        const calculator = window.Desmos.GraphingCalculator(rootRef.current, {
          expressions: false,
          settingsMenu: false,
          zoomButtons: false,
          lockViewport: true,
          keypad: false,
          border: false,
        });

        const viewport = visual.viewport || {};
        calculator.setMathBounds({
          left: viewport.left ?? -5,
          right: viewport.right ?? 5,
          bottom: viewport.bottom ?? -5,
          top: viewport.top ?? 5,
        });

        for (const expression of visual.expressions || []) {
          const normalized = { ...expression };
          if (typeof normalized.lineStyle === 'string') {
            normalized.lineStyle = window.Desmos.Styles[normalized.lineStyle] || normalized.lineStyle;
          }
          if (typeof normalized.pointStyle === 'string') {
            normalized.pointStyle = window.Desmos.Styles[normalized.pointStyle] || normalized.pointStyle;
          }
          calculator.setExpression(normalized);
        }

        calculatorRef.current = calculator;
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    }

    mountCalculator();

    return () => {
      cancelled = true;
      if (calculatorRef.current) {
        calculatorRef.current.destroy();
        calculatorRef.current = null;
      }
    };
  }, [visual]);

  if (!visual || visual.kind !== 'desmos') return null;

  return (
    <aside className="desmos-card" aria-labelledby={`${graphId}-title`}>
      <div className="desmos-card__copy">
        <p className="desmos-card__eyebrow">Structured visual explanation</p>
        <h3 id={`${graphId}-title`}>
          <MathText text={visual.title} />
        </h3>
        {visual.caption && (
          <p>
            <MathText text={visual.caption} />
          </p>
        )}
      </div>
      <div className="desmos-card__graph-wrap">
        {status !== 'error' && <div ref={rootRef} className="desmos-card__graph" />}
        {status === 'error' && <StaticGraph visual={visual} />}
        {status === 'loading' && <div className="desmos-card__status">Loading Desmos graph...</div>}
        {status === 'error' && (
          <div className="desmos-card__fallback-badge">Desmos preview</div>
        )}
      </div>
    </aside>
  );
}

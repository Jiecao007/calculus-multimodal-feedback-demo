const graphStyle = {
  function: { color: '#2563eb', lineWidth: 3 },
  alternate: { color: '#16a34a', lineWidth: 3 },
  warning: { color: '#ef4444', lineWidth: 3 },
  guide: { color: '#64748b', lineStyle: 'DASHED', lineWidth: 2 },
  area: { color: '#60a5fa', fillOpacity: 0.22, lineOpacity: 0.2 },
  point: { color: '#f59e0b', pointSize: 10, showLabel: true },
};

function desmos(title, caption, expressions, viewport) {
  return {
    kind: 'desmos',
    title,
    caption,
    expressions,
    viewport,
  };
}

const multimodalQuestions = [
  {
    id: 'demo-function-definition-vertical-line',
    uuid: 'demo-function-definition-vertical-line',
    difficulty: 'easy',
    topic: 'Functions',
    skill: 'Use the vertical line test to decide whether a graph represents a function.',
    question:
      'Which graph represents a function of $x$? Use the idea that every input $x$ can have exactly one output $y$.',
    correctIndex: 0,
    options: [
      {
        label: '$y=x^2-1$',
        explanation:
          'This is a function because each input $x$ produces exactly one output $y=x^2-1$. Any vertical line intersects the parabola at most once.',
        visualExplanation: desmos(
          'A parabola passes the vertical line test',
          'For $y=x^2-1$, the vertical guide at $x=1$ touches the graph once, so this graph represents a function.',
          [
            { id: 'f', latex: 'y=x^2-1', ...graphStyle.function },
            { id: 'guide', latex: 'x=1', ...graphStyle.guide },
            { id: 'point', latex: '(1,0)', label: '(1,0)', ...graphStyle.point },
          ],
          { left: -4, right: 4, bottom: -3, top: 7 }
        ),
      },
      {
        label: '$x=y^2-1$',
        explanation:
          'This sideways parabola is not a function of $x$. Some inputs, such as $x=3$, match two outputs: $y=2$ and $y=-2$.',
        visualExplanation: desmos(
          'A sideways parabola fails the vertical line test',
          'At $x=3$, the vertical line hits the relation twice, so one input has two outputs.',
          [
            { id: 'r', latex: 'x=y^2-1', ...graphStyle.warning },
            { id: 'guide', latex: 'x=3', ...graphStyle.guide },
            { id: 'p1', latex: '(3,2)', label: '(3,2)', ...graphStyle.point },
            { id: 'p2', latex: '(3,-2)', label: '(3,-2)', ...graphStyle.point },
          ],
          { left: -3, right: 6, bottom: -4, top: 4 }
        ),
      },
      {
        label: '$x^2+y^2=4$',
        explanation:
          'A circle is not a function of $x$ because most vertical lines through the circle hit two points.',
        visualExplanation: desmos(
          'A circle gives two outputs for many inputs',
          'At $x=1$, the circle has both positive and negative $y$ values, so it is not a function of $x$.',
          [
            { id: 'circle', latex: 'x^2+y^2=4', ...graphStyle.warning },
            { id: 'guide', latex: 'x=1', ...graphStyle.guide },
            { id: 'p1', latex: '(1,\\sqrt{3})', label: 'upper output', ...graphStyle.point },
            { id: 'p2', latex: '(1,-\\sqrt{3})', label: 'lower output', ...graphStyle.point },
          ],
          { left: -4, right: 4, bottom: -4, top: 4 }
        ),
      },
      {
        label: '$y^2=x^2$',
        explanation:
          'This relation contains two branches, $y=x$ and $y=-x$. For most nonzero inputs, one $x$ value has two outputs.',
        visualExplanation: desmos(
          'Two branches create two outputs',
          'At $x=2$, the relation includes $y=2$ and $y=-2$, so it is not a function.',
          [
            { id: 'r', latex: 'y^2=x^2', ...graphStyle.warning },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'p1', latex: '(2,2)', label: '(2,2)', ...graphStyle.point },
            { id: 'p2', latex: '(2,-2)', label: '(2,-2)', ...graphStyle.point },
          ],
          { left: -4, right: 4, bottom: -4, top: 4 }
        ),
      },
    ],
  },
  {
    id: 'demo-evaluate-function-cubic',
    uuid: 'demo-evaluate-function-cubic',
    difficulty: 'easy',
    topic: 'Functions',
    skill: 'Evaluate functions using equations and graphs.',
    question: 'Let $f(x)=x^3-2x+1$. What is $f(2)$?',
    correctIndex: 2,
    options: [
      {
        label: '$1$',
        explanation:
          'This value comes from substituting incorrectly. The graph shows that when $x=2$, the output is much higher than $1$.',
        visualExplanation: desmos(
          'Check the output at $x=2$',
          'The point on the function above $x=2$ is not at $y=1$; it is at $y=5$.',
          [
            { id: 'f', latex: 'y=x^3-2x+1', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'wrong', latex: '(2,1)', label: 'chosen output', ...graphStyle.warning, pointSize: 9 },
            { id: 'right', latex: '(2,5)', label: 'actual output', ...graphStyle.point },
          ],
          { left: -3, right: 3.5, bottom: -5, top: 8 }
        ),
      },
      {
        label: '$3$',
        explanation:
          'The middle term is $-2(2)=-4$, not $-2$. The correct substitution is $2^3-2(2)+1=5$.',
        visualExplanation: desmos(
          'Substitution lands on the point $(2,5)$',
          'The selected value $3$ is below the actual point on the curve at $x=2$.',
          [
            { id: 'f', latex: 'y=x^3-2x+1', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'wrong', latex: '(2,3)', label: 'chosen output', ...graphStyle.warning, pointSize: 9 },
            { id: 'right', latex: '(2,5)', label: 'actual output', ...graphStyle.point },
          ],
          { left: -3, right: 3.5, bottom: -5, top: 8 }
        ),
      },
      {
        label: '$5$',
        explanation:
          'Correct. Substitute $x=2$: $f(2)=2^3-2(2)+1=8-4+1=5$.',
        visualExplanation: desmos(
          'The graph confirms $f(2)=5$',
          'The point $(2,5)$ lies on $y=x^3-2x+1$, matching the algebraic evaluation.',
          [
            { id: 'f', latex: 'y=x^3-2x+1', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'point', latex: '(2,5)', label: 'f(2)=5', ...graphStyle.point },
          ],
          { left: -3, right: 3.5, bottom: -5, top: 8 }
        ),
      },
      {
        label: '$9$',
        explanation:
          'This is too high. The term $-2x$ lowers the output by $4$ when $x=2$.',
        visualExplanation: desmos(
          'The chosen output is above the curve',
          'At $x=2$, the curve is at $y=5$, not $y=9$.',
          [
            { id: 'f', latex: 'y=x^3-2x+1', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'wrong', latex: '(2,9)', label: 'chosen output', ...graphStyle.warning, pointSize: 9 },
            { id: 'right', latex: '(2,5)', label: 'actual output', ...graphStyle.point },
          ],
          { left: -3, right: 3.5, bottom: -5, top: 10 }
        ),
      },
    ],
  },
  {
    id: 'demo-transform-quadratic',
    uuid: 'demo-transform-quadratic',
    difficulty: 'medium',
    topic: 'Functions',
    skill: 'Interpret transformations of parent functions.',
    question: 'Which function is the graph of $y=x^2$ shifted right $3$ units and down $2$ units?',
    correctIndex: 1,
    options: [
      {
        label: '$g(x)=(x+3)^2-2$',
        explanation:
          'The $+3$ inside the square shifts the graph left, not right. The graph vertex would be $(-3,-2)$.',
        visualExplanation: desmos(
          'Inside signs move opposite the way they look',
          '$g(x)=(x+3)^2-2$ has vertex $(-3,-2)$, so it shifts left $3$ and down $2$.',
          [
            { id: 'parent', latex: 'y=x^2', ...graphStyle.guide },
            { id: 'g', latex: 'y=(x+3)^2-2', ...graphStyle.warning },
            { id: 'vertex', latex: '(-3,-2)', label: 'vertex', ...graphStyle.point },
          ],
          { left: -7, right: 5, bottom: -4, top: 8 }
        ),
      },
      {
        label: '$g(x)=(x-3)^2-2$',
        explanation:
          'Correct. The $x-3$ shifts the parabola right $3$, and the $-2$ shifts it down $2$.',
        visualExplanation: desmos(
          'Right $3$, down $2$',
          'The transformed parabola has vertex $(3,-2)$, exactly $3$ units right and $2$ units down from $(0,0)$.',
          [
            { id: 'parent', latex: 'y=x^2', ...graphStyle.guide },
            { id: 'g', latex: 'y=(x-3)^2-2', ...graphStyle.function },
            { id: 'vertex', latex: '(3,-2)', label: 'new vertex', ...graphStyle.point },
          ],
          { left: -5, right: 8, bottom: -4, top: 8 }
        ),
      },
      {
        label: '$g(x)=x^2+3-2$',
        explanation:
          'This simplifies to $x^2+1$, which shifts the graph up $1$ and does not move it right.',
        visualExplanation: desmos(
          'Adding outside changes vertical position',
          '$x^2+1$ keeps the vertex on the $y$-axis at $(0,1)$, so there is no right shift.',
          [
            { id: 'parent', latex: 'y=x^2', ...graphStyle.guide },
            { id: 'g', latex: 'y=x^2+1', ...graphStyle.warning },
            { id: 'vertex', latex: '(0,1)', label: 'vertex', ...graphStyle.point },
          ],
          { left: -5, right: 5, bottom: -2, top: 8 }
        ),
      },
      {
        label: '$g(x)=(x-2)^2-3$',
        explanation:
          'This shifts the graph right $2$ and down $3$, so the amounts are reversed.',
        visualExplanation: desmos(
          'The vertex shows the shift amounts',
          '$g(x)=(x-2)^2-3$ has vertex $(2,-3)$, not $(3,-2)$.',
          [
            { id: 'parent', latex: 'y=x^2', ...graphStyle.guide },
            { id: 'g', latex: 'y=(x-2)^2-3', ...graphStyle.warning },
            { id: 'vertex', latex: '(2,-3)', label: 'vertex', ...graphStyle.point },
          ],
          { left: -5, right: 8, bottom: -5, top: 8 }
        ),
      },
    ],
  },
  {
    id: 'demo-limit-hole',
    uuid: 'demo-limit-hole',
    difficulty: 'medium',
    topic: 'Limits & Continuity',
    skill: 'Evaluate a removable-discontinuity limit from a graph.',
    question: 'Evaluate $\\lim_{x\\to 2}\\frac{x^2-4}{x-2}$.',
    correctIndex: 2,
    options: [
      {
        label: '$0$',
        explanation:
          'Substituting before simplifying gives $0/0$, which is indeterminate rather than the limit value.',
        visualExplanation: desmos(
          'The graph approaches a height, not zero',
          'After simplifying, the graph follows $y=x+2$ with a hole at $x=2$. The approaching height is $4$.',
          [
            { id: 'f', latex: 'y=x+2\\left\\{x\\ne2\\right\\}', ...graphStyle.function },
            { id: 'hole', latex: '(2,4)', label: 'hole at y=4', ...graphStyle.point, pointStyle: 'OPEN' },
            { id: 'zero', latex: '(2,0)', label: 'not the limit', ...graphStyle.warning, pointSize: 8 },
          ],
          { left: -2, right: 6, bottom: -1, top: 8 }
        ),
      },
      {
        label: 'Does not exist',
        explanation:
          'The function is undefined at $x=2$, but the limit exists because the left and right sides approach the same height.',
        visualExplanation: desmos(
          'Undefined at a point can still have a limit',
          'Both sides approach the open circle at $y=4$, so the limit exists even though the function value is missing.',
          [
            { id: 'f', latex: 'y=x+2\\left\\{x\\ne2\\right\\}', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'hole', latex: '(2,4)', label: 'approached value', ...graphStyle.point, pointStyle: 'OPEN' },
          ],
          { left: -2, right: 6, bottom: -1, top: 8 }
        ),
      },
      {
        label: '$4$',
        explanation:
          'Correct. Factor the numerator: $\\frac{(x-2)(x+2)}{x-2}=x+2$ for $x\\ne2$, so the limit is $2+2=4$.',
        visualExplanation: desmos(
          'The removable hole is at $(2,4)$',
          'The nearby graph follows $y=x+2$, so as $x$ approaches $2$, $y$ approaches $4$.',
          [
            { id: 'f', latex: 'y=x+2\\left\\{x\\ne2\\right\\}', ...graphStyle.function },
            { id: 'hole', latex: '(2,4)', label: 'limit = 4', ...graphStyle.point, pointStyle: 'OPEN' },
          ],
          { left: -2, right: 6, bottom: -1, top: 8 }
        ),
      },
      {
        label: '$2$',
        explanation:
          'The input approaches $2$, but the output approaches $4$. A limit asks for the approaching $y$ value.',
        visualExplanation: desmos(
          'The input and output are different coordinates',
          'The vertical guide marks $x=2$, but the graph height it approaches is $y=4$.',
          [
            { id: 'f', latex: 'y=x+2\\left\\{x\\ne2\\right\\}', ...graphStyle.function },
            { id: 'guide', latex: 'x=2', ...graphStyle.guide },
            { id: 'hole', latex: '(2,4)', label: 'output limit', ...graphStyle.point, pointStyle: 'OPEN' },
          ],
          { left: -2, right: 6, bottom: -1, top: 8 }
        ),
      },
    ],
  },
  {
    id: 'demo-derivative-tangent',
    uuid: 'demo-derivative-tangent',
    difficulty: 'medium',
    topic: 'Derivatives',
    skill: 'Interpret the derivative as the slope of a tangent line.',
    question: 'For $f(x)=x^2$, what is the slope of the tangent line at $x=1$?',
    correctIndex: 1,
    options: [
      {
        label: '$1$',
        explanation:
          'The point has $y=1$, but the derivative asks for slope. At $x=1$, the slope is $2$.',
        visualExplanation: desmos(
          'Point height is not tangent slope',
          'The point is $(1,1)$, but the tangent line rises about $2$ units for each $1$ unit to the right.',
          [
            { id: 'f', latex: 'y=x^2', ...graphStyle.function },
            { id: 'tan', latex: 'y=2x-1', ...graphStyle.alternate },
            { id: 'point', latex: '(1,1)', label: 'point', ...graphStyle.point },
          ],
          { left: -3, right: 4, bottom: -2, top: 8 }
        ),
      },
      {
        label: '$2$',
        explanation:
          'Correct. Since $f\\prime(x)=2x$, the tangent slope at $x=1$ is $2$.',
        visualExplanation: desmos(
          'The tangent line has slope $2$',
          'The green line $y=2x-1$ touches $y=x^2$ at $(1,1)$ and has slope $2$.',
          [
            { id: 'f', latex: 'y=x^2', ...graphStyle.function },
            { id: 'tan', latex: 'y=2x-1', ...graphStyle.alternate },
            { id: 'point', latex: '(1,1)', label: 'slope 2', ...graphStyle.point },
          ],
          { left: -3, right: 4, bottom: -2, top: 8 }
        ),
      },
      {
        label: '$0$',
        explanation:
          'The slope is zero at the vertex $x=0$, not at $x=1$.',
        visualExplanation: desmos(
          'Zero slope happens at the vertex',
          'At $x=0$, the parabola is flat. At $x=1$, the tangent line is rising.',
          [
            { id: 'f', latex: 'y=x^2', ...graphStyle.function },
            { id: 'flat', latex: 'y=0', ...graphStyle.guide },
            { id: 'tan', latex: 'y=2x-1', ...graphStyle.alternate },
            { id: 'point', latex: '(1,1)', label: 'not flat here', ...graphStyle.point },
          ],
          { left: -3, right: 4, bottom: -2, top: 8 }
        ),
      },
      {
        label: '$-2$',
        explanation:
          'A negative slope would fall as $x$ increases. The tangent line at $x=1$ rises, so its slope is positive.',
        visualExplanation: desmos(
          'The tangent is increasing',
          'The tangent line near $(1,1)$ rises from left to right, so the slope is positive $2$, not negative.',
          [
            { id: 'f', latex: 'y=x^2', ...graphStyle.function },
            { id: 'tan', latex: 'y=2x-1', ...graphStyle.alternate },
            { id: 'negative', latex: 'y=-2x+3', ...graphStyle.warning },
            { id: 'point', latex: '(1,1)', label: 'touch point', ...graphStyle.point },
          ],
          { left: -3, right: 4, bottom: -2, top: 8 }
        ),
      },
    ],
  },
  {
    id: 'demo-integral-area',
    uuid: 'demo-integral-area',
    difficulty: 'medium',
    topic: 'Integrals',
    skill: 'Connect definite integrals to signed area under a curve.',
    question: 'What does $\\int_0^3 (x+1)\\,dx$ represent geometrically?',
    correctIndex: 0,
    options: [
      {
        label: 'The area under $y=x+1$ from $x=0$ to $x=3$',
        explanation:
          'Correct. A definite integral represents signed area between the curve and the $x$-axis over the interval.',
        visualExplanation: desmos(
          'A definite integral as area',
          'The shaded region under $y=x+1$ from $x=0$ to $x=3$ is the area measured by the integral.',
          [
            { id: 'f', latex: 'y=x+1', ...graphStyle.function },
            { id: 'shade', latex: '0\\le y\\le x+1\\left\\{0\\le x\\le3\\right\\}', ...graphStyle.area },
            { id: 'left', latex: 'x=0', ...graphStyle.guide },
            { id: 'right', latex: 'x=3', ...graphStyle.guide },
          ],
          { left: -1, right: 5, bottom: -1, top: 6 }
        ),
      },
      {
        label: 'The slope of $y=x+1$ at $x=3$',
        explanation:
          'Slope is a derivative idea. The integral accumulates area over an interval.',
        visualExplanation: desmos(
          'Slope and area answer different questions',
          'The line has constant slope $1$, but the integral is about the whole shaded interval, not one tangent slope.',
          [
            { id: 'f', latex: 'y=x+1', ...graphStyle.function },
            { id: 'shade', latex: '0\\le y\\le x+1\\left\\{0\\le x\\le3\\right\\}', ...graphStyle.area },
            { id: 'tan', latex: 'y=x+1', ...graphStyle.alternate },
            { id: 'point', latex: '(3,4)', label: 'one point', ...graphStyle.point },
          ],
          { left: -1, right: 5, bottom: -1, top: 6 }
        ),
      },
      {
        label: 'The value of the function at $x=3$',
        explanation:
          '$f(3)=4$ is one output. The integral combines infinitely many outputs across the interval.',
        visualExplanation: desmos(
          'One output is not accumulated area',
          'The point $(3,4)$ is only the endpoint height. The integral is the shaded area from $0$ to $3$.',
          [
            { id: 'f', latex: 'y=x+1', ...graphStyle.function },
            { id: 'shade', latex: '0\\le y\\le x+1\\left\\{0\\le x\\le3\\right\\}', ...graphStyle.area },
            { id: 'point', latex: '(3,4)', label: 'f(3)=4', ...graphStyle.point },
          ],
          { left: -1, right: 5, bottom: -1, top: 6 }
        ),
      },
      {
        label: 'The $x$-intercept of $y=x+1$',
        explanation:
          'The $x$-intercept is where the graph crosses the $x$-axis. The integral measures area over $0\\le x\\le3$.',
        visualExplanation: desmos(
          'The intercept is outside the interval',
          'The $x$-intercept is $(-1,0)$, while the integral focuses on the shaded interval from $0$ to $3$.',
          [
            { id: 'f', latex: 'y=x+1', ...graphStyle.function },
            { id: 'shade', latex: '0\\le y\\le x+1\\left\\{0\\le x\\le3\\right\\}', ...graphStyle.area },
            { id: 'intercept', latex: '(-1,0)', label: 'x-intercept', ...graphStyle.point },
          ],
          { left: -2, right: 5, bottom: -1, top: 6 }
        ),
      },
    ],
  },
];

export default multimodalQuestions;

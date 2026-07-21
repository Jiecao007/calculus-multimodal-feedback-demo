const limitDefinitionVisual = {
  kind: 'video-feedback',
  title: 'Limit definition of the derivative',
};

const indeterminateFormVisual = {
  kind: 'video-feedback',
  title: 'Indeterminate form feedback',
};

function option(label, explanation, visualExplanation = limitDefinitionVisual) {
  return {
    label,
    explanation,
    visualExplanation,
  };
}

const demoQuestionSet = [
  {
    id: 'limit-definition-derivative-q1-representation',
    uuid: 'limit-definition-derivative-q1-representation',
    title: 'Question set 3.2.4.3',
    difficulty: 'medium',
    topic: 'Derivatives',
    skill: 'Represent a derivative value using the limit definition of the derivative.',
    question:
      'The derivative of $f(x)=x^2$ at $a=2$ is found using the limit definition of the derivative.\\n\\nThe derivative of $f$ at $a=2$ is represented by $\\underline{\\phantom{XXXXXX}}$.',
    correctIndex: 2,
    options: [
      option(
        "$f^{\\prime}(2)=\\lim_{x\\to 2}\\frac{x^2-4}{x+2}$",
        'The numerator $x^2-4$ comes from $f(x)-f(2)$, but the denominator should compare inputs: $x-2$, not $x+2$.'
      ),
      option(
        "$f^{\\prime}(2)=\\lim_{x\\to 4}\\frac{x^2-4}{x-2}$",
        'The expression should take $x$ toward the input value $2$, not toward the function value $4$.'
      ),
      option(
        "$f^{\\prime}(2)=\\lim_{x\\to 2}\\frac{x^2-4}{x-2}$",
        'Correct. Since $f(2)=4$, the limit definition gives $f^{\\prime}(2)=\\lim_{x\\to2}\\frac{f(x)-f(2)}{x-2}=\\lim_{x\\to2}\\frac{x^2-4}{x-2}$.'
      ),
      option(
        "$f^{\\prime}(2)=\\lim_{x\\to 2}\\frac{x^2+4}{x-2}$",
        'The numerator should subtract $f(2)$, so it should be $x^2-4$, not $x^2+4$.'
      ),
    ],
  },
  {
    id: 'limit-definition-derivative-q2-compute',
    uuid: 'limit-definition-derivative-q2-compute',
    title: 'Question set 3.2.4.3',
    type: 'free-response',
    difficulty: 'medium',
    topic: 'Derivatives',
    skill: 'Evaluate the simplified derivative limit after factoring and canceling.',
    question:
      'The derivative of $f(x)=x^2$ at $a=2$ is found using the limit definition of the derivative.\\n\\nWorking through some of the limit computations:\\n\\n$f^{\\prime}(2)=\\lim_{x\\to2}\\frac{f(x)-f(2)}{x-2}$\\n\\n$=\\lim_{x\\to2}\\frac{x^2-4}{x-2}$  Substitute\\n\\n$=\\lim_{x\\to2}\\frac{(x-2)(x+2)}{x-2}$  Factor\\n\\n$=\\lim_{x\\to2}(x+2)$  Cancel\\n\\nSo $f^{\\prime}(2)$ is $\\underline{\\phantom{XXXXXX}}$.',
    answer: {
      value: '4',
      accepted: ['4', '4.0'],
    },
    freeResponseOption: {
      label: "$f^{\\prime}(2)=4$",
      explanation:
        'After canceling the common factor, evaluate the remaining expression at $x=2$: $\\lim_{x\\to2}(x+2)=2+2=4$.',
      visualExplanation: limitDefinitionVisual,
    },
  },
  {
    id: 'zero-to-zero-power-first-step',
    uuid: 'zero-to-zero-power-first-step',
    title: 'Question set 10.1.6.5',
    difficulty: 'hard',
    topic: 'Limits',
    skill: 'Resolve a $0^0$ indeterminate form by using logarithms to turn the exponent into a product.',
    question:
      'This question set evaluates the following limit.\\n\\n$\\lim_{x\\to0^+}x^{\\sin(x)}$\\n\\nAs $x\\to0^+$, the limit takes the form $0^0$, which is an indeterminate form. The first step to resolve this issue is $\\underline{\\phantom{XXXXXX}}$.',
    correctIndex: 1,
    options: [
      option(
        "Use L'Hopital's rule with $f(x)=x$ and $g(x)=\\sin(x)$.",
        "The limit has the form $0^0$. L'Hopital's rule cannot be applied directly to this power form; first rewrite it using logarithms.",
        indeterminateFormVisual
      ),
      option(
        'Take the natural logarithm of both sides and change the power into a product.',
        'Correct. For a variable base raised to a variable exponent, take the natural logarithm so the exponent can move down as a product.',
        indeterminateFormVisual
      ),
      option(
        'Substitute $x=0$ and evaluate the limit.',
        'Direct substitution gives the indeterminate form $0^0$, so it does not determine the limit.',
        indeterminateFormVisual
      ),
    ],
  },
  {
    id: 'one-to-infinity-open-response',
    uuid: 'one-to-infinity-open-response',
    title: 'Question 10.1.9.1',
    type: 'free-response',
    longResponse: true,
    difficulty: 'hard',
    topic: 'Limits',
    skill: 'Identify a $1^{\\infty}$ indeterminate form from the limiting behavior of the base and exponent.',
    question:
      'What type of indeterminate form is the limit $\\lim_{x\\to\\infty}\\left(1+\\frac{5}{x}\\right)^{3x}$? Explain the reasoning.',
    answer: {
      value: '1^infinity',
      accepted: ['1^infinity', '1^∞', 'one to infinity', '1 to infinity', '1^\\infty'],
    },
    freeResponseOption: {
      label: '$1^{\\infty}$',
      explanation:
        'As $x\\to\\infty$, the base $1+\\frac{5}{x}$ approaches $1$, while the exponent $3x$ grows without bound. Therefore the expression has indeterminate form $1^{\\infty}$.',
      visualExplanation: indeterminateFormVisual,
    },
  },
];

export default demoQuestionSet;

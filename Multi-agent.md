

# Stage 0 — Front door

**Purpose:** Spend as little as possible before real generation. Answers two questions: do we already have this? → if not, which expert handles it? Mostly already built.  
**Input:** question id \+ raw student answer  
**Output:** either cached HTML (done), or {route id, normalized answer} → Stage 1  
**Model:** fast/cheap tier only (fires on every submit)

### Sub-job A — Cache short-circuit

* Checked first; on hit, rest of pipeline skipped  
* Key \= SHA-256 of {question id, normalized answer, design version}  
* Two layers: runtime cache dir → seed cache (pre-generated files)  
* In-flight de-dup: identical concurrent requests share one promise  
* Rate limit counts new generations only, not hits


### Sub-job B — Routing

* Runs only on cache miss  
* Fast diagnostic call sorts response into a misconception route  
* Route selects the specialist path / pre-generated route pack

# Stage 1 — Diagnosis

**Purpose:** Do all the hard reasoning once, up front, and emit a structured blueprint that all four sections depend on. This is the barrier before the fan-out — it must finish before Stage 2 starts. Quality of the whole feedback lives here: a wrong diagnosis makes all four sections wrong.  
**Input:** question \+ student answer \+ route id (carried from Stage 0, not re-derived)  
**Output:** the blueprint — one machine-readable object (JSON schema)  
**Model:** strongest available, high reasoning effort (this is the one stage where you pay for intelligence)  
GPT-5.6 Sol, GPT-5.5, Claude Opus 4.8  
**Pattern:**   
single strong call: one model  
optional Best-of-N \+ Judge:

* **Generators** (N copies): strong model → produce N diagnoses  
* **Judge** (1): picks the best

Judge can be the **same strong model** (safest) or a **mid model** (cheaper, slightly riskier)  
Debate

### What the blueprint contains

* **verdict** — correct/partial/incorrect → also selects Stage 2's shape: correct → single reinforcement section; incorrect/partial → 4-section arc  
* **evidence\_quote** — shortest exact student fragment that fails  
* **first\_decisive\_error** — its type \+ what they did \+ necessary consequence  
* **target\_knowledge** — the gap \+ the ONE transferable rule \+ why it's true  
* **teaching\_bridge** — the "you did \_\_\_, but \_\_\_, so \_\_\_" hinge  
* **canonical\_answer \+ reason** — *isolated*, handed only to Section 4  
* **worked\_example\_seed** — how to change surface features for Section 2  
* **task\_native\_visual** — task objects \+ the manipulated variable \+ error overlay  
* **key\_concepts** — 1–3 concept hooks  
* **route** — carried from Stage 0 (not re-derived)

### Single call vs. Best-of-N \+ Judge

| Option | Quality | Speed | Cost |
| :---- | :---- | :---- | :---- |
| Single strong call | good | fast | 1× |
| Best-of-N \+ Judge | better on hard cases | slower (judge adds a step) | N× \+ judge |

* Best-of-N \= generate N diagnoses in parallel, a judge picks the best  
* Worth it **only** if a single strong-model diagnosis proves unreliable — otherwise it's cost/latency you don't need

# Stage 2 — Section production

**Purpose:** Turn the blueprint into the actual sections. This is the only branch point — your skeleton choice lives here. No new reasoning; the blueprint already decided everything. This stage is wording \+ structure; run fast.  
**Input:** the blueprint (+ verdict decides the shape)  
**Output:** section specs — 4 (incorrect/partial) or 1 (correct)  
**Model:** fast tier, low reasoning effort (thinking is done; this is rendering)  
**Pattern:** Parallel fan-out (recommended) · alt: sequential · alt: orchestrator

### The branch (from verdict)

* correct → 1 reinforcement section  
* incorrect/partial → 4-section arc

### The 4-section agents

| Agent | Job | Reads | Gets answer? |
| :---- | :---- | :---- | :---- |
| S1 Mistake | make the error visually salient; quote student; contrast their meaning vs. task | evidence, error, visual | No |
| S2 Rule+Example | state rule (plain+symbolic); solve ONE changed-surface example | target knowledge, example seed | No |
| S3 Apply | ask ONE transfer question on the original item; supply check data | rule, original question | No |
| S4 Reveal | acknowledge S3 attempt; reveal answer \+ one reason; no re-teach | full blueprint **incl. answer** | Yes |

### The skeleton choice

Parallel fan-out:

Sequential chain

Orchestrator-worker

### Model choice

Blueprint        → strong model        ← different tier, on purpose  
S1, S4           → fast model (shared)  ← reword only  
S2, S3           → fast model (shared)  ← bump to strong only if math errors appear  
Assemble \+ HTML  → no model (code)

### Pedagogy — a clear structure for each choice

#### Current — 4-part arc (cognitive conflict)

| Mistake → Rule \+ worked example → Apply (practice) → Reveal |
| :---- |

Show where they went wrong, teach the rule, let them try, then reveal. Good all-rounder.

#### A — Worked-example fading

| Full worked example → Partial (some steps blank) → You complete it → Reveal |
| :---- |

Model the whole solution, then progressively remove scaffolding. Strong for novices; lowers cognitive load.

#### B — Self-explanation

| Show a correct step → "Why does this work?" (student explains) → Confirm/correct → Next step → Reveal |
| :---- |

Student generates the reasoning instead of being told. Deep encoding; slower.

#### C — Error analysis

| Here's a WRONG solution → Find the flaw → Explain the fix → Reveal |
| :---- |

Give a broken worked example and have them spot the error. Sharp for repairing a specific misconception.

#### D — Contrasting cases

| Problem X and Problem Y side by side → Spot the one difference that matters → Extract the rule → Reveal |
| :---- |

Two near-identical problems where one small change flips the outcome. Builds transfer.

#### E — Retrieval / spaced practice

| Brief hint → Recall attempt → Feedback → Re-test later → Reveal |
| :---- |

Light teaching, heavy low-stakes recall. Best for retention over time, not first-time repair.

# Stage 3 — Verification

**Purpose:** Catch the few things parallelism can break, before assembly. Runs after all sections exist; checks them against each other and against the blueprint. Cheap safety net — not where quality is made (that's Stage 1).  
**Input:** the 4 section specs \+ the blueprint  
**Output:** either pass → Stage 4, or fail → loop back (see below)  
**Model:** cheap tier, 1 pass  
**Pattern:** Evaluator (essay: evaluator-optimizer)

### What it checks

* **Consistency** — Section 1's diagnosis agrees with Section 4's reveal (no contradiction)  
* **Surface differs** — Section 2's example uses *different* numbers/context than the original  
* **Budget \+ no-repeat** — total narration within word budget; Sections 1/2/4 don't repeat the same fact  
* **Embargo held** — no answer leaked in Sections 1–3

### On fail — loop back to the smallest unit

* **A section is bad** → redo **that one section** (Stage 2\) — other three stand ✅ common  
* **Diagnosis was wrong** → **re-diagnose** (Stage 1\) — forces all four to regenerate ❌ rare, expensive

### Key placement note

* Verifier **runs at** Stage 3  
* Its **arrows point backward** (to Stage 2 or Stage 1\)  
* Positioned late, but its job is to send work upstream

### Why it's cheap

* Diagnosis (Stage 1\) already did the hard thinking; debate/Best-of-N up front prevents the expensive long loop  
* So Stage 3 mostly catches small local slips → cheap model, one pass, short section-level retries

**Optional:** skip Stage 3 entirely if you trust the structural embargo (only S4 gets the answer) and don't observe drift. It's a **recommended safety net**, not mandatory. Add it, measure how often it fires; if it never catches anything, you can drop it.

# Stage 4 — Assembly

**Purpose:** Merge the finished pieces into the final player. No reasoning, no LLM — deterministic code. This is the existing template-assembly step.  
**Input:** the verified section specs \+ the blueprint's visual  
**Output:** the feedback player HTML (left visual \+ right narration, synced)  
**Model:** none — plain code (or a cheap model only if some templating needs it)  
**Pattern:** not an agent pattern — a deterministic merge / "reduce" step

### What it does

* Stacks the sections **in order** — S1 → S2 → S3 → S4 (or the single reinforcement section if verdict \= correct)  
* Drops in the **task-native visual** from the blueprint  
* Wires **narration ↔ visual timing** (the "look here" cues)  
* Fills the **reveal gate** (Section 4 stays locked until the student submits Section 3\)  
* Emits one self-contained HTML file

### Why it's trivial (by design)

* Every hard decision was already made upstream (blueprint \+ sections)  
* Assembly just **places** validated pieces into feedback\_template.html  
* Deterministic \= fast, reliable, no retries, no cost

### Audio note (from your current system)

* Pre-generated sections carry **studio (OpenAI) TTS**  
* Any runtime-authored section falls back to **browser TTS**  
* Assembly just embeds whichever audio each section brings — it doesn't generate audio


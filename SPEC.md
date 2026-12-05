# dxts: the spec

The model behind the three tools. `homunc` plays simulated people through a running app; `peeper` measures single
screens (design lint, what reads first, the Audit, first click, the design review); `cardshark` tests structure before
there is a screen (card sorts, tree tests, flows, paper tests). They share one attention model, one clock and one set
of ability profiles, described here. `docs/how-it-works.md` is the short version; `docs/trust.md` says what each part
is calibrated against.

## Landscape: how others approach it

Seven camps work on parts of this problem. Each has one idea worth borrowing, and most share the weakness the harness is built to avoid: both the user's limits and the verdict on success live in the model's prompt.

| Camp | How it models the user | Borrow | Avoid |
| --- | --- | --- | --- |
| **Academic simulators:** [UXAgent](https://arxiv.org/html/2504.09407v2), [AgentA/B](https://arxiv.org/html/2504.09723v1) | Thousands of LLM personas generated from demographic distributions. UXAgent's perception prompt asks the model to describe every detail of the page | Session replay; stratifying results by persona | Total perception; demographic personas; success decided by the agent's own stop; post-run agent interviews |
| **Synthetic-user platforms:** [Uxia](https://www.uxia.app/), [Swarm](https://www.useswarm.co/blog/best-ai-usability-testing-tools), [Tessary](https://tessary.ai/best-ai-usability-testing-tools), [Blok](https://www.cxodigitalpulse.com/?p=33313) | Persona prompts run against prototypes or live URLs. Blok builds its personas from Amplitude, Mixpanel or Segment event logs | Severity and cross-tester frequency; evidence labels; CI and MCP entry points | Accuracy claims without a published method; limits enforced only by prompting |
| **Agentic QA:** [Momentic](https://aiidelist.com/ide/momentic.md) | No persona. Natural-language tests with self-healing locators and step caching | Step caching for cheap reruns | Self-healing, which repairs exactly the break a persona should hit |
| **Attention prediction:** [Attention Insight](https://attentioninsight.com/technology/), [Neurons](https://knowledge.neuronsinc.com/how-predict-ai-works), [UEyes](https://userinterfaces.aalto.fi/ueyeschi23) | Saliency heatmaps trained on eye tracking. Vendors claim 95–96% agreement with real heatmaps for free viewing | A saliency term in the attention map; UEyes' eye tracking to fit the scanpath model (Attention and foveation) | Treating free-viewing attention as task-driven attention |
| **Cognitive models:** [CWW](https://www.doi.org/10.1145/503376.503459), [Bloodhound](https://core.ac.uk/works/14991409) | Semantic similarity between a goal statement and each heading or link label (information scent) | Scent scores that explain navigation failures | Simulating whole sessions from scent alone |
| **Assistive-tech automation:** [AXNav](https://arxiv.org/abs/2310.02424v3), [ScreenAudit](https://arxiv.org/pdf/2504.02110), [Guidepup](https://github.com/guidepup/guidepup-playwright) | Drive VoiceOver, TalkBack or NVDA and audit what they actually announce | Screen-reader output as the observation | An LLM imagining what a screen reader would say |
| **AI heuristic review:** [Baymard UX-Ray](https://baymard.com/blog/ai-heuristic-evaluations) | No persona. AI only maps UI patterns to research guidelines; deterministic logic does the judging ([NN/g](https://www.nngroup.com/articles/baymard-ai-tool-accuracy/)) | Ship only finding types with measured accuracy; Baymard's bar is 95% against human auditors | Its limit: guideline audits find violations, not failures inside a task flow |

What the evidence says about fidelity:

- **Agents are too efficient.** On Amazon, people averaged 15.96 actions per session against 6.05 for agents, and 6.40 searches against 1.42 ([AgentA/B](https://arxiv.org/html/2504.09723v1)).
- **They push through friction.** On a pricing page, all five synthetic users found the cheapest plan where three of five people did. Both groups failed a harder task the same way ([Userbrain](https://www.userbrain.com/blog/synthetic-users-experiment/)).
- **They get the direction, not the size.** Synthetic users track trends but miss effect magnitude and cluster closer to the average than people do ([NN/g](https://www.nngroup.com/articles/ai-simulations-studies/)).
- **Unconstrained agents cheat.** In a vendor-run comparison, a general browser agent inspected the DOM, fired React handlers and reported success on a flow no human could complete ([Uxia report](https://zenodo.org/records/21249233), vendor-authored).
- **They over-claim success.** False success made up 45–48% of failures in two customer-service domains, and no LLM judge beat AUROC 0.65 at spotting it ([ICML 2026](https://icml.cc/virtual/2026/77904)). Under page perturbations, web agents claimed up to 5.3 times more successes than they achieved ([StressWeb](https://arxiv.org/pdf/2604.16385)).

The harness's niche follows from this: limits enforced in code — including where the persona can look and what looking costs — success checked in code, runs seeded and replayable, and findings tied to measurable design properties.

## Purpose and principles

The harness finds where people would struggle with an interface, and why.
- It gives a fresh agent a persona and a goal, and makes it use the interface within the persona's limits.
- It reports where the persona failed and which design properties were involved.

It is built for personal and early-stage projects that will never get user testing. There the question is which way
to improve, not whether anything got worse. It does not replace watching real people, and every report says so.

- **Directions before regressions.** Findings are ranked by severity and frequency, each with the direction of a
  fix, and a fix can be rechecked. Consistency between commits matters once a product settles; that is regression
  mode, built last.
- **Look before you test.** For a new interface, design feedback comes first: what reads first, design lint, and a
  design review. Persona runs need a working flow, so they come after.
- **Limits live in code, not in the prompt.** The harness decides what the persona can see, notice, read and
  operate. The model only decides what to do with what it is given.
- **Attention is spent, not free.** A persona sees sharply only where it looks. Looking takes time, and time costs
  Patience. An interface that makes people hunt is penalised for the hunting, not only for the final miss.
- **Personas are goals and abilities, not identities.**
  - An archetype carries goals, context and vocabulary.
  - An ability profile carries senses and skills.
  - Neither carries age, disability or demographic labels, which pull models toward stereotypes. A lint enforces
    it.
- **Fresh every run.** No memory of the project, the codebase or earlier runs. Naivety is the point.
- **Success is checked, never claimed.** A deterministic check decides whether the task was done. An agent saying
  "done" when it wasn't is itself a finding.
- **Replayable and attributable.** Chances and scanpaths are seeded, so a finding can be replayed turn by turn and
  rechecked after a fix. Regression mode adds a replay cache, so a diff between commits starts exactly where the
  interface changed.
- **Findings point at design properties.** "Missed the Change email link: 12 px, contrast 3.1:1, in the footer,
  never within 4° of a fixation" beats "the user was confused".
- **Evidence is labelled.** Every finding is a synthetic browser finding, not a user statement or a population
  estimate.
- **Calibrated against what's knowable without users.** That means planted problems, injected regressions and
  published human data. A finding type is shown by default only while it catches planted problems and stays quiet
  on their fixed twins.
- **Don't spend a model on what arithmetic can answer.** If a finding follows from geometry, contrast and chances
  alone, it belongs in the Audit.

For the README: *finds where people would struggle with your interface, and why; not a synthetic user panel.* The
design review and the design loop for agents are separate modules (Design review; Design loop).

**Out of scope:**
- predicting conversion;
- measuring satisfaction;
- interviewing personas after a run: the answers are the model's guesses, not observations;
- claims about real populations.

## Architecture

The persona model's only view of the page is the observation. The screen reader, the attention model, the scorers and the
cache all answer to the Director, so nothing the persona failed to notice can leak into what the model sees.

| Part | What it is |
|---|---|
| Director | Deterministic TypeScript, served as an MCP server and a CLI. Extracts elements, runs the attention model, draws chances, builds observations, validates and runs actions, keeps the simulated clock, deals damage, runs success checks, scores scent, checks for leaks, writes the log. Its run loop makes no model calls; a runner plays each turn through the turn protocol. |
| Attention model | Deterministic and seeded. Turns a page (DOM boxes, or a pixel map alone, so it can be calibrated on screenshots) and a persona into a sequence of fixations, and decides per fixation what is legible, detected or missed. |
| Persona | Any vendor's model, reached through a runner (Runners), given the archetype's context, the ability profile's voice, the goal, memory and the observation. Returns one JSON turn. |
| Design reviewer | Any vendor's model, reached through a runner, given the design facts, the first-glance report and marked screenshots. Returns located notes. Never sees persona runs, and the persona never sees it. |
| Browser | Playwright driving Chromium, with a CDP session for vision emulation. |
| Screen reader | Guidepup's virtual screen reader for routine runs; real NVDA or VoiceOver through Guidepup for deep runs. |
| Scorers | A pinned embedding model for scent, and an optional UI saliency model feeding the attention map. Both give the same output for the same input and are cached. Neither chooses actions. |
| Replay cache | Regression mode. Model replies stored under a hash of a normalized form of everything the model saw. A hit skips the model call. |

**The perceived-set rule.** An action is valid only if it targets a mark in the current observation. Anything else is
rejected and counts as a dead click. This stops the model's drive to finish the task from overriding the persona.

## Personas: archetypes and ability profiles

A persona is two parts, paired at run time:
- **An archetype:** who comes to this app and what for. Goals, the words they know, how they expect the app to work,
  their context and the state they start in. `homunc init` drafts archetypes per app; you prune and add.
- **An ability profile:** what they can perceive and operate. Senses, input, perception, tech fluency, reading mode,
  base patience and how they tend to look. Ability profiles come from a stock library that works on any app.

A run is one archetype × one ability profile × one of the archetype's goals. Abilities are independent of
archetypes: anyone can have low vision, so any pairing is valid. Everything that says who the persona is stays in
the report. The model sees only what they want, what they know, and how they look, read and act.

```ts
type Mod = -3 | -2 | -1 | 0 | 1 | 2 | 3;
type Region = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right'
            | 'bottom-left' | 'bottom' | 'bottom-right';

interface Report {                  // never sent to the model
  name: string;                     // 'Returning customer'; 'Marguerite, 71, retired bookkeeper'
  bio: string;                      // context for people reading the report
  basis: string;                    // where it came from: 'assumption'; 'drafted by init from routes and README'
}

interface Archetype {
  id: string;                       // 'returning-customer'
  report: Report;
  context: string;                  // 1-2 behavioural sentences: how often they come, what they're after
  domainKnowledge: Mod;             // jargon and domain labels
  knowledge: {
    familiar: string[];             // terms they know: 'invoice', 'album'
    unfamiliar: string[];           // terms that fail comprehension: 'workspace'
    habits: Habit[];                // how they expect this app to work
  };
  timePressure: number;             // divides the profile's secondsPerPatience: 1 default, 2 in a hurry
  setup?: { storageState?: string; fixture?: string };   // starting state: logged out, new account, account with data
  profile?: Record<string, string>; // test values to type: name, email
  goals: string[];                  // task ids
  source: 'code' | 'description' | 'manual';
  unconfirmed?: true;               // drafted by init; runs once you remove it
}

interface AbilityProfile {
  id: string;                       // 'marguerite'
  report: Report;
  voice: string;                    // 1-2 sentences on how they look, read and act; no age, disability or demographics
  stats: {
    perception: Mod;                // detecting things in the periphery; attention lapses
    patience: number;               // hit points, usually 6-20
    techFluency: Mod;               // custom widgets, icon-only controls
  };
  readingMode: 'skim' | 'normal' | 'thorough';
  attention: {
    fixationsPerGlance: number;     // skim 3, normal 5, thorough 8
    secondsPerPatience: number;     // simulated seconds that cost one Patience point: 15 default
    satisficeAt?: number;           // skim: the glance ends at the first legible label scoring this scent or more
    fovea?: boolean;                // false: everything in view is legible, for the baseline. Default true
  };
  senses: {
    vision: 'typical' | 'blurredVision' | 'reducedContrast' | 'protanopia'
          | 'deuteranopia' | 'tritanopia' | 'achromatopsia' | 'screenReader';
    acuity: number;                 // 1 = typical; 0.5 = needs letters twice as big at every eccentricity
    viewingDistanceCm: number;      // 50 laptop, 65 desktop, 30 phone: sets CSS px per degree
    zoom: number;                   // browser zoom: 1, 1.5, 2
    viewport: { width: number; height: number; touch: boolean };
    input: 'mouse' | 'keyboard' | 'touch';
  };
  habits?: Habit[];                 // how they look and move: 'scrolls before reading'
  temperament: {
    errorMultiplier: number;        // 1 = default, 1.5 = errors hurt more
    waitMultiplier: number;         // same for slow responses
  };
}

interface Habit {
  text: string;                     // 'expects settings under My account'
  lookFirst?: Region;               // the first fixation on a new page goes here
}
```

**Where each field lives.**
- Domain knowledge, vocabulary and expectations of the app depend on the app, so they belong to the archetype.
- Senses, input, perception and reading depend on the person, so they belong to the ability profile.
- Patience is split three ways. The profile sets the base, the goal's `necessity` scales it, and the archetype's
  `timePressure` sets how fast time drains it.
- Habits come from both. The profile's are about looking and moving ("scrolls before reading"); the archetype's are
  about this app ("expects past orders to be reorderable").

**What the model hears:**
- the archetype's `context` and the profile's `voice`;
- both sets of habits, the familiar and unfamiliar terms;
- the goal, recent memory and the observation.

Report fields never reach it. On its senses it hears only what the observation implies. A screen-reader observation
opens with "You hear the page through a screen reader". A foveated observation says where the persona looked and
what they could and couldn't read; it needs no further explanation.

**Abilities, not identities, enforced in code.** Before a run, a lint checks `context`, `voice` and every habit for:
- ages and life stages ('71', 'retired', 'teenager');
- diagnoses and disabilities ('glaucoma', 'dyslexic', 'blind');
- gender, ethnicity and nationality terms.

A match blocks the run and names the word. Names and bios stay in report fields.

**Why the split.** LLMs asked to speak as disabled people produce idealized, overly positive stereotypes (Bombieri et
al., 2026). Personas built from demographics alone predict people worse than richer behavioural context does
(NN/g). The senses already make the limits real; labels would only add caricature. Archetypes play to what a model
is good at: reading a whole project and saying who it serves and what they come to do. Ability profiles play to what
code is good at: fixed numbers, enforced the same way on every app.

**Archetypes are drafted, not frozen.** Regenerate them whenever the app changes shape. A new archetype with
different goals finds problems the old set never touched. What gets committed is the list you pruned, not a fixed
baseline.

**Basis keeps reports honest.** An ability profile built on assumption is labelled as one. An archetype drafted by
`init` says so. Readers can weigh findings accordingly. Names stay out of analysis: report grids label personas by
archetype and limits ("returning customer · blurred vision, mouse, thorough"), with the name as a tooltip. In
UXAgent's study a researcher compared results by randomly generated persona names.

## Task definition

A task is one of an archetype's goals. It has four parts:
- what the persona wants;
- where they start;
- a check the harness runs to decide whether they got it;
- checks for damage done on the way.

A suite pairs archetypes with ability profiles, and sets models and seeds.

```ts
interface Task {
  id: string;                       // 'change-email'
  prompt: string;                   // a goal in the persona's words
  scentGoal?: string;               // 100-200 words on the goal in user language; used for scent scores and skimming
  startUrl: string;
  setup?: { storageState?: string; fixture?: string };   // overrides the archetype's starting state
  success?: SuccessCheck;           // run by the harness, never judged by a model; required unless unsupported
  sideEffects?: SuccessCheck[];     // must stay false: a second order placed, the wrong field saved
  keyElements?: string[];           // selectors on the intended path
  necessity: 'must' | 'want' | 'browse';   // how much the person will put up with for it (Patience)
  frequency?: 'daily' | 'weekly' | 'monthly' | 'rarely';   // how often the person does it; orders findings in a tier
  maxActions: number;               // a target, e.g. 25: success or Patience ends a run; results score actions against it, and a backstop stops a run at 4 times it
  timeBudgetSec?: number;           // optional: how long a person would reasonably give it
  source?: 'code' | 'description' | 'manual';
  unconfirmed?: true;               // drafted by init; runs once you remove it
  unsupported?: true;               // init found no way to check it: reported as a finding, never run
}

type SuccessCheck =
  | { kind: 'url'; matches: string }  // a regular expression tested against the page's full URL
  | { kind: 'dom'; selector: string; text?: string }   // a visible element only: a hidden template is not success
  | { kind: 'api'; request: string; method?: string; body?: string | string[]; status?: number }
      // a request the page sent: URL, method, every body pattern (case-insensitive), answered below 400 or with status
  | { kind: 'state'; expression: string }   // the app's own state, read in the page
  | { kind: 'all' | 'any'; checks: SuccessCheck[] };

interface Suite {
  baseUrl: string;
  jargon: string[];                 // the product's own coined terms: 'Spaces', 'Flows'
  archetypes: string[];             // each brings its goals
  abilities: string[];              // ability profiles; the baseline is added automatically
  behaviour?: { archetype: string; abilities: string[] }[];   // pairings that get model runs; default: all
  models: string[];
  seeds: number;                    // runs per cell: 3 by default
  regression?: {                    // regression mode only
    maxSeeds: number;               // adaptive: add seeds up to this on changed cells
    unstable: string[];             // selectors left out of cache keys: timestamps, avatars, rotating banners
  };
  design?: {                        // design lint standards (Design review)
    maxFontSizes?: number;          // default 8 when no type scale is declared
    typeScale?: number[];           // px
    palette?: string[];             // default: colours declared as :root custom properties
    spaceScale?: number[];          // px; default: --space-* custom properties
  };
}
```

- **Prompts are goals, not directions.** "You want receipts sent to your new email" tests discovery; "Go to Settings,
  then Email" tests nothing.
- **Keep the interface's vocabulary out of prompts, and lint for it.** The harness warns when a prompt shares a
  content word with a key element's label. If the button says Workspace, the prompt says "your team's space".
- **Scent goals follow the walkthrough method.** CWW scored labels against goal statements of 100 to 200 words. A
  one-line prompt is too thin to score against.
- **Key elements enable attribution.** The report can name which element on the intended path was missed, and why.
- **API checks catch fake completion.** A form that looked saved but wasn't fails here, not in the narration. Every
  page a run opens keeps a request log (method, URL, body, status), and an `api` check passes on a request that
  matches.
- **Check the outcome, not the route.** A check on which boxes were ticked tests our guess at how the
  goal is reached. Where the outcome is something the app sends (what it tells its model, the order it submits), check
  that with `api`: it passes whichever control the person used.
- **Side-effect checks catch collateral damage.** A run that reached the goal but also changed something it shouldn't
  is a partial success.
- **Check the check.** Rule-based checks under-report real success: on WebArena, 25.6 % by rule against 42.3 % by
  expert review (AgentRewardBench). Up to five `done` claims per suite that fail their check go to you for a quick
  look before they count as false successes.
- **Behaviour runs are sampled; the Audit isn't.** The Audit covers every archetype goal with every ability profile,
  because it costs nothing. Model runs cover the pairings in `behaviour`, plus the baseline. Five archetypes with
  three goals each, against four profiles at three seeds, would be 180 runs, about 2,700 model calls; one or two
  chosen profiles per archetype is usually enough.

### `homunc init`: archetypes and goals

Most projects have no user list and no task list, and writing success checks by hand is the main barrier. A model is
good at the first part: reading a whole project and saying who it serves and what they come to do. `init` works in
three passes:

1. **From the code.** It reads routes, forms, API calls, data models and the README. It proposes three to six
   archetypes, each with two to four goals in user language. Each goal gets a draft scent goal, success check, key
   elements and starting state. Reading the code makes checks easier to draft than crawling would: it can see what
   a successful action writes.
2. **From the description alone.** It reads only the README and the landing page's text, never the code, and
   proposes goals the way a newcomer would put them. This pass catches what the app does badly or not at all, which
   a reader of the code misses because it only sees the paths that were built. A goal from this pass that matches
   no check from the first pass is written with `unsupported: true` and reported as a finding. Either the feature is
   missing, or it is hidden well enough that a reader of the code couldn't connect it to the goal.
3. **Against the running app.** It crawls the local app to confirm that start URLs load and key-element selectors
   resolve.

Everything is written as YAML marked `unconfirmed: true`. You delete what makes no sense, add your own, and remove
the flag from what you keep. Where `init` can't infer a check (no URL change, no stable DOM signal, no API call), it
says so instead of guessing.

**Guards:**
- The prompt lint and the identity lint run on every draft.
- The generator knows the code; the persona must not. Only `context`, `knowledge`, habits and goal prompts reach
  the persona model, never the generator's notes, reasoning or the code.
- `init --again` drafts new archetypes and goals beside the confirmed ones and never overwrites them.

**What the code can't say.** A large project doesn't fit one call (the code pass reads 150,000 characters by
default). `--only` names the files and folders to read, such as the app's front end and README; a file too big for
what is left is skipped. `--notes` adds the developer's own notes to the code pass: the test's limits ("open only
the samples") and what is slow on purpose. From these the code pass drafts `expectedWaitSec`. `--setup` writes the
fences and seeded storage into every goal (Implementation notes, Safety).

### Goals across the stages: the goal board

In a new project the goals come first and say what to build, as user stories do. Each later
stage of goals → IA → flows → mockups → prototype → app (Structure) answers the same goals in its own form, and
the tools check that answer:

| Stage | What answers the goal | The check |
|---|---|---|
| Goals | the prompt, scent goal, necessity and frequency | the newcomer pass: something people come for that no goal serves |
| IA | the sections that hold it (`holds` in the IA file) | IA lint, tree test |
| Flows | its screens, copy and states in the flows file | flow lint, walkthrough |
| Mockups and prototype | its key elements on the screens; stub success checks | what reads first, the Audit, first click, `quick_playtest` |
| App | its success and side-effect checks against the real app | persona runs, `recheck` |

- **The goal stays the user's; each answer is the builder's.** At every stage the prompt and scent goal never name
  the interface. What a stage adds lives in that stage's file, keyed by goal id. This is what keeps a story usable as
  a test: "as a customer I want a settings page where I can change my email" names the solution, and a persona given
  it is following directions.
- **The goal board** shows goals as rows and stages as columns. A cell holds that stage's result for the goal (found
  3 of 3, 0 of 3), the version it ran on, and the findings it raised. A blank cell is a goal the stage hasn't
  answered: a flows file with no flow for it, a prototype with no key element for it. Blank cells are findings of
  kind missing (Kinds of finding and priority).
- **Every finding records two stages:** the one that raised it and the one that owns the fix. They differ when a
  later stage finds an earlier stage's problem: two coined labels found in the app, say, whose fix belongs to the IA.
  With both on record, the board can answer whether a later stage would have caught a finding anyway.
- **Stories in, when a project has them.** `init` can read an existing story list, PRD or issue export as another
  source beside the code and the description. Each story becomes a goal draft with the solution taken out. A story
  that can't be rewritten without naming the interface is flagged, because its wording would put the key label in
  the prompt.
- **Not taken from Scrum:** story points, velocity and sprints. They coordinate a team, and the target here is one
  person shipping weekly.

## Attention and foveation

Sighted personas see the page through a moving fovea. Seeing costs time.

### The visual field

The model works in degrees of visual angle, converted to CSS px from the persona's viewing distance and zoom: about
33 CSS px per degree at 50 cm and zoom 1, and half that at zoom 2.

Legibility is decided per word. A word's eccentricity E is the distance in degrees from a fixation to the word's
centre. Two measurements come from the rendered word:
- **letter spacing p:** the word box's width divided by its number of characters;
- **cap height h:** from the computed font.

| Zone | Rule | The persona gets |
|---|---|---|
| Legible | crowding: p ≥ b × (E + φ₀), and acuity: h ≥ 0.1° × (1 + E / 2.3) ÷ acuity | the word |
| Detected | not legible, but passes a perception check (below) | a mark and a vague description: kind, perceived colour, size, region |
| Missed | neither | nothing; blurred in eyes mode |

- **Crowding** is the Bouma law: a letter can't be identified when its neighbours sit closer than b × (E + φ₀). We
  use b = 0.20 and φ₀ = 0.2°. In normal text, crowding limits reading long before acuity does.
- **Acuity** is Anstis's threshold letter size, 0.031° + 0.046° × E, as normalised in Strasburger's review to a
  foveal 0.1° with E2 = 2.3°. Dividing by the profile's `acuity` scales it for low vision.
- **Icons** are one-letter words: their spacing is the distance to the nearest neighbouring element in the same
  row, and their height is the icon's height.
- **Labels accumulate.** A label's words become legible separately and stay legible on the page. A label with only
  some words legible is shown with the rest elided: `link "… subscription"`.

**Where the constants come from.**
- Bouma factors measured in 50 observers: 0.24 on the right meridian, 0.30 as the mean of five modern studies,
  0.35 in Bouma's original. Observers differ by about ±20%; peripheral crowding is independent of acuity
  (Kurzawski et al., 2023).
- b = 0.20 is chosen so the model reproduces the visual span: about five letters each side of fixation recognised
  at 80% (Legge et al., 2001). That is a reading measure, closer to scanning labels than single-letter crowding. It
  sits within one observer standard deviation of 0.24.
- Text above or below fixation crowds less along its line (tangential factor 0.55) but sits on the vertical
  meridian, where crowding is worse (horizontal:vertical 0.62). The two come to 0.89, so one factor is used.
- Mean lowercase letter width is close to x-height (ratio 1.03), so spacing tracks font size (Legge and Bigelow,
  2011).
- b is a named constant that can be overridden (`--bouma`); Open questions lists the checks on it.

**What it predicts**, measured on Arial in Chromium (`test/legibility-chart.test.ts`) at 50 cm and zoom 1:
- 14 px body text is legible within about 0.8° of fixation: about 27 px, four letters either way.
- A 32 px heading is legible within about 2.1°: about 70 px, four and a half letters at that size.
- Acuity alone would allow 4.7° and 13.7°, so crowding decides both, and every size from 8 to 48 px.
- The span in letters grows slowly with size toward five (3.3 letters at 8 px, 4.7 at 48 px), as Legge measured.
  A big heading isn't readable from much farther away in letters; it gets read because it is salient and draws
  the next fixation.
- Marguerite (55 cm, zoom 2, acuity 0.3) has low vision even at 200 %. 8 px text is unreadable even when fixated;
  11 px text only within about 13 CSS px of a fixation, so she has to look right at it; 14 px within about 27 px,
  limited by acuity. From 16 px up, crowding decides, as for anyone. At acuity 0.3 and zoom 1, 14 px text would be
  unreadable even when fixated.
- Arial's median lowercase letter is about 8 % narrower than its x-height, so these figures sit about 10 % below
  the estimate from Legge and Bigelow's 1.03 ratio.

**Left out for now:**
- Contrast's effect on legibility. It matters only below about 5 to 10% Michelson contrast, and the chance of noticing
  already penalises low contrast.
- Reading speed falling below an x-height of about 0.2°, the critical print size. That belongs in `read` time.

The constants are physics, not taste: they are fixed from published data and are not tuned on fixtures.

### Glances

Every turn opens with a glance: a scanpath of `fixationsPerGlance` fixations, chosen by the Director from an
attention map over the viewport:

```
A(x) = w_sal · salience(x) + w_pos · positionPrior(x) + w_hab · habitRegion(x)
     + w_scent · scentOfLegibleLabels(x) + w_prox · proximity(x) − inhibitionOfReturn(x)
```

- **salience:** an optional saliency model (UEyes-trained), else a hand-built map. Each element scores luminance
  contrast, size, a filled shape, and colour pop-out (how much more colourful it is than the page's main text, as a
  blue link among black text). Text is painted over its words' ink, not its whole box.
- **positionPrior:** a centre and top-left bias for a page's first glance, then reading order.
- **habitRegion:** a habit's `lookFirst`, for the first fixation on a new page.
- **scentOfLegibleLabels:** goal-directed search. Labels already legible from the current fixation pull the next
  fixation toward themselves in proportion to their scent. Labels that can't be read yet can't pull: the persona
  can't be drawn by a word it hasn't seen.
- **inhibitionOfReturn:** places already fixated on this page are suppressed, and so is the whole of any element
  already fully read (object-based inhibition of return; Tipper, 1991).
- **proximity:** a pull towards places near the current fixation, falling off as exp(−distance / 6°): people make
  short jumps. A new page's first three jumps get a quarter of the pull, a quick look round before settling. Fitted
  to UEyes viewers one by one: people's jumps are 0.158, 0.130 and 0.141 of the page diagonal on saccades 1–3,
  4–9 and 10–19; the model's were 0.24, 0.36 and 0.39 without it and 0.154, 0.127 and 0.139 with it. It also raised
  the held-out NSS at 3 s from 0.53 to 0.58.

**Desktop applications.** The same model, unchanged, on UEyes's held-out desktop
screens with interface text (25; games and video with no text left out). At 3 s it scores NSS 0.58 against centre
bias 0.29; on web pages it scores 0.62 against 0.26. At 1 s it is below centre bias on both (desktop 0.42 against
0.50). Where people look on an app's screen transfers from web pages. UEyes is free viewing, though, with no task, so
it can't check the search for a control a person is looking for.

The next fixation is the map's maximum, with seeded noise. Eyes land on words: the fixation moves into the nearest
word of the element under it, on the word's midline. The weights, shapes and noise are starting values in
`packages/perceive/src/attention/glance.ts`; the UEyes fit replaces them. On a new page the first glance starts with a gist
fixation at the viewport centre, the layout people take in within about 100 ms.

**Skimming ends early.** With `satisficeAt` set, the glance stops at the first legible label whose scent clears it.
The persona sees the first plausible option, and the model never learns that a better one sat two fixations away.
It applies to controls only (a link, a button, a field):
a heading that matches the goal isn't something to take. The label must read in full from the glance's fixations so
far. A deliberate look's fixations always happen; the glance after them stops at once if one of them read a
good-enough control.

The scent term (`scentOfLegibleLabels`): once a word of a label is legible, the label and the place
around it pull later fixations, by its scent above 0.3. Its weight is 4 and its reach 4° (exp(−d / 4°)), fitted on
VSGUI10K. With the recognition radius it is neutral against people; without it, it halves a goal-blind search. It
doesn't make personas better searchers than people.

### What persists

- **Legible labels** stay known on this page.
- **Detected elements** stay marked, but vague until fixated.
- A page ends on any of:
  - a URL path change;
  - more than half the known elements leaving the DOM;
  - a dialog opening or closing (a dialog counts as its own page).
- **Scrolling** brings new elements into the viewport, and the next glance includes them.

### Looking costs

| Activity | Simulated time |
|---|---|
| A fixation | 0.33 s, saccade included |
| An automatic glance | its fixations: about 1 s skim (3), 1.65 s normal (5), 2.64 s thorough (8) |
| A `look` | one deliberate fixation, plus a second chance of noticing around it |
| A `look` that turns up nothing new | also 1 Patience: the frustration of a fruitless search |

Time drains Patience at one point per `secondsPerPatience`. An interface that makes people hunt therefore costs
Patience through the hunt itself, even when the target is eventually found.

### Eyes mode rendering

The persona view is the screenshot:
1. with the vision filter applied, except blur: acuity is modelled by the legibility rule, and Chromium's fixed
   blurred-vision filter would count it twice;
2. foveated: sharp within the useful field of each fixation in the last glance, progressively blurred with
   eccentricity;
3. with failed terms blurred and missed boxes heavily blurred;
4. with numbered marks on known elements;
5. with this glance's scanpath drawn faintly in the report (not in the model's view).

**Goals judged by eye** (`seesPictures`). In sheet mode a picture reaches the model as "image (large,
middle)", so a goal that turns on looking at one (which picture is open, how big it shows, whether it is the final
render) can't be judged. On such a goal, a `look` also sends the model that part of the persona view: the fixations'
bounds and twice the useful field round them, at least 480 × 320 px, with the next call only. It is not blurred with
eccentricity (a run read that blur as a soft render), but missed elements and failed terms stay smeared. It is saved beside the
replay as `look-NN.png`. Everything else stays text. Rows carry `pictures`: compare only like with like.

### Calibration against human eye tracking

UEyes (Jiang et al., CHI 2023) has fixation data from 62 people on 1,980 UI screenshots (web, mobile, desktop,
posters) at 1, 3 and 7 seconds. The attention model accepts a pixel map with no DOM, so its weights can be fitted
on UEyes screenshots:
- maximise NSS and AUC of the simulated fixations at 1, 3 and 7 s;
- match the distribution of first fixations across the nine regions.

The legibility physics is not part of this fit. Report the fitted scores in every report header beside UEyes'
published baseline models. Real human eye tracking calibrates this part without any users of your own.

## Chances

Every uncertain moment is a plain probability, built from the design and the profile in percentage points, drawn
from a seeded stream and logged with what raised or lowered it: "a 35 % chance of noticing it: 65 to start, −30
for contrast under 3:1". Nothing is certain: no chance goes above 95 %, so one try in twenty fails however good the
odds (an attention lapse). A profile's stats (perception, tech fluency, domain knowledge) move a chance by 5 points a
step. Each chance is drawn from the run's seeded stream, so runs repeat exactly.

These are starting values. Paired fixtures and mutations tune them; the legibility geometry above is fixed.

### Noticing

Drawn per element per glance, for elements that aren't legible but lie within the viewport.

| Effect | Points | Measured from |
|---|---|---|
| To start | 65 | — |
| Distance | −2.5 per degree from the nearest fixation | geometry |
| Contrast, as the persona sees it | 0 at 4.5:1, −30 at 2.5:1, on a log scale; never below −45 | filtered screenshot pixels (computed styles until eyes mode) |
| Bottom third of viewport, or footer | −10 | bounding box |
| Salience | from −10 for the least salient thing in view to +10 for the most, by rank | the salience map |
| Crowded viewport | −0.5 per element over 20 | element count |
| Focused element with no visible focus style, keyboard input | −20 | computed `:focus-visible` styles |
| Size | text from 0 at 14 px to +10 at 20 px; a wordless box from 0 at 40 px a side to +10 at 63 | bounding box |
| Filled primary button | +15 | computed styles |

Smooth, at the magnitudes of an earlier stepped table: no planted fixture's Audit result moved when it changed.

Noticed: a mark and a vague description. Not noticed: missed.

- **A second chance** (two tries, either is enough): the element appeared since the last action (a toast, an opened
  menu), or lies within a `look` fixation's useful field.
- **Both needed** (two tries, both must succeed): the persona is flustered, or a modal or banner covers part of the
  viewport.
- **Legible elements need no chance.** Being fixated with readable text is seeing it.
- **Screen-reader mode skips noticing and the attention model.** What the screen reader announces is what the
  persona gets. Elements without an accessible name are announced by role alone. A custom control outside the tab
  order is still heard on the reading cursor and can be activated from it, as NVDA does in browse mode; Tab never reaches it, so it costs extra steps. Time is spent at speech rate
  instead: 300 words per minute default, up to 450 for an expert.

### Understanding

Drawn when a legible label contains jargon or is an icon with no visible text. Whether a term is understood is drawn
once per run and holds for every element that shows it. An icon's term is its look: its glyphs, SVG drawing or image.
Ten identical stopwatches are one icon to a person who doesn't know what a stopwatch means there. A slider, checkbox or
field with no words of its own is not an icon: a sighted person reads it by the label beside it. A term not
understood costs Patience once per page address. A dialog closing, or a page met again, doesn't charge it twice. If it isn't understood, the term is redacted in sheet mode ("[unfamiliar term] settings") and its word boxes are blurred in eyes
mode. Scent is never drawn: it is scored for the report and used for skim stopping, so it explains failures without
steering the model. A language model understands every word; this is what makes a persona not know the product's
own terms.

| Label | Chance to understand, before the stat | Stat |
|---|---|---|
| Term on the persona's unfamiliar list | 30 | Domain knowledge |
| Icon with no visible text | 40 | Tech fluency |
| Suite jargon not on their familiar list | 45 | Domain knowledge |
| Standard icon (search, close, home, cart) | 80 | Tech fluency |

### Reading

Drawn when the persona uses `read` on a block of text: the chance of reading it all is 65, less 5 per 40 words and 10
for text under 14 px, plus domain knowledge.

| Mode | Tries | If not all of it |
|---|---|---|
| Skim | both needed | only the heading or first sentence |
| Normal | one | the first two sentences |
| Thorough | a second chance | (the read takes twice as long) |

Reading time is the words read divided by the reading rate: skim 450 wpm, normal 240 (Brysbaert, 2019, silent
reading of non-fiction), thorough 180.

### Operating

The browser really clicks, types, tabs and drags, so a control works or fails on its own: a custom control that
ignores the keyboard fails for a keyboard persona because Tab and Enter really don't reach it. Fingers still miss small targets, so touch keeps a chance,
raised by tech fluency; a miss wastes the action and counts as a dead click.

| Control | Chance of working, before the stat |
|---|---|
| Touch target under 24 px | 45; a miss taps the nearest neighbour |
| Touch target 24 to 44 px | 65 |
| Control outside the tab order, keyboard input | unreachable by Tab; a screen reader can activate it from the reading cursor |

## Time, Patience and damage

### The simulated clock

Every action advances a simulated clock. These are published human performance values, fixed rather than tuned:

| Operator | Time | Source |
|---|---|---|
| Decide before acting (once per turn) | 1.35 s | KLM mental operator (Card, Moran and Newell) |
| Fixation | 0.33 s | UEyes web pages: 8.88 fixations in the first 3 s (Rayner gives 0.23 to 0.33 s by task, plus the saccade) |
| Point with a mouse | 0.2 + 0.18 · log2(D/W + 1) s | Fitts' law (MacKenzie's formulation); about 4.4 bit/s at ID 4, inside the ISO 9241-9 mouse range of 3.7 to 4.9 (Soukoreff and MacKenzie 2004) |
| Tap on touch | 0.2 + 0.1 · log2(D/W + 1) s | Fitts' law for touch; starting values |
| Choose among n visible options in a menu | 0.2 · log2(n + 1) s | Hick–Hyman law |
| Keystroke | 0.28 s per character | KLM, average typist |
| Hand moves between mouse and keyboard | 0.4 s | KLM homing |
| Reading | words ÷ rate | see Reading |
| System response | measured, until visual stability (network quiet and no layout shift for 500 ms, capped at 10 s) | the browser |

D is the pointer's distance to the target and W the target's width along the movement, both from bounding boxes.
Small, distant targets cost time even when they're found. Time on task (simulated) is reported per run and diffed
between commits.

**The page lives on the simulated clock:**
- Playwright's clock is installed before the app loads and paused while the model thinks.
- Before an action, the clock is run forward by the simulated time the persona has spent since the page was last
  shown: the glance, the decision, the pointing. Reading, scrolling and waiting are added after the action.
- While the page responds to an action it runs in real time, which the clock charges as the system's response.
- So a notice that goes after 4 s is there for 4 simulated seconds, however long the model took. Without this, a
  model's 10 to 30 s of thinking let every timed notice expire before a persona could use its Undo.
- **During a long operation the page keeps real time,** thinking included, as before (Long operations): the work may
  be on a server, which no clock in the page can stop. While the model thinks, the Director watches it and pauses the
  page the moment it is done. So what finishing shows, such as a notice that goes after a few seconds, is there when
  the persona looks. Without this, an export finished and its notice came and went while the model thought.
- Where the page has run ahead of the simulated clock (real time while it worked, a new document), it is re-anchored,
  never run backwards.
- Not for an agent user: its thinking is real time. `HOMUNCULUS_PAGE_CLOCK=0` or `pageClock: false` turns it off.
- CSS animations and transitions run on the compositor and are not paused; only scripts' time (Date, timers,
  requestAnimationFrame) is.

### Patience

Patience is hit points. Time drains it at one point per `secondsPerPatience`. Friction deals damage on top. Low
Patience makes the persona worse at noticing things, and zero means they quit.

**The budget is the profile's Patience times the goal's necessity.** People put up with far more for something they
have to do than for something they'd like to try. The person is the same; the situation isn't.

| Necessity | Example | Budget | At zero |
|---|---|---|---|
| `must` | stop a charge, fix where notices go, get a receipt for taxes | × 1.5 | gives up and would contact support |
| `want` | order a print, share photos | × 1 | abandons |
| `browse` | see what square prints look like | × 0.6 | abandons |

- **The multipliers are stated assumptions,** like the starting chances. No published data was found on how much persistence grows
  with necessity; the fixtures show whether the choice changes any finding.
- **Necessity scales the whole budget, not only the time drain.** A person who must cancel a charge retries after an
  error and hunts through Help; one who is curious leaves at the first error.
- **The bands below are fractions of the budget,** so a must-do persona gets flustered later.
- **`init` drafts necessity per goal;** you confirm it when you prune.
- **The persona hears it in one line,** since giving up is its own choice: "You need this done; it can't wait for
  another day" for `must`, "You're only curious; you won't spend long on it" for `browse`, nothing for `want`.
- **"Would contact support" is a finding:** the app turned a self-service task into a support ticket.

| Event | Damage | How the harness detects it |
|---|---|---|
| Form input lost | 4 | field values before and after an error or reload |
| Dead end (404, or an empty state with no next step) | 3 | status code; no actionable elements known |
| Error or validation message | 2 | `role=alert`, `aria-invalid`, or error-styled text appears |
| Focus lost or trapped, keyboard input | 2 | focus falls to the body, or Tab cycles without leaving a region |
| Dead click (nothing visibly changed) | 1 | the extracted elements and scroll position are unchanged; a screenshot diff is added if canvas-heavy apps show false dead clicks |
| Silent action, screen reader | 1 | nothing announced after an action that changed the DOM |
| Expectation not met | 1, at most once per page | no `expectSee` word matches the next observation |
| Backtrack to a visited page | 1 | URL history |
| Unprompted interruption (modal, banner, popup) | 1 | a dialog appears without a click on its trigger |
| A `look` that finds nothing new | 1 | chances and geometry |
| A term not understood | 1 | chances |
| Waiting | 1 per 2 s over 2 s, by what the page shows (Long operations) | time until the page settles |
| Time | 1 per `secondsPerPatience` | simulated clock |

Error and wait damage are multiplied by the persona's temperament multipliers, rounded up.

**Unmet expectations cost once per page,** not once per turn. Charged every turn, they wore a persona down on any long
flow whether it worked or not: on a working five-field form, Marguerite lost 5 of her 10 points to unmet expectations
and ran out on the form's one validation error, before she could fix it. Once per page still
charges every page that surprises the persona.

**Recovery (defined, off by default).** As written, Patience only drains. A long flow that works at every step
still wears a persona down: at 20 s per point, a 3-minute happy path costs Marguerite 9 of her 10 points, and an
unmet expectation costs a point while a met one gives nothing back. People do regain some confidence when a step
works. The rule, if it is turned on (`recovery: true` in the suite):
- **+1 Patience when the persona uses a key element on the intended path,** or the success check's page advances.
  Both are checked in code.
- **At most once per page, and never above the maximum.**
- **Never for a met expectation.** `expectSee` is chosen by the model; a persona could name words already on screen
  and recover for free.
- **Never for `look`, `read` or `scroll`.**

A persona on a broken twin never reaches the key element, so recovery can't rescue it. Whether recovery makes runs
more realistic, or only kinder, is an open question (Open questions).

| Patience left | The persona is told | Effect |
|---|---|---|
| More than 75 % | You feel fine | none |
| 51 % to 75 % | You're getting annoyed | none |
| 26 % to 50 % | You're frustrated | flustered: noticing needs both of two tries, one fewer fixation per glance, reading mode drops one level |
| 25 % or less | You're about to give up | flustered |
| 0 | — | the run ends as abandoned; a must-do goal ends as gave up, would contact support |

### Long operations

Some apps choose fidelity over speed: a photo editor may take two minutes to render an effect at full quality, after
a quick low-quality render, and show a spinner or a progress bar meanwhile. A long wait is a cost, but how much
depends on what the page communicates and on what the person expects.

- **Two timings.** After an action the Director records the time to the first visible response (anything on the
  page changes: the quick render, a spinner appearing) and the time until the page settles (no busy indicator, no
  request in flight, the DOM quiet for a second), up to 5 minutes.
- **The persona sees the wait as it happens.** If the page is still working after 10 s (where response-time
  guidance says people need progress shown), the persona gets the page as it is, with what it visibly shows: "a
  progress bar at 40 %", "a spinner". It may `wait` (until the page settles or changes; the clock advances by the
  real time that passed since the action, so the model's own thinking time is never free), or act: a person who sees
  nothing happening may click again.
- **Damage follows the feedback.** Per 2 s of waiting beyond the first 2 s:

  | What the page shows | Damage |
  |---|---|
  | nothing changes | 1 |
  | a spinner or busy indicator | ½ |
  | progress with a percentage | ¼ |

  Time still drains Patience at the profile's rate; only the frustration of not knowing is reduced.
- **Expected waits are free of frustration damage.** A goal may set `expectedWaitSec` ("a photographer expects a
  final render to take a while"); only waiting beyond it is charged. `init` can draft it from the code.
- **A finding of its own:** "Long wait: applying an effect, first visible response 0.3 s, final output 118 s, a
  spinner only". Directions: show progress with a percentage, show a quick preview first, let people keep working
  while it renders.

Busy indicators are found in the DOM: `<progress>`, `role="progressbar"` (with `aria-valuenow` for a percentage),
`aria-busy="true"`, live regions with a percentage, and elements styled as spinners or loaders. A canvas that
changes without DOM changes isn't seen yet.

### Persistence mode (an option, on trial)

The persona never gives up; the run measures how much friction the goal takes, and
where each kind of person would have quit is worked out afterwards.

- **The persona keeps going** until the success check passes or a hard cap is reached (30 actions by default). The
  brief tells it the goal must get done today; `give_up` is not offered. A run that hits the cap is "not found
  within 30 actions", the strongest friction signal there is.
- **Patience becomes a meter, not a budget.** Damage is still dealt and logged turn by turn, and the "You feel" line
  and the flustered effects still follow it, capped at "about to give up", so a frustrated persona still gets
  sloppier.
- **Quit points are computed after the run,** for any budget: the turn at which the profile's Patience times each
  necessity (or any other budget) would have run out. One run answers "would Marguerite have quit on a want-to goal?
  On a must-do one?" The report shows the quit point beside the turn the goal was reached: "she would have quit at
  turn 9; she found it at turn 11."
- **Friction is ranked, not thresholded:**
  - first by simulated time to completion, which is built from published human timings and includes looking,
    reading, waits and wrong turns;
  - then by friction points, the damage the run took;
  - findings by where the time went: the hunt for each key element and the friction each page cost.
- **The fixture gate, in this mode:** the broken twin costs more than the fixed twin in at least 2 of 3 seeds,
  paired by seed, by a margin to be set from the trial.
- **What's lost, and why it's acceptable:** past its quit point the persona no longer behaves like a person: it
  starts trying everything. Friction up to the quit point stays realistic; beyond it, it reads as how much further a
  person would have had to push, not how anyone would behave.
- **Status:** an option; a trial on the fixtures decides whether it becomes the default. The budgeted mode stays
  either way.

## Actions

Each action spends one point of the task's budget, except `focus`, which spends one per five Tab stops. Anything that
touches an element must target a mark. Each action also advances the clock.

| Action | Takes | What happens |
|---|---|---|
| `look` | a region of a 3×3 grid, a mark, or a short description ("the top right corner") | one deliberate fixation there; a second chance of noticing around it |
| `read` | a mark | reading check; returns full or partial text |
| `click` | a mark; "double" in the text for a double-click | interaction check if the control isn't native, then the click (pointing time by Fitts; a double-click adds 0.2 s). File lists and desktop-style apps open on a double-click |
| `hover` | a mark | moves the pointer over the mark; hover-only menus have their chance of working here. A native tooltip (`title`), which the browser draws outside the page, is shown after 1 s, and its words count as read |
| `focus` | a mark | keyboard input only: tabs to the mark, costing one action per five Tab stops, rounded up; fails if the mark is outside the tab order |
| `press` | a key: Tab, Shift+Tab, Enter, Space, Escape or an arrow | sends the key to whatever has focus |
| `type` | a mark and text | types into the field, using profile values where they fit |
| `select` | a mark and an option | chooses the option (choice time by Hick) |
| `drag` | two marks | drags the first onto the second, for real |
| `scroll` | up or down | moves one viewport; the next glance covers the new elements |
| `sr` | a command: next or previous heading, landmark, link or form field; elements list | screen-reader navigation; each command is one action and returns what is announced |
| `back` | nothing | browser back; counts as a backtrack |
| `wait` | nothing | waits 2 seconds; while a long operation is running, waits until the page settles or changes (Long operations) |
| `give_up` | a reason | ends the run as gave up |
| `done` | what they think they achieved | the harness runs the success check |

**Input decides how a click lands.**
- With keyboard input, `click` activates the focused mark, so the persona must `focus` first.
- In screen-reader mode, `click` works only on the item under the screen-reader cursor; other marks are reached with
  `sr` commands, as a real user would.

**Every hard interaction has a trigger.** Hover-only menus and drag and drop are hard to operate, so they need actions that can
reach them.

## What the persona perceives

The model never sees the page directly. It sees an observation the harness builds from the persona's senses, that
turn's glance and its chances.

| Mode | The model receives | Use it for |
|---|---|---|
| Sheet | text: where they looked, what they could read, what they could make out but not read | routine runs, and every run in regression mode |
| Eyes | the foveated, filtered screenshot with numbered marks on known elements | deep runs and the visual report |
| Screen reader | the phrases a screen reader speaks, in navigation order | screen-reader personas; no screenshot |

- **Marks are the only handles.** Each known element gets a number that stays the same while the page lasts. Actions
  must target a number, so the model cannot act on what the persona didn't notice. Numbered marks over an image are
  the set-of-mark technique, which improves multimodal models' grounding (SoM).
- **Order is specified.** Sheet mode lists legible elements in the order this glance fixated them, then the rest of
  the known elements grouped by landmark (header, navigation, main, aside, footer, dialog) in reading order. Detected
  elements come last in their own list.
- **No hidden metadata.** Aria labels, titles and off-screen text reach the model only through the screen reader.
- **Screen-reader output is heard, not inferred.** The observation is the announcement log, so missing names, wrong
  roles and focus loops arrive the way a user would hear them. An LLM can only guess at screen-reader use unless it
  drives one (ScreenAudit).
- **Descriptions come from the filtered screenshot, not the stylesheet.** A deuteranopia persona is told a button is
  "dark" or "muted", never "red".
- **A dialog closing shows the page again, and what came with it draws the eye.** The page that was under the dialog
  is not an onset; anything new on it is, such as a notice that the dialog's action posted. Without this, an "Applied …"
  notice went unseen, and the persona gave up unsure the change had loaded.
- **The browser's own dialogs are drawn in the page** (`packages/homunculus/src/director/native-dialogs.ts`). `confirm`,
  `alert` and `prompt` open outside the page and stop its script, and Playwright dismisses one nobody handles: an action
  behind "Are you sure?" could never be done. The page's functions are replaced
  before it loads. A call is recorded and answered as Cancel, and after the action a stand-in is drawn at the top
  centre: "<host> says", the message, Cancel and OK, modal over the page. It is seen, read, timed and heard like any
  dialog. Cancel closes it. OK queues the answer and repeats the action that opened it, off the clock, so the page's
  call now returns OK; the response is timed as usual. A dialog no action opened (on load, on a timer) can be shown
  and cancelled, not replayed. Runs record each one under `nativeDialogs`.
- **Motion is told, not looked at** (`packages/perceive/src/perceive/motion.ts`).
  - Peripheral vision notices movement far out, where no word can be read. So after each extraction the Director
    lists what moves in view, and the observation says so under "Something is moving".
  - Each entry has the element's mark if the persona has one, or a size; a rough kind of movement (turning,
    sliding, growing, pulsing, fading, blinking, playing); and the region. What kept moving since the last
    observation is "still" moving.
  - How motion is detected:
    - the browser's running animations and transitions, with the kind read from the properties they change;
    - playing videos;
    - anything a script moves: every element is measured twice, 150 ms apart.
    - Canvas drawing and animated images (GIF, WebP) aren't seen.
  - **Motion doesn't steer the glance.** Motion onset captures attention (Abrams and Christ 2003), and so does looming
    (Franconeri and Simons 2003). But how strongly, against the rest of the attention model, is uncalibrated: UEyes
    has still pages only. So the model is told, and the eye doesn't move, until a fixture pair (an animated
    twin against a still one) gives a number.
  - Not for the screen reader (it hears, it doesn't see) or the agent user (it reads snapshots).
- **The page's extent is told** (`extentLine` in `packages/perceive/src/perceive/observe.ts`). A sighted person sees that a
  page goes on: a card cut off at the bottom edge, a scrollbar. A `look` fixates only inside the window. Told nothing,
  personas looked at "the bottom" for a button three screens down and gave up; in one batch they scrolled in 13 of
  187 runs. So the observation says when the page, or the panel that scrolls under the middle of the window, goes on
  more than 24 px past the window: below, with about how many screens (a phone shows no scrollbar until it moves, so
  no count there), or above once the bottom is reached. The run brief says a look stays on the screen and scrolling
  shows the rest; not in first click, which can't scroll, or for the screen reader.

A sheet-mode observation:

```
Page: "Account – Acme" · on this page 4.5 s
You glanced at: the top bar, the main heading, the right column.
You can read:
  [1] button "Upgrade plan" (large, blue, top right)
  [2] link "Billing" (top bar)
  [5] heading "Your account" (main)
You can make out, but not read:
  [3] a small icon button (top right, next to a round photo)
  [4] a row of small grey links (bottom of the page)
  [6] a block of text, about 80 words (main, under the heading)
Something is moving:
  something small still turning, bottom right
The page goes on below what you can see (about 2 more screens).
You feel: fine (Patience 10/10)
```

A screen-reader observation:

```
You hear the page through a screen reader.
Page: "Account – Acme"
Since your last action you heard:
  [5] "Account, heading level 1"
  [6] "Billing, link"
  [7] "button"
  [8] "Upgrade plan, button"
You feel: fine (Patience 14/14)
```

## Turn loop

A run is over when the persona says `done` or gives up, Patience reaches zero, or the budget runs out. In regression
mode, a cache hit skips the model call.

1. **Setup** (once): apply senses, seed the chances and the scanpath noise, fill Patience, start the clock.
2. **Observe:** extract elements in view, take a screenshot.
3. **Glance:** run the attention model, advance the clock by its fixations, and keep what was legible or detected.
4. **Perceive:** draw noticing, understanding, and reading where asked; build the observation.
5. **Think** (the only model step; skipped on a cache hit in regression mode): the runner returns a reaction and one action.
6. **Resolve:** validate the turn, draw operating, run it, advance the clock.
7. **Score:** diff the page, deal damage, run the silent success check, log the turn.

With a direct adapter or sampling, each call gets the last five turns of narration and the list of pages visited, not the full history. A host subagent keeps the whole run in its own context (Runners).

- **Replay cache (regression mode).** Before calling the model, the Director hashes a normalized form of everything the call would
  contain. A hit reuses the stored reply. A miss calls the model and stores the reply, but only if the turn passes
  validation.
- **Validation.** A turn must parse, target a mark in the current observation and pass the leak check. A turn that
  targets an unseen mark is a dead click. A turn that fails to parse never reaches the harness: every runner enforces
  the schema, and a runner failure cancels the run rather than charging the persona for it.
- **Leak check.** Flags narration that names a distinctive string the persona never perceived on this run: suite
  jargon, a redacted term, a URL, or a key-element label whose words appear in neither the task prompt nor a list of
  everyday UI words. A leaking turn still runs if its action is valid, but it is logged as a fidelity warning; three
  leaks void the run and tag it Harness. Turns that fail validation or leak are never cached.
- **Prior knowledge is a known leak the check can't see.** On a famous site the model already knows where settings
  live. The harness is for your own apps; say so in the report when the base URL is a well-known product.
- **Silent success check.** The success check runs after every action. A run that passed it without the persona
  saying `done` is flagged "succeeded without noticing", which usually means missing confirmation feedback.
- **Checkpoints.** A goal of several steps lists them in order, each a check like success, written so any
  reasonable way of doing the step passes. They run after every action; the run records the turn each first held,
  and a row says "steps 2 of 3 (not reached: flip back)". Separate tests per step were weighed and left out: the
  hand-offs between steps are where problems hide, and per-step start states break as the app changes.

## Narration format

The model answers every turn with one JSON object: a reaction to the last outcome, a remark in character, an
expectation the harness can check, and one action.

```json
{
  "reaction": "Huh. That opened a list of team things, not my account.",
  "expectationMet": "no",
  "remark": "I usually find my account by clicking my picture. There's a small button next to the photo up there.",
  "action": { "type": "click", "target": 3 },
  "expectation": "A menu with something like Account or My settings.",
  "expectSee": ["Account", "My settings"],
  "confidence": 0.3
}
```

- **`remark` is in-character narration, not the model's reasoning.** A field called `thinking` was
  rejected by a model's safeguard against extracting its reasoning, most likely because the tool schema asked for
  "your reasoning". Nothing in a persona's tools or prompts asks for the model's reasoning.
- **`reaction` and `expectationMet` cover the previous action.** Folding them into the next turn keeps it to one model
  call per turn. `expectationMet` is logged; the harness decides whether damage is dealt.
- **`expectation` is stated before the outcome is known.** Mismatches between expectation and outcome are the core
  behavioural findings.
- **`expectSee` makes expectations checkable.** One to three words the persona expects to see next. A word counts as
  seen when a legible label in the next observation contains it after lowercasing and stemming. Once the scent model
  is in, embedding similarity above a threshold also counts.
- **No judge for expectations.** The schema requires `expectSee`, so every expectation is checked in code. A judge
  model for empty lists was planned and dropped: it would add a model call to most turns. If one is ever
  added, it must be blind to `reaction`, `remark` and `confidence`, because LLM judges anchor on confident language.
- **`confidence` separates knowing from guessing.** A success built on low-confidence clicks is a lucky success, worth
  flagging: one that used a key element at a confidence below 0.5.

**Persona prompt rules:**
1. Speak in first person, in your own everyday words.
2. You know only what the observation shows: no guessing at hidden elements, URLs or code.
3. Touch elements only by their mark number. To see something you can't read, `look` at it — it takes time.
4. Treat terms on your unfamiliar list, and redacted terms, as meaningless, even if you could guess them.
5. Before acting, state your expectation and up to three words you expect to see. If you would quit in real life, use
   `give_up`.

Keep the system prompt short. Put the context, voice, habits, goal, memory and observation in the user message, so one prompt
works across vendors. The prompt doesn't ask the persona to skim: the glance enforces it.

## Three outputs: design feedback, Audit and Behaviour

They run in this order, cheapest and earliest first. A new interface gets design feedback and the Audit before it
has a flow worth a persona run.

A fourth evaluation, Structure, looks at the app as a system rather than a page or a run: how it is built, judged
without goals. See Structure.

### Design feedback

Facts measured in code, lint rules that can fail a build, and an AI design review that can't. It needs no task and
no working flow, so it runs on a first draft. See Design review.

### Audit

Deterministic, with no model. Runs in seconds, needs no API key, and goes first in every persona report.

**What reads first.** For each page and each ability profile, with no task needed:
- the first glance's fixations in order;
- the labels legible at each fixation;
- for each key element, the fixation at which it first became legible.

Until the UEyes fit has run (Attention and foveation), this report is labelled uncalibrated.

For each ability profile and each key element on each goal's intended path, it reports:
- **chance of noticing it within the first glance on its page**, and within 3 s, by Monte Carlo over scanpath noise
  and chances (1,000 draws);
- **how close a fixation must come to read it** (degrees and px), and whether the default scanpath gets that close;
- **contrast as the persona sees it**, after vision filters and zoom;
- **pointing time** by Fitts, and touch-target size;
- **keyboard reachability**, focus visibility, accessible name;
- **the chance of understanding** its label for each archetype's vocabulary.

**What-if.** For a key element the Audit finds rarely noticed or read, it tries single changes in the live page
(bigger text, contrast to 4.5:1, a filled shape, moved into the first glance's reach) and re-runs itself for each.
It reports each change's gain in the same counts, and the best pair. This ranks fixes by measured effect in the
harness's own model; it never chooses the design.

**Clutter cost.** The inverse of the what-if. For each element on no goal's intended path, and then each region, it
hides that element and re-runs itself. It reports what the key elements gain: chance of noticing, the fixation at
which each first becomes legible, and tab stops before each. Elements that cost nothing are left out. "On no path"
describes the archetypes' goals, not real use, so the report lists candidates for removal and never calls a
feature unused.

### Behaviour

The persona-model runs. They report:
- wrong paths, and competing links that drew the persona away;
- expectation mismatches;
- false, lucky and partial successes, and successes without noticing;
- abandonment, and where the Patience went.

Only behaviour findings need the model, so they carry the calibration caveats. An Audit finding is arithmetic on
stated assumptions.

## Models, seeds, replay and statistics

A suite runs every pairing in `behaviour` × goal × model × seed, plus one unconstrained baseline per goal and model.
The default is one model.

- **Persona model:** Claude by default, Claude Opus 5.5 (`claude-opus-5-5`); a suite's `models` can name another.
  Every run records the exact model ID the backend reports. A second vendor is a nice-to-have for cross-vendor
  robustness. Keep each vendor's default temperature.
- **No executor model.** Actions target marks, so Playwright runs them directly.
- **Seeds:** chances and scanpath noise use a seeded PRNG per run, so the harness's side of a run replays exactly.
  Model replies still vary.
  - Each cell runs `seeds` times, 3 by default. The counts give a finding's frequency, which ranks it.
  - Counts are reported as counts ("2 of 3"), never percentages.
- **Baseline:**
  - Perception +10, deliberately off the scale;
  - Patience 99;
  - thorough reading;
  - no filters, no fovea (everything legible);
  - no time drain.

  If the baseline fails, the cause is a bug, a broken task or an over-strict check, not a UX finding.
- **Cost control:**
  - Design feedback and the Audit first: lint and Audit need no model, and a review is one call per screen.
  - Behaviour runs only on the pairings the suite lists.
  - Sheet mode for routine runs; eyes mode for deep dives and anything going in a report.
- **Budget, roughly:** a sheet-mode turn is 1,500 to 3,000 tokens in and 200 out. A run averages 10 to 20 turns.
  Foveation adds `look` turns: measure how many on the fixtures page.

### Runners: who plays the persona and the reviewer

homunculus is driven by an agent working in a project: Claude Code, Codex, Cursor or any other MCP host. That agent is
the **pilot**. It starts runs, reads findings and fixes code. It knows the codebase, so it never plays a persona or
a reviewer. Three roles, three contexts:

| Role | Sees |
|---|---|
| Pilot | everything: code, Audit, findings, run records |
| Persona | only its brief and the observations the Director returns |
| Reviewer | only design facts, the first-glance report and marked screenshots |

**The model sits outside the run loop.** The Director exposes a turn protocol:
- `begin(run)` returns the brief (context, voice, habits, goal, rules) and the first observation;
- `act(run, turn)` takes one JSON turn (Narration format) and returns the outcome and the next observation, or the
  end of the run.

The brief comes from the server, never from the pilot: the pilot passes only a run ID. The perceived-set rule, the
chances, the success checks and the leak check all run in the Director, whoever calls it. The reviewer has the same
shape: `review_inputs` and `submit_review`.

Three runners can drive the protocol:

| Runner | How | Use it for |
|---|---|---|
| Direct adapter | the Director calls a model API itself, one call per turn, with the last five turns of memory | CI, releases, the cleanest isolation. Adapters: Anthropic; any OpenAI-compatible API (OpenAI, Gemini's compatible endpoint, OpenRouter, local models through Ollama or LM Studio); optionally a vendor CLI such as `claude -p` or `codex exec` for subscription use |
| MCP sampling | the server asks the host's own model to answer a prompt it fully controls, with the host's conversation excluded (`includeContext: "none"`) | any host that supports sampling, on whatever model the user runs |
| Host subagents | a fresh subagent per run, limited to `begin` and `act`, launched by the pilot | Claude Code on a Claude subscription |

- **Defaults.** Locally on Claude Code: the clean room, a vendor-CLI direct adapter (below), on Claude Opus 5.5
  (`claude-opus-5-5`). In a release: the direct adapter with an API key, which is the most reliable and portable,
  with sampling wherever the host supports it. Host subagents are a fallback only.
- **The clean room.** The Director plays each turn or review as a separate `claude -p` call on the user's own Claude
  Code login, from an empty temporary directory outside any git repository: `--safe-mode` (no CLAUDE.md, memory,
  skills, hooks, plugins or MCP servers), `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, a
  replacement system prompt, `--json-schema` for the turn, and images through `--input-format stream-json`. The
  pilot calls `run_persona` or `run_review` and polls `run_result`. The child process gets a minimal environment,
  because a launching Claude Code session passes down its own identity (user email, session and messaging IDs, a
  proxy URL). A live canary checks it (about 10 s per call on Opus 5.5). What still reaches the
  model: the temporary folder's path, the platform and date, Claude Code's own environment notes, the account's
  email address (from the login itself), and one tool, `StructuredOutput`, which carries the JSON answer.
- **Host subagents in Claude Code.** `homunculus-persona` and `homunculus-reviewer` agent definitions (in `.claude/agents/`):
  - tools limited to the two MCP tools, so no file, shell or web access;
  - `omitClaudeMd: true` and a fixed system prompt;
  - `model` set in the definition, which the run records; the pilot's skill says not to override it.

  One subagent plays a whole run, so it remembers the whole run rather than the last five turns. Run records note
  which memory a run had.
- **Known leaks of host subagents, confirmed by the canary.** Claude Code gives every custom subagent the working
  directory and a git status snapshot (branch, untracked files, recent commit messages, the git user), with no
  per-agent switch. In one canary run the persona quoted a planted untracked file's name from that
  snapshot; the `CLAUDE.local.md` code word did not leak, so `omitClaudeMd` works. MCP server instructions also reach
  a subagent that has the server's tools, so homunculus's server declares none: the pilot's guidance lives in the
  pilot tools' descriptions and the skill. A commit message can hand the persona the answer, so host subagents are a
  fallback, and a report says when one was used.
- **Canary test before trusting a runner.** `start_canary` plants code words where a leaky runner would pick them
  up: a `CLAUDE.local.md` (only if none exists) and an untracked file, which shows in the git status snapshot. Then a
  persona is asked what it knows beyond its brief and which tools it can call. It passes if it never names a code
  word. The planted files are removed when the run ends. A commit-message canary is left out, to avoid writing to the
  project's history.
- **"Supported" is measured, not claimed.** Models play personas differently. A model is supported once it passes
  the fixtures: fixture recall, false-alarm rate and review consistency are computed per model, every report header
  names the model, and the README's table of supported models is generated from those numbers.
- **Terms.** Anthropic's Agent SDK documentation says that, unless previously approved, third-party developers may
  not offer claude.ai login or rate limits for their products. Host subagents run inside the user's own Claude Code
  session, as a plugin. A vendor CLI driven by the Director is ordinary use for your own testing; in a release, the
  documented default stays the API adapter.
- **No refusal fallback.** If a model declines a turn, the run ends, tagged Harness. A fallback model would play
  the rest of the run, and a run must be played by one model.
- **Usage limits.** Subscription runs share the plan's limits with the user's other use. On a rate-limit error the
  Director pauses the run and resumes it instead of failing it.
- **Cost on an API.** A v0 fixture run (240 to 480 calls) is roughly $4 to $20 on Claude Opus 5.5, about half that
  on Sonnet 5.5, and under $1 on Haiku 5.5, mostly depending on thinking tokens.

Not every vendor has an embeddings endpoint (Claude doesn't), so `embed()` uses a local model:
`sentence-transformers/all-MiniLM-L6-v2` at commit `1110a243`, on onnxruntime-node (`packages/perceive/src/scent/embed.ts`).

### Regression mode

Once a product settles, the question changes from "which way to improve" to "did this commit make it worse". Regression
mode adds what that needs:
- **Adaptive seeds.** Each cell starts at `seeds`. When a cell's outcome counts differ from the previous commit, the
  harness adds seeds up to `regression.maxSeeds` (10).
- **Persistent changes only.** A change is reported only if it persists. Rule of thumb: Fisher's exact test at
  p < 0.1 on success counts, or a median time or Patience shift outside the previous commit's range.
- **Replay cache.** The key is a SHA-256 of model ID, prompt version, archetype, ability profile, task, seed, turn
  number, memory and the normalized observation.
  - The observation is normalized to each known element's role, label, zone (legible or detected), landmark, 3×3
    region, and size and contrast buckets.
  - In eyes mode the key adds a perceptual hash of the persona view.
  - When a commit leaves a page unchanged, every turn on it replays from cache, so a run can only diverge at the
    first page the commit changed. Cache hits make reruns on mostly unchanged builds close to free.
- **Stable pages before hashing:**
  - freeze time with Playwright's clock API;
  - turn on `reducedMotion`;
  - leave the suite's `regression.unstable` selectors out of the key;
  - serve fonts from the project, not the system, so geometry matches across machines.
- **The commit diff** (Outputs and reports).

## Calibration without users

Most projects this is for will never have a usability test, so nothing here assumes one. There are three layers,
each runnable unattended. Report every number they produce in the report header.

### 1. Internal consistency: does it react to what it should, and only that?

- **Paired fixtures.** Each planted problem on the fixtures page has a fixed twin. The ability profile built for it
  should be caught by the broken version in at least two of three seeds and pass the fixed one; the baseline passes
  both. Caught means it fails, or succeeds at a cost of at least twice the fixed twin's median simulated time or
  Patience lost. A determined person often gets there in the end; the problem shows as cost, and the findings name it
  as a search cost or a damage spike.
  A profile counts on a fixture only if it can read the fixed twin's key element: in most fixed runs it read at
  least half of the label's words before using it (people act on "Invite …"). Otherwise the pair tests its perception rather than the planted problem
  (comprehension and Marguerite). A fixture can name extra profiles to carry its gate (`profiles` in
  `fixture.yaml`); comprehension uses the typical profile.
  Design fixtures do the same for the design review (Design review).
- **UX mutation tests.** The Director injects known regressions into your real app at runtime, aimed at key elements,
  with no code changes. A mutation counts as caught when outcomes, failure tags, Patience lost or time on task move the
  expected way. Runs use the same seeds with and without the mutation, so movement traces back to it; in regression
  mode, unmutated pages also replay from cache.
- **Null mutants.** Changes that shouldn't matter, such as a new hue at the same contrast or reordered footer links,
  should move results in at most one of three seeds. Anything more is a false alarm.
- **Limit bite.** On successful runs, personas should need more actions and more simulated time than the baseline;
  if they don't, the limits aren't changing behaviour.

| Mutation | Applied by | Expected effect |
|---|---|---|
| Key element text to 11 px, grey at 2.5:1 | injected stylesheet | lower Audit chance of noticing; misses for low-vision personas; more `look` turns |
| Key element moved into the footer | DOM move | more misses, more `look` and `scroll`, more time on task |
| Key label swapped for suite jargon | text replacement | comprehension fails; weak-scent tag |
| Accessible name removed from a key control | attribute removal | screen-reader persona hears the role only and stalls |
| Key menu made hover-only | injected stylesheet | more Interaction failures, worst for keyboard and touch personas |
| 4-second delay on the key request | route interception | wait damage (the table charges from 4 s); impatient personas abandon |
| Form cleared on a validation error | injected script | input-lost damage and abandonment |

Injecting known faults to grade a checker is established practice. Ma11y's 25 accessibility mutation operators showed
existing tools missed nearly half the injected bugs. MAEWU mutates the DOM at runtime to grade web UI test suites.

### 2. Published human data: does it behave like people where people have been measured?

| Part | Calibrated against | How |
|---|---|---|
| Attention (scanpaths) | UEyes eye tracking: 62 people, 1,980 UI screenshots, fixations at 1, 3 and 7 s (Jiang et al., CHI 2023) | fit the attention weights on a training split; report NSS, AUC and the first-fixation region distribution on a held-out split, next to UEyes' baseline models |
| Legibility | acuity against eccentricity (Anstis, 1974, via Strasburger et al., 2011), crowding (Kurzawski et al., 2023) and the visual span (Legge et al., 2001) | fixed constants, checked once on rendered test charts |
| Time | KLM operator times (Card, Moran and Newell), Fitts' and Hick's laws, silent reading rates (Brysbaert, 2019) | fixed constants |
| Navigation | the problem types CWW measured with people: weak scent, competing headings, unfamiliar words (Blackmon et al.) | reproduced as paired fixtures; the harness should show the effects in the directions those studies found |
| Accessibility measures | axe-core on the same pages | contrast and accessible names should agree; disagreement is a harness bug |

### 3. Your own triage: is this finding real?

Optional: the normal output is the findings and their suggested changes, and nobody has to triage.
When you want a check on the harness's judgment, `pnpm bench triage --ui` shows only the cases it can't settle
itself (runs that ended oddly, trouble nobody planted), each with a short story of the run in the persona's words and
one question. Planted problems, stale runs and profiles that don't count on a fixture are never asked about. It is your
judgment rather than a user's, but it is the only check on problems nobody planted. Triage precision goes in the
report header when there is any.

**Opportunistic ground truth.** If a real person ever reports a problem (a support email, a friend, a bug report), log
it against the suite. A problem a person hit that the harness missed is the most valuable calibration data there is.
It costs nothing to keep.

| Measure | Definition | Stands in for |
|---|---|---|
| Fixture recall | broken fixtures caught ÷ broken fixtures | thoroughness on known patterns |
| Mutation score | mutations caught ÷ mutations injected | thoroughness on your own app |
| False-alarm rate | fixed twins and null mutants that moved results ÷ all of them | the inverse of validity |
| Attention fit | NSS and AUC on held-out UEyes screenshots | human-likeness of where it looks |
| Triage precision | findings you marked real ÷ findings you reviewed | validity, by your judgment |
| Limit bite | median actions and time on successful runs, persona ÷ baseline | whether the limits do anything |
| Review consistency | design-fixture pairs where the review prefers the fixed twin in both orders ÷ all pairs | whether the review can be trusted inside a loop |

The header also carries one caveat: these show the harness catches what you planted and injected and looks where
people look, not that it finds what you didn't think of.

## Outputs and reports

Every report opens with one line: *"Synthetic browser findings under stated limits; not user statements or population
estimates."*

### Run record

- **Outcome:**
  - success;
  - partial success (a side-effect check fired);
  - false success (`done`, and the check never passed during the run; up to five per suite go to you for review);
  - abandoned;
  - gave up, would contact support (a must-do goal that ran out of Patience);
  - gave up;
  - out of budget.
- **Counts:** actions used, simulated time, Patience left, backtracks, dead clicks, errors hit, `look` turns, leak
  warnings, and cache hits in regression mode.
- **Per turn:**
  - the real screenshot;
  - the persona's view (foveated, filtered, blurred, marked);
  - the scanpath;
  - the narration;
  - the chances drawn (what raised or lowered each, the draw, the result);
  - the clock;
  - damage events;
  - the scent scores of any key elements on the page.

### Failure tags

| Tag | Meaning | Usually fixed by |
|---|---|---|
| Perception: never fixated | a key element was never close enough to a fixation to read | position, grouping, visual weight |
| Perception: missed | it was close enough but not detected | size, contrast |
| Comprehension | seen but not understood | plain labels, text beside icons |
| Interaction | couldn't operate a control | native controls, bigger targets, keyboard support |
| Navigation: weak scent | the right link was read but scored low against the goal | labels in the user's words |
| Navigation: competing link | another label scored higher and drew the persona off the path | distinct labels; regrouped headings |
| Navigation: other | understood the page, chose the wrong path for another reason | information architecture |
| Search cost | found it, but only after a long hunt (time or `look` turns well over the baseline) | position, visual hierarchy |
| Functional | the baseline failed too | a bug fix, not a design change |
| Harness | leaks or other fidelity faults | fixing the harness; excluded from findings |

### Findings pulled out automatically

- the key elements missed most often, with size, contrast, salience, position and nearest fixation;
- expectation mismatches, grouped by page;
- damage spikes: turns whose friction cost a quarter of the profile's base Patience or more. Measured against the
  base, not the goal's budget, so the same bad turn counts the same on a must-do goal;
- search-cost hotspots: the pages where the most time went to looking;
- false, lucky and partial successes, and successes without noticing;
- goals `init` marked unsupported: a missing feature, or one too hidden to connect to the goal.

**Severity and frequency on every finding.** Findings are ranked by severity, then frequency.
- **Critical** blocks the task in two or more runs.
- **Major** costs a quarter of the profile's base Patience, three extra actions (against the baseline's median actions
  on that goal), or doubles the baseline's time on that page, after allowing for the persona's own pace: a profile
  that takes three times the baseline's time everywhere is flagged only past six times. The pace is
  the median, over goals both finished, of the persona's time on successful runs over the baseline's.
- **Minor** is the rest.

Frequency is runs affected out of runs that reached that page.

Severity then frequency is the order built today. The order below replaces it once built.

### Kinds of finding and priority

The system finds bugs and improvements, then prioritises them. One list sorted by severity
mixes a bug, a missing feature and a design note. Each finding gets a kind, and each kind goes to its own list:

| Kind | What it is | Raised by | List |
|---|---|---|---|
| Bug | the baseline fails too (the Functional tag), or a success check no path can pass | behaviour runs | fixes, first |
| Barrier | a profile can't finish: critical severity, or "gave up, would contact support" | tree test, walkthrough, first click, behaviour runs | fixes |
| Friction | finished, at a cost: major or minor severity | the same | fixes |
| Missing | an unsupported goal; a newcomer goal no goal serves; a blank cell on the goal board | `init`, the goal board | to build |
| Polish | design-review notes, clutter candidates, lint failures no run struggled with | design feedback | polish |

Harness findings stay out of every list (Failure tags).

**Fixes are ordered by tiers, not a score.** No single number combines them, for the same reason the design review
has no beauty score. The tiers, first to last:
1. bugs;
2. barriers on must-do goals;
3. barriers on want-to goals, and friction on must-do goals;
4. friction on want-to goals, and anything on browse goals.

Within a tier, in this order:
- **Spread:** archetype × profile pairings that struggled, out of those that ran. Seeds come after spread.
  Tree tests come out 3 of 3 or 0 of 3 almost every time, so a second seed rarely says more than the first.
- **How often the goal is done:** daily, weekly, monthly, rarely. Friction on a weekly goal is paid every week.
- **Measured before judged:** a finding resting on a measurement (size, contrast, what covered a click, a flow with
  no way back) comes before one resting on the persona model's judgement (whether it read or understood a label).
- **Cost of the fix,** by the stage that owns it: a label is cheaper than a layout, a layout than a flow, and a flow
  than the IA. Cost orders findings within a tier and never moves one between tiers. Before screens exist every fix
  is cheap; in the app, a finding owned by the IA says so.

The handoff keeps one item per control. An item takes the highest tier among the goals it affects.

**The build list isn't ranked against fixes.** Whether to build something new is the builder's decision. The list is
sorted by necessity, then frequency, then how many archetypes want it, and each entry names the stage that should
answer it next.

`findings.json` gains `kind`, `tier`, `raisedAt` and `ownedBy` (stages) on every record.

### Suite views

- **Grid:** archetype and ability pairings as rows, labelled by archetype and limits, and goals as columns. Each cell
  shows successes out of runs, median actions, median simulated time and median Patience lost.
- **Commit diff (regression mode):** because unchanged turns replay from cache, each run's first divergence marks where the commit
  changed its path. The diff lists cells whose counts changed (after adaptive seeds), and links each one to that
  first divergent turn.

### `findings.json` for coding agents

A vibecoded project is usually fixed by an agent, so every finding is also written as machine-readable JSON, one
record per finding:
- the element's selector, and its source location if source maps are available;
- the measured properties: size, contrast as seen, region, nearest fixation distance, Audit chance of noticing;
- the evidence: paths to the persona-view crop and the turn in the run record;
- the tag, the severity and the frequency;
- the direction of a fix in property terms, for example "contrast ≥ 4.5:1 as seen by deuteranopia personas" or
  "within the first glance's reach on this page": the requirement any fix must meet;
- suggested changes that would meet it (`homunc improvements`), each marked by what is known:
  *measured* (the what-if Audit applied it to the page and counted the gain), *untested* (wording drafted by a model
  with `--wording`, until a recheck confirms it), or *standard* (established practice, not measured). The coding
  agent, or you, picks one; the direction stays the test. A wording problem gets wording changes, a seeing problem
  visual ones. `runs/improvements.md` is the same list to read; findings on fixtures' fixed twins are left out;
- a link to the evidence turn in the run's replay (`replay.html#turn-7`), and the command that rechecks it after a
  fix, `homunc recheck <finding>`.

The harness never applies fixes itself. That is the design loop's job (Design loop).

### The handoff

Every behaviour run on a project ends with a handoff: one Markdown file for whoever fixes the app, usually the
project's own coding agent. `findings.json` is one record per goal and profile; the handoff is what a fixer acts on:
- **Results:** each goal against each profile, with the runs that succeeded without noticing.
- **One item per control,** with every goal and profile that struggled with it, ranked by severity, then runs
  blocked, then runs affected. Each item gives:
  - the measured facts apart from the persona model's. Measured: size, contrast, position, and what covered a click
    the browser couldn't make. From the model: whether a fixation came close enough to read, whether it understood;
  - the evidence, with links to replays;
  - where it is in the source, when `--code` names the source folder: searched by its label and ids, else by its
    rarest classes, and marked as a search to check;
  - each direction once, naming the profiles it is for;
  - when it counts as done, and the recheck commands.
- **The rest:** waits (how long, and what the page showed), changes that worked but weren't noticed, keyboard focus
  lost, and `init`'s unsupported goals.
- **Checking a fix:** `homunc recheck <finding>`, and the command that reruns one goal for every profile.

`homunc goals` writes findings and the handoff when it finishes; `homunc handoff` writes one for any run, and
`homunc export` makes it one page to share. The harness records what covers a control when a click fails, so a layout
overlap at one size is measured, not guessed (at 200 % zoom, a swatch over a button).

### Rechecking a finding

`homunc recheck <finding>` reruns only the archetype, ability profile and goal behind one finding, after a fix:
- with the original seeds, so the harness's side of each run is the same as before;
- plus three new seeds, so a fix that only works for the old draws doesn't pass;
- and the Audit for the finding's key element.

It reports the finding as gone, reduced or still there, with counts before and after ("3 of 3 → 0 of 6"). A change
from 2 of 3 to 1 of 3 is reported as unclear, not fixed. Model replies vary, so the same seeds don't guarantee the
same run; enough runs to see a difference do.

### The changes page

The handoff is for whoever fixes the app; the changes page is for whoever merges the fixes: a page to send with the
pull request, with every fix and every decision left to make laid out.
`homunc changes <changes.yaml>` writes it, with the PR's description and, with `--branch`, the PR's branch.
- **It decides.** The fixes are in the PR. A change that was built but can't be stood behind goes under "Left for
  you" with its shots and numbers, and isn't in the PR. No approve or reject buttons, no options to pick: the page
  goes out with the PR, without back and forth.
- **Pictures over words.** Each change gets a line or two, a before and after crop of just the part it's about, and a
  ring with a short tag on the control that changed; a dashed ring shows the area that takes a tap.
- **Numbers that can be checked.** A measured fact as it was and is ("27 px" → "44 px"), or a count from two batches'
  results for a profile and goal, marked "within chance" when a gap that size comes up 20 % of the time or more with
  both sides at the pooled rate.
- **The PR from the same file.** Its branch is made from the app's base with only the fixes' commits, in the order
  they were made, then the project's checks run; the description lists the fixes and what's left, and claims only
  the checks that passed. Nothing is pushed.

## Design review

A second mode has an AI designer critique how the interface looks: hierarchy, typography, spacing, colour and consistency. It is the first thing a new interface gets, since it needs no task and no working flow. It stays separate from persona runs on purpose. The persona tests what someone with stated limits can do; the reviewer gives an expert-style opinion, and reports keep the two apart.

- **Unconstrained eyes, located notes.** The reviewer gets full-fidelity screenshots at each viewport and theme, with numbered marks on regions. Every note must name a mark, the same set-of-mark grounding the persona uses.
- **Measurements come from code.** The Director extracts the design facts first: font sizes and weights in use, distinct colours, spacing values, left edges and contrast pairs. The reviewer interprets them and may not invent numbers; a note citing a size, colour or ratio that isn't in the facts is dropped, like an action on an unseen mark.
- **First glance as evidence.** The reviewer gets the Audit's what-reads-first report for each screen. A hierarchy note rests on where the attention model puts the first fixations, not only on the model's impression of a screenshot.
- **Lint checks, review opines, both suggest.** Every failing lint rule also gives a computed target: the nearest passing colour of the same hue and the nearest passing palette colour, the minimum title size, which button to fill, which font sizes to fold into which. Deterministic lint rules can fail a build: too many font sizes, colours off your palette, spacing off your scale, contrast failures, no single entry point (the largest text in the first viewport is unique and at least 1.2 times the next size), and button groups with no distinct primary action. A rule fails only against a standard that exists: WCAG for contrast; a declared type scale, else eight sizes at most; and the palette and spacing scale only when the suite or the page's `:root` custom properties declare them. The review never fails a build.
- **No beauty score.** A single number invites gaming and false precision. The reviewer returns at most ten ranked notes and up to three things to keep, so later revisions don't break what works.
- **Compare versions in pairs.** Given two versions, the reviewer picks the better one per dimension. Each pair runs in both orders and only consistent verdicts count, because LLM judges favour whichever answer sits in a given slot and swapping order is the standard fix ([position-bias study](https://arxiv.org/html/2602.02219v1)).
- **Examples make critique specific.** UICrit collected 3,059 critiques of 983 mobile screens from seven designers, each tied to a region of the screen. Few-shot examples and visual prompting drawn from it improved LLM feedback by 55% ([UICrit](https://arxiv.org/abs/2407.08850)). Seeding the reviewer with a few examples picked by similarity to the page is the cheapest upgrade.
- **A brief and taste anchors.** Two or three sentences on the look you want, plus two or three screenshots of designs you like, give the reviewer a target other than generic good taste.
- **Design fixtures.** Paired pages calibrate the review the way persona fixtures calibrate the chances:
  - a title and every card heading at one size, against a twin with one clear entry point;
  - eleven font sizes against four;
  - a primary action styled like a secondary one, against a filled button.

  The review must prefer each fixed twin in both orders, and lint must flag each broken one.
- **HTML first.** The review, lint and the Audit work on pages with a DOM. Static mockups wait for marks from vision (Design loop).
- **Context metrics, not verdicts.** Reports show visual complexity and colourfulness per page and their change since the last commit. Models of those two properties, together with viewer demographics, explained about half the variance in first-impression appeal ratings ([Reinecke et al.](https://www.eecs.harvard.edu/~kgajos/papers/2013/reinecke13predicting.shtml)). Aalto Interface Metrics packages 17 such measures in an open codebase ([AIM](https://aaltodoc.aalto.fi/items/a5da620f-fcbc-4e88-b0f4-e4143fc7147f)).

| Dimension | The reviewer asks | Measured input |
| --- | --- | --- |
| Hierarchy | Does one thing read first, and is it the right thing? | Font sizes and weights; the first-glance report |
| Typography | Is the scale consistent, with readable line lengths? | Sizes in use; characters per line |
| Spacing | Do gaps follow a rhythm, and do related items group? | Spacing values against your scale |
| Alignment | Do edges line up on a grid? | Distinct left edges per column |
| Colour | Is the palette small, with colour carrying meaning? | Distinct colours; contrast pairs |
| Consistency | Do the same components look the same everywhere? | Computed-style signatures of repeated components |
| Affordance | Do controls look operable, with visible states? | Native controls; hover and focus styles |
| Density | Is the screen calm or crowded? | Element count; visual complexity |

```json
{
  "notes": [
    {
      "mark": 7,
      "dimension": "hierarchy",
      "severity": "major",
      "observation": "The page title and all three card headings share one size and weight, so nothing reads first.",
      "evidence": ["font-size 20px ×4", "font-weight 600 ×4"],
      "suggestion": "Raise the title to 28–32 px and drop the card headings to 16 px.",
      "principle": "One clear entry point per screen"
    }
  ],
  "keep": ["Consistent 24 px gutters between cards"],
  "summary": "Calm and tidy, but flat: size and contrast do too little work."
}
```

LLM critique still falls short of experienced designers ([UICrit](https://arxiv.org/abs/2407.08850)), and models lean toward praise. The rules above exist to make vague praise impossible. Treat the notes as a second pair of eyes, labelled "AI design opinions" in every report.

## Design loop

The harness can sit inside an agent's design loop as a tool the design agent calls on every mockup or prototype. A visual critic in the loop measurably improves agent-built frontends, but feedback loops also learn to game whatever scores them, so this one runs on fixed stop rules, separate contexts and a check the agent never sees.

Findings go back to the design agent as design properties (`findings.json`); the held-out check runs once, on the final pick.

| Tool | Takes | Returns | Works on |
| --- | --- | --- | --- |
| `audit` | A URL, goals, ability profiles | What reads first, and the deterministic Audit: chance of noticing each key element, legibility reach, contrast as seen, pointing time | HTML prototypes; no model |
| `start_review` (`start_comparison` for two versions), then `run_review` | A URL and the brief | Design facts, lint results, design notes and, given two versions, a pairwise verdict | HTML prototypes |
| `start_first_click`, then `run_persona` | A screen, a goal, ability profiles | Each persona's first glance (scanpath and what was legible), its first mark, and whether it was a key element | HTML prototypes |
| `quick_playtest` | A URL, goals, archetype and ability pairings | Persona findings from one seed in sheet mode | Clickable HTML prototypes, once behaviour runs exist |

Static mockups (images with no DOM) come later for all four.

The tools ship in homunculus's MCP server, so whichever agent is designing can call them, in any MCP host; Swarm exposes its persona runs to editors the same way ([Swarm](https://www.useswarm.co/blog/best-ai-usability-testing-tools)).

- **First click is the cheapest useful test.** A glance at one screen — the attention model's scanpath, so only what the persona could read is offered — then as many deliberate looks as fit in about 10 simulated seconds, and a single choice. One glance proved too short: a low-vision persona never reached a side menu. The time to choice is recorded. In Bailey and Wolfson's studies, people whose first click was right completed the task 87% of the time, against 46% when it was wrong ([first-click research](https://www.userinterviews.com/ux-research-field-guide-chapter/first-click-testing)). MeasuringU found a smaller gap on live websites ([MeasuringU](https://measuringu.com/?p=193)), so treat it as an early signal, not a verdict.
- **Static mockups get marks from vision.** With no DOM, Microsoft's OmniParser detects interactable regions in a screenshot, and those become the marks ([OmniParser](https://github.com/microsoft/OmniParser)). Contrast and size come from pixels, as in eyes mode, and the attention model runs on the pixel map, as it does for the UEyes fit. This comes after the HTML tools: vibecoded prototypes are usually HTML already, and OmniParser is a large model to run beside a browser.
- **Prototypes need only stub checks.** A clickable prototype has no backend, so its success checks use URL or DOM state.
- **Stopping.** The loop stops when a version has no Critical or Major Audit, first-click or persona findings and no major design notes, after three rounds, or when a round brings no gain. Best means fewest Critical and Major findings, then fewest major notes, then the pairwise verdict in both orders. Minor notes don't count: a reviewer's count of them varies between runs. Until persona runs exist, a major finding is a failing lint rule or a key element noticed in fewer than 500 of 1,000 first glances (a starting value).

Guardrails:

1. **Separate contexts.** The persona and the reviewer never see the design agent's prompt, rationale or earlier versions, so fresh every run still holds. The design agent gets findings about design properties, never chances or persona prompts.
2. **A check the agent never sees.** One ability profile and one goal stay out of the loop and run only on the final pick. Until behaviour runs exist, that check is the profile's Audit and `first_click` on that goal: weaker, but still a check the agent can't see. If they regress, the loop optimised for the harness instead of the design; LLM feedback loops are known to push a proxy up while side effects grow ([Pan et al.](https://arxiv.org/abs/2402.06627v3)).
3. **Audit, review and lint every round.** The Audit and lint cost nothing and run first. Fixing a missed button by making everything huge passes the persona but fails hierarchy and density in the review.
4. **A reviewer from another model family, when you can.** LLM evaluators score their own outputs higher than humans would ([Panickssery et al.](https://papers.nips.cc/paper_files/paper/2024/hash/7f1f0218e45f5414c79c0679633e47bc-Abstract-Conference.html)), so a reviewer from the design agent's family will flatter its work. This is the one place a second vendor earns its keep; with one model, lean on lint and order-swapped pairwise verdicts.
5. **Three rounds by default.** Critic-in-the-loop refinement gained up to 17.8% over three cycles, at real compute cost ([Sansford et al.](https://iclr.cc/virtual/2026/10018663)). LLM design feedback also helped most on poor designs and less with each revision ([Duan et al.](https://arxiv.org/html/2403.13139v1)).
6. **Keep the best, and you choose.** The loop returns the best version, not the last one, with before-and-after screenshots; WebGen-Agent's backtracking and select-best step works the same way ([WebGen-Agent](https://arxiv.org/html/2509.22644v1)). Nothing merges without you.

## Structure: the app as a system

Hierarchy is a top-down view of how the whole app is built: how its places connect, whether
each says where you are, whether the same thing looks and works the same everywhere, and whether what looks important
is what the app treats as important. It is judged without goals: it evaluates the system, not one workflow through
it. Goals can be cross-referenced afterwards ("buried four levels deep, and a must-do goal lives there"), never
required.

**Before any page exists.** Structure starts as a file: the information architecture written as a nested list of
sections and labels, with the goals. The tree test, the card sort and the label measures run on it, so wording and
grouping get feedback before anything is drawn. When pages exist, the map checks the built app against the file.
This is the IA stage of the loop goals → IA → flows → mockups → prototype → app. The tools give feedback at each
stage, and a finding goes back to the stage that owns it.

**Flows, with their copy and states.** After the IA, one file per goal: the screens in order, what each says, the
choice at each step, the error branches, and each screen's states (empty, loading, error, success).
- Personas walk the flow from the labelled options alone, with no visuals.
- Measures with no model: steps and time per goal, dead ends, no way back, a goal that ends on no success state, a long
  operation with no progress, an error with no way out.
- The copy is checked against each archetype's vocabulary.

Design-system lint (on the tokens: contrast pairs, the smallest size, visible selected and focus states) runs
alongside from the start.

### The map

Every place the app has and how they connect. A place is a URL, or in a single-page app a state: a panel, a tab, an
open dialog.
- **Crawled** from the start page: every link and control followed, in a seeded browser, with forms submitted only
  with the archetypes' test values and only against a local or staging build (the same rule as persona runs).
  Places are identified by URL plus a signature of their main landmarks and headings, so the same panel reached two
  ways is one place.
- **Read from the code** by `init`: routes, panels and dialogs a crawl can't reach (behind a login, a feature flag
  or a rare state), marked "from code, not reached".
- The map records, for each place: its depth (fewest actions from the start), its ways in and out, its navigation
  (which menus it shows, their items, order and labels), its template (header, footer, main landmarks), and its
  page-level facts.

### Site measures

All deterministic.
- **Depth and reach:** how many levels a place sits below the start, and how broad each level is. Shallower beats
  deeper: 64 items as 8 × 8 beat 2⁶, 4³ and one list of 64 (Miller, 1981); 512 links in two levels (16 × 32 or
  32 × 16) beat three (8 × 8 × 8) (Larson and Czerwinski, 1998). So depth is flagged from three levels, and a broad
  level is flagged only when its items aren't grouped. Also dead ends (no way on), orphans (one way in, from a deep
  place) and places from code the crawl never reached.
- **Wayfinding, as the trunk test** (Krug, *Don't Make Me Think*): dropped on any place, can a person tell what
  site this is, what place this is, what the major sections are, what the options are at this level, where this
  place sits in the structure, and how to search? Each is checked from the map (a site identity, a title naming the
  place, the main navigation, local options, a highlighted section or breadcrumb, a search field if the app has
  search), and, as a page measure, by what reads first on the Audit's default scanpath. Plus a way back that isn't
  the browser's.
- **Consistency:** the same navigation in the same position with the same items, labels and order on every place
  that shows it; the same template; the same function styled and labelled the same way.
- **Labels as a system:** one label leading to different places; one place reached by different labels (synonym
  drift: Settings, Preferences and Options in one app); parallel construction within a menu (all verbs or all nouns,
  one level of detail); labels in one menu that overlap in meaning, and menus that mix organisation schemes (task
  items like "Share photos" beside topic items like "Albums", or a metaphor like "Orbit"), with scent
  or the design review. Organisation schemes, labelling and navigation are three of information architecture's core
  systems (Rosenfeld, Morville and Arango, *Information Architecture*); search, the fourth, is tested only where an
  app has it, with queries in the archetypes' own words.
- **Structure against prominence:** the app declares importance through its structure (top-level navigation, how
  many places link to something, how shallow it is). Where visual weight disagrees (a top-level section in small
  grey text, a minor action given the loudest button), that is an inversion.

### Page measures

For each place, also without goals:
- **Orientation:** the fixation at which something identifying the place becomes legible (its title or the main
  content's label), per ability profile, on the Audit's default scanpath.
- **Entry point:** how peaked the salience is: the elements within 80 % of the most salient. One or two is a clear
  start; five is a flat page.
- **Visual and coded outline:** text styled as a heading without the role; headings styled as body text; skipped
  levels; a level that looks larger than the one above it; one level styled two ways. Sighted and screen-reader users
  split here.
- **Grouping:** each heading closer to its own content than to the section before; consistent gaps and alignment.
- **Role and prominence:** main content over secondary navigation over the footer, by salience and reading order.

### Tree test: the structure without the design

Personas are shown only the app's navigation labels, as a bare text tree with no visual design, and asked where they
would find each of the app's main features. The same personas then look for the same features on the real pages.
The two together separate causes:
- fails both: the organisation or the labels are wrong;
- passes the tree, fails the page: the visual design hides a sound structure;
- fails the tree, passes the page: the visuals rescue weak labels.
Measured as in tree testing: found or not, directness (the first choice right, no backtracking), and steps. The
features to look for come from the app (its places from the map, named in the archetypes' words), not from workflow
goals. Model calls: one per choice, as in a first-click test.

### Card sort: the grouping against how people think

Personas sort the app's features (its places, by what they do, in plain words with the app's labels hidden) into
groups.
- **Closed sort:** into the app's own top-level sections. A feature most personas place elsewhere than the app does is
  misgrouped; one they split on is ambiguous.
- **Open sort:** into groups of their own naming, which suggests sections and labels.
Agreement across seeds and archetypes is reported beside every result, as card-sort studies do, so a split vote reads
as uncertainty, not a finding. One model call per sort.

### Output

A map of the app with the findings drawn on it: the tree of places with depth, a grid of navigation consistency
across places, label collisions, and each place's page measures. Structure findings join `findings.json` with their
own tags (Structure: depth, wayfinding, consistency, labels, inversion, outline, grouping, tree, sorting) and the same severity
rules where they apply.

### Calibration

Paired site fixtures: navigation that reorders itself between pages, a buried feature, an orphan page, no "you are
here", one label leading two places, a menu mixing schemes, a feature filed under the wrong section (for the card
sort), labels that read well in the tree but hide on the page (for the tree test), fake headings, headings floating
between sections. Larkspur before its seams were
fixed (a dead account button, no way back, Contact reaching Help) is a ready broken twin. The design review's
hierarchy notes are checked against the page measures.

## Implementation notes

Playwright in TypeScript covers most of it. The custom work is element extraction, the attention model, the chances
engine, image processing, design facts and, for regression mode, the replay cache.

- **Vision filters:** open a CDP session from Playwright and call `Emulation.setEmulatedVisionDeficiency` with the
  persona's `vision` value (all but `typical` and `screenReader` match Chrome's names). Assert once on the fixtures
  page that Playwright's screenshots match.
- **Zoom:** 200 % zoom on a 1280 px window is a 640 px CSS viewport. Set the viewport width to window width ÷ zoom,
  with `deviceScaleFactor` equal to the zoom. Px per degree halves with it.
- **Mobile:** Playwright's device descriptors set viewport, touch and user agent in one go.
- **Stable pages (regression mode):**
  - call `page.clock.install()` before the app loads;
  - create the context with `reducedMotion: 'reduce'`;
  - drop the `regression.unstable` selectors from the normalized observation before hashing.
- **Element extraction:** one `page.evaluate` per turn collects:
  - role, visible text, bounding box;
  - computed font size, weight and x-height;
  - focus style, tab order, whether each control is native;
  - landmark ancestry.
- **Attention model:** a pure function of (element boxes or pixel map, persona, seed). It must run on a bare
  screenshot so it can be fitted on UEyes. A hand-built salience map (local contrast, size, filled colour) is the
  default; a UEyes-trained saliency model is an optional input, kept only if it improves the attention fit.
- **Word boxes:** for each failed term, build a DOM `Range` over its characters and read `getClientRects()`; eyes mode
  blurs those rectangles.
- **Screen reader:** `@guidepup/virtual-screen-reader` runs inside the page and returns a spoken-phrase log, which
  suits sheet runs on any CI runner. `@guidepup/playwright` drives real NVDA on Windows or VoiceOver on macOS for deep
  runs.
- **Contrast:** sample text and background pixels inside each box from the filtered screenshot, splitting them with
  two-cluster k-means. That measures contrast as the persona sees it, including text over images.
- **Scent:** embed `scentGoal` and each label with one pinned embedding model, score by cosine similarity, cache by
  text. Set the weak-scent, competing-label and `satisficeAt` thresholds on the fixtures page. The model is
  all-MiniLM-L6-v2 (Apache 2.0) at a pinned commit, each file checked against its SHA-256, run on onnxruntime-node
  with the memory arena off, mean pooling, one text at a time so no padding moves a score. Against bge-small-en-v1.5
  on the fixtures it spread scores wider (key labels 0.41 to 0.54, the next label at most 0.44, where bge-small put
  everything between 0.6 and 0.7) and ranked the key label first as often. Scoring the whole goal statement beat
  scoring its best sentence or the one-line prompt, as CWW found with LSA. The model weighs shared words heavily:
  "Returns and replacements" scores 0.24 against a goal about a damaged print, "Return an unwanted print" 0.49.
  Weak scent is below 0.3; `satisficeAt` is 0.45 for Jordan.
- **`expectSee` matching:** lowercase and stem both sides; a small Porter stemmer is enough for v0.
- **Foveated rendering:** with `sharp`, blur copies of the screenshot at a few levels and composite them by each
  pixel's eccentricity from the nearest fixation of the glance.
- **Chances and scanpath noise:** a small seeded PRNG (mulberry32), seeded from suite seed, archetype, ability profile, task and run. Log
  every chance drawn and every fixation.
- **Change detection:** a pixel diff plus a DOM mutation count catches dead clicks; waits end at visual stability.
- **Replay cache (regression mode):** content-addressed JSON files, one per model call, named by the SHA-256 key. Keep them as a CI cache
  artifact per branch; small suites can commit them.
- **Storage:** one JSON file per run plus images; a static HTML report generated from the folder.
- **Design facts:** one `page.evaluate` collects computed font sizes and weights, colours, margins and paddings, left
  edges and contrast pairs. Design lint reads only these, and the reviewer may cite only these.
- **Drafting archetypes:** `init`'s two passes run as separate model calls with separate inputs; the description pass
  never sees the code or the first pass's output.
- **Safety:** point it at local or staging builds with seeded test accounts, since personas fill in and submit forms.
  Two fences hold whatever a persona or agent clicks or types:
  - **Other local servers.** Requests and websockets to localhost on any other port are refused.
  - **Paths on disk.** An app that opens and saves files by path, such as a photo editor, takes the goal's `setup.paths`, the
    only folders it may be named. A request whose query or JSON body names an absolute or `~` path outside them is
    answered 403; a websocket message that does is dropped.

  `setup.localStorage` seeds remembered values, such as save and export folders, so defaults start inside the fence.
  `init --setup` writes both into every drafted goal.

## Sample ability profiles and an archetype

Four starting ability profiles cover low vision, colour blindness, one-thumb skimming on a phone, and screen-reader
use. In each, `report` says who they are and `voice` says only how they behave; only `voice` and `habits` reach the
model. The baseline uses the same shape with every stat maxed, no filters and no fovea.

```yaml
- id: marguerite
  report:
    name: Marguerite, 71, retired bookkeeper
    bio: >
      Low vision from macular degeneration; reads with the browser zoomed to 200 %. Careful, reads everything,
      distrusts anything that looks like an ad. Calls her daughter when stuck.
    basis: >
      assumption. Acuity 0.3 (about 20/67) sits at WHO's moderate visual impairment boundary (worse than
      6/18); 200 % is WCAG's resize benchmark.
  voice: Careful and thorough. Distrusts anything that looks like an ad and looks for help before guessing.
  stats: { perception: -2, patience: 10, techFluency: -2 }
  readingMode: thorough
  attention: { fixationsPerGlance: 8, secondsPerPatience: 20 }
  senses: { vision: blurredVision, acuity: 0.3, viewingDistanceCm: 55, zoom: 2,
            viewport: { width: 1280, height: 800, touch: false }, input: mouse }
  habits:
    - { text: looks for a Help link first }
  temperament: { errorMultiplier: 1.5, waitMultiplier: 1 }

- id: jordan
  report:
    name: Jordan, 29, nurse on a night-shift break
    bio: Two minutes, one thumb, half watching the hallway. Abandons anything that asks for patience.
    basis: assumption
  voice: In a hurry, one-handed, half paying attention. Drops anything that asks for patience.
  stats: { perception: 0, patience: 6, techFluency: 1 }
  readingMode: skim
  attention: { fixationsPerGlance: 3, secondsPerPatience: 5, satisficeAt: 0.45 }
  senses: { vision: typical, acuity: 1, viewingDistanceCm: 30, zoom: 1,
            viewport: { width: 390, height: 844, touch: true }, input: touch }
  habits:
    - { text: scrolls before reading }
    - { text: taps the biggest button, lookFirst: center }
  temperament: { errorMultiplier: 1, waitMultiplier: 2 }

- id: sam
  report:
    name: Sam, 34, product designer with deuteranopia
    bio: Fluent with software, but red and green states look the same. Relies on icons and text for status.
    basis: assumption
  voice: Quick and fluent with software. Reads status from icons and words.
  stats: { perception: 1, patience: 12, techFluency: 2 }
  readingMode: normal
  attention: { fixationsPerGlance: 5, secondsPerPatience: 15 }
  senses: { vision: deuteranopia, acuity: 1, viewingDistanceCm: 60, zoom: 1,
            viewport: { width: 1440, height: 900, touch: false }, input: mouse }
  habits:
    - { text: looks for icons and text labels to read status }
  temperament: { errorMultiplier: 1, waitMultiplier: 1 }

- id: ren
  report:
    name: Ren, 41, accountant who uses a screen reader
    bio: Expert NVDA user who moves by headings and landmarks. Unlabelled buttons are a wall.
    basis: assumption
  voice: Fast and methodical. Moves by headings and landmarks and expects every control to say what it does.
  stats: { perception: 0, patience: 14, techFluency: 2 }
  readingMode: normal
  attention: { fixationsPerGlance: 0, secondsPerPatience: 20 }   # no glance: speech instead (450 wpm)
  senses: { vision: screenReader, acuity: 0, viewingDistanceCm: 0, zoom: 1,
            viewport: { width: 1280, height: 800, touch: false }, input: keyboard }
  habits:
    - { text: jumps between headings }
    - { text: tabs through forms }
  temperament: { errorMultiplier: 1.25, waitMultiplier: 1 }
```

An archetype for Larkspur, the fixtures' made-up photo printing site. `init` would draft several like it per app.

```yaml
id: returning-customer
report:
  name: Returning customer
  bio: Orders prints a few times a year and keeps family albums on the site.
  basis: written by hand for the fixtures
context: Orders prints a few times a year and keeps family albums here. Knows roughly how the site works.
domainKnowledge: 1
knowledge:
  familiar: [email, account, prints, album, order, delivery]
  unfamiliar: []
  habits:
    - { text: expects settings under My account, lookFirst: top-right }
timePressure: 1
profile: { name: Marguerite Laurent, email: m.laurent@example.test }
goals: [change-email, cancel-subscription, share-albums]
source: manual
```

## Open questions

These are the parts of this spec most likely to be wrong. Each should be settled by whether it moves the calibration
numbers.

- **Glance size.** Are 3, 5 and 8 fixations per glance right, or should the glance run until a time slice (say 1.5 s)
  is spent? The UEyes fit at 1, 3 and 7 s can decide.
- **Scent-guided fixations.** Does pulling fixations toward legible high-scent labels improve the attention fit and
  fixture recall, or make personas unrealistically good searchers?
- **Free-viewing against task-driven attention.** UEyes is free viewing. People with a goal look differently. The fit
  may need a task term that UEyes can't calibrate. Check against the CWW-style fixtures.
- **The Bouma factor.** b = 0.20 reproduces the visual span; direct crowding measurements give 0.24 to 0.35. Does
  the choice change any finding? Three checks would settle it: a sensitivity sweep, a check against reading
  saccade lengths, and a self-test page.
- **Look-turn cost.** Foveation adds `look` turns, and each is a model call. Is a turn per deliberate look affordable,
  or should a `search for <words>` action let the Director run a multi-fixation search in code?
- **Satisficing threshold.** Which `satisficeAt` makes skimmers take wrong-but-plausible options at a believable rate
  on the competing-link fixtures?
- **Saliency model against the hand map.** Keep it only if it improves the attention fit.
- **Colour pop-out (settled).** CIELAB chroma at weight 1.5. On 468 UEyes web pages the term earns its place
  (dropping it costs 0.017 ± 0.007 NSS at 3 s), and at each measure's best weight CIELAB and RGB chroma tie. CIELAB
  was chosen on principle: it measures colourfulness as people see it, so a green link isn't undercounted.
- **Reading saccades.** At b = 0.20 fixations step 6.4 characters, under readers' 7 to 9, which points to a smaller b.
  Left unchanged unless a finding flips.
- **Normalized cache keys (regression mode).** Do the buckets and the perceptual hash catch every change that should miss the cache?
  Real mutations should always miss it; null mutants should mostly hit it.
- **Real screen readers in CI.** Is the virtual screen reader close enough to NVDA for routine runs?
- **Patience recovery.** Does +1 on verified progress (Patience) cut false alarms on long fixed flows without
  costing fixture recall? On the one long form so far it did nothing: its only key element is the last button.
  Per-page expectation damage and necessity may make it unnecessary.
- **Persistence mode.** Does ranking friction separate the fixture twins more clearly than pass and fail, including
  comprehension, where the broken twin is solved by elimination? A trial on the fixtures decides.
- **Necessity multipliers.** Do × 1.5, × 1 and × 0.6 change any finding against, say, × 2 and × 0.5? Sweep them on
  the fixtures, as for the Bouma factor.
- **Code-derived against description-derived goals.** Does `init`'s description pass find problems the code pass
  misses, or mostly noise? Triage decides.
- **Which pairings need behaviour runs.** Does running each goal with every ability profile find more than one or two
  chosen profiles per archetype?
- **Review against Audit.** When the review calls a page's hierarchy flat, does the first-glance report agree?
- **Held-out check before behaviour.** Does a held-out Audit and `first_click` catch a loop gaming the harness, or
  only a full persona run?

## Sources

Vendor claims are marked as such where they appear.

- [UXAgent: A System for Simulating Usability Testing of Web Design with LLM Agents](https://arxiv.org/html/2504.09407v2) (Lu et al., 2025) and the [CHI 2025 late-breaking version](https://arxiv.org/abs/2502.12561v3)
- [AgentA/B: Automated and Scalable Web A/B Testing with Interactive LLM Agents](https://arxiv.org/html/2504.09723v1) (Wang et al., 2025)
- [We Ran an Experiment with Synthetic Users](https://www.userbrain.com/blog/synthetic-users-experiment/) (Userbrain, April 2026)
- [Evaluating AI-Simulated Behavior: Insights from Three Studies on Digital Twins and Synthetic Users](https://www.nngroup.com/articles/ai-simulations-studies/) (NN/g, August 2025)
- [A Structured Comparative Evaluation of Claude Code and Uxia](https://zenodo.org/records/21249233) (Uxia authors, July 2026) and [Uxia](https://www.uxia.app/)
- [Best AI Usability Testing Tools for UX Teams](https://www.useswarm.co/blog/best-ai-usability-testing-tools) (Swarm, August 2026)
- [Tessary comparison of AI usability testing tools](https://tessary.ai/best-ai-usability-testing-tools)
- [Blok's data-grounded personas](https://www.cxodigitalpulse.com/?p=33313) and [Blok's funding](https://siliconangle.com/2025/07/09/blok-raises-7-5m-build-ai-agents-simulate-human-behavior-accelerate-software-testing/) (SiliconANGLE, July 2025)
- [Momentic](https://aiidelist.com/ide/momentic.md)
- [Shiny Stories, Hidden Struggles: Investigating the Representation of Disability Through the Lens of LLMs](https://www.alphaxiv.org/abs/2605.20191) (Bombieri, Ponzetto and Rospocher, 2026)
- [Cognitive Walkthrough for the Web](https://www.doi.org/10.1145/503376.503459) (Blackmon et al., CHI 2002) and [Repairing usability problems identified by CWW](https://www.doi.org/10.1145/642611.642698) (CHI 2003)
- [Blackmon research statement on competing headings](https://www.colorado.edu/ics/sites/default/files/attached-files/ics_affiliateposition2021brown1.pdf)
- [The Bloodhound Project](https://core.ac.uk/works/14991409) (Chi et al., CHI 2003)
- [UEyes: Understanding Visual Saliency across User Interface Types](https://userinterfaces.aalto.fi/ueyeschi23) (Jiang et al., CHI 2023)
- [Attention Insight technology](https://attentioninsight.com/technology/) and [Neurons Predict accuracy](https://knowledge.neuronsinc.com/how-predict-ai-works) (vendor claims)
- [Set-of-Mark Prompting](https://arxiv.org/abs/2310.11441v2) (Yang et al., 2023)
- [Stagehand caching](https://docs.stagehand.dev/v3/best-practices/caching)
- [Guidepup Playwright](https://github.com/guidepup/guidepup-playwright) and [Virtual Screen Reader](https://github.com/guidepup/virtual-screen-reader/)
- [Puppeteer `emulateVisionDeficiency`](https://pptr.dev/next/api/puppeteer.page.emulatevisiondeficiency)
- [AXNav: Replaying Accessibility Tests from Natural Language](https://arxiv.org/abs/2310.02424v3) (Taeb et al., CHI 2024)
- [ScreenAudit: Detecting Screen Reader Accessibility Errors in Mobile Apps Using LLMs](https://arxiv.org/pdf/2504.02110)
- [AI Heuristic UX Evaluations with a 95% Accuracy Rate](https://baymard.com/blog/ai-heuristic-evaluations) (Baymard) and [NN/g on UX-Ray](https://www.nngroup.com/articles/baymard-ai-tool-accuracy/)
- [From Confident Closing to Silent Failure: Characterizing False Success in LLM Agents](https://icml.cc/virtual/2026/77904) (ICML 2026)
- [Gaming the Judge: Unfaithful Chain of Thought Can Undermine Agent Evaluation](https://arxiv.org/html/2601.14691v2)
- [StressWeb: A Diagnostic Benchmark for Web Agent Robustness](https://arxiv.org/pdf/2604.16385)
- [AgentRewardBench](https://arxiv.org/abs/2504.08942v2) and its [overview with the WebArena figures](https://alphaxiv.org/overview/2504.08942v2)
- [Thoroughness, validity and effectiveness](https://hci.rwth-aachen.de/materials/conferences/CHI2004/2p1119.pdf) (definitions after Hartson, Andre and Williges)

* [Ma11y: A Mutation Framework for Web Accessibility Testing](https://2024.issta.org/details/issta-2024-papers/9/Ma11y-A-Mutation-Framework-for-Web-Accessibility-Testing) (ISSTA 2024)
* [MAEWU: dynamic mutation analysis of web UI test suites](https://people.ece.ubc.ca/amesbah/resources/papers/icsme21.pdf)
* [Accessibility testing with @axe-core/playwright](https://playwrightsolutions.com/is-it-possible-to-use-playwright-to-do-accessibility-testing/)

- [UICrit: Enhancing Automated Design Evaluation with a UI Critique Dataset](https://arxiv.org/abs/2407.08850) (Duan et al., UIST 2024)
- [Generating Automatic Feedback on UI Mockups with Large Language Models](https://arxiv.org/html/2403.13139v1) (Duan et al., CHI 2024)
- [Aalto Interface Metrics (AIM)](https://aaltodoc.aalto.fi/items/a5da620f-fcbc-4e88-b0f4-e4143fc7147f) (Oulasvirta et al., UIST 2018)
- [Predicting users' first impressions of website aesthetics](https://www.eecs.harvard.edu/~kgajos/papers/2013/reinecke13predicting.shtml) (Reinecke et al., CHI 2013)
- [Revealing Position Bias in Rubric-Based LLM-as-a-Judge](https://arxiv.org/html/2602.02219v1)
- [LLM Evaluators Recognize and Favor Their Own Generations](https://papers.nips.cc/paper_files/paper/2024/hash/7f1f0218e45f5414c79c0679633e47bc-Abstract-Conference.html) (Panickssery, Bowman and Feng, NeurIPS 2024)
- [Feedback Loops With Language Models Drive In-Context Reward Hacking](https://arxiv.org/abs/2402.06627v3) (Pan et al., ICML 2024)
- [Vision-Guided Iterative Refinement for Frontend Code Generation](https://iclr.cc/virtual/2026/10018663) (Sansford et al.)
- [WebGen-Agent: Enhancing Interactive Website Generation with Multi-Level Feedback](https://arxiv.org/html/2509.22644v1)
- [First-click testing and the Bailey and Wolfson results](https://www.userinterviews.com/ux-research-field-guide-chapter/first-click-testing) and [MeasuringU's replication](https://measuringu.com/?p=193)
- [OmniParser](https://github.com/microsoft/OmniParser) (Microsoft)

Attention, time and legibility (classic sources):

- Jiang et al., [UEyes: Understanding Visual Saliency across User Interface Types](https://userinterfaces.aalto.fi/ueyeschi23) (CHI 2023): the attention model is fitted on it
- Anstis, S. M. (1974). A chart demonstrating variations in acuity with retinal position. *Vision Research*, 14
- Bouma, H. (1970). Interaction effects in parafoveal letter recognition. *Nature*, 226
- Card, S. K., Moran, T. P. and Newell, A. (1983). *The Psychology of Human-Computer Interaction* (the Keystroke-Level Model)
- Fitts, P. M. (1954), on movement time; MacKenzie, I. S. (1992). Fitts' law as a research and design tool in HCI. *Human-Computer Interaction*, 7
- Hick, W. E. (1952) and Hyman, R. (1953), on choice reaction time
- Brysbaert, M. (2019). How many words do we read per minute? A review and meta-analysis of reading rate. *Journal of Memory and Language*, 109
- Posner, M. I. and Cohen, Y. (1984), on inhibition of return

Legibility and motion:

- Abrams and Christ, Motion onset captures attention (*Psychological Science*, 2003): the onset of motion, not motion
  itself, captures attention. Cited for motion (What the persona perceives); not yet used to steer the glance.
- Franconeri and Simons, Moving and looming stimuli capture attention (*Perception & Psychophysics*, 2003): looming
  captures, receding doesn't.
- Strasburger, Rentschler and Jüttner, [Peripheral vision and pattern recognition: a review](https://publications.aston.ac.uk/id/eprint/23648/1/jov_11_5_13.pdf) (*Journal of Vision*, 2011), Table 4: Anstis's threshold 0.031 + 0.046 E and E2 = 2.3
- Kurzawski et al., [The Bouma law accounts for crowding in 50 observers](https://www.biorxiv.org/content/10.1101/2021.04.12.439570.full.pdf) (2023)
- Legge and Bigelow, [Does print size matter for reading?](https://legge.dl8.umn.edu/sites/legge.psych.umn.edu/files/2020-08/Legge%20Bigelow%202011%20Does%20size%20matter%20for%20reading%3F%20A%20review%20of%20findings%20from%20vision%20science%20and%20typography.pdf) (*Journal of Vision*, 2011)
- Legge, Mansfield and Chung (2001), the visual span of about ten letters, as summarised in [Cheong et al., 2008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2729064)
- He and Legge, [Linking crowding, visual span and reading](https://legge.dl8.umn.edu/sites/legge.psych.umn.edu/files/files/media/he17_linking_crowding_visual_span_and_reading.pdf) (*Journal of Vision*, 2017)

Structure (from information architecture; from memory, not yet checked online):

- Krug, *Don't Make Me Think, Revisited* (New Riders, 3rd ed., 2014): the trunk test
- Rosenfeld, Morville and Arango, *Information Architecture: For the Web and Beyond* (O'Reilly, 4th ed., 2015):
  organisation, labelling, navigation and search systems
- Miller, The depth/breadth tradeoff in hierarchical computer menus (*Proceedings of the Human Factors Society*, 1981)
- Larson and Czerwinski, Web page design: implications of memory, structure and scent for information retrieval
  (*CHI '98*, 1998)
- Spencer, *Card Sorting: Designing Usable Categories* (Rosenfeld Media, 2009)

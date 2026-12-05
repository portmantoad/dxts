# How homunculus works

homunculus gives a fresh model a person and a goal, and makes it use an interface within that person's limits. It
reports where the person failed or paid a high cost, and which design properties were involved.

Four rules hold everywhere:
- **Limits live in code, not in the prompt.** The Director decides what the person can see, notice, read and
  operate. The model only decides what to do with what it is given.
- **Attention is spent, not free.** A person sees sharply only where they look. Looking takes simulated time, and
  time costs Patience. An interface that makes people hunt is penalised for the hunt, not only for the final miss.
- **Success is checked, never claimed.** A check in code decides whether the goal was reached. A persona saying
  "done" when it wasn't is itself a finding.
- **Don't spend a model on what arithmetic can answer.** If a finding follows from geometry, contrast and chances
  alone, it belongs in the Audit, which uses no model.

## The parts

| Part | What it is |
|---|---|
| Director | Deterministic TypeScript, served as a CLI and an MCP server. Extracts elements, runs the attention model, draws chances, builds observations, runs actions, keeps the simulated clock, deals damage, runs success checks, scores scent, checks for leaks, writes the record. Its run loop makes no model calls. |
| Attention model | Deterministic and seeded. Turns a page (element boxes, or a screenshot alone) and a person into fixations, and decides per fixation what is legible, detected or missed. |
| Persona | A model reached through a runner. Gets the person's context, the goal, recent memory and the observation. Returns one JSON turn. |
| Reviewer | A model reached through a runner. Gets measured design facts, the first-glance report and marked screenshots. Returns located notes. Never sees persona runs. |
| Browser | Playwright driving Chromium, with Chrome's vision-deficiency emulation. |
| Screen reader | Guidepup's virtual screen reader, running in the page. |
| Scorers | A pinned local embedding model for scent. Same input, same output. It never chooses actions. |

**The perceived-set rule.** An action is valid only if it targets a numbered mark in the current observation.
Anything else is rejected and counts as a dead click. The model's drive to finish cannot override what the person
failed to notice.

## A person: archetype and ability profile

A persona is two parts, paired at run time.

- **An archetype** is who comes to this app and what for: its goals, the words they know and don't, how they expect
  the app to work, their context and the state they start in. `homunc init` drafts archetypes from the code and the
  running app; you prune and add.
- **An ability profile** is what they can perceive and operate: vision, acuity, viewing distance, zoom, viewport,
  input (mouse, keyboard, touch), reading mode, perception, tech fluency, base Patience and how they tend to look.
  Profiles are a fixed library that works on any app.

Any archetype can pair with any profile: anyone can have low vision.

**What the model hears:** the archetype's context, the profile's one- or two-sentence voice, both sets of habits, the
familiar and unfamiliar terms, the goal, recent memory and the observation. Names, biographies and the basis of a
profile stay in the report.

**Abilities, not identities.** Before a run, a lint checks everything the model hears for ages and life stages,
diagnoses and disabilities, and gender, ethnicity and nationality terms. A match blocks the run and names the word.
Models asked to speak as disabled people produce idealised stereotypes; the senses already make the limits real.

## Goals

A goal has four parts: what the person wants, in their words; where they start; a check the harness runs to decide
whether they got it; and checks for damage done on the way.

- **Prompts are goals, not directions.** "You want receipts sent to your new email" tests discovery; "go to
  Settings, then Email" tests nothing. A lint warns when a prompt shares a content word with a key element's label.
- **Success checks** are a URL pattern, a visible element, a request the page sent (URL, method, body patterns,
  status), the app's own state read in the page, or any or all of these. Check the outcome, not the route: an `api`
  check passes whichever control the person used.
- **Side-effect checks** must stay false: a second order placed, the wrong field saved. A run that reached the goal
  and tripped one is a partial success.
- **Key elements** are the selectors on the intended path, so a finding can name what was missed. **Checkpoints**
  mark a longer goal's steps.
- **A scent goal** is 100 to 200 words on the goal in the person's language, scored against labels.
- **Necessity** (`must`, `want`, `browse`) sets how much the person will put up with; **frequency** orders findings.
- **`maxActions`** is a target, not a stop: success or Patience ends a run, and a backstop at four times the target.

`init` reads the code in one pass and only the README and landing page in another, never the code. A goal from the
second pass that matches nothing the code supports is written `unsupported` and reported: the feature is missing, or
hidden well enough that a reader of the code couldn't connect it to the goal. A third pass crawls the running app to
confirm start pages load and key selectors resolve. Everything is drafted `unconfirmed`; nothing runs until you
remove the flag.

## The visual field and legibility

The model works in degrees of visual angle, converted to CSS px from the profile's viewing distance and zoom: about
33 CSS px per degree at 50 cm and zoom 1, half that at zoom 2.

Legibility is decided per word. A word's eccentricity E is its distance in degrees from a fixation. From the
rendered word come its letter spacing p (box width over characters) and its cap height h.

| Zone | Rule | The persona gets |
|---|---|---|
| Legible | crowding: p ≥ 0.20 × (E + 0.2°), and acuity: h ≥ 0.1° × (1 + E / 2.3) ÷ acuity | the word |
| Detected | not legible, but noticed (Chances) | a mark and a vague description: kind, colour, size, region |
| Missed | neither | nothing |

- **Crowding** is the Bouma law: a letter can't be identified when its neighbours sit closer than b × (E + φ₀).
  b = 0.20 reproduces the visual span, about five letters either side of fixation (Legge et al.); direct crowding
  measurements give 0.24 to 0.35 (Kurzawski et al.).
- **Acuity** is Anstis's threshold letter size, normalised to a foveal 0.1° with E₂ = 2.3° (Strasburger et al.).
  Dividing by the profile's acuity scales it for low vision.
- **Icons** are one-letter words: their spacing is the gap to the nearest neighbour in the row.
- **Labels accumulate.** Words become legible separately and stay legible on the page. A partly read label is shown
  with the rest elided: `link "… subscription"`.
- **Words being looked for** are recognised further out. A word the persona said it expects to see counts as found
  out to six times its reading distance, less for faint text and not at all at 2.5:1. This is a fitted stand-in for
  everything people use when searching (a word's shape, size and usual place), not a claim about letter recognition.

At 50 cm and zoom 1, 14 px body text is legible within about 0.8° of a fixation (27 px, four letters either way), and
a 32 px heading within about 2.1°. Crowding, not acuity, sets both. At acuity 0.3, 200 % zoom and 32 cm, 11 px text
is legible only within 24 CSS px of a fixation.

The constants are fixed from published data. They are not tuned on fixtures.

## Glances

Every turn opens with a glance: a scanpath of 3 (skim), 5 (normal) or 8 (thorough) fixations, chosen from an
attention map over the viewport:

```
A(x) = salience + position prior + habit region + scent of legible labels + proximity − inhibition of return
```

- **Salience:** each element's luminance contrast, size, filled shape and colour pop-out against the page's text.
- **Position prior:** a centre and top-left bias on a page's first glance, then reading order.
- **Habit region:** a habit can send the first fixation on a new page to a region ("expects settings top right").
- **Scent of legible labels:** a label already legible pulls later fixations in proportion to its scent. A label
  not yet read can't pull: a person can't be drawn by a word they haven't seen.
- **Proximity:** a pull towards places near the current fixation, falling off as exp(−d / 6°). People make short
  jumps.
- **Inhibition of return:** places already fixated are suppressed, and so is any element already fully read.

A new page starts with a gist fixation at the centre. The next fixation is the map's maximum with seeded noise, moved
onto the nearest word. Weights are fitted to human eye tracking (`trust.md`).

**Skimming ends early.** A skimming profile's glance stops at the first legible control whose scent clears a
threshold. The persona sees the first plausible option, and never learns that a better one sat two fixations away.

**Looking costs.** A fixation is 0.33 s, saccade included. A `look` is one deliberate fixation with a second chance of
noticing around it. A look that turns up nothing new also costs 1 Patience.

## Chances

Every uncertain moment is a plain probability, built from the design and the profile in percentage points, drawn
from a seeded stream and logged with what raised or lowered it: "a 35 % chance of noticing it: 65 to start, −30 for
contrast under 3:1". No chance goes above 95 %. A profile's stats move a chance by 5 points a step.

- **Noticing**, per element per glance, for what is in view but not legible: 65 to start; −2.5 per degree from the
  nearest fixation; contrast as seen, from 0 at 4.5:1 to −30 at 2.5:1; −10 in the bottom third or footer; ±10 by
  salience rank; −0.5 per element over 20 in view; up to +10 for size; +15 for a filled button. An element inside a
  `look`'s field gets two tries, either enough; a flustered persona needs both of two.
- **Understanding**, drawn once per run per term, when a legible label is jargon or an icon has no text: 30 for a
  term on the person's unfamiliar list, 40 for an unlabelled icon, 45 for the product's own coined terms. An icon
  that follows a convention of software the archetype knows needs no draw. A term not understood is redacted
  ("[unfamiliar term] settings") and costs Patience once per page. A language model understands every word; this is
  what makes a persona not know the product's terms.
- **Reading** a block in full: 65, less 5 per 40 words and 10 for text under 14 px. Skimmers get the first sentence
  if it fails; normal readers the first two.
- **Operating:** the browser really clicks, types, tabs and drags, so a control works or fails on its own. A custom
  control that ignores the keyboard fails for a keyboard persona because Tab and Enter really don't reach it. Touch
  keeps a chance: 45 under 24 px (a miss taps the neighbour), 65 from 24 to 44 px.

These are starting values, swept on the fixtures; the legibility geometry is fixed.

## The simulated clock

Every action advances a clock built from published human performance values:

| Operator | Time | Source |
|---|---|---|
| Decide before acting, once a turn | 1.35 s | KLM mental operator (Card, Moran and Newell) |
| Fixation, saccade included | 0.33 s | UEyes web pages: 8.88 fixations in 3 s |
| Point with a mouse | 0.2 + 0.18 · log₂(D/W + 1) s | Fitts' law, MacKenzie's form; 4.4 bit/s at ID 4, inside the ISO 9241-9 range |
| Tap | 0.2 + 0.1 · log₂(D/W + 1) s | starting value |
| Choose among n options | 0.2 · log₂(n + 1) s | Hick–Hyman law |
| Keystroke | 0.28 s a character; 36.2 wpm on a phone keyboard | KLM average typist; Palin et al. |
| Hand between mouse and keyboard | 0.4 s | KLM homing |
| Reading | 450 wpm skim, 240 normal, 180 thorough | Brysbaert 2019 for normal |
| Screen-reader speech | 300 wpm, 450 for an expert | |
| System response | measured until the page is stable, capped at 10 s | the browser |

The page lives on this clock. Playwright's clock is paused while the model thinks and run forward by the simulated
time the persona spent. A notice that disappears after 4 s is there for 4 simulated seconds, however long the model
took. During a long operation the page keeps real time, and the Director pauses it the moment the work is done.

## Patience

Patience is hit points. Time drains it at one point per `secondsPerPatience` (15 s for the typical profile).
Friction deals damage on top.

The budget is the profile's Patience times the goal's necessity: × 1.5 for `must`, × 1 for `want`, × 0.6 for
`browse`. A `must` goal that runs out ends as "gave up, would contact support", which is a finding in itself.

| Event | Damage |
|---|---|
| Form input lost after an error or reload | 4 |
| Dead end (404, or no next step) | 3 |
| Error or validation message | 2 |
| Focus lost or trapped, keyboard input | 2 |
| Dead click, silent action (screen reader), backtrack, unprompted interruption, fruitless look, term not understood | 1 |
| Expectation not met | 1, at most once a page |
| Waiting beyond 2 s | per 2 s: 1 if nothing changes, ½ with a spinner, ¼ with a percentage |

A goal can set `expectedWaitSec`; only waiting beyond it is charged.

| Patience left | The persona is told | Effect |
|---|---|---|
| over 75 % | You feel fine | none |
| 51 to 75 % | You're getting annoyed | none |
| 26 to 50 % | You're frustrated | flustered: noticing needs two tries, one fewer fixation, reading drops a level |
| 25 % or less | You're about to give up | flustered |
| 0 | | the run ends |

## What the persona perceives

The model never sees the page. It sees an observation the Director builds from that turn's glance and chances.

```
Page: "Account – Acme" · on this page 4.5 s
You glanced at: the top bar, the main heading, the right column.
You can read:
  [1] button "Upgrade plan" (large, blue, top right)
  [2] link "Billing" (top bar)
  [5] heading "Your account" (main)
You can make out, but not read:
  [3] a small icon button (top right, next to a round photo)
  [6] a block of text, about 80 words (main, under the heading)
You feel: fine (Patience 12/12)
```

- **Marks are the only handles.** Each known element keeps its number while the page lasts.
- **The order is fixed:** legible elements in the order this glance fixated them, then the other known elements by
  landmark in reading order, then detected elements.
- **No hidden metadata.** ARIA labels, titles and off-screen text reach the model only through the screen reader.
- **Descriptions come from the filtered screenshot,** so a persona with deuteranopia is told a button is "dark", not
  "red".
- **Motion is told,** under "Something is moving", with a rough kind and region. It doesn't steer the glance.

## Actions and the turn loop

| Action | What happens |
|---|---|
| `look` | one deliberate fixation at a region, a mark or a described place |
| `read` | the reading chance; full or partial text |
| `click`, `hover`, `type`, `select`, `drag` | on a mark, for real; pointing time by Fitts, choice time by Hick |
| `focus`, `press` | keyboard: Tab to a mark (one action per five Tab stops), or send a key |
| `sr` | screen-reader navigation: next heading, landmark, link or field; the elements list |
| `scroll`, `back`, `wait` | one viewport; browser back (a backtrack); 2 s, or until a long operation settles |
| `give_up`, `done` | end the run; `done` runs the success check |

Each turn: observe, glance, perceive, think (the only model step), resolve, score. The model answers with one JSON
object: a reaction to the last outcome, a remark in character, one action, the expectation for it, up to three words
it expects to see (`expectSee`), and a confidence.

- **`expectSee` makes expectations checkable.** No word in the next observation matching it is an unmet expectation.
- **The leak check** flags narration that names something the persona never perceived: a coined term, a redacted
  word, a URL, a key label. Three leaking turns void the run.
- **The silent success check** runs after every action. A run that passed without the persona saying `done` is
  flagged "succeeded without noticing", which usually means missing confirmation.
- **A lucky success** used a key element at a confidence below 0.5.
- **The baseline** plays every goal with no limits: no fovea, no filters, no time drain, Patience 99. If it fails,
  the cause is a bug, a broken goal or an over-strict check, not a design finding.

Seeds make the harness's side of a run replay exactly: every chance and every fixation. Model replies still vary,
so a goal runs at several seeds, and counts are reported as counts ("2 of 3"), never percentages.

## Runners and the clean room

The model sits outside the run loop. The Director exposes a turn protocol, `begin` and `act`, and a runner plays
each turn. The brief comes from the Director; whoever starts the run passes only a run id.

- **The clean room** (the default): each turn is a separate `claude -p` call from an empty temporary folder outside
  any repository, with no tools, project instructions, memory, skills, hooks or MCP servers, a replacement system
  prompt, a JSON schema for the turn and a minimal environment. What still reaches the model: the folder's path, the
  platform and date, the CLI's own notes, and the account's email address, which the persona rules say isn't the
  persona's.
- **Direct adapters:** the Anthropic API, and any OpenAI-compatible endpoint.
- **Host subagents** are a fallback only. They receive the working directory and a git status snapshot, and a
  canary test caught one quoting an untracked file's name.

A run is played by one model. If a model declines a turn, the run ends, tagged Harness.

## Three outputs, cheapest first

### The Audit, with no model

For each ability profile and each key element on each goal's path, by Monte Carlo over 1,000 draws of scanpath
noise and chances:
- the chance of noticing and of reading it in the first glance on its page, and within 3 s;
- how close a fixation must come to read it, and whether the default scanpath gets that close;
- contrast as the persona sees it, after vision filters and zoom;
- pointing time, and touch-target size;
- keyboard reachability, focus visibility and accessible name;
- the chance of understanding its label for each archetype.

**What reads first:** for each page and profile, the first glance's fixations in order and what was legible at each.

**What-if** (`homunc improvements`) tries single changes in the live page (bigger text, contrast to 4.5:1, a filled
shape, moved into the first glance's reach), reruns the Audit for each, and reports each change's gain and the best
pair. **Clutter cost** (`peeper clutter`) is the inverse: it hides each element on no goal's path and reports what
the key elements gain. It lists candidates for removal; it never calls a feature unused.

### Design feedback

It needs no goal and no working flow, so it runs on a first draft.

- **Lint** (`peeper lint`), measured in code and able to fail a build: contrast (WCAG), too many font sizes (8 unless
  a type scale is declared), colours off the declared palette, spacing off the declared scale, no single entry point
  (the largest text in the first viewport unique and at least 1.2 times the next), a button group with no distinct
  primary action, invisible focus. Every failure comes with a computed target: the nearest passing colour, the
  minimum title size, which sizes to fold together.
- **Components** (`peeper components`): each component's focus, Tab order, menus, sliders, accessible names and fit
  at narrow sizes.
- **The design review** (`peeper review`): a model gets screenshots with numbered regions, the measured design facts
  and the first-glance report, and returns at most ten located notes and three things to keep. A note citing a size,
  colour or ratio not in the facts is dropped. There is no beauty score, and the review never fails a build. Two
  versions are compared per dimension in both orders; only consistent verdicts count. Notes are labelled AI design
  opinions.
- **First click** (`peeper first-click`): one glance, the looks that fit in about 10 simulated seconds, and one
  choice. Cheap and early; a signal, not a verdict.

### Behaviour runs

`homunc goals` and `homunc playtest` run each confirmed goal for each chosen profile and seed. A run ends as
success, partial success, false success (`done` without the check passing), abandoned, gave up (would contact
support, on a `must` goal), or out of budget. The record keeps every turn: screenshot, persona view, scanpath,
narration, chances drawn, clock and damage, in a one-page replay.

**Failure tags** say what to change:

| Tag | Meaning | Usually fixed by |
|---|---|---|
| Perception: never fixated | a key element never came close enough to a fixation to read | position, grouping, visual weight |
| Perception: missed | close enough, but not noticed | size, contrast |
| Comprehension | seen, not understood | plain labels, text beside icons |
| Interaction | couldn't operate a control | native controls, bigger targets, keyboard support |
| Navigation: weak scent, competing link, competing heading, other | read the right label but chose another path | labels in the user's words, distinct labels, regrouping |
| Search cost | found it after a long hunt | position, visual hierarchy |
| Functional | the baseline failed too | a bug fix |
| Harness | leaks or fidelity faults | excluded from findings |

## Findings, the handoff and recheck

- **Kinds:** a bug (the baseline fails too), a barrier (a profile can't finish), friction (finished at a cost),
  missing (a goal nothing serves), polish (lint and review notes no run struggled with).
- **Tiers, not a score:** bugs; barriers on `must` goals; barriers on `want` goals and friction on `must` goals; the
  rest. Within a tier: how many archetype and profile pairings struggled, how often the goal is done, a measured
  finding before a judged one, then the cost of the fix.
- **Severity:** critical blocks the goal in two or more runs. Major costs a quarter of the profile's base Patience,
  three actions over the baseline, or twice the baseline's time on a page, allowing for the profile's own pace.
- **`findings.json`** has one record per finding for a coding agent: the selector, the measured properties, the
  evidence turn in the replay, the tag, the severity and frequency, the direction of a fix as a requirement
  ("contrast ≥ 4.5:1 as seen by deuteranopia personas"), suggested changes marked measured, untested or standard,
  and the recheck command. homunculus never applies a fix itself.
- **The handoff** (`homunc handoff`, `homunc export`) groups findings by control and ranks them, keeps the measured
  facts apart from the model's judgement, locates each control in the source with `--code`, and lists waits,
  changes that worked but weren't noticed, lost focus and unsupported goals.
- **Recheck** (`homunc recheck <finding>`) reruns the finding's archetype, profile and goal with the original seeds
  plus three new ones, and the Audit for its key element. It says gone, reduced, still there or unclear, with counts
  before and after ("3 of 3 → 0 of 6").
- **The changes page** (`homunc changes`) is for whoever merges the fixes: before and after shots, the numbers that
  moved, and what's left for the owner.

## Structure, before and beside the screens

These test the grouping, labels and flows of an app, often before the screens exist.

- **Card sort** (`cardshark sort`): each archetype sorts a screen's controls or a menu's items into groups, at
  several seeds; closed sorts into the app's own sections. It reports consensus groups and misgrouped, buried and
  ambiguous cards, with agreement beside every result. Open sorts run twice: free, which gives the groups, and capped
  below their own group count, which gives the broad groups above them. Models sort like experts; the cap brings
  their groups closer to people's (`trust.md`).
- **The paper test** (`cardshark paper`): a panel or page as text, only the rows in view, folds opened and scrolling by
  hand, on the simulated clock; variations tested side by side. There is no foveation: everything in view is read,
  so it is kinder to a long block than a screen would be.
- **The information architecture** (`cardshark ia`): the IA as a file, its lint, and a tree test on the bare labels.
- **Flows** (`cardshark flows`): each goal's screens, copy, choices and states as a file; dead ends, no way back, an
  error with no way out; a walkthrough from the labelled options.
- **Decisions** (`cardshark decide`): a stage's product decisions, each option a patch to the IA or flows, tested side
  by side.

## Keyboard, screen reader and agents

- **Keyboard only** (`teo`): the attention model plus keyboard input. The persona is told where focus is only when a
  focus style shows. Without one, a `focus` action lands one or two stops off its mark, and Enter activates whatever
  is there.
- **Screen reader** (`ren`): no glance and no noticing. The observation is the announcement log, in navigation
  order, so missing names, wrong roles and focus loops arrive as a user would hear them. A control outside the tab
  order can still be reached on the reading cursor and activated there, as in NVDA's browse mode; Tab never reaches
  it, so it costs steps. Time is spent at speech rate.
- **An AI agent** (`snapshot-agent`): reads accessibility snapshots, as Playwright MCP shows a page to a model. No
  voice, no fovea, no chances.
- **Phones** (`typical-phone`, `marguerite-phone`): 390 × 844 at 3×, touch, no hover, scrolling by swipe, and an
  on-screen keyboard over the bottom 40 % while a field has focus.

## Safety fences

During a run, requests to any other server on localhost are refused. A goal's `setup.paths` names the only folders
on disk the app may be told to open or save to, and `setup.block` refuses chosen endpoints of the app itself. Point
the harness only at local or staging builds with test data.

# How DXTS works

DXTS gives a fresh AI model a persona and a goal, then forces it to use your app within human limits. Code enforces the limits; the model only decides what to do next.

Four core rules:
- **Limits live in code, not prompts.** The Director decides what the persona sees, reads, notices, and can operate.
- **Attention costs time and patience.** People only see sharply where they look. Hunting through a cluttered UI drains Patience even if they eventually succeed.
- **Success is checked in code.** A persona claiming "done" when the check fails is itself a finding.
- **Don't use an AI when math works.** Contrast, sizing, geometry, and visibility probabilities belong in the model-free Audit and lints.

## The moving parts

| Part | Role |
|---|---|
| **Director** | Deterministic TypeScript (CLI + MCP server). Runs the browser, eye model, probability rolls, simulated clock, Patience math, success checks, and leak checks. Makes zero AI calls in its own loop. |
| **Attention model** | Deterministic and seeded. Turns a page into eye fixations and decides what is legible, vaguely noticed, or missed. |
| **Persona** | An AI model via a runner. Sees only the persona's context, goal, recent memory, and current observation. Returns one JSON action per turn. |
| **Reviewer** | An AI model for `peeper review`. Gets measured design facts, first-glance data, and marked screenshots. Never sees persona runs. |
| **Browser & SR** | Playwright driving Chromium (with vision-deficiency filters) plus Guidepup's virtual screen reader. |
| **Scent scorer** | A pinned local embedding model that scores how well a label matches the goal. Deterministic; never picks actions. |

**The perceived-set rule:** A persona can only act on numbered items in its current observation. Anything else is rejected as a dead click. The model cannot override what the persona failed to notice.

## Personas: archetype + ability profile

Every persona combines two parts at run time:

- **Archetype (who & why):** Their goals, familiar/unfamiliar vocabulary, software habits, and starting state. `homunc init` drafts these from your app; you prune them.
- **Ability profile (body & senses):** Vision, acuity, viewing distance, zoom, viewport, input method (mouse, keyboard, touch), reading pace, and base Patience. Fixed library that works on any app.

Any archetype pairs with any ability profile.

**Abilities, not identities:** The model only receives context, habits, vocabulary, and a 1–2 sentence voice. Before every run, a lint blocks any mention of age, diagnoses, disabilities, gender, ethnicity, or nationality — prompting models to "act disabled" creates stereotypes, whereas enforcing the actual sensory limits in code does not.

## Goals

Each goal defines: what the user wants (in plain words, never step-by-step directions), where they start, a **success check** in code (URL, visible element, API request, or app state), and **side-effect checks** (things that must *not* happen, like placing a duplicate order).

- **Necessity** (`must`, `want`, `browse`) scales Patience; **frequency** ranks findings.
- **Key elements** name the intended path so findings can report what was missed; **checkpoints** track multi-step progress.
- **Scent goal** is a short description in the user's words, scored against UI labels.
- **`maxActions`** is a target, not a hard stop (runs end on success, 0 Patience, or a 4× backstop).

`homunc init` reads your code in one pass and only the README/landing page in a second pass (goals from pass 2 that nothing in code supports are flagged `unsupported`), then crawls the app to verify URLs and selectors. Everything starts `unconfirmed` until you approve it.

## Vision and legibility

The eye model works in degrees of visual angle, converted to CSS pixels from viewing distance and zoom (~33 CSS px/deg at 50 cm and 100% zoom; half that at 200% zoom).

For each word, the Director checks its distance `E` (in degrees) from a fixation, its letter spacing `p`, and its cap height `h`:

| Zone | Rule | What the persona gets |
|---|---|---|
| **Legible** | Crowding: `p ≥ 0.20 × (E + 0.2°)` AND Acuity: `h ≥ 0.1° × (1 + E / 2.3) ÷ acuity` | The actual text |
| **Detected** | Not legible, but passed the noticing roll | A numbered mark + vague description (kind, color, size, region) |
| **Missed** | Neither | Nothing |

- **Crowding (Bouma's law):** Letters blur into neighbors when packed too tightly away from where you're looking (`b = 0.20`, ~5 letters legible on either side of fixation).
- **Acuity (Anstis):** Minimum readable letter height grows with distance from fixation, scaled down for low-vision profiles.
- **Icons** are treated as one-letter words, using the gap to their nearest neighbor.
- **Labels accumulate:** Words read on earlier turns stay legible on that page. Partial reads show elided text (`link "… subscription"`).
- **Target search:** Words the persona expects to see are recognized up to 6× further out (less for low contrast; never at 2.5:1) — a fitted stand-in for recognizing word shapes and usual locations.

At 50 cm and 100% zoom, 14 px body text is legible within ~27 px of a fixation; 32 px headings within ~70 px. For Marguerite (acuity 0.3, 200% zoom, 32 cm), 11 px text is only legible within 24 CSS px. These vision constants come from published data and are not tuned on fixtures.

## Glances (where they look)

Every turn opens with a glance of 3 (skim), 5 (normal), or 8 (thorough) fixations, picked from an attention map:

```text
Attention = visual salience + position bias + habit region + scent of legible labels + proximity − already seen
```

- **Salience:** Contrast, size, filled shapes, and color pop-out.
- **Position & habits:** Center/top-left bias on first glance, then reading order — or a habit region (e.g., "expects settings top right").
- **Scent:** Only *already-legible* labels pull later fixations. You can't be drawn to a word you haven't read.
- **Proximity:** Short eye jumps are preferred (`exp(−d / 6°)`).
- **Already seen:** Fixated spots and fully read elements are suppressed.

New pages start with a center gist fixation; later fixations snap to nearby words with seeded noise. **Skimmers stop early** at the first legible control whose scent clears a threshold, so they miss better options further down the page.

Each fixation costs 0.33 s. A deliberate `look` action adds one fixation with a second chance to notice nearby items; a fruitless look costs 1 Patience.

## Chances (probability rolls)

Uncertain moments are plain percentage rolls (capped at 95%), seeded for reproducibility and logged with their exact math:

- **Noticing** (in view, not legible): starts at 65; `−2.5`/deg from nearest fixation; up to `−30` for contrast down to 2.5:1; `−10` in the footer/bottom third; `±10` by salience rank; `−0.5` per element over 20 in view; up to `+10` for size; `+15` for filled buttons. A `look` gets two tries; a flustered persona must pass two rolls.
- **Understanding** (once per run per jargon/icon): 30% for unfamiliar terms, 40% for unlabeled icons, 45% for coined product terms. Failed terms are redacted (`"[unfamiliar term] settings"`) and cost 1 Patience once per page.
- **Reading** a text block in full: 65%, minus 5 per 40 words and 10 for text under 14 px. On failure, skimmers get the first sentence; normal readers get two.
- **Operating:** Mouse/keyboard actions actually run in Chromium, so broken controls fail for real. Touch adds a tap-miss roll: 45% hit rate under 24 px (misses tap the neighbor), 65% for 24–44 px.

## The simulated clock

Every action advances a simulated clock from human-performance research:

| Operator | Time | Source |
|---|---|---|
| Mental prep (once per turn) | 1.35 s | KLM (Card, Moran & Newell) |
| Eye fixation + jump | 0.33 s | UEyes web pages (8.88 fixations / 3 s) |
| Mouse point | `0.2 + 0.18 · log₂(D/W + 1)` s | Fitts's law (MacKenzie, ISO 9241-9 range) |
| Touch tap | `0.2 + 0.1 · log₂(D/W + 1)` s | Starting value |
| Choice among `n` options | `0.2 · log₂(n + 1)` s | Hick–Hyman law |
| Typing | 0.28 s/char (desktop); 36.2 wpm (phone) | KLM; Palin et al. |
| Hand move (mouse ↔ keyboard) | 0.4 s | KLM homing |
| Reading | 450 wpm skim, 240 normal, 180 thorough | Brysbaert 2019 (normal) |
| Screen-reader speech | 300 wpm (450 expert) | Bragg et al. 2021 |
| System response | Real browser settle time (capped at 10 s) | Browser |

Playwright's clock pauses while the AI thinks and advances by the simulated time spent, so a 4-second toast actually lasts 4 simulated seconds regardless of model latency.

## Patience

Patience works like hit points. Time drains 1 point per `secondsPerPatience` (15 s for typical). Friction deals extra damage. Budget = base Patience × necessity (`1.5×` must, `1×` want, `0.6×` browse). Running out on a `must` goal ends as *"gave up, would contact support."*

| Event | Damage |
|---|---|
| Form input lost on error/reload | 4 |
| Dead end (404, no next step) | 3 |
| Error/validation message; or keyboard focus lost/trapped | 2 |
| Dead click, silent SR action, backtrack, interruption, fruitless look, unknown term, unmet expectation (max 1/page) | 1 |
| Waiting past 2 s (or `expectedWaitSec`) | per 2 s: 1 (no indicator), ½ (spinner), ¼ (progress %) |

Below 50% Patience, the persona gets **flustered**: noticing requires passing two rolls, glances lose a fixation, and reading drops a level. At 0, the run ends.

## What the persona sees & does

The model never sees HTML or screenshots (unless `seesPictures` is set for visual tasks). It gets a structured text view:

```text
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

Hidden metadata (ARIA labels, tooltips, off-screen text) is only visible to the screen-reader persona. Colors come from the vision-filtered screenshot (so colorblind personas see "dark", not "red").

**Actions:** `look`, `read`, `click`, `hover`, `type`, `select`, `drag`, `focus`/`press` (keyboard), `sr` (screen reader), `scroll`, `back`, `wait`, `give_up`, `done`.

Each turn the model returns JSON with its reaction, one action, what words it expects to see next (`expectSee`), and confidence:
- **Unmet expectations:** If none of `expectSee` appear next turn, that's friction.
- **Leak check:** Naming unperceived URLs, redacted words, or hidden labels flags a leak; 3 leaking turns void the run.
- **Silent success:** Passing the success check without saying `done` flags missing UI confirmation.
- **Baseline run:** Plays every goal with zero limits (Patience 99). If the baseline fails, it's a functional bug or bad test, not a UX finding.

Seeds make the Director's side replay identically. Model answers still vary, so goals run across multiple seeds and report raw counts (`2 of 3`), never percentages.

## Runners and the clean room

The model sits outside the Director loop behind a `begin` / `act` turn protocol:

- **Clean room (default):** Separate CLI calls (`claude`, `codex`, or `gemini`) run from an empty temp folder outside your repo, with no tools, project instructions, memory, or MCP servers.
- **Direct APIs:** Anthropic, OpenAI, Gemini, OpenRouter, or Ollama behind a hard budget cap (`DXTS_API_BUDGET_USD`).
- **Host subagents (fallback only):** Receive workspace/git context; a canary test caught one quoting an untracked filename.

## Three outputs, cheapest first

1. **The Audit (no model):** Runs 1,000 Monte Carlo draws of scanpath noise and noticing rolls on every key element — reporting noticing/reading odds, contrast after vision filters, pointing time, touch size, keyboard/focus reachability, and label comprehension. Includes **What-if** (`homunc improvements` / `peeper whatif`) to test CSS fixes live, and **Clutter cost** (`peeper clutter`) to see what hiding non-goal elements improves.
2. **Design feedback (`peeper`):** Needs no working flow.
   - `peeper lint` & `peeper components`: deterministic checks (WCAG contrast, type/spacing scales, grid, focus rings, Tab traps, menus, sliders, narrow fit) with exact computed fixes.
   - `peeper review` & `peeper first-click`: 1–3 model calls for grounded critique (notes citing wrong numbers are dropped; A/B comparisons run in both orders) and 10-second first-click tests.
3. **Behavior runs (`homunc`):** Full multi-turn playtests with per-turn replays and failure tags (`Perception: never fixated`, `Perception: missed`, `Comprehension`, `Interaction`, `Navigation`, `Search cost`, `Functional`, `Harness`).

## Findings, handoff, and recheck

Findings are ranked by tier (bugs → barriers on `must` goals → barriers on `want` / friction on `must` → rest), with **measured** facts ranked ahead of **judged** ones:

- **`findings.json`:** Machine-readable records for a coding agent (selector, measured stats, replay turn, fix requirement, recheck command). DXTS never edits your code itself.
- **`homunc handoff` / `homunc export`:** Ranked report mapping controls to source files (`--code`).
- **`homunc recheck <id>`:** Reruns the original failing seeds plus 3 new ones and reports `gone`, `reduced`, `still there`, or `unclear` (`3 of 3 → 0 of 6`).
- **`homunc changes`:** Before/after PR showcase page.

## Pre-UI structure (`cardshark`)

Tests grouping, labels, and flows from YAML/text before you build screens:
- **`cardshark sort`:** Open (free + group-capped, since uncapped AI models sort like overly granular experts) and closed card sorts per archetype.
- **`cardshark ia`:** Information architecture lint + bare-tree navigation test.
- **`cardshark flows`:** Walks task flows step by step, catching dead ends and missing error paths.
- **`cardshark paper`:** Timed text-only screen prototype (no foveation — everything in view is readable).
- **`cardshark decide`:** Tests competing IA/flow patches side by side.

## Keyboard, screen reader, phones, and agents

- **Keyboard (`teo`):** Uses the eye model + Tab/Enter. If a control lacks a visible focus style, `focus` lands 1–2 stops off target and Enter activates the wrong thing.
- **Screen reader (`ren`):** No vision model; receives the virtual screen reader's announcement log in navigation order at speech rate.
- **Snapshot agent (`snapshot-agent`):** Reads raw accessibility snapshots (like Playwright MCP) — no vision limits, no Patience. Tests whether AI agents can drive your app.
- **Phones (`typical-phone`, `marguerite-phone`):** 390 × 844 at 3×, touch targets, no hover, swipe scrolling, and an on-screen keyboard covering the bottom 40% when typing.

## Safety fences

During browser runs, requests to other localhost ports are blocked, `setup.paths` restricts disk access, and `setup.block` blocks chosen endpoints. Only run against local or staging builds with test data.

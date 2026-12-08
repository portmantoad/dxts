# Roadmap

Prioritized around one current bottleneck: **getting a new user from `npm i` to catching a real bug in their own app in under 5 minutes.**

Items are gathered from `trust.md`, `design-process.md`, the old `homunculus` backlog, and DXTS's own card sorts (3 Dec and 8 Dec). Features stay only if they move a calibration number or solve real friction.

## Now — Activation & trust

Small-lift, high-payoff work that removes first-run friction or delivers instant value with zero model cost:

- **Packaged GitHub Action & CI recipe:** Wrap the existing `--json` and `--fail-on` flags in a drop-in PR Action with pass/fail exit codes, cached normalized keys, and PR summary comments (highest repeated ask across both card sorts).
- **Dark-mode & theme pass (`peeper`):** Run `peeper lint` and `peeper components` across `prefers-color-scheme: light` and `dark` (plus custom selectors like `[data-theme="dark"]`) in one command.
- **Responsive breakpoint sweep (`peeper`):** Check a page across phone, tablet, and desktop widths in one command (overflow, target sizes, clipped text, controls pushed below the fold).
- **Multi-model tuning & supported-models table (starting with Gemini 4 Neon):** Calibrate and tune persona prompts, effort levels, and quitting behavior for models beyond Opus 5.5 — starting with **Gemini 4 Neon**, then frontier/fast models from Anthropic, OpenAI, Gemini, and OpenRouter. Run each against the paired twin fixtures (and card-sort benchmark) and publish recall, false-alarm rate, and cost per run.
- **Lint controls personas touched:** Automatically include `peeper lint` failures for every control a persona clicked or typed into in the handoff, even when it didn't block the run.
- **Smarter `recheck`:** Flag when a recheck never actually reached the failing step (e.g., typed valid input so a form-clear bug never fired) instead of reporting `gone`.

## Next — Differentiators & accuracy

Features that make DXTS uniquely compelling and cut down real-world false negatives once the core loop is rock-solid:

- **Low-literacy persona:** Code-enforced reading limits (not prompt roleplay): word-frequency redaction against a common-word list (e.g., Dale–Chall / NGSL), slower reading (~90–120 wpm), tunnel reading (`1×` recognition radius, skipping walls of text over ~30–40 words), and seeded typing typos. Needs a planted plain-language vs. jargon twin fixture.
- **Export findings as Playwright regression tests:** Turn verified findings into runnable Playwright tests (plus optional CSV/Figma exports and explicit WCAG criterion IDs like `1.4.3`, `2.4.7`).
- **Build-to-build visual & fact diff:** Screenshot + measured-fact diff between a base URL and a branch URL before spending calls on persona runs.
- **Bare inline SVG icon recognition:** Recognise common icon shapes (gear, magnifier, house, `×`) when an inline SVG has no accessible name and no icon-library class.
- **Pixel-level contrast:** Read contrast from rendered pixels rather than CSS alone so blend modes and background images behind text are caught.
- **Answer checks for info-finding goals:** `success: { kind: answer, matches: ... }` checked against what the persona reports on `done`, making goals like *"find out what shipping costs"* testable.
- **Fix known fixture misses:** Separate unnamed icon buttons for `ren` (screen reader) and competing headings; improve 1-second center bias on web/desktop attention.

## Later — Park until real users pull for it

Higher-effort bets and calibration polish to revisit once external users are running DXTS on real apps:

- **New modes & personas:**
  - Migrating / power-user redesign mode (existing-user habits and anchor/bridged change labels).
  - Component-sheet persona pass (`teo` and `ren` running micro-goals directly against a component sheet).
  - Agent personas for CLIs, MCP tool descriptions, and docs.
  - Voice interfaces (speech-in/out personas with working-memory hearing model, turn-taking, and accent/SNR profiles).
- **Workflow & integrations:**
  - Storybook story-by-story scanning with `peeper components`.
  - Automated `homunc layout` command (turning the per-project card-sort → layout script into a built-in command).
  - Cheaper `search for <words>` Director turns (multi-fixation search in code instead of one model call per `look`), plus a first-click mode that allows one scroll.
  - Help-docs phase before giving up (testing whether help pages unblock stuck users).
  - Visual preference test between two design directions.
  - Eyes-mode per-turn side-by-side replay view.
  - Native mobile polish (element occlusion under bars/sheets, faster OCR snapshots, VoiceOver / TalkBack).
- **Calibration & blind spots:**
  - Canvas elements without DOM updates and on-screen motion pulling eye fixations.
  - Rerun noticing/damage sensitivity sweeps on the latest attention model, and sweep untouched constants (understanding rolls, touch hit rates, touch pointing time, Patience bands, scent thresholds, Ren's speech rate).
  - Full persona runs on runtime mutations, an A/B test of `peeper words`, multi-model card sorts, and card-sort cap scaling on 15–25 card sets.

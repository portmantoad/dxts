# DXTS — Drew's eXperience Testing Suite

**Cheap usability testing for your vibecoded slop app.**

The vibecoding revolution is upon us: everyone and their aunt is spinning up custom software in an explosion of creativity. The easy part is coming up with a great idea, the hard part is finding people to test out what you've built. Why not simulate them?

DXTS is a set of 3 ai-powered companions to help you test out your app at different stages. Each runs from the command line or as a MCP server, so your coding agent is always in the driver's seat. The `dxts` command sets them up for Claude Code, Codex, Gemini or Cursor.

![The three dxts mascots, left to right: cardshark, a sly blue shark holding a fanned hand of cards; peeper, a green walking eyeball glaring through a magnifying glass; and homunc, a grinning red homunculus in goggles, wired to a backpack and hunched over a keyboard.](docs/img/Dxts_misfits.webp)

- **`cardshark` (before there's a UI):** Test your app's structure from plain text and figure out how things should be organized: Card sorts, navigation tree tests, task-flow walks and paper prototypes. No browser needed. Find exactly where a new feature belongs in the interface.
- **`peeper` (mockups or a design system):** Point it at a URL for design feedback. Most checks need no AI model: contrast, type scale, spacing, grid, keyboard/focus stress tests, and clutter scores. It can also run first-click tests and give first-impression critiques.
- **`homunc` (a running app):** Fresh-context homunculi are given a harness that simulates human vision, input methods, and patience levels, and are asked to navigate your app to accomplish real-world goals. Find out exactly where they get confused, and where their limitations (blind and low-vision users, keyboard-only users, etc) cause problems.

## Why not just ask an AI to "use the app like a new user"?

The problem with the naive approach is that, even if you remember to not give it access to the full codebase, your agent will still read all of the page's code at once and never miss a faint link, lose its place on a long page, or run out of patience. It will happily report that everything works fine.

DXTS splits the job so the model can't cheat:

- **Code decides what the persona can see.** A deterministic Director (TypeScript + Playwright) calculates where they look, which words are sharp enough to read, and which buttons they notice.
- **The model only picks the next action** from that limited view. It never sees the DOM, and it can only click things the persona actually noticed.
- **Code checks success** (a URL, an element, an API request, or app state). A persona claiming "done" when it failed is itself a bug.
- **The model runs in a clean room** — a separate call from an empty temp folder so it can't peek at your repo. A canary check catches leaks.

## What it looks like

Every run replays turn by turn and shows its math. Here is Turn 14 on one of the [planted test pages](#does-it-actually-catch-problems): Marguerite has low vision and reads at 200% zoom, trying to change her email.

![One turn of a persona run. Top: the account page, with the "Change email" link circled. Bottom: what the low-vision persona could read from that turn's fixations. Her name, address and join date are sharp; the link beside the address is a smear.](docs/img/hero.png)

<sub>Top: the actual page. Bottom: what she could read on this turn. Her old address is sharp; the tiny, low-contrast "Change email" link (11 px, 2.5:1) beside it is a smear. She tried Help, wrote to support, and gave up after 31 actions and 211 simulated seconds. When that link is 16 px at 4.5:1, she finishes in 6 actions.</sub>

```text
Turn 14 · 81.5 s · Patience 12/18
You can read: [1] "Marguerite Laurent"  [8] "m.laurent@example.test"  …
“My old email is shown here under Your details.
 Maybe clicking on it lets me change it.”
click [8]  →  nothing changed (dead click, −1 Patience)

noticing #change-email: 0 % chance
  65 to start
  −32.1  12.9° from the nearest fixation
  −30.2  contrast 2.5:1
  −10    salience, 0th percentile in view
  −10    the profile's eyesight
```

A playtest outputs ranked findings linked to source files, a handoff report, a `recheck` command to verify fixes, and a before/after page for your PR.

## Quick start

Requires Node 22+.

```bash
npm i -g @dxts/cli @dxts/cardshark @dxts/peeper @dxts/homunc
dxts setup /path/to/your-project     # installs MCP servers and skills for your coding agent
dxts doctor                          # checks for Playwright's Chromium and a model runner
```

Once set up, ask your coding agent directly (e.g., *"Run `peeper lint` on `localhost:5173` and fix the contrast issues"*), or run the CLI yourself:

```bash
peeper lint http://localhost:5173                                  # instant design lint, no model
homunc init . --base-url http://localhost:5173                     # drafts user archetypes and goals
homunc playtest homunculus --base-url http://localhost:5173        # runs personas, writes findings
```

Uses your Claude Code login by default. Codex, Gemini, and direct API keys work too — see [Model runners](#model-runners).

> **Only point browser runs at a local or staging build with test data.** Personas fill out and submit real forms.

## How the personas see

The Director simulates human limits using published vision and human-factors research:

| Part | What it does | Based on |
|---|---|---|
| **Where they look** | Picks a seeded sequence of eye fixations per glance | UEyes eye tracking (Jiang et al., CHI 2023): scores 0.62 NSS at 3 s on 27 held-out web pages vs. 0.26 for a center-bias baseline |
| **What they can read** | Words are only legible close to where they looked, based on font size, letter crowding, distance, and zoom | Anstis via Strasburger et al. 2011; Kurzawski et al. 2023; Legge |
| **What they notice** | Percentage chance to spot an element from distance, contrast, size, visual pop, and eyesight | Calibrated on the twin test pages below |
| **How long it takes** | Every glance, read, click, and keystroke adds simulated seconds | KLM, Fitts's law, Hick's law, reading speeds |
| **When they give up** | Time and friction drain Patience; at zero, they quit | Base Patience × how much the goal matters |

**Stock personas:** **typical**, **Marguerite** (low vision, 200% zoom), **Teo** (keyboard only), **Ren** (screen reader), a **snapshot agent** (an AI using accessibility trees), and **phone** profiles (touch + on-screen keyboard). A model drafts your app's user archetypes and goals; you prune them.

Details: [`docs/how-it-works.md`](docs/how-it-works.md).

## Does it actually catch problems?

DXTS is tested against pairs of pages on a fake photo-printing shop. Each **broken twin** has one planted usability bug; its **fixed twin** is identical except for that fix. If the simulation works, the broken twin should fail far more often.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/twins-dark.svg">
  <img alt="Dumbbell chart of the share of runs that reached the goal, broken twin then fixed twin. Faint link, Marguerite: 2 of 3, then 3 of 3; median time 97 s, then 46 s. Cancel link in the footer, Marguerite: 13 of 23, then 23 of 23; 192 s, then 55 s. Form clears on error, Marguerite: 0 of 18, then 12 of 18. Same, typical: 0 of 16, then 14 of 15. Coined label, typical: 1 of 3, then 2 of 3. Focus outline removed, Teo: 0 of 3, then 3 of 3; 42 s, then 20 s." src="docs/img/twins-light.svg">
</picture>

<sub>All runs used Claude Opus 5.5. False-alarm rate: 1 of 46 across fixed twins, baseline runs, and harmless changes.</sub>

**Known misses:** An unnamed icon button doesn't reliably trip up the screen-reader persona, and competing headings don't separate either. A competing link changes *where* people click rather than whether they finish (took 27 seeds per twin to prove, p = 0.0001). See [`docs/trust.md`](docs/trust.md) for the full calibration and limits.

## Usage

### Before building: `cardshark`

```bash
cardshark pitch app-brief.md --out pitch.yaml
cardshark sort cards.yaml --goals homunculus          # open, capped-open, and closed sorts per archetype
cardshark ia ia.yaml --goals homunculus --tree-test   # IA lint + bare-tree navigation test
cardshark lint cards.yaml --template panel.yaml       # check card sets fit one panel layout (no model)
cardshark flows flows.yaml                            # walk task flows step by step (no model)
cardshark paper a.yaml,b.yaml --tasks tasks.yaml --goals homunculus
cardshark decide decisions.yaml --run                 # test IA/flow patches side by side
```

### One screen or design system: `peeper`

```bash
# No model:
peeper lint http://localhost:5173                  # contrast, type scale, spacing, palette, primary action
peeper lint http://localhost:5173 --grid           # 2D alignment, rhythm, clipping, crowding
peeper components http://localhost:5173            # focus style, Tab order, menus, sliders, names, fit
peeper clutter http://localhost:5173               # clutter cost and visual priority order
peeper whatif http://localhost:5173 '[{"selector":".cta","css":{"font-size":"18px"}}]'
peeper system tokens.css --url http://localhost:5173
peeper words http://localhost:5173                 # copy, reading level, and dark-pattern lint

# One to three model calls:
peeper first-click http://localhost:5173 --task "Cancel my subscription"
peeper review http://localhost:5173 --intended "Calm photo print shop"
peeper review http://localhost:5173 --against http://localhost:5174
peeper impression http://localhost:5173
peeper layouts layouts.yaml
```

### Running app playtests: `homunc`

```bash
homunc init . --base-url http://localhost:5173        # drafts archetypes, goals, and playtest folder (3 calls)
homunc smoke homunculus --base-url http://localhost:5173
homunc goals homunculus --base-url http://localhost:5173 --goal <one> --seeds 1
homunc playtest homunculus --base-url http://localhost:5173 --abilities typical,teo \
  --before-each homunculus/reset.sh --code src        # smoke + batch -> findings.json + handoff.md
homunc export                                         # standalone HTML report
homunc recheck f-3                                    # verify a fix on the failing runs
homunc changes changes.yaml                           # before/after PR showcase page
```

Results go to `DXTS_RUNS` (default: `dxts/runs`). Native mobile goals can also run on the iOS simulator (XCUITest) or Android emulator (`adb`).

### Model runners

Defaults to your Claude Code login (`claude auth login`). Set `DXTS_RUNNER=codex` or `gemini` to use those CLIs. For direct APIs, set `DXTS_RUNNER` to `anthropic`, `openai`, `gemini-api`, `openrouter`, or `ollama`, with its key (`DXTS_ANTHROPIC_API_KEY`, `DXTS_OPENAI_API_KEY`, …) and a budget cap (`DXTS_API_BUDGET_USD`) in `.env.local`.

## What it isn't

- **Not user research.** It doesn't replace watching real people.
- **Not a population estimate.** "2 of 3 runs" is simulated runs, not a percentage of your users.
- **Not a conversion predictor.** It finds where people would struggle, and why.

Every finding is a synthetic test under stated limits, and every report says so.

## More

- [`docs/how-it-works.md`](docs/how-it-works.md) — the vision, motor, and patience models.
- [`docs/trust.md`](docs/trust.md) — what is calibrated, what is invented, and where it stops.
- [`docs/design-process.md`](docs/design-process.md) — stage-by-stage guide to designing an app with DXTS.
- [`docs/design-system-practice.md`](docs/design-system-practice.md) — modern design tokens and what `peeper system` checks.
- [`ROADMAP.md`](ROADMAP.md) — planned personas, checks, and open calibration work.
- [`SPEC.md`](SPEC.md) — the full specification.

Apache-2.0. Built by Drew Schorno.

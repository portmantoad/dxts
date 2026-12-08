# dxts

**Usability testing for apps that will never get user testing.**

Most software ships without anyone watching a real person use it: side projects, internal tools, early startups,
apps a coding agent built last week. dxts gives you the next best thing. Simulated people, each with a stated
eyesight, pair of hands, reading pace and amount of patience, try real goals on a running build of your app. They
miss what a real person with those limits would miss, and give up when that person would give up. Then dxts tells you
where it happened, why, and which line of code to look at.

dxts is three tools, one for each stage of a project. Each runs from the command line or as an MCP server, so your
coding agent can drive it.

![The three dxts mascots, left to right: cardshark, a sly blue shark holding a fanned hand of cards; peeper, a green walking eyeball glaring through a magnifying glass; and homunc, a grinning red goblin in goggles, wired to a backpack and hunched over a keyboard.](docs/img/Dxts_misfits.webp)

- **`cardshark`: before there's a UI.** Test your app's structure from plain text: card sorts per user archetype,
  navigation tree tests, task-flow walks and paper prototypes. No browser needed.
- **`peeper`: one screen or a design system.** Point it at a URL and get design lint (contrast, type scale, spacing,
  grid), component stress tests for keyboard and focus, clutter scores, first-click tests and grounded critique.
  Most checks need no model at all.
- **`homunc`: a running app.** Simulated personas play through real goals, turn by turn, within their limits. You
  get ranked findings tied to source locations, replays, and a `recheck` to confirm each fix.

A fourth command, `dxts`, sets the others up for Claude Code, Codex, Gemini or Cursor.

![One turn of a persona run. Top: the account page, with the "Change email" link circled. Bottom: what the low-vision persona could read from that turn's fixations. Her name, address and join date are sharp; the link beside the address is a smear.](docs/img/hero.png)

<sub>Turn 14 of a run on one of the planted test pages described below. Marguerite has low vision and reads at 200 %
zoom; her profile comes from published low-vision data. Her goal is to change her email. Top: the page. Bottom: what
she could actually read on this turn. Her old address is sharp; the 11 px, 2.5:1 "Change email" link beside it is a
smear. She tried Help, wrote to support, and gave up after 31 actions
and 211 simulated seconds. On an otherwise identical page where the link is 16 px at 4.5:1, she was done in 6.</sub>

## Why not just ask an AI to "use the app like a new user"?

Because the AI is a terrible stand-in for a person. It reads the whole page's code at once, so it never misses a faint
link, never loses its place on a long page, and never runs out of patience. It will happily report that everything
is fine.

dxts splits the job so the model can't cheat:

- **Code decides what each persona can perceive.** A deterministic Director (TypeScript on Playwright) works out
  where the persona looks, which words are legible from there, and which controls they notice and can operate.
- **A model only picks the next action**, from that description. It never sees the page's code, and it can only
  act on things the persona actually noticed.
- **Success is checked in code**: a URL, an element, a request the page sent, or the app's own state. A persona
  saying "done" when it isn't is itself a finding.

## What it looks like

Every run can be replayed turn by turn, and every replay shows its arithmetic. This is the turn in the image above:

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

A full playtest ends with ranked findings tied to source locations, a shareable handoff for whoever fixes them, a
`recheck` command that reruns just the failing cases after a fix, and a before-and-after page for the pull request.

## Quick start

Requires Node 22 or later.

```bash
npm i -g @dxts/cli @dxts/cardshark @dxts/peeper @dxts/homunc
dxts setup /path/to/your-project     # installs MCP servers and skills for your coding agent
dxts doctor                          # checks for Playwright's Chromium and a model runner
```

Then point it at a local build:

```bash
peeper lint http://localhost:5173                                  # instant design lint, no model needed
homunc init . --base-url http://localhost:5173                     # drafts user archetypes and goals for you to prune
homunc playtest homunculus --base-url http://localhost:5173        # runs the personas, writes findings
```

Personas run on your Claude Code login by default. Codex, Gemini and direct API keys work too; see
[Model runners](#model-runners).

> **Only point browser runs at a local or staging build with test data.** Personas fill in and submit real forms.

## How the personas see

The Director builds each persona's view from published research on human vision, movement and reading:

| Part | What it does | Based on |
|---|---|---|
| Where they look | Each glance is a seeded sequence of fixations from a saliency and attention model | UEyes eye tracking (Jiang et al., CHI 2023). On 27 held-out web pages it scores NSS 0.62 at 3 s, against 0.26 for a "people look at the middle" baseline |
| What they can read | Each word is legible only near a fixation, depending on acuity, crowding, viewing distance and zoom | Anstis via Strasburger et al. 2011; Kurzawski et al. 2023; Legge |
| What they notice | A percentage chance, from distance to the nearest fixation, contrast, size, salience and eyesight | Calibrated on the twin test pages (below) |
| How long it takes | Every glance, read, point and keystroke costs simulated seconds | KLM, Fitts's law, Hick's law, reading rates |
| When they give up | Time and friction drain Patience; at zero the persona quits | The profile's base Patience times how much the goal matters to them |

Stock personas: **typical**, **Marguerite** (low vision), **Teo** (keyboard only), **Ren** (screen reader), a
**snapshot agent** (an AI agent reading accessibility snapshots), and phone profiles with touch and an on-screen
keyboard. A model drafts the user archetypes and goals from your project; you prune them.

More detail: [`docs/how-it-works.md`](docs/how-it-works.md).

## Does it actually catch problems?

To find out, dxts is tested against pairs of pages on a made-up photo printing shop. The **broken twin** has one
planted usability problem. The **fixed twin** is identical except for that one property, and the test suite checks
that at 1280 × 800 and at 200 % zoom. Each problem is run with the persona it should trip up. If the tool works, the
broken twin should fail far more often than the fixed one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/twins-dark.svg">
  <img alt="Dumbbell chart of the share of runs that reached the goal, broken twin then fixed twin. Faint link, Marguerite: 2 of 3, then 3 of 3; median time 97 s, then 46 s. Cancel link in the footer, Marguerite: 13 of 23, then 23 of 23; 192 s, then 55 s. Form clears on error, Marguerite: 0 of 18, then 12 of 18. Same, typical: 0 of 16, then 14 of 15. Coined label, typical: 1 of 3, then 2 of 3. Focus outline removed, Teo: 0 of 3, then 3 of 3; 42 s, then 20 s." src="docs/img/twins-light.svg">
</picture>

<sub>Persona model Claude Opus 5.5 for every run. False alarms are counted too: 1 of 46 across fixed twins, baseline
twins and null mutants.</sub>

**Where it falls short is written down.** An icon button with no accessible name doesn't separate for the
screen-reader persona, and neither do competing headings. A competing link changes where people go but not how many
finish; showing that took 27 seeds per twin (p = 0.0001). [`docs/trust.md`](docs/trust.md) lists what each part is
calibrated against and where it stops.

## The tools in detail

| Tool | Use it when | What it checks | Needs |
|---|---|---|---|
| **`cardshark`** | There's no UI yet | Card sorts per user archetype, IA lint and tree tests, flow walks, timed paper tests, product decisions side by side | YAML and text only, no browser |
| **`peeper`** | You have one screen or a design system | Design lint (contrast, type scale, spacing, grid), component stress tests (Tab, focus, menus, sliders, names, narrow fit), clutter, what-if fixes, first-click tests, DTCG tokens, grounded critique | A URL or HTML file |
| **`homunc`** | The app runs | Multi-turn persona playtests on real goals, ranked findings with source locations, a shareable handoff, `recheck` after a fix, a before-and-after page for the PR | A local or staging build |
| **`dxts`** | Setting up | Writes MCP configs and skills for Claude Code, Codex, Gemini or Cursor; checks prerequisites | |

```mermaid
flowchart TB
  agent["Coding agent: Claude Code, Codex, Gemini, Cursor"] -- MCP --> director
  director["cardshark · peeper · homunc<br/>Director, deterministic"]
  director -- Playwright --> app["Your app, local or staging"]
  director <--> perceive["perceive: scanpaths, legibility, clock"]
  director -- "what the persona sees" --> runner["Runner in a clean room:<br/>claude, codex or gemini CLI, or an API with a budget cap"]
  runner -- "next action" --> director
  director --> out["findings.json · handoff · replays"]
```

## Usage

### Structure before building: `cardshark`

```bash
cardshark pitch app-brief.md --out pitch.yaml
cardshark sort cards.yaml --goals homunculus          # open, capped-open, and closed sorts per archetype
cardshark ia ia.yaml --goals homunculus --tree-test   # IA lint + bare-tree navigation test
cardshark lint cards.yaml --template panel.yaml       # check card sets fit one panel layout (no model)
cardshark flows flows.yaml                            # walk task flows step by step (no model)
cardshark paper a.yaml,b.yaml --tasks tasks.yaml --goals homunculus
cardshark decide decisions.yaml --run                 # test IA/flow patches side by side
```

### One screen or a design system: `peeper`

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

### Playtest real goals: `homunc`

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

Results go to `DXTS_RUNS`, else `dxts/runs` in the project.

### Model runners

Personas run on your Claude Code login by default (`claude auth login`). `DXTS_RUNNER=codex` or `gemini` uses those
CLIs on their own logins. For direct API calls, set `DXTS_RUNNER` to `anthropic`, `openai`, `gemini-api`, `openrouter`
or `ollama`, with that provider's key (`DXTS_ANTHROPIC_API_KEY`, `DXTS_OPENAI_API_KEY`, …) and a spending cap,
`DXTS_API_BUDGET_USD`, in `.env.local`.

## What it isn't

- **Not user research.** It does not replace watching real people.
- **Not a population estimate.** "2 of 3 runs" is a count of simulated runs, not a share of your users.
- **Not a predictor of conversion or satisfaction.** It finds where people would struggle, and why.

Every finding is a synthetic browser finding under stated limits, and every report says so.

## Engineering notes

- **Clean room.** Personas and reviewers run as separate CLI calls from an empty temporary folder, so they can't see
  your repository. A canary run checks for leaks; it caught host subagents reading the git status, which is why they
  are only a fallback.
- **Vendor-neutral runners.** Claude Code, Codex and Gemini CLIs on their own logins, or direct API calls to
  Anthropic, OpenAI, Gemini, OpenRouter or Ollama behind a metered ledger with a hard budget cap.
- **Reproducible.** Scanpaths and chances are seeded; results record the commit, persona model, effort and attention
  model, so only like is compared with like.
- **Native apps.** Goals can start on the iOS simulator through an XCUITest driver, or on the Android emulator through
  adb.
- **Workspace.** A pnpm monorepo of six TypeScript packages and a private calibration bench; 434 tests across unit,
  browser and calibration checks.

```text
packages/
  core/         @dxts/core       types, abilities, clock, patience, text/contrast/target math, runners
  perceive/     @dxts/perceive   Playwright session, foveation, scanpaths, saliency, scent, audit, first-click
  cardshark/    @dxts/cardshark  pre-UI structure CLI & library, no browser or ONNX dependencies
  peeper/       @dxts/peeper     single-screen & design-system CLI + MCP server
  homunculus/   @dxts/homunc     persona playtest CLI + MCP server
  dxts/         @dxts/cli        setup & doctor CLI
bench/          @dxts/bench      calibration checks, fixture runners, mutations, triage UI (private)
```

### From a checkout

```bash
pnpm install
pnpm dxts setup /path/to/your-project --tools cardshark,peeper --agent cursor
pnpm typecheck      # all six packages + bench/
pnpm test           # unit, browser, and calibration tests
pnpm bench report   # calibration header and grid from runs/
pnpm serve          # serves fixtures/ locally
```

## More

- [`docs/how-it-works.md`](docs/how-it-works.md): the visual, motor and cognitive models, short.
- [`docs/trust.md`](docs/trust.md): what each part is calibrated against and where it stops.
- [`docs/design-process.md`](docs/design-process.md): designing a new interface stage by stage with these tools.
- [`SPEC.md`](SPEC.md): the full specification.

Apache-2.0. Built by Drew Schorno.

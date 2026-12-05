# dxts

Usability testing for apps that will never get user testing. Simulated people with stated eyesight, hands, reading
pace and patience try real goals on a running build of your app. Code decides what each of them can see; a model only
decides what they do next.

![One turn of a persona run. Top: the account page, with the "Change email" link circled. Bottom: what the low-vision persona could read from that turn's fixations. Her name, address and join date are sharp; the link beside the address is a smear.](docs/img/hero.png)

<sub>Turn 14 of a run on a planted test page. Marguerite has low vision and reads at 200 % zoom; her profile comes from
published low-vision data. She can read her old address but not the 11 px, 2.5:1 link beside it. She tried Help,
wrote to support, and gave up after 31 actions and 211 simulated seconds. On the twin page, where the link is 16 px at
4.5:1, she was done in 6 actions.</sub>

## Why it's built this way

Asking a language model to "use the app like a new user" doesn't measure much. The model reads the whole DOM, so it
never misses a faint link, never loses its place in a long page and never runs out of patience. dxts splits the job:

- **A deterministic Director** (TypeScript on Playwright) decides what each persona can see, read and operate.
- **A model only chooses the next action** from that description. It never gets the DOM.
- **Success is checked in code**: a URL, an element, a request the page sent, or the app's own state.

The Director builds what the persona sees from published human performance data:

| Part | What it does | Fitted to |
|---|---|---|
| Scanpaths | Each glance is a seeded sequence of fixations from a saliency and attention model | UEyes eye tracking (Jiang et al., CHI 2023): NSS 0.62 at 3 s on 27 held-out web pages, against 0.26 for centre bias |
| Legibility | Each word is legible only near a fixation, by acuity and crowding against eccentricity, at the profile's viewing distance and zoom | Anstis via Strasburger et al. 2011; Kurzawski et al. 2023; Legge |
| Noticing | A chance in percentage points, from distance to the nearest fixation, contrast, size, salience and eyesight | Planted twin fixtures (below) |
| Time | Every glance, read, point and keystroke costs simulated seconds | KLM, Fitts's law, Hick's law, reading rates |
| Patience | Time and friction drain it; at zero the persona gives up | The profile's base Patience times the goal's necessity |

Every replay shows the arithmetic. This is the turn in the image above:

```text
Turn 14 · 81.5 s · Patience 12/18
You can read: [1] "Marguerite Laurent"  [8] "m.laurent@example.test"  [21] "March 2021" …
“My old email is shown here under Your details. Maybe clicking on it lets me change it.”
click [8]  →  nothing changed (dead click, −1 Patience)

noticing #change-email: 0 % chance
  65 to start, −32.1 at 12.9° from the nearest fixation, −30.2 contrast 2.5:1,
  −10 salience (0th percentile in view), −10 the profile's eyesight
```

## Does it catch what it should?

Each test fixture is a pair of pages on a made-up photo printing shop. The broken twin has one planted problem; the
fixed twin differs only in that property, and the test suite checks that at 1280 × 800 and at 200 % zoom. Each problem
is run with the persona it's built to stop.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/twins-dark.svg">
  <img alt="Dumbbell chart of the share of runs that reached the goal, broken twin then fixed twin. Faint link, Marguerite: 2 of 3, then 3 of 3; median time 97 s, then 46 s. Cancel link in the footer, Marguerite: 13 of 23, then 23 of 23; 192 s, then 55 s. Form clears on error, Marguerite: 0 of 18, then 12 of 18. Same, typical: 0 of 16, then 14 of 15. Coined label, typical: 1 of 3, then 2 of 3. Focus outline removed, Teo: 0 of 3, then 3 of 3; 42 s, then 20 s." src="docs/img/twins-light.svg">
</picture>

<sub>Persona model Claude Opus 5.5 for every run. The calibration report also counts false alarms: 1 of 46 across
fixed twins, baseline twins and null mutants.</sub>

Where it falls short is written down. An icon button with no name doesn't separate for the screen-reader persona,
and neither do competing headings. A competing link shows only in where people go, not in how many finish: it took 27 seeds a twin to show (p = 0.0001).
[`docs/trust.md`](docs/trust.md) lists what each part is calibrated against and where it stops.

## The tools

Three command-line tools for three stages of a project. Each also runs as an MCP server, so a coding agent can drive
it.

| Tool | Stage | Checks | Needs |
|---|---|---|---|
| **`cardshark`** | Before there's a UI | Card sorts per user archetype, IA lint and tree tests, flow walks, timed paper tests, product decisions side by side | YAML and text only, no browser |
| **`peeper`** | One screen or a design system | Design lint (contrast, type scale, spacing, grid), component stress tests (Tab, focus, menus, sliders, names, narrow fit), clutter, what-if fixes, first-click tests, DTCG tokens, grounded critique | A URL or HTML file |
| **`homunc`** | A running app | Multi-turn persona playtests on real goals, ranked findings with source locations, a shareable handoff, `recheck` after a fix, a before-and-after page for the PR | A local or staging build |
| **`dxts`** | Setup | Writes MCP configs and skills for Claude Code, Codex, Gemini or Cursor; checks prerequisites | |

Personas come from stock ability profiles: typical, Marguerite (low vision), Teo (keyboard only), Ren (a virtual
screen reader), a snapshot agent (an AI agent reading accessibility snapshots), and phone profiles with touch and an
on-screen keyboard. A model drafts user archetypes and goals from your project; you prune them.

```mermaid
flowchart LR
  agent["Coding agent<br/>(Claude Code, Codex, Gemini, Cursor)"] -- MCP --> tools["cardshark · peeper · homunc"]
  tools --> director["Director<br/>(deterministic)"]
  director -- Playwright --> app["Your app<br/>(local or staging)"]
  director --> perceive["perceive<br/>scanpaths · legibility · clock"]
  director -- "what the persona sees" --> runner["Runner, in a clean room<br/>claude · codex · gemini CLIs<br/>or API with a budget cap"]
  runner -- "next action" --> director
  director --> out["findings.json · handoff · replays"]
```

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

## Install

Node 22 or later. `dxts doctor` checks Playwright's Chromium and a model runner, and prints the command for what's
missing.

```bash
npm i -g @dxts/cli @dxts/cardshark @dxts/peeper @dxts/homunc
dxts setup /path/to/your-project     # the MCP servers and skills for your coding agent
dxts doctor
```

Personas run on your Claude Code login by default (`claude auth login`). `DXTS_RUNNER=codex` or `gemini` uses those
CLIs on their own logins. For direct API calls, set `DXTS_RUNNER` to `anthropic`, `openai`, `gemini-api`, `openrouter`
or `ollama`, with that provider's key (`DXTS_ANTHROPIC_API_KEY`, `DXTS_OPENAI_API_KEY`, …) and a cap,
`DXTS_API_BUDGET_USD`, in `.env.local`.

**Only point browser runs at a local or staging build with test data: personas fill in and submit forms.**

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

### From a checkout

```bash
pnpm install
pnpm dxts setup /path/to/your-project --tools cardshark,peeper --agent cursor
pnpm typecheck      # all six packages + bench/
pnpm test           # unit, browser, and calibration tests
pnpm bench report   # calibration header and grid from runs/
pnpm serve          # serves fixtures/ locally
```

## What it isn't

- Not user research. It does not replace watching real people.
- Not a population estimate. "2 of 3 runs" is a count of simulated runs, not a share of your users.
- Not a predictor of conversion or satisfaction. It finds where people would struggle, and why.

Every finding is a synthetic browser finding under stated limits, and every report says so.

## More

- [`docs/how-it-works.md`](docs/how-it-works.md): the visual, motor and cognitive models, short.
- [`docs/trust.md`](docs/trust.md): what each part is calibrated against and where it stops.
- [`docs/design-process.md`](docs/design-process.md): designing a new interface stage by stage with these tools.
- [`SPEC.md`](SPEC.md): the full specification.

Apache-2.0. Built by Drew Schorno.

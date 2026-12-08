# DXTS

<sub>Drew's eXperience Testing Suite</sub>

**Cheap usability testing for your vibecoded slop app**

The vibecoding revolution is upon us: everyone and their aunt is spinning up custom software in an explosion of creativity. The easy part is coming up with a great idea, the hard part is finding people to test out what you've built. Why not simulate them?

DXTS is a set of 3 ai-powered companions to help you test out your app at different stages. Each runs from the command line or as an MCP server, so your coding agent is always in the driver's seat. The `dxts` command sets them up for Claude Code, Codex, Gemini or Cursor.

![The three dxts mascots, left to right: cardshark, a sly blue shark holding a fanned hand of cards; peeper, a green walking eyeball glaring through a magnifying glass; and homunc, a grinning red homunculus in goggles, wired to a backpack and hunched over a keyboard.](docs/img/Dxts_misfits.webp)

- **`cardshark`: before there's a UI.** Test your app's structure from plain text and figure out how things should be organized: card sorts, navigation tree tests, task-flow walks and paper prototypes. No browser needed. Find exactly where a new feature belongs in the interface.
- **`peeper`: mockups or a design system.** Point him at a URL and get feedback on the design. Most checks don't need a model: design lint (contrast, type scale, spacing, grid), component stress tests for keyboard and focus, clutter scores, and first-click tests. But he can also give first impressions of the design direction, what's not working, etc.
- **`homunc`: a running app.** Fresh-context homunculi are given a harness that simulates human vision and inputs, and are asked to navigate your app to accomplish real-world goals. Find out exactly where they get confused, and where their limitations (blind and low-vision users, keyboard-only users, etc) cause problems.

## Why not just ask an AI to "use the app like a new user"?

The problem with the naive approach is that, even if you remember to not give it access to the full codebase, your agent will still read all of the page's code at once and never miss a faint link, lose its place on a long page, or run out of patience. It will happily report that everything works fine.

DXTS splits the job up so the model can't cheat:

- **Code decides what each persona can perceive.** A deterministic Director (TypeScript on Playwright) works out
  where the persona looks, which words are legible from there, and which controls they notice and can operate.
- **A model only picks the next action**, from that description. It never sees the page's code, and it can only
  act on things the persona actually noticed.
- **Success is checked in code**: a URL, an element, a request the page sent, or the app's own state. A persona
  saying "done" when it isn't is itself a finding.
- **The model works in a clean room.** Each persona runs as a separate call from an empty temporary folder, so it
  can't peek at your repository. A canary run checks for leaks.

## What it looks like

Every run can be replayed turn by turn, and every replay shows its arithmetic. 

Turn 14 of a run on one of the [planted test pages](#does-it-actually-catch-problems). Marguerite has low vision and reads at 200%
zoom; her profile comes from published low-vision data. Her goal is to change her email.

![One turn of a persona run. Top: the account page, with the "Change email" link circled. Bottom: what the low-vision persona could read from that turn's fixations. Her name, address and join date are sharp; the link beside the address is a smear.](docs/img/hero.png)

Top: the page. Bottom: what
she could actually read on this turn. Her old address is sharp; the 11 px, 2.5:1 "Change email" link beside it is a
smear. She tried Help, wrote to support, and gave up after 31 actions
and 211 simulated seconds. On an otherwise identical page where the link is 16 px at 4.5:1, she was done in 6.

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

A full playtest ends with ranked findings tied to source locations, a shareable handoff for whoever fixes them, a `recheck` command that reruns just the failing cases after a fix, and a before-and-after page for the pull request.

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

To keep it honest, DXTS is tested against pairs of pages on a made-up photo printing shop. The **broken twin** has
one planted usability problem; the **fixed twin** is identical except for that one thing. Each pair is run with the
persona the problem should trip up. If the simulation is worth anything, the broken twin should fail a lot more
often than the fixed one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/twins-dark.svg">
  <img alt="Dumbbell chart of the share of runs that reached the goal, broken twin then fixed twin. Faint link, Marguerite: 2 of 3, then 3 of 3; median time 97 s, then 46 s. Cancel link in the footer, Marguerite: 13 of 23, then 23 of 23; 192 s, then 55 s. Form clears on error, Marguerite: 0 of 18, then 12 of 18. Same, typical: 0 of 16, then 14 of 15. Coined label, typical: 1 of 3, then 2 of 3. Focus outline removed, Teo: 0 of 3, then 3 of 3; 42 s, then 20 s." src="docs/img/twins-light.svg">
</picture>

<sub>Persona model Claude Opus 5.5 for every run. False alarms are counted too: 1 of 46 across fixed twins, baseline
twins and null mutants.</sub>

It doesn't catch everything, and the misses are written down. An icon button with no accessible name doesn't trip up
the screen-reader persona, and neither do competing headings. A competing link changes where people go but not how
many finish; showing that took 27 seeds per twin (p = 0.0001). [`docs/trust.md`](docs/trust.md) has the full list of
what each part is calibrated against and where it stops.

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

Results go to `DXTS_RUNS`, else `dxts/runs` in the project. Goals can also start on the iOS simulator (through an
XCUITest driver) or the Android emulator (through adb).

### Model runners

Personas run on your Claude Code login by default (`claude auth login`). `DXTS_RUNNER=codex` or `gemini` uses those
CLIs on their own logins. For direct API calls, set `DXTS_RUNNER` to `anthropic`, `openai`, `gemini-api`, `openrouter`
or `ollama`, with that provider's key (`DXTS_ANTHROPIC_API_KEY`, `DXTS_OPENAI_API_KEY`, …) and a spending cap,
`DXTS_API_BUDGET_USD`, in `.env.local`.

## What it isn't

- **Not user research.** It doesn't replace watching real people use your app.
- **Not a population estimate.** "2 of 3 runs" is a count of simulated runs, not a share of your users.
- **Not a predictor of conversion or satisfaction.** It finds where people would struggle, and why.

Every finding is a synthetic browser finding under stated limits, and every report says so.

## More

- [`docs/how-it-works.md`](docs/how-it-works.md): the visual, motor and cognitive models, short.
- [`docs/trust.md`](docs/trust.md): what each part is calibrated against and where it stops.
- [`docs/design-process.md`](docs/design-process.md): designing a new interface stage by stage with these tools.
- [`SPEC.md`](SPEC.md): the full specification.

Apache-2.0. Built by Drew Schorno.
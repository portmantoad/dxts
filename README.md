# dxts

Drew's eXperience Testing Suite: three focused tools for projects that will never get real user testing, sharing one visual/cognitive model and one runner stack.

- **`cardshark`** — pre-UI structure & IA (no browser): `pitch`, `importance`, `sort`, `lint`, `ia`, `flows`, `paper`, `decide`.
- **`peeper`** — single-screen & design-system checks: `lint`, `components`, `clutter`, `whatif`, `first-click`, `layouts`, `review`, `impression`, `words`, `system`, `mcp`.
- **`homunc` (`homunculus`)** — multi-turn persona playtests & fixes: `init`, `smoke`, `goals`, `playtest`, `coverage`, `runs`, `findings`, `handoff`, `export`, `improvements`, `recheck`, `changes`, `mcp`.
- **`dxts`** — one-command setup and prerequisite check: `dxts setup`, `dxts doctor`.

Only point browser runs at a local or staging build with test data: personas fill in and submit forms.

## Workspace layout

```text
packages/
  core/         @dxts/core       types, abilities, clock, patience, text/contrast/target math, runners
  perceive/     @dxts/perceive   Playwright session, foveation, scanpaths, saliency, scent, audit, first-click
  cardshark/    @dxts/cardshark  pre-UI structure CLI (cardshark) & library — zero browser/ONNX dependencies
  peeper/       @dxts/peeper     single-screen & design-system CLI (peeper) + 10-tool MCP server
  homunculus/   @dxts/homunc     multi-turn persona playtest CLI (homunc) + 16-tool pilot MCP server
  dxts/         @dxts/cli        umbrella setup & doctor CLI (dxts)
bench/          @dxts/bench      calibration checks, fixture runners, mutation harnesses, triage UI (private)
```

## Install

Node 22 or later. `dxts doctor` checks Playwright's Chromium and a model runner, and prints the command for what's missing.

```bash
npm i -g @dxts/cli @dxts/cardshark @dxts/peeper @dxts/homunc
dxts setup /path/to/your-project     # the MCP servers and skills for your coding agent
dxts doctor
```

## Set up a project from a checkout

```bash
pnpm dxts setup /path/to/your-project
# Or filter tools / target another coding agent (claude | codex | gemini | cursor):
pnpm dxts setup /path/to/your-project --tools cardshark,peeper --agent cursor
pnpm dxts doctor
```

Personas and reviewers run in a clean room: separate `claude -p` calls from an empty temp folder on your Claude Code login (`claude auth login`). `DXTS_RUNNER=codex` or `gemini` uses those CLIs the same way, on their own logins. For direct API calls instead, set `DXTS_RUNNER` to `anthropic`, `openai`, `gemini-api`, `openrouter` or `ollama`, with that provider's key (`DXTS_ANTHROPIC_API_KEY`, `DXTS_OPENAI_API_KEY`, …) and a cap, `DXTS_API_BUDGET_USD`, in `.env.local`.

## 1. Check structure before building (`cardshark`)

Works from YAML and text files with no running app and no browser.

```bash
cardshark pitch app-brief.md --out pitch.yaml
cardshark sort cards.yaml --goals homunculus          # open, capped-open, and closed sorts per archetype
cardshark ia ia.yaml --goals homunculus --tree-test   # IA lint + bare-tree navigation test
cardshark lint cards.yaml --template panel.yaml       # check card sets fit one panel layout (no model)
cardshark flows flows.yaml                            # walk task flows step by step (no model)
cardshark paper a.yaml,b.yaml --tasks tasks.yaml --goals homunculus
cardshark decide decisions.yaml --run                 # test IA/flow patches side by side
```

## 2. Check a screen or design system (`peeper`)

Fast visual, layout, token, and component checks on a URL or HTML file.

```bash
# Deterministic (0 model calls):
peeper lint http://localhost:5173                  # contrast, type scale, spacing, palette, primary action
peeper lint http://localhost:5173 --grid           # 2D alignment, rhythm, clipping, crowding
peeper components http://localhost:5173            # focus style, Tab order, menus, sliders, names, fit
peeper clutter http://localhost:5173               # clutter tax and visual priority order
peeper whatif http://localhost:5173 '[{"selector":".cta","css":{"font-size":"18px"}}]'
peeper system tokens.css --url http://localhost:5173
peeper words http://localhost:5173                 # copy, reading level, and dark-pattern lint

# Model-backed (1–3 calls):
peeper first-click http://localhost:5173 --task "Cancel my subscription"
peeper review http://localhost:5173 --intended " Calm photo print shop"
peeper review http://localhost:5173 --against http://localhost:5174
peeper impression http://localhost:5173
peeper layouts layouts.yaml
```

## 3. Playtest real goals (`homunc`)

Simulated people, each with a stated situation and ability profile (`typical`, `teo`, `marguerite`, `ren`, `snapshot-agent`), try real goals on a running build. What they see and operate is decided in code; success is checked in code.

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

Results go to `DXTS_RUNS` (or `HOMUNCULUS_RUNS`), else `dxts/runs` in the project (falling back to `homunculus/runs` in existing projects).

## Development & calibration

```bash
pnpm typecheck      # typechecks all 6 packages + bench/
pnpm test           # runs unit, browser, and calibration tests
pnpm bench report   # calibration header and grid from runs/
pnpm bench calibrate axe | bouma | mutations
pnpm serve          # serves fixtures/ locally
```

## More

- `docs/design-process.md`: designing a new interface stage by stage.
- `SPEC.md`: how the visual, motor, and cognitive models work.
- `docs/how-it-works.md`: the short version; `docs/trust.md`: what each part is calibrated against and where it stops.
- Findings are synthetic browser findings under stated limits, not user statements.

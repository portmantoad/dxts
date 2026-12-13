# The design process

A stage-by-stage guide to designing or redesigning an app with DXTS, distilled from building a new client portal and redesigning a photo-processing tool.

Throughout this guide, **the owner** is you (making taste, product, and priority calls); your coding agent and DXTS do the legwork.

## Where to start

- **New product:** start at **Stage 1** from a brief.
- **Redesign:** start at **Stage 0** on the existing app to set a baseline to beat.
- **New feature in an existing app:** jump straight to [The feature pass](#the-feature-pass-adding-to-a-running-app).

## Stage map

| Stage | Goal | Main tools |
|---|---|---|
| **0. Baseline** *(redesign)* | Measure the old app and mark what's settled | `homunc init`, `homunc goals`, `peeper lint/words/clutter` |
| **1. Goals & Object model** | Nail down real user jobs, archetypes, checks, and objects | `cardshark pitch/importance`, smoke scripts |
| **2. Information architecture** | Group features and test navigation before drawing screens | `cardshark sort`, `cardshark ia --tree-test` |
| **3. Flows, patterns & words** | Walk task flows, pick standard UI patterns, audit labels | `cardshark flows/paper/decide`, `peeper words` |
| **3d–3f. Wireframes → Click-through** | Structure without style, build reusable components, wire state | `peeper components/first-click/clutter` |
| **4. Visual exploration** | Try 3 distinct looks as skins on the component library | Design canvas, `peeper lint --grid` |
| **5. Mockups, impressions & tokens** | Test full screens, 5-second reactions, formalize tokens | `homunc goals`, `peeper impression/system` |
| **6–7. Build & Live** | Ship the real UI on frozen builds, recheck, swap in real APIs | `homunc playtest/handoff/recheck` |

---

## Ground rules

- **You decide; tools guard.** Taste, policy, trust, and money are your call. Tools catch measurable issues (contrast, grid, findability). End every stage with a short decisions list (choice, alternatives, recommendation) to confirm or overturn.
- **Freeze the answer key before running.** Set IA right answers and goal success checks *before* a run. Changing an answer afterward is a design change.
- **Cheapest checks first.** Run model-free lints, grid, legibility, and step counts before burning AI calls on persona runs.
- **Smoke-test before batches.** Run 1 goal at 1 seed and read it in full (10 calls) before launching a 500-call batch. Only rerun goals touched by your changes (`homunc goals --failed-from <results>`).
- **1 seed is a sketch; 3 seeds are a verdict.** Read single runs to see *why*; run 3 seeds before declaring a build better or worse.
- **Serve a frozen build during batches.** Never edit or restart the server mid-run. Compare only runs with the same `made` metadata (commit, model, effort, attention weights).
- **Check whether a miss is the app, the test, or the harness.** Half of early misses come from bad test data or strict checks. Reproduce the persona's exact steps and read *why* they failed, not just the score.
- **Weigh real-world cost, not flag count.** Blocked tasks, lost form input, long waits, and access barriers come first. If the snapshot agent passes while human personas fail, the structure works — fix visibility and feedback.
- **Local/staging builds with test data only.** Give archetypes fake personal/card details in `profile` so they don't make them up. Keep every round archived.

## Choosing personas

Every extra ability profile multiplies run cost, so pick **2 or 3**:

- **`typical`** — always (the baseline).
- **`teo` (keyboard only)** — tools used for long stretches and form-heavy apps. Compare Teo against Teo on the old build, not against `typical`.
- **`marguerite` (low vision, 200% zoom)** — public services, payments, sign-ups, portals.
- **`ren` (screen reader)** — where screen-reader users are expected or accessibility is a requirement.
- **`snapshot-agent`** — where AI agents will operate the app via the accessibility tree.

For visual/image apps, set `seesPictures` on goals that require judging an image (otherwise text-only personas just see `"image (large, middle)"`).

---

## Stage 0: Baseline *(redesign only)*

1. Run `homunc init <dir> --base-url …` to draft archetypes and goals; prune and confirm them.
2. Set `setup.paths` / `setup.block` and write a `--before-each` reset script.
3. Run a 1-seed baseline (`homunc goals`), plus `peeper words`, `peeper clutter`, and `peeper lint`.
4. Split existing UI work into **starting points** (free to change) and **settled** (keep unless the baseline proves a bug).

**Gate:** You confirm the goals and the starting-point/settled list.

## Stage 1: Goals & Object model

### 1a. Goals
1. **Your real jobs first.** Write down what users are making, from what, and to what standard *before* any AI reads the code. (Code shows what exists; you know what it's for. Use `cardshark pitch` if there's no code yet.)
2. **Principles & narrative personas.** Write 4–5 situational stories (a deadline, 400 photos) to brainstorm goals — keep demographic details out of the run archetypes.
3. **Outside evidence & your own use.** Check help docs/forums for real user words, and log any friction you hit using your own app.
4. **Coverage map & triangulation.** Cross-check features against goals (flag missing features `unsupported`). Goals backed by 2+ sources are likely real; you rate frequency/importance (`cardshark importance` drafts them).
5. **Distill behavioral archetypes.** Keep only what they know, familiar/unfamiliar words, and software habits (`software: [image editor]`). No demographics.
6. **Write code-level success checks & a smoke script.** Check real app state or saved files (not just one panel). Verify every smoke path passes, nothing starts already-passing, and near-misses fail.

### 1b. Object model
Goals test individual paths, not completeness (e.g., mockups often forget how to delete or rename things). List:
1. Every core **object** (project, picture, preset, export) and its attributes.
2. Every **action** on it (create, view, edit, rename, copy, share, delete, undo). Anything creatable needs delete; anything saved needs rename.
3. **Where each action lives** so mouse, keyboard, and agents can all reach it (on the object, context menu, panel/menu bar, shortcut/command palette).

**Gate:** You confirm goals, ratings, archetypes, and the object map.

## Stage 2: Information architecture

1. **Open card sort (`cardshark sort`).** Put Stage 1b's objects and actions on cards. Run 3 seeds per archetype — free first, then group-capped (uncapped AI models over-split like rigid experts; capping matches human grouping much closer). Use capped groups for top-level nav, free groups for sub-levels. Review what sorters called **missing** or **unneeded**.
2. **Draft the tree & lint (`cardshark ia`).** Write the nested navigation tree with each goal's right answer frozen inside. Lint for collisions, depth, and jargon.
3. **Tree test (`cardshark ia --tree-test`) + closed sort.** Run personas on the bare tree (1 seed) to see which level fails, and use closed sorts to spot misgrouped/ambiguous cards.
4. **Fix where people look** (often a new hub page, not just a renamed label), and rerun affected goals.

**Gate:** Every goal is findable, or misses are logged as explicit decisions.

## Stage 3: Flows, patterns, words & structure

### 3a. Flows (`cardshark flows`)
Write one flow per goal (screens, copy, empty/loading/error states, persistent background jobs) with its own scenario. Lint for dead links, then run `--walk` to catch detours. Compare competing flows side by side using `cardshark decide --run` when you're unsure about a findability choice.

### 3b. Patterns
For each screen type, name the standard pattern users expect from familiar tools (e.g., tabs across a portal, tool rail + properties in an editor). Use the standard pattern unless you have a deliberate reason to depart — custom metaphors that leak into interactions are where users get lost.

### 3c. Words (`peeper words`, `cardshark paper`)
Audit labels against user words, one-word-per-concept, and plain-English lists. Keep labels short. After persona runs, `peeper words <results.json>` separates **wording bugs** (word not on page) from **seeing bugs** (word on page, unread). For standalone settings/buttons, run a flat-list `cardshark paper` name test with tasks that don't repeat label words.

### 3d. Wireframes (structure without style)
Low-fidelity greys only. Nail down:
1. Screen regions and reading order.
2. Empty, loading, error, long-text, and slow-job states.
3. **Narrow & zoomed layouts** (1280 × 800, 640 × 400 for 200% zoom, smallest real window) *now*, not last — shorten labels before hiding controls.
4. **Dense screens (>10 controls):** Lay them out from card sorts, not hand-placement, using a **two-tier model** when an app has many sibling panels (e.g. effects, tools, resource editors):
   - **Tier 1 — Shared vocabulary:** Lock canonical section rules for controls that recur across panels (e.g. Scale, Condition, Surface/Paper, Registration) and verify with `cardshark lint --template`. Independent per-panel closed sorts will noisily flip shared controls between buckets and break muscle memory.
   - **Tier 2 — Per-panel sorts:** Use card sorts for panel-specific controls, key-control salience (up to 8 visible controls per panel; ensure the primary process section isn't collapsed whole while secondary sections stay open), and within-section ordering. Pin anchored/canonical cards *before* placing open-sort clusters so an anchor (like Paper) doesn't drag unrelated neighbours (like Pressure or Grain) into its section. Keep strong non-anchored pairs (≥80% agreement) together, fold as little as possible (personas rarely open folded rows), and paper-test against the previous layout.
5. Output a **component inventory** listing every control and its states.

Run `peeper first-click` and `peeper clutter` on wireframes.

### 3e. Component library (`peeper components`)
Build every component once on a headless base (e.g., Radix, React Aria) styled by tokens, with all states, WAI-ARIA keyboard behavior, screen-reader names, narrow fit, and a single **component sheet** page showing every state. Run `peeper components <url> --sizes 640x400`:
- Contrast at 200% zoom and grid alignment.
- Visible 2 px, 3:1 focus ring on every focusable element.
- No Tab traps; Escape/Tab closes menus; slider arrows move ≥1% of range.
- Nothing clips at narrow widths.

Fixing these once in the library prevents chasing them screen by screen later.

### 3f. Working click-through
Assemble real screens using *only* the component library on real state (neutral skin). Don't write one-off screen overrides — add missing needs back to the library so this code grows cleanly into the real build.

**Gate:** Smoke paths pass on the click-through, component sheet passes, and you've walked the structure.

## Stage 4: Visual exploration

Work on a design canvas side by side. Each concept is a skin (tokens + component styles) on the library:
1. **Start wide:** 3 distinct concepts (different density, layout, metaphor — not just color swaps).
2. **Iterate fast** on the 2 busiest screens; 1 variant per critique idea.
3. **Pick typefaces before converging** (changing fonts shifts every baseline nudge).
4. **Converge by measurement:** grid lint, token lint, narrow/phone width every round. Check font licenses early.

**Gate:** You pick one visual direction and provisional token set.

## Stage 5: Mockups, first impressions & formal system

- **5a. Mockups:** Draw every screen and state, check grid/fit, and run `homunc goals` (starting with `typical`) on the click-through to catch findability bugs before formalizing the system.
- **5b. First impressions (`peeper impression`):** 3 zero-context reviewers do a 5-second test on key screens (what is it, who is it for, trust). Act on anything raised by 2 of 3.
- **5c. Formal system (`peeper system`):** Write formal DTCG tokens, `DESIGN.md`, and checks ([`docs/design-system-practice.md`](design-system-practice.md)). Verify tokenizing moved zero pixels with a screenshot diff.

## Stage 6–7: Build & Live

1. Grow the click-through into the real build behind fake seams (seeded data, mock payments/email).
2. Keep a portable `playtest/` folder in the repo (goals, reset, smoke script).
3. Run 1-seed `homunc playtest` on a frozen build (`vite build` + `vite preview`), fix top findings from `homunc handoff` / `peeper words`, and `homunc recheck` each fix.
4. Optionally compare against a 1-prompt control or a well-known reference app using the same personas and model.
5. Run **3 seeds** before calling the build done, then swap in real services (Stage 7) and keep the goals as regressions.

---

## The feature pass: adding to a running app

For a single new feature or workflow:
1. Confirm the new goals and sketch the flow for approval.
2. Pull cards from the live app schema/routes so nothing is stale.
3. Run an **open sort** on the feature's own controls (find groups, missing, unneeded).
4. Run a **closed sort** into the app's existing sections/menus to see where users expect it (plus tree test / flow walk for workflows).
5. Run the **name test** (`cardshark paper`) on new/renamed labels.
6. Regenerate layout (applying canonical cross-panel rules and manual overrides last), run `cardshark lint --template` if the app has sibling panels, and rerun touched goals. If a closed sort strongly disagrees with a canonical rule, treat it as a signal to check the control's name before moving it.

*(~27 model calls for the sort, ~2 per task for the name test. Use `peeper layouts` to rank movable screen blocks by first click.)*

## Typical call costs (Opus 5.5, low effort)

| Step | Model calls |
|---|---|
| Lints, words, clutter, grid, legibility | 0 |
| First impressions (1 screen × 3) | 3 |
| Name test | ~2 per task × archetype |
| Card sort (3 archetypes × 3 seeds, open + closed) | 27 |
| Single persona goal run | 10–40 (1 per action) |
| Tree test (all goals, 1 seed) | ~110 |
| Flows walkthrough (all goals) | ~360 |
| Full goals batch (24 goals × 2 personas) | 500–1,000 |

*(Two batches can run concurrently on an 8 GB laptop at ~0.5 GB each.)*

## What this process can't see yet

- **Power-user learning:** Personas are always first-time users, which undervalues dense layouts that pay off for regulars.
- **Human disagreement:** One AI model agrees with itself more than a room of humans (3 AI sorts correlate `r = 0.89` with 6 more). Treat "80% agree" as model consensus.
- **CSS-only contrast:** Blend modes and background images behind text aren't measured yet.
- **Real users:** All of this is synthetic. Real user feedback always wins.

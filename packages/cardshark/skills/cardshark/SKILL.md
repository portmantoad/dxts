---
name: cardshark
description: Check or design an app's structure before or without running it - map its objects and missing CRUD actions, card-sort controls or CLI/MCP commands across user archetypes, lint and tree-test navigation (IA), walk screen flows, run timed text-panel paper tests, or test product structure decisions side by side. Use when asked to card-sort, audit IA or menu structure, map objects, find missing features, assess a repository without installing it, or design navigation before building UI.
---

# Using cardshark

`cardshark` checks and designs structure from plain YAML and Markdown files, with no browser and no running app.

## 1. The object map (written from code, markup, CLI help, and docs)
List every object the app is made of, its attributes, every action on it (make, see, change, rename, reorder, copy, share, delete, undo), and where each action lives (on the object, menu/panel, settings, dedicated page, terminal only, agent only).
Flag holes: make with no delete, saved item with no rename, object with no home, action split across places, action only a terminal or agent can do.

## 2. Archetypes
Either draft from a pitch (`cardshark pitch pitch.md --out dxts`), reuse `dxts/archetypes/*.yaml` (or `homunculus/archetypes/`), or embed `archetypes:` inline in `cards.yaml`. Each needs `id`, `context`, and `knowledge: { familiar: [...], unfamiliar: [...] }` (no age, gender, or demographics).

## 3. Card sort (`cardshark sort cards.yaml [--goals dxts]`)
Runs open, capped-open (broad groups matching human grain), and closed sorts (9 calls per archetype and set at 3 seeds; cached in `*-sorts.json`).
Read `*-report.md` for:
- consensus groups and broad groups above them;
- agreement vs chance;
- misgrouped, buried, and ambiguous cards;
- **missing** wishes (in >= 1/3 of open sorts — check the code first) and **unneeded** cards.

For apps with multiple sibling panels (e.g. effects, tools, inspectors), use a **two-tier layout**: lock a canonical global mapping for controls shared across panels (so independent per-panel sorts don't scatter shared concepts across different sections), and pin anchored cards before placing open-sort clusters so an anchor doesn't drag unrelated neighbours into its section. Use per-panel sorts for panel-specific controls, key-control salience, and within-section order; treat strong disagreements with a canonical rule as a naming signal, and check consistency across panels with `cardshark lint --template`.

## 4. Navigation tree, flows, paper prototypes, and decisions
- `cardshark ia ia.yaml [--goals dxts] [--tree-test]`: lint depth, breadth, collisions, and vocabulary; `--tree-test` tests findability in the bare tree.
- `cardshark lint panels.yaml --template template.yaml`: verify multiple panels follow one section template (no model).
- `cardshark flows flows.yaml [--goals dxts] [--walk]`: lint screen flows and walk them in text.
- `cardshark paper a.yaml,b.yaml --tasks tasks.yaml [--goals dxts]`: timed text-panel prototype comparison on the KLM clock.
- `cardshark decide decisions.yaml [--run]`: test IA/flow patches side by side.
- `cardshark importance features.yaml [--goals dxts]`: rate feature importance and frequency per archetype.

Say plainly that sorts and walkthroughs are synthetic model runs by drafted archetypes, not real people.

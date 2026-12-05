---
name: peeper
description: Check a rendered screen, component sheet, or design token file - visual design lint (contrast, type scale, palette, spacing, entry point, primary button, focus, grid), mechanical component stress tests (Tab, menus, sliders, names, narrow viewports), visual clutter and what-if noticeability fixes, first-click tests, block layout ranking, plain-word label lint, DTCG design tokens, and grounded visual critiques. Use when building, polishing, reviewing, or linting UI screens, CSS, or components.
---

# Using peeper

Run model-free checks first: they finish in seconds and return exact numeric targets.

## Model-free checks
- `peeper lint <url> [--grid 24x12x24]` (or MCP `lint`): WCAG AA contrast with nearest passing shade/token, font-size sprawl, off-palette colours, off-scale spacing, single entry point, primary button, `:focus-visible` on every Tab stop, and optional baseline/column grid alignment.
- `peeper components <url> [--sizes 640x400,900x600]` (or MCP `components`): focus ring >= 2 px at 3:1, Tab reachability, menus releasing on Tab and returning focus on Escape, slider arrow steps, accessible names, narrow-screen overflow.
- `peeper clutter <url> --key <sel,…> [--ability marguerite]`: share of attention stolen from key controls and priority order.
- `peeper whatif <url> --key <sel>` (or MCP `whatif`): simulated gain from larger text, 4.5:1 contrast, filled button, or higher placement.
- `peeper words <url> [--goals dxts]`: plain-word label lint and unfamiliar jargon check.
- `peeper system <file.tokens.json | dir> [--css app.css] [--prose prose.md]`: compile `tokens.css` and `DESIGN.md`, lint token contrast/scales/median look, and flag raw hex/`px` values in CSS.

## Model-backed screen feedback (clean room)
- `peeper first-click <url> --goal "…" [--key sel]` (or MCP `start_first_click` + `run_first_click`): one glance and one choice toward a goal (never use interface labels in the goal).
- `peeper layouts <layouts.yaml> [--confirm 2]`: rank movable block arrangements by first-click probability.
- `peeper review <url> [--against <other-url>]` (or MCP `start_review` / `start_comparison` + `run_review`): designer critique grounded in measured facts, or order-swapped A/B screen comparison.
- `peeper impression <url>`: 5-second gut reaction, trust score, and reaction cards.

Measurements and critiques are synthetic under stated limits, not real user sessions.

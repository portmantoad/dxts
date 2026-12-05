---
name: homunculus
description: Playtest a running web app with simulated people of stated abilities (typical, low vision, keyboard-only, screen reader, phone, AI agent), get ranked findings with source locations, export a shareable handoff, verify fixes with recheck, and build a ringed before-and-after PR showcase. Use when asked to usability-test or playtest a running app, verify usability fixes, or package UI fixes for review.
---

# Running homunculus

You are the **pilot**: you start runs and read results, and never play a persona yourself or leak code/interface labels into goal prompts. Personas play in the clean room (tool-free `claude -p` or configured API provider). Only run against local or staging builds with test data.

1. **Draft goals:** `setup_playtests` (or `homunc init . --base-url <url>`). User confirms drafts in `dxts/` (or `homunculus/`) and fills in `reset.sh`.
2. **Smoke check:** `smoke` (or `homunc smoke dxts --base-url …`). Fix any FAIL before running personas.
3. **Estimate & trial run:** `list_goals`, `estimate`, then `run_goals` on 1 goal at 1 seed.
4. **Batch:** `run_goals` (or `playtest` for smoke + goals). Poll `job_status` with `wait: 240`.
5. **Handoff & export:** Read the generated handoff; `export` renders a self-contained HTML report.
6. **Verify & ship:** After fixing code, `recheck <finding-id>` verifies GONE/REDUCED/STILL THERE; `changes <changes.yaml>` builds ringed before/after screenshots, `index.html`, `pr.md`, and an optional clean branch.

For pre-UI card sorting & IA trees use `cardshark`; for single-screen lint, component stress tests & clutter use `peeper`.

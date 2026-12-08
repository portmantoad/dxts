# Design systems: current practice

Background reference for `peeper system`, summarizing current design-token standards and practitioner conventions.

## What is standard now

- **W3C DTCG tokens (`2025.10`):** The Design Tokens Community Group's first stable format (Oct 2025), supported by Figma, Sketch, Style Dictionary, Tokens Studio, and Terrazzo.
  - Tokens use `$value` and `$type` (inherited from groups), plus optional `$description`, `$deprecated`, and `$extensions`.
  - Values are structured objects: dimensions (`{ "value": 16, "unit": "px" }`), colors (`{ "colorSpace": "oklch", "components": [...], "hex": "#..." }`), and composites (typography, border, shadow, transition, gradient).
  - Supports references (`"{group.token}"`, `$ref`), group inheritance (`$extends`), and `$root`.
- **Resolver files for themes:** The `2025.10` resolver module picks contexts (e.g. `{ "theme": "dark" }`) across token sets in order, so you don't duplicate token files per theme or brand.
- **Three token tiers:**
  1. **Primitives** (raw values: `color.yellow`)
  2. **Semantic** (intent: `surface.act`) — what components should actually use
  3. **Component** (overrides: `button.primary.offset`) — only when a component differs from semantic defaults.
  *(Avoid skipping the semantic tier or creating component tokens too early.)*
- **Type & spacing scales:** Named modular steps (often fluid via `clamp()`) with explicit line heights, on a 4 px or 8 px spacing grid with no off-scale magic numbers.
- **OKLCH color & WCAG 2.2 AA contrast:** Build ramps in OKLCH (step lightness, trim chroma at extremes). Check contrast on the actual text/surface pairs you use — WCAG 2.2 AA remains the legal standard (APCA is still draft).
- **Agent-readable docs (`DESIGN.md`):** Google Labs' `DESIGN.md` pairs YAML token/component front matter with fixed prose sections (Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts) so agents and linters can check contrast, broken refs, and regressions automatically.

## What `peeper system` checks (no model)

`peeper system <file.tokens.json | dir>` reads DTCG `2025.10` tokens:
- Compiles `tokens.css` and lints real pairs: contrast, color-only selection cues, focus rings, text/target sizes, baseline rhythm, and generic "median look" defaults (default fonts, indigo/violet accents, single radius).
- `--css`: counts raw CSS values that should be tokens.
- `--prose`: validates prose section order and generates `DESIGN.md`.
- `--specimens` + `--key`: compares token sets on specimen screens across ability profiles.

## Sources

- [Design Tokens specification reaches first stable version (W3C DTCG, Oct 2025)](https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/)
- [Design Tokens Format Module 2025.10](https://www.designtokens.org/tr/2025.10/format/)
- [Design Tokens Resolver Module 2025.10](https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/)
- [google-labs-code/design.md](https://github.com/google-labs-code/design.md)
- [Utopia: CSS-only fluid modular type scales](https://utopia.fyi/blog/css-modular-scales/)
- [Design token naming conventions (Always Twisted)](https://www.alwaystwisted.com/articles/design-token-naming-conventions)
- [Design tokens architecture: the three-tier system (productdesign.vn)](https://www.productdesign.vn/en/articles/design-tokens-architecture-2026/)
- [OKLCH and APCA colour systems (rogabot)](https://rogabot.com/articles/oklch-apca-color-systems-wcag-3)
- [Documenting your design system (Magic Patterns)](https://www.magicpatterns.com/blog/design-system-documentation)
- [Agentic design systems: machine-readable for MCP and LLMs (GitNation)](https://gitnation.com/contents/agentic-design-systems-making-design-systems-machine-readable-for-mcp-and-llms)
- [Spacing scale, 4 px base grid (Verdigris)](https://design.verdigris.co/foundations/spacing)

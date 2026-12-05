# Design systems: current practice

What a design system looks like in current practice, as background for `peeper system`. Primary sources where they
exist (the token spec, its resolver module, Google's DESIGN.md); the rest is practitioner writing, which agrees on the
shape but not the details.

## What is now standard

- **Tokens have a stable format.** The W3C Design Tokens Community Group published its first stable spec, 2025.10, on
  28 Oct 2025. It is a Community Group report, not a W3C Recommendation. Figma, Sketch, Style Dictionary, Tokens
  Studio and Terrazzo support it.
  - Every token has `$value` and `$type`; groups pass `$type` down; `$description`, `$deprecated`, `$extensions`
    (vendor data, kept by tools that don't understand it).
  - Values are structured, not strings: a dimension is `{ "value": 16, "unit": "px" }`; a colour is
    `{ "colorSpace": "oklch", "components": [...], "hex": "#..." }`, with every CSS Color 4 space allowed.
  - Composite types: typography (fontFamily, fontSize, fontWeight, lineHeight, …), border, shadow, transition,
    strokeStyle, gradient.
  - References: `"{group.token}"` for a whole token; `$ref` with a JSON Pointer for part of one. `$extends` inherits
    a group; `$root` is a group's own value.
- **Themes go in a resolver file.** The resolver module (2025.10): sets of token files, and modifiers with contexts
  (theme: light or dark; brand: A or B). An input such as `{ "theme": "dark" }` picks one context per modifier, in
  a stated order, so the token files don't multiply.
- **Three tiers.** Practitioners agree on primitives (what a value is: `color.yellow`), semantic tokens (what it's for:
  `surface.act`), and component tokens (one element's own: `button.primary.offset`), used only where a component
  differs from the semantic default. Components use semantic tokens, never primitives. Name by intent, not by look;
  state goes in a suffix (`-hover`, `-disabled`). The most common mistakes are skipping the semantic tier and making
  component tokens too early.
- **Type scales are named steps from a ratio,** often fluid between two viewport widths (Utopia: two modular scales,
  interpolated with `clamp()`). Line height doesn't scale with the font and needs its own values. A small set of
  named steps guards against one-off sizes.
- **Colour is built in OKLCH:** hold hue and chroma, step lightness, reduce chroma at the extremes to stay in gamut.
  **Contrast:** WCAG 2.2 AA stays the pass mark (it is what the law cites); APCA, the candidate for WCAG 3, is still a
  draft. Check the pairs actually used (text on each surface, focus, states), not the ramp.
- **Spacing:** a 4 or 8 px base, named by multiple; no values off the scale. Line heights and paragraph spacing come
  from the same unit.
- **Documentation:** foundations (colour, type, space, grid), components (anatomy, variants, states, when to use,
  accessibility, content, tokens), patterns (a task done with several components), content and voice, plus status
  and a changelog per page.
- **Machine-readable, for agents.** Google Labs' DESIGN.md (alpha, Apache 2.0): YAML front matter with tokens and
  component entries that reference them, then prose in fixed sections (Overview, Colors, Typography, Layout,
  Elevation & Depth, Shapes, Components, Do's and Don'ts). Its CLI lints (broken references, contrast below 4.5:1 for
  component pairs, unused colours), diffs two versions for regressions, and exports DTCG JSON or Tailwind.
  Practitioners also put guidance where an agent can query it (MCP, retrieval); one research system turns part of
  its guidance into checks a program can run.

## What `peeper system` checks

`peeper system <file.tokens.json | dir>` reads DTCG tokens in the 2025.10 format, without a model:
- compiles them to `tokens.css` and lints the pairs the system uses: contrast, colour as the only sign of selection,
  the focus ring, text and target sizes, the baseline, and the median look (default fonts, indigo and violet
  accents, one radius);
- with `--css`, counts the stylesheet's raw values that should be tokens;
- with `--prose`, checks the prose's sections against DESIGN.md's order and writes DESIGN.md from the tokens and prose;
- with `--specimens` and `--key`, compares token sets on specimen screens for each ability profile.

## Sources

- [Design Tokens specification reaches first stable version (W3C DTCG, Oct 2025)](https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/)
- [Design Tokens Format Module 2025.10](https://www.designtokens.org/tr/2025.10/format/)
- [Design Tokens Resolver Module 2025.10](https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/)
- [google-labs-code/design.md](https://github.com/google-labs-code/design.md)
- [Utopia: CSS-only fluid modular type scales](https://utopia.fyi/blog/css-modular-scales/)
- [Design token naming conventions (Always Twisted)](https://www.alwaystwisted.com/articles/design-token-naming-conventions)
- [Design tokens architecture: the three-tier system (productdesign.vn)](https://www.productdesign.vn/en/articles/design-tokens-architecture-2026/)
- [OKLCH and APCA colour systems (rogabot)](https://rogabot.com/articles/oklch-apca-color-systems-wcag-3), a secondary source on APCA status
- [Documenting your design system (Magic Patterns)](https://www.magicpatterns.com/blog/design-system-documentation)
- [Agentic design systems: machine-readable for MCP and LLMs (GitNation)](https://gitnation.com/contents/agentic-design-systems-making-design-systems-machine-readable-for-mcp-and-llms)
- [Spacing scale, 4 px base grid (Verdigris)](https://design.verdigris.co/foundations/spacing)

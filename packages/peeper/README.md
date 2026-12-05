# peeper

Single-screen visual lint, component stress tests, attention clutter, first-click tests, DTCG design tokens, and grounded screen critique — part of the `dxts` suite.

```bash
peeper lint http://localhost:5173
peeper components http://localhost:5173/components
peeper clutter http://localhost:5173 --key "#signup"
peeper first-click http://localhost:5173 --goal "Start a trial" --key "#signup"
peeper system design/app.tokens.json --css src/app.css
```

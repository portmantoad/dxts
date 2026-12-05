# homunculus (`homunc`)

Persona playtests for running web apps under visual, motor, and cognitive limits enforced in code — part of the `dxts` suite.

```bash
dxts setup
homunc init . --base-url http://localhost:5173
homunc smoke dxts --base-url http://localhost:5173
homunc playtest dxts --base-url http://localhost:5173 --abilities typical,teo --code src
homunc recheck f-1
```

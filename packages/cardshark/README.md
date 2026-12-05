# cardshark

Pre-UI structure, card sorts, navigation trees, screen flows, and paper prototypes from YAML — part of the `dxts` suite. Needs no browser and no running app.

```bash
cardshark pitch pitch.md --out dxts
cardshark sort cards.yaml --goals dxts
cardshark ia ia.yaml --goals dxts --tree-test
cardshark flows flows.yaml --goals dxts --walk
cardshark paper v1.yaml,v2.yaml --tasks tasks.yaml --goals dxts
cardshark decide decisions.yaml --run
```

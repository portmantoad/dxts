# How far to trust a finding

Every DXTS finding is a synthetic browser test under stated limits — not real user research and not a population estimate. This page lists what is calibrated against human data, what is invented, and where the harness stops being evidence.

Calibration has three layers:
1. **Internal checks:** planted bugs it should catch, and harmless edits it should ignore.
2. **Published human data:** eye tracking, visual search, vision science, and human-performance timing.
3. **Your own triage:** `pnpm bench triage` logs whether you judged a finding real — the only check on problems nobody planted.

## Measured vs. judged findings

- **Measured:** size, contrast as seen, position, below-the-fold, missing accessible name, Tab reachability, click-blocking overlays, pointing time. Pure math on the live page.
- **Judged:** whether the persona looked close enough to read a label, understood it, or picked the wrong path. Depends on the eye model and the AI model.

Reports keep these separate, and measured findings always rank ahead of judged ones in the same tier.

## Planted fixture pairs

Ten persona pairs and three design pairs on a fake photo-printing shop. Each **broken twin** differs from its **fixed twin** in one planted bug. The test suite verifies in Chromium (1280 × 800 and 200% zoom) that nothing else differs, prompts don't give away label words, and a scripted solution passes both twins.

**The 3-seed gate:** On the target profile, the broken twin must fail (or cost ≥2× the fixed twin's time/Patience) in at least 2 of 3 seeds, the fixed twin must pass, and the unlimited baseline must pass both.

Under the current attention model (Claude Opus 5.5, low effort, 3-seed gate):

| Pair (planted bug) | Profile | Broken twin | Fixed twin | Caught |
|---|---|---|---|---|
| `perception` (11 px at 2.5:1) | marguerite | gave up; 17 vs 6 actions; 7 actions | 3 of 3 pass | yes |
| `position` (footer, below fold) | marguerite | gave up; 24 & 28 vs 6 actions | 3 of 3 | yes |
| `input-lost` (form clears on error) | marguerite | gave up × 3 | 3 of 3 | yes |
| `comprehension` (coined label) | typical | gave up × 2; 1 pass at 3× time | 2 of 3 | yes |
| `focus-style` (no visible focus) | teo | gave up × 3 | 3 of 3 | yes |

Recall: 5 of 5 on counted pairs, 0 false alarms in the 3-seed gate. *(Note: the chart in the README plots larger multi-seed calibration batches where several pairs ran 15–23 seeds; across all fixed twins, baselines, and harmless null mutants in that full report, false alarms were 1 of 46.)*

- **Competing link:** Shows up in *where* people click, not finish rate. At 27 seeds per twin, the skimming touch profile clicked the decoy in 12 of 27 broken runs vs. 0 of 27 fixed (Fisher's exact test, p = 0.0001). Finish rates were tied (16 vs. 15), so the 3-seed gate alone would miss it.
- **Weak scent:** Separates cleanly (3 of 3 vs. 0 of 3).
- **Known misses:** Competing headings did not separate (4 of 9 went to the decoy in both twins), nor did an unnamed icon button for the screen-reader profile. Marguerite couldn't read the `comprehension` label in either twin, so it's gated on `typical`.
- **Limits actually bite:** On passing runs, personas took 3.6× baseline time (`marguerite`), 2.4× (`typical`), and 2.1× (`teo`) on an earlier attention build.
- **Design pairs:** `peeper review` preferred the fixed twin on 3 of 3 pairs in both presentation orders; `peeper lint` flagged all 3 broken twins.

## Mutations and null mutants

Seven regressions injected into fixed twins at runtime (checked via Audit and browser rules; full persona runs not yet measured):
- Faint text (11 px, 2.5:1), footer move, and coined label all reproduced their broken twin's Audit numbers within 10%.
- Stripping an accessible name was caught by axe-core; hover-only menus blocked keyboard/touch; a 3 s API delay showed in response time; form-clear dealt input-lost damage.

Five **null mutants** (harmless changes: hue shift at same contrast, reordered footer links, 1 px padding, fallback font swap, decorative rule) moved no key element's Audit beyond simulation noise.

Contrast math matches axe-core on 474 of 474 text pairs within 0.1.

## Eye tracking: UEyes

UEyes (Jiang et al., CHI 2023) records 62 people free-viewing 1,980 UI screenshots at 1, 3, and 7 s. Scored with **NSS** (Normalized Scanpath Saliency: 0 = random chance, higher = closer to where humans actually looked) on held-out screens using screenshots + OCR alone:

| Screens | Held out | Model at 3 s | Center-bias at 3 s | Model at 1 s | Center-bias at 1 s |
|---|---|---|---|---|---|
| Web pages | 27 of 495 | **0.62** | 0.26 | below center bias | 0.36 |
| Desktop apps (text) | 25 | **0.58** | 0.29 | 0.42 | 0.50 |
| Mobile | 495 split | **0.61** (AUC 0.71) | 0.15 (AUC 0.54) | **0.27** | 0.07 |

- **Jump sizes match humans:** Proximity weighting brought model eye jumps to 0.154, 0.127, 0.139 of page diagonal (human: 0.158, 0.130, 0.141).
- **Weakness at 1 s:** On desktop and web, humans look near the center first; our model moves away slightly too early.
- **Text only & free viewing:** Images/icons without text are invisible to OCR, and UEyes has no task goal.

## Target search: VSGUI10K

VSGUI10K (Putkonen et al., IJHCS 2025) tracks 84 people searching 900 UI screenshots for a given target (4,708 text-cue trials, 375 held-out targets).

| Held-out targets | Median fixations to find | Web / mobile / desktop | Difficulty correlation (Spearman) |
|---|---|---|---|
| **Humans** | 4 | 5 / 3 / 4 | 0.58 (humans vs. themselves) |
| **Goal-blind glance** | 38 (found in 68% within 90) | 69.5 / 23 / 41 | 0.22 |
| **With 6× recognition radius** | 3 | 5 / 2 / 4 | 0.47 |

- The **6× recognition radius** (spotting an expected word up to 6× further than reading distance) is a fitted stand-in for word shape, size, and usual location — not pure vision science.
- Scent pull (weight 4, reach 4°) was fitted on the same data and is neutral alongside the radius (0.471 → 0.483).

## Legibility & timing

- **Legibility constants:** Acuity threshold from Anstis 1974 (via Strasburger et al. 2011); crowding factor `b = 0.20` (reproduces Legge et al.'s ~5-letter visual span; Kurzawski et al. 2023 measured 0.24–0.30); letter width-to-x-height `1.03` (Legge & Bigelow 2011). Sweeping `b` across 0.20–0.30 flips zero fixture results. *(Note: stepping along a line moves 6.4 chars at `b = 0.20` vs. Rayner's 7–9; contrast's direct effect on legibility and slower reading below critical print size aren't modeled.)*
- **Timing constants:** KLM (1.35 s mental, 0.28 s keystroke, 0.4 s homing), Fitts's law (4.4 bit/s at ID 4, inside ISO 9241-9's 3.7–4.9), Hick's law (0.2 s/bit, slow end), UEyes fixation (0.33 s; first-second speedup not modeled), Brysbaert 2019 normal reading (240 wpm; thorough 180 / skim 450 are estimates), Bragg et al. 2021 speech (300 wpm / 450 expert), Palin et al. 2019 phone typing (36.2 wpm). Touch pointing (`0.2 + 0.1 × ID`) is unchecked.

## Low-vision profile (`marguerite`)

Set to WHO moderate visual impairment (acuity 0.3, ~20/67) and WCAG's 200% zoom benchmark:
- **Viewing distance 32 cm:** interpolated from Granquist, Legge et al. 2018.
- **Reading 80 wpm:** from MNREAD slowdown (~12.6 wpm slower per 0.1 logMAR from 145).
- **Patience:** same pool as `typical`, drained at 2.1× slower pace (screen-magnifier users take ~2.1× as long, NN/g). No extra error penalty for lack of evidence.

`typical`, `teo`, and `ren` are stated assumptions (labeled in their `basis`).

## Card sorts against people

Tested against Kuric, Demcak & Krajcovic (IJHCI 2026): 40 humans sorting 50 bank cards and 50 electronics-shop cards. Score = correlation of how often pairs were grouped together:

| | Bank (ambiguous) | Shop (clear categories) |
|---|---|---|
| 9 humans vs. other 31 | 0.71 | 0.92 |
| Uncapped Claude models | 0.64–0.71 | 0.62–0.75 |
| Opus 5.5, uncapped | 0.67 | 0.64 |
| Opus 5.5, capped (4–8 groups) | **0.72** | **0.80** |

**Key takeaway:** Uncapped AI models sort like rigid experts (splitting small vs. large kitchen appliances 100% of the time, where 90% of humans lump kettles and ovens together). Prompt wording didn't fix it, and mixing 8 models from 7 providers scored 0.69. Capping the number of groups did. `cardshark sort` therefore runs free open sorts first, then capped at 45–85% of their own group count. *(Untested on 15–25 card sets.)*

## Persona models are not interchangeable

Models behave differently under the same limits, so every run records model ID, effort, and commit. Results on the 3-seed counted fixture gate:

| Model | Recall (counted pairs) | Fixed-twin failures | Notes |
|---|---|---|---|
| **Claude Opus 5.5** *(low effort)* | **5 of 5** (100%) | **0%** (7% on larger batches) | Reference calibration model |
| **Gemini 4 Neon** *(medium effort)* | **4 of 5** (80%) | **0%** (0 of 15) | 0 leaking turns across 30 runs. Passes `perception`, `input-lost`, `comprehension`, and `focus-style`. Misses `position` (footer link) at 3 seeds because it scrolls straight to the bottom on 2 of 3 seeds. |
| **Claude Sonnet 5.5** *(medium effort)* | 75% (`marguerite`) | **50%** | Gives up on working pages; not recommended as a standalone persona. |

A new model needs its own fixture run before its findings mean the same.

## Invented constants & sensitivity sweeps

Constants without a published source were stress-tested on an earlier attention build (not yet rerun after the latest attention refit):
- **Noticing table** (21 variations × 300 draws): zero visual fixture pairs flipped. Only non-visual pairs near a tie moved.
- **Patience damage & necessity multipliers** (24 runs re-scored offline): `perception`, `position`, and `input-lost` stayed caught under every variation.
- **Not yet swept:** understanding rolls (30/40/45%), touch-target hit rates, Patience frustration bands, scent thresholds (0.3 / 0.45), and recognition radius outside its fit.

## Where it stops

- **No real users.** Catching planted bugs doesn't prove it catches unexpected real-world bugs. Real user reports always outrank synthetic findings.
- **Small sample counts.** Goals usually run 2–3 seeds; AI replies still vary. A `2 of 3 → 1 of 3` recheck is reported as `unclear`.
- **Famous sites are memorized.** Models already know where settings live in major apps; use DXTS on your own apps.
- **Quitting is model-dependent.** Patience sets pressure, but the model decides when to give up.
- **Rule checks can under-report success.** On WebArena (AgentRewardBench), rule checks scored 25.6% vs. 42.3% human review. Up to 5 failed `done` claims per suite are flagged for your review before counting as false successes.
- **Clean room isn't 100% empty.** The CLI still sees a temp folder path, OS/date, CLI notes, and account email.
- **Blind spots:** Canvas elements without DOM updates, animated GIFs/video, motion pulling the eye (motion is reported, not fixated), weak 1-second center bias, no foveation in `cardshark paper`, expert bias in card sorts, and unchecked touch timing.

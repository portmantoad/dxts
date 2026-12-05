# How far to trust a finding

Every finding is a synthetic browser finding under stated limits: not a user statement, and not a population
estimate. This page says what each part is calibrated against, which constants are invented, and where the harness
stops being evidence.

Nothing here assumes real users. Calibration has three layers:
1. **Internal consistency:** planted problems it should catch, and harmless changes it should ignore.
2. **Published human data:** eye tracking, visual search, vision science and human performance models.
3. **Your own triage:** `pnpm bench triage` records whether you judged a finding real. It is the only check on problems
   nobody planted.

## Two kinds of finding

- **Measured.** Size, contrast as seen, position, below the fold, no accessible name, outside the tab order, what
  covered a failed click, pointing time. These are arithmetic on the page and on stated assumptions.
- **Judged.** Whether the persona came close enough to read a label, understood it, or chose another path. These rest
  on the attention model and on the model playing the persona.

The handoff keeps the two apart, and a measured finding ranks before a judged one in the same tier.

## Planted fixture pairs

Ten persona pairs and three design pairs. Each broken twin differs from its fixed twin in one planted property, and
the test suite checks in Chromium, at 1280 × 800 and at 200 % zoom, that nothing else differs, that the goal's prompt
shares no content word with the key label, and that a scripted solution reaches the success check in both twins.

**The gate.** For the profile a pair is built for, the broken twin must catch it in at least 2 of 3 seeds (it fails,
or costs at least twice the fixed twin's time or Patience), the fixed twin must pass, and the baseline must pass both.
A profile counts on a pair only if it read the fixed twin's key label before using it in most runs; otherwise the
pair tests its eyesight, not the planted problem.

Under the current attention model, Opus 5.5 at low effort, 3 seeds:

| Pair | Profile | Broken twin | Fixed twin | Caught |
|---|---|---|---|---|
| perception (11 px at 2.5:1) | marguerite | gave up; 17 actions against 6; 7 actions | 3 of 3 pass | yes |
| position (footer, below the fold) | marguerite | gave up; 24 and 28 actions against 6 | 3 of 3 | yes |
| input-lost (form clears on error) | marguerite | gave up × 3 | 3 of 3 | yes |
| comprehension (a coined label) | typical | gave up × 2; one success at 3 × the time | 2 of 3 | yes |
| focus-style (no visible focus) | teo | gave up × 3 | 3 of 3 | yes |

Recall 5 of 5 on the counted pairs; no false alarms.

- **Competing link** needs more runs, since the problem shows in where people go, not in how many finish. At 27
  seeds a twin, the skimming touch profile took the competing link in 12 of 27 broken runs and 0 of 27 fixed
  (one-sided Fisher's exact test, p = 0.0001, chosen before the run). Success was level, 16 against 15, so the gate's
  rule alone would have missed it. Of the 12 runs that took the link, 3 succeeded.
- **Weak scent** separates, 3 of 3 against 0 of 3.
- **Not shown:** competing headings (4 of 9 runs went to the competing group in each twin), and the unnamed icon
  button for the screen-reader profile. The low-vision profile can't read the comprehension pair's key label in
  either twin, so that pair is gated on the typical profile.
- **Limit bite:** on successful runs, personas took 3.6 times the baseline's simulated time (marguerite), 2.4 times
  (typical) and 2.1 times (teo), measured at 5 seeds on an earlier attention model. Limits change behaviour.
- **The design review** prefers the fixed twin of 3 of 3 design pairs in both orders. Lint flags each broken twin.

## Mutations and null mutants

Seven known regressions, injected into the fixed twins at runtime, aimed at the key element:
- 11 px grey text at 2.5:1, a move into the footer, and the label swapped for a coined term each reproduce their
  broken twin's Audit numbers, within 10 % of the draws;
- a removed accessible name is flagged by axe-core while the words stay on screen;
- a hover-only menu is absent without hover, so touch and keyboard can't reach it;
- a 3 s delay on the key request shows in the measured response time;
- a form cleared on error deals input-lost damage.

These are Audit and browser checks. Persona runs under each mutation are not yet measured.

Five null mutants (a new hue at the same contrast and chroma, reordered footer links, 1 px of padding, another
fallback font, a decorative rule) move no key element's Audit beyond noise. Noise is the larger of the range over
5 seeds and two standard deviations of the difference between two runs of 1,000 draws.

axe-core agrees with homunculus's own contrast on 474 of 474 text pairs on the fixture pages, within 0.1.

## Where people look: UEyes

UEyes (Jiang et al., CHI 2023) has 62 people's fixations on 1,980 interface screenshots at 1, 3 and 7 s of free
viewing. The attention model takes a screenshot alone: elements come from text recognition, one per line, with
colours from the pixels. Scores on the dataset's own held-out screens, with NSS 0 at chance:

| Screens | Held out | NSS at 3 s, model | Centre bias | NSS at 1 s, model | Centre bias |
|---|---|---|---|---|---|
| Web pages | 27 of 495 | 0.62 | 0.26 | below centre bias | 0.36 |
| Desktop apps with text | 25 | 0.58 | 0.29 | 0.42 | 0.50 |
| Mobile | the dataset's split of 495 | 0.61 (AUC 0.71) | 0.15 (AUC 0.54) | 0.27 | 0.07 |

- The proximity term was fitted to jump sizes viewer by viewer. People's jumps are 0.158, 0.130 and 0.141 of the
  page diagonal on saccades 1–3, 4–9 and 10–19; the model's are 0.154, 0.127 and 0.139. Without the term they were
  0.24, 0.36 and 0.39.
- **The first second is weak.** On web pages and desktop screens the model is below a plain centre bias at 1 s.
  People's first fixations land near the centre; the model's first glance moves sooner.
- **Text only.** Images and icons without text are invisible to the text recognition, which favours centre bias.
- **Free viewing.** UEyes has no task, so it can't check a search for a named control. VSGUI10K does that.

## Searching for a target: VSGUI10K

VSGUI10K (Putkonen et al., IJHCS 2025): 84 people searched 900 interface screenshots for a target given by a text or
image cue, 10,282 trials. The fit uses the 4,708 text-cue trials with the target present, on 1,541 targets, with
375 targets held out, including every UEyes held-out screen.

| On held-out targets | Median fixations to the target | Web / mobile / desktop | Difficulty ranking (Spearman) |
|---|---|---|---|
| People | 4 | 5 / 3 / 4 | 0.58 (people against themselves, odd trials against even) |
| A glance blind to the goal | 38; found within 90 fixations in 68 % | 69.5 / 23 / 41 | 0.22 |
| With the recognition radius (× 6) | 3 | 5 / 2 / 4 | 0.47 |

- **The recognition radius is a fitted stand-in, not vision science.** A word being looked for counts as found out to
  six times its reading distance (4.6° for 13 px text, against 0.76° to read it). It absorbs what people also use:
  size, word shape, where such things usually sit.
- The scent pull (a partly read label draws later fixations, weight 4, reach 4°) was fitted on the same data. With the
  radius it is neutral against people (difficulty 0.471 to 0.483).
- People ran a median of 2 trials per target, so per-target medians are noisy; a constant guess of 4 everywhere scores
  a lower error than any setting. Settings are judged by the level and the ranking.

## Legibility

The rule, per word: crowding p ≥ 0.20 × (E + 0.2°), and acuity h ≥ 0.1° × (1 + E / 2.3) ÷ acuity.

| Constant | Value | Source |
|---|---|---|
| Acuity threshold | 0.031° + 0.046° × E, normalised to 0.1° with E₂ = 2.3° | Anstis 1974, via Strasburger, Rentschler and Jüttner 2011, Table 4 |
| Bouma factor b | 0.20 | measured 0.24 on the right meridian, 0.30 as the mean of five studies, observers ±20 % (Kurzawski et al. 2023); 0.20 reproduces the visual span of about five letters each side at 80 % (Legge, Mansfield and Chung 2001), within one observer standard deviation of 0.24 |
| Letter width to x-height | 1.03 | Legge and Bigelow 2011 |

- **Checked on a rendered chart:** Arial, 8 to 48 px, in Chromium. 14 px text reads to 0.81° from fixation, 32 px to
  2.12°. The span grows slowly with size, 3.3 letters at 8 px to 4.7 at 48 px, as Legge measured.
- **Swept:** at b = 0.20, 0.24 and 0.30 no fixture finding flips, and every broken twin stays below its fixed twin.
- **One check falls short:** fixations stepping along a line move 6.4 characters at b = 0.20, where readers move 7 to
  9 (Rayner). If anything, b should be smaller.
- **Left out:** contrast's effect on legibility (it matters only below about 5 to 10 % Michelson contrast; low
  contrast already lowers the chance of noticing), and slower reading below the critical print size.

## Time

| Constant | Value | Against |
|---|---|---|
| Mental operator | 1.35 s | Card, Moran and Newell: 1.35 s. Confirmed |
| Keystroke | 0.28 s | KLM's average typist, about 40 wpm. Confirmed |
| Homing | 0.4 s | KLM: 0.4 s. Confirmed |
| Pointing, mouse | 0.2 + 0.18 × ID s | 4.4 bit/s at ID 4, inside the ISO 9241-9 range of 3.7 to 4.9 (Soukoreff and MacKenzie 2004) |
| Choice | 0.2 s per bit | 0.15 to 0.2 s is the usual range. At the slow end |
| Fixation | 0.33 s | UEyes web pages: mean 0.308 s, 8.88 fixations in 3 s. The first second runs faster (3.66 fixations); not modelled |
| Reading, normal | 240 wpm | 238 wpm for adult silent reading of non-fiction (Brysbaert 2019, 190 studies) |
| Reading, thorough | 180 wpm | near the bottom of Brysbaert's range; no direct source |
| Reading, skim | 450 wpm | no source found |
| Speech | 300 wpm; 450 for an expert | mean listening rate 298 wpm (Bragg et al. 2021); experts keep 83 % accuracy at 350 wpm |
| Phone typing | 36.2 wpm | Palin et al. 2019, 37,370 people |
| Pointing, touch | 0.2 + 0.1 × ID s | unchecked |

## The low-vision profile

`marguerite` has acuity 0.3 (about 20/67), at WHO's moderate visual impairment boundary, and 200 % zoom, WCAG's resize
benchmark. Calibrated against published data:
- viewing distance 32 cm: low-vision computer users sit about 2.8 times closer than controls at logMAR 1.0 (Granquist,
  Legge et al. 2018), interpolated to her logMAR 0.52;
- reading 80 wpm: MNREAD, about 12.6 wpm slower per 0.1 logMAR from 145;
- Patience as the typical profile's, with no evidence that low-vision users give up sooner, drained at 2.1 times the
  typical pace: screen-magnifier users took 2.1 times as long (Nielsen Norman Group). Frustration is relative to her
  own pace;
- no extra cost per error, for lack of evidence.

`typical`, `teo` and `ren` are stated assumptions, labelled so in their `basis`.

## Card sorts against people

Kuric, Demcak and Krajcovic (IJHCI 2026) published 40 people's open sorts of 50 bank-website cards and 50
electronics-shop cards. Six Claude models made 9 open sorts each, with three archetypes matched to the participants.
The score is the correlation of how often each pair of cards is put together.

| | Bank (people disagree) | Shop (people agree) |
|---|---|---|
| 9 people against the other 31 | 0.71 | 0.92 |
| Model panels, uncapped | 0.64 to 0.71 | 0.62 to 0.75 |
| Opus 5.5, uncapped | 0.67 | 0.64 |
| Opus 5.5, caps mixed across the panel (4 to 8 groups) | 0.72 | 0.80 |

- **Models sort as experts; people sort by what the words suggest.** Opus split small from large kitchen appliances
  in every free sort, where 90 % of people put kettles, ovens and hobs together. Models are near certain about a pair
  (0 % or 100 %) where people split 30 to 90 %.
- **Wording didn't fix it; a cap on the number of groups did,** for lumping but not for reading: capped sorts put the
  kettle with the oven, but never filed "Balance Transfer" with debit cards, as people did.
- **Other providers were no better:** one shop sort each from 8 models of 7 providers scored 0.69 as one panel.
- `cardshark sort` therefore runs open sorts free, then capped at 0.45 to 0.85 of their own group count. On the
  study's 30-card variant that raised the shop from 0.71 to 0.78 (15 people score 0.77); the bank went from 0.52 to
  0.50, where the human yardstick itself is noisy (9 people: 0.39).
- So a synthetic sort is a fair stand-in where a domain is ambiguous, and an expert's taxonomy where it isn't.
  Untested: how the caps behave with 15 to 25 cards.

## The model that plays the persona

The numbers above are for Claude Opus 5.5. Models are not interchangeable. On the same fixture pairs, 3 seeds each,
Sonnet 5.5 at medium effort caught 75 % of the low-vision profile's broken twins against Opus's 100 %, and failed 50 %
of the fixed twins against 7 %: it gave up on pages that work. Every result records the model id, its effort and the
commit. A model needs its own fixture run before its findings mean the same.

## Invented constants, and what sweeping them showed

These have no published source. They are starting values, and the question is whether a finding depends on them.

- **The noticing table** (start 65, −2.5 a degree, contrast, footer, salience, crowding, size, filled button). Each
  of its ten lines was moved a step either way, 21 tables at 300 draws on every fixture twin. No visual pair flipped.
  The six flips were all on pairs whose planted difference isn't visual (unnamed icon, comprehension, focus style),
  where the twins started within a few draws of each other.
- **The damage table and the necessity multipliers** (× 1.5 must, × 1 want, × 0.6 browse). Re-scoring 24 runs
  offline under every variation: perception, position and input-lost are caught under all of them. Comprehension
  flips to caught with unmet expectations at 2 points or time at 1 point per 10 s (which also fails input-lost's fixed
  twin). No other line, and neither multiplier, changed anything.
- **Not swept:** the understanding chances (30, 40, 45), the touch-target chances, the Patience bands, the scent
  thresholds (0.3 for weak scent, 0.45 for a skimmer's stop, set on the fixtures), and the recognition radius beyond
  its fit.

The two sweeps ran on an earlier build, before the attention refit. They have not been rerun since.

## Limits

- **No real users.** The harness catches what was planted and injected, and looks where people look on free viewing
  and search. That does not show it finds what nobody thought of. Log any problem a real person reports against the
  suite: a miss there is the most valuable calibration data there is.
- **Small counts.** A goal runs at 2 or 3 seeds. Seeds make every chance and fixation repeat exactly; model replies
  still vary. A recheck from 2 of 3 to 1 of 3 is reported as unclear.
- **The model knows famous sites.** On a well-known product it already knows where settings live. The harness is for
  your own apps.
- **Giving up is the model's choice.** Patience sets the pressure; the model decides when to quit. A different model
  quits at a different point.
- **Success checks are rules.** Rule-based checks under-report real success: 25.6 % by rule against 42.3 % by expert
  review on WebArena (AgentRewardBench). Up to five `done` claims per suite that fail their check go to you before
  they count as false successes.
- **The clean room is not empty.** The model still receives a temporary folder's path, the platform and date, the
  CLI's own notes and the account's email address.
- **What the eye model doesn't see:** canvas drawing that changes no DOM, animated images, and motion as a pull on
  the glance (motion is reported, not looked at). Its first second is weaker than centre bias on desktop and web.
- **The paper test reads everything in view.** It has no foveation, so it is kinder to a long block than a screen
  is.
- **Synthetic card sorts lean expert.** See above.
- **Touch** pointing times and miss chances are unchecked.

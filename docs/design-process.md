# The design process

How to design an interface with the dxts tools, stage by stage. It comes from building two apps this way: a new
client portal, from a pitch, compared with a one-prompt control and a public service's published prototypes; and the
redesign of a running photo-processing tool.

Three ways in:
- **A new product** starts at stage 1, from a pitch.
- **A redesign** starts at stage 0, from the running app, and then runs the same stages with the old app as the bar
  to beat.
- **A new feature in a running app** takes the feature pass (below the stages): the stages' tests on what the
  feature touches.

## Ground rules

These hold at every stage.

**Who decides**
- **The owner decides; the tools guard.** Taste, policy, trust and money are the owner's call. The tools catch what
  can be measured: contrast, sizes, the grid, words, findability. Make each choice cheap: a contact sheet, a canvas,
  a short list of options with a pick.
- **Every stage ends with a decisions list.** These are the product decisions the stage made: each with the current
  choice, two or three alternatives and a recommendation. The owner confirms or overturns them. Check settled
  decisions against each later stage's output, because they drop out quietly.
- **Write the answer key before the run, and freeze it.** Right answers in the IA, success checks in the goals. A
  change to an answer after a run is a design change and goes in the log.

**What to run**
- **Model-free checks first.** The lints, the legibility rule, the grid check, the fewest-steps count. They settle in
  seconds what persona runs take an hour to blur. Persona runs confirm.
- **Rerun only what a change touches:**
  - the goals whose pages changed;
  - with `homunc goals --failed-from <results>`, the pairs that failed.
  A full goals batch is 500 to 1,000 calls. Most rounds need 10 to 20 runs.
- **Smoke-test before a batch.** Run one goal at one seed and read it in full. A broken runner or test scenario costs
  10 calls this way, not 130.
- **One seed is a sketch; three seeds are a verdict.** With one seed a pair can pass and fail on the same build. Read
  single runs for why; use three seeds before calling a build better or worse by a point or two.
- **Time an ordinary change with any background work on.** Work made ahead (renders for full screen, prefetches)
  costs the foreground: in one app it held up the next change 6 s on a laptop and 25 s on a cloud machine.
- **Never rebuild or restart what a batch is running on.** Serve a frozen build; keep the test server to the batch.
- **Compare like with like.** Every goals result carries `made`: the commit, the persona model and effort, and the
  attention weights. Do not set results from different `made` against each other without saying so. A redesign's
  baseline is rerun whenever the harness changes under it, before the comparison at the end.
- **Cheaper evidence first.** Before persona runs on a layout question, ask what would decide it: the measurements,
  then a timed script on the harness's clock, then first clicks, and only then runs. Often the measured trade-off and
  the owner's eye settle it for nothing.
- **Test what scales with content at both ends:** a small picture and a big one, a short list and a long one, one
  item and many.
- **Say what was run on, and what a number is.** Each stage's report names its material: the running app, a text
  tree, flows in words, mockups, the build. Tell the owner which build they are looking at (rebuild the preview after
  each stage). A cap you chose is not a limit of the system; say which it is.

**How to read results**
- **A goal's action count is a target, not a stop.** Success or Patience ends a run. Results score actions against
  the target (`overTarget`), and a backstop stops a run at 4 times the target. A run that takes twice the target and
  succeeds is a finding about time, not a failure.
- **Ask whether it is the app, the test or the harness.** On one project, about half the misses on the text stages
  came from test content: a shared scenario that contradicted a goal, a goal with no right answer, seeded data from the
  wrong moment. A reference app's own routing failed a goal. Check this before redesigning anything:
  - **when one app fails a goal another passes, read the check first.** In one comparison, real size drew the full
    render in one app and the close-up in the other, and the check accepted only the close-up;
  - **reproduce the persona's own steps** before blaming the harness or the app, not a nearby path;
  - **look at what a frequent charge was charged on.** One app's biggest "icon not understood" was the picture's own
    thumbnail, and the second a menubar;
  - **look at the screen before saying where a control is.** The order the personas read things in is not the
    layout.
- **Humans fail and the agent passes:** the structure is reachable and the screens don't show their state. Point the
  fixes at feedback and visibility before layout.
- **Read the keyboard persona against itself:** Teo's time and actions against Teo on the old build, not against
  typical.
- **In an open-ended tool, reaching the goal counts.** A creative tool has no "done" moment; a persona that reached
  its check and kept going worked. Count those as successes, show the strict count beside them, and read "didn't
  notice" as a goal written looser than its task before calling it a missing signal.
- **Weigh a finding by its cost in the real world,** not by how often the harness flags it: blocked work, lost input,
  long waits and access come first; a missed common icon (the eye for visibility) is the persona's knowledge, not the
  app's fault.
- **Read the reasons, not the score.** Each miss comes with what the persona thought, and the reason usually names
  the fix. A complaint repeated across runs should become a check that needs no model.
- **Personas speak in the commonest software words.** Before renaming anything for them, check their words against
  the goals' own wording.

**Housekeeping**
- **Keep every round.** Archive each round's files and shots, so any pick can be compared or undone.
- **Only local or staging builds with test data.** Personas fill in and submit forms. Give archetypes the details
  they type (`profile` in the archetype: names, dates, card numbers from the payment provider's test list); a persona
  without them makes them up.

## Choosing personas

Pick the people who would use this product at all. Then pick the ability profiles that change what they can do.
Every profile multiplies the cost of every run, so two or three is the working number.

- **Typical** always: the baseline.
- **Teo** (sighted, keyboard only) for tools people work in for long stretches, and anything with forms.
- **Marguerite** (low vision, 200 % zoom) for services anyone may need: payments, sign-ups, public services, client
  portals. She is calibrated against published low-vision data (32 cm, 80 words a minute, about 2 times typical's
  time). Leave her out where low-vision users are unlikely and the interface instead offers its own scale setting;
  check that setting with typical at 150 % and 200 %.
- **Ren** (screen reader) where a screen-reader user is likely, or the brief promises accessibility.
- **The snapshot agent** where AI agents will operate the product for people. It is the real thing, not a
  character: it shows whether an agent can drive the app through its accessibility tree.

For an app about pictures, a text-only persona is blind where it counts: a picture reaches it as "image (large,
middle)". Mark the goals that turn on looking (`seesPictures`), so the persona is shown the picture, and treat the
others' verdicts on how something looks as unknown.

Write the choice and the reason into the goals folder's README. A client portal might use typical and Marguerite; a
pro image tool typical, Teo and the snapshot agent.

## Stage 0: the baseline (redesign only)

The old app is the bar the redesign has to beat, and its results say what to keep.

1. **Goals from the app.** `homunc init <dir> --base-url …` drafts archetypes and goals from the code and the
   running app. Reuse the goals if they exist. The owner prunes them and confirms each.
2. **Fence and reset.** For an app that touches files or accounts, set `setup.paths` and `setup.block`. Write a
   reset script for `--before-each` that restarts a test instance and restores its start files.
3. **The baseline run.** `homunc goals <dir> --base-url … --before-each <reset> --abilities …`, one seed. Then
   `peeper words` on the results, and `peeper clutter` and `peeper lint` on the main screens.
4. **Starting points and settled parts.** List what the owner has worked on, and ask which kind each is:
   - **a starting point:** the redesign begins from it and may change it freely, such as the order of controls
     inside each panel;
   - **settled:** carried over, and reopened only when the baseline shows a problem, as a decision on the list.
   Don't assume polish means settled.

Output: the baseline results, the words report, the list of starting points and settled parts.
Gate: the owner agrees the goals and the list.

## Stage 1: goals (finding them, then checking them)

The goals decide what every later stage tests, so this stage is the foundation. It gathers goals from several
independent sources, keeps the ones more than one source agrees on, and has the owner judge the rest. It takes about
an hour of work and a few minutes of the owner's time, with no persona runs.

1. **The owner's jobs.** The owner describes real work, in their own words: what they are making, from what, for
   where, and the standard they hold it to. Do this first, before any model drafts anything. A model reading code
   finds what is built; the owner says what it is for. A few minutes of an owner's time once gave 9 jobs and the
   principles behind them; the goals drafted from the code had missed most of it. `cardshark pitch` drafts
   archetypes and goals from a pitch alone, for a product with no code yet.
2. **Principles.** Write down the standards and values the jobs reveal. They are design input for every later stage,
   not only goals.
3. **Narrative personas.** Four or five people in situations: a deadline, a client, a batch of 400 photos.
   - Rich in situation and light on identity, because the situation is what generates goals.
   - These are for generating goals only. Their detail never reaches the run archetypes.
   - Each lists the goals its situation suggests.
4. **Outside evidence.** A handful of searches on how people describe these jobs in public: help pages, tutorials,
   forum questions, reviews of comparable tools. Mostly vendor material, so it shows what people try and the words
   they use, not what is right. It is best at confirming goals and supplying words for the words pass (3c).
5. **The owner's own use.** When the owner uses the product for a real job during the project (making the brand's
   artefacts with it, say), log each friction they hit as a candidate goal. An owner making a wordmark with their own
   image tool found no way to see a result at the size it would be used, which neither the drafted goals nor the
   personas had raised.
6. **The coverage map.** Every feature in the code against the goals, and back:
   - a feature no goal reaches is rare, or a missing goal, or breadth that is the point (dozens of effects to choose
     from), which makes finding the right feature a goal;
   - a goal no feature serves is a missing feature, marked `unsupported`.
7. **Merge and triangulate.** One list, each goal tagged with its sources (owner, persona, evidence, code). A goal
   with two or more sources is probably real. A goal with one is a guess for the owner to keep or cut.
8. **The owner rates and confirms.** Frequency (daily to rarely) and importance (critical to low) for each goal. The
   ratings choose which goals get persona runs and three seeds later. Draft the ratings for the owner to correct; it
   is quicker than asking them to start from blank. `cardshark importance` drafts them per archetype.
9. **Behavioural archetypes.** Distil the personas into the archetypes the runs use:
   - what they know;
   - the words they use and the words that mean nothing to them;
   - habits from software they already use ("tools down the left, settings on the right" for a pro tool; "tabs
     across the top" for a portal);
   - the kinds of software they have used (`software: [image editor]`), whose icon conventions they know.
   No age, ethnicity or other demographics: in a run those only change how the model plays the part.
10. **Success checks, in code.** Write each goal's check from the app's real state, preferably the app's own store (a
   `state` check), not only what one panel shows:
   - check files the goal saves on disk, because a person may close a dialog before the work ends;
   - allow for defaults the store doesn't record (an app may save a setting only once it is changed).
   Every goal gets a check, even a browse goal. Writing checks is also a bug hunt; take what it finds to the owner.
   Then:
   - a smoke script: a scripted path for each goal reaches its check, and no check is true at the start. When a
     path fails, print the app's state; it turns each failure into a one-line diagnosis;
   - near-miss paths (the wrong film stock, three copies when four were asked for) that the check must reject.
11. **Pick the personas** (above).

Keep overlapping goals: three ways of finding old files test one list from three angles. Keep every goal through the
text stages, which are cheap.

Output: the principles, the goals with sources and ratings, the archetypes, the success checks and their smoke script.
Gate: the owner confirms the goals, the ratings and the archetypes.

## Stage 1b: the object model

Goals test the jobs people come with, one path each. They don't show whether the system is whole: one set of mockups
had no way to delete an effect, or to rename or delete a saved recipe, and no goal walked there. Before the IA, list:
1. **The objects** the product is made of (for a photo tool: project, picture, effect, setting, preset, recipe,
   version, export), what each holds and how each is made. Object-oriented UX calls this the object map (ORCA:
   objects, relationships, calls to action, attributes).
2. **Every action on each:** make, see, change, rename, reorder, copy, share, delete, undo. Each "make" needs its
   "delete"; each saved thing needs rename, and a way out to a file if people share them.
3. **Where each action lives,** in four places, so a mouse, the keyboard and an agent all reach it: on the object (a
   click, or a button that shows on hover, focus and selection and is always in the accessibility tree); its context
   menu (right-click, a ⋯ button, ⇧F10); its panel or the menu bar; a key and the command palette.

The IA's tree is built from the objects, and the flows draw their screens from the actions.

Output: the object map.
Gate: the owner agrees the objects and that nothing that can be made lacks a way to remove it.

## Stage 2: information architecture

1. **An open card sort first** (`cardshark sort <cards.yaml> --goals <dir>`). The cards are stage 1b's objects and
   actions, one a card, in the words the app would label them with. Each archetype sorts them into groups of its own
   naming, at 3 seeds, first freely and then held to fewer groups than they made (below). The broad groups of the
   capped sorts, and their names, are the first draft of the tree's top level; the finer groups of the free sorts,
   the level below. Its two lists go back to stages 1 and 1b:
   - **missing:** what sorters looked for and didn't find, alike wishes counted together. A wish in 3 or more of 9
     sorts that the product lacks becomes a goal, an object or a decision. Drop the ones the product already has.
   - **unneeded:** a card a third or more of open sorts would never use is a candidate to cut or defer, a decision
     for the owner.

   Why two passes: free, models sort as experts. Against 40 people's sorts of a bank's website and an electronics shop
   (Kuric et al. 2026), every model made more groups than people (8 to 11 against 6 to 7.6) and split the same way
   every time: Opus put small and large kitchen appliances apart in every sort, where 90 % of people put them together.
   Wording didn't change it; a cap did. Capped at 0.45 to 0.85 of their own count, the panel's groups matched the
   people's at 0.80 and 0.72 (free, 0.64 and 0.67; 9 people against the rest, 0.92 and 0.71). Model choice and mixing
   moved it less.
2. **The tree as a file:** the sections and their labels, nested, from the sort's groups, with each goal's right
   answer written in first. For a tool, the tree is the interface itself (its menus, panels and catalogue), generated
   from the app where it exists. Put a missing feature where you would put it, and tree-test it there. A tree test
   can't follow a goal through several places; say so where a goal needs more than one. Estimate its calls from the
   tree's depth.
3. **`cardshark ia <ia.yaml> --goals <dir>`:** the lint (collisions, depth, labels against users' words). It is a list
   to judge, not a list to fix.
4. **`cardshark ia … --tree-test`:** personas on the bare tree, one seed. The report shows which level failed. The
   same sort's closed half puts each card into the tree's sections: the misgrouped and the ambiguous cards.
5. **Fix where people look.** Fixes are often new places, not new names: a home that collects everything owed, a
   project that opens on where things stand. Rerun the goals a fix touches. A revision can break another goal. An IA
   change made later (at stage 4, say) reruns this stage's and stage 3's tests on the goals it touches.

Output: the tree, its report, decisions.
Gate: every goal found, or the misses on the decisions list.

## Stage 3: flows, copy and states

1. **One flow per goal:** the screens in order, what each says and offers, the empty, loading and error states.
   Write the flows as code that builds the file when there are variants, so A and B differ only where they should.
   - Model the states that persist across screens: a background job, a notice, an unsaved change.
   - Every setting a goal touches needs an action in the flow.
   - Avoid action labels that read as the persona's own "done" ("Finish", "Done" for a step that isn't).
   - A new feature's flow is its first design. Show it to the owner before walking it: a narrative persona can
     inflate a feature into one the owner doesn't want.
2. **Each goal gets its own scenario.** A shared scenario will contradict some goal.
3. **The completeness lint first:** every action goes somewhere real. Placeholder links waste persona steps.
4. **`cardshark flows <flows.yaml> --goals <dir> --walk`:** the walkthrough reads every word literally. Steps against
   the fewest possible locate a detour without reading a transcript.
5. **Variants as numbers.** Where the owner is choosing between two flows, run both. Steps and what personas say on
   the way decide more than found counts, which mostly tie.

Output: the flows, the walkthrough report, decisions.
Gate: every goal walked, detours explained or on the decisions list.

## Stage 3b: patterns

For each kind of screen:
- name the pattern people expect from other software, and where it comes from;
- say what the design does;
- note the gap.

Examples of expected patterns: tabs across a client portal; a file table with a Download button on each row; a
document viewer with "page 3 of 12"; a button that says it worked; a tool rail, a properties panel and layers in an
image editor.

For a tool, name the one or two products whose nature it shares (for a photo tool, Photoshop, Lightroom and After
Effects); their patterns cover most of the audit. The ability profiles chosen at stage 1 become requirements here:
choosing Teo makes the keyboard a feature with its own map, not a list of shortcuts.

Pick the standard pattern unless there is a reason not to. A departure is a decision with a reason, not a side
effect of the visual concept. On one project a print metaphor reached past the skin into the interactions, and the
interactions are where people got lost. A control built from one prompt, with the ordinary patterns, beat it on
finding things until the patterns were fixed.

Output: the pattern inventory, departures as decisions.
Gate: the owner signs off the departures.

## Stage 3c: words

Check every label and button against:
- the goals' own wording;
- the archetypes' familiar and unfamiliar words;
- one word per idea across the product (ASD-STE100's principle);
- a plain-word list (GOV.UK's words to avoid).

`peeper words <url>` checks a page's labels against the lists. After any persona runs, `peeper words
<runs/goals-….json>` lists what personas looked for against what the pages call it:
- **wording questions:** the word isn't on the page;
- **seeing questions:** the word is on the page and went unread.

Prefer short labels. One-look labels for the typical persona went from 3 of 10 to 7 of 10 by shortening the
wording, in the same face.

- **A confusion may be two real concepts sharing a word.** Ask the owner what the concepts are before choosing a word.
- **Collect each audience's words with first clicks** across the archetypes; an image tool's audiences said effects,
  filters, looks, presets and film stock names where the app said "step".
- **Test a changed word** with every archetype on the goals whose words changed. A word behind other steps gets a
  temporary goal that starts in front of it.
- **An established term beats a plain paraphrase** for the audience that knows it ("Offset", not "Set off on
  purpose").
- **The name test for labels that stand alone** (settings, menu items, tool buttons). `cardshark paper` on the labels
  only: no hints, a flat list, every row in view. Write one task per label in what the person wants to see, sharing
  no content word with any label. Rename a label whose task picks the wrong control in every archetype, and test the
  alternate beside it. In one effect, the tasks for Strength and Water each picked the other; renamed Water damage
  and Washed out, Water's task found its setting first time.

Not yet measured: how much this step changes results. It needs an A/B test.

Output: the label list with changes, decisions.
Gate: the owner agrees the wording.

## Stage 3d: wireframes, the structure without a look

The structure of an app doesn't need its visuals: the look is a skin applied over it. So wireframes come before the
look, and a component library comes between the two.

Low fidelity on purpose: greys, one plain face, boxes for pictures, no style. It decides:
1. **The screens and their regions:** what is on each, in what order, what reads first.
2. **Every state of each screen:** empty, loading, an error, one item and many, a long name, a slow operation under
   way. Draw them now; waiting states improvised later come out different on every component.
3. **The narrow and zoomed layouts:** the screens at 1280 × 800, at 640 × 400 (a 1280 × 800 window at 200 % zoom:
   width and height), and at the owner's smallest real window. One redesign settled these last, and a low-vision
   persona then failed on a dialog that the narrow layout had hidden. Shorten words before hiding controls; a control
   the narrow layout must hide gets a second home first.
4. **The component inventory:** every control and container the screens use (a slider with its number box, a choice,
   a picker card, a list row, a menu, a dialog, a popover, a toast, a status line, a picture strip), each with the
   states it shows. This is the next stage's brief.
5. **Dense screens laid out from sorts.** A screen with more than about 10 controls (a settings panel, a properties
   panel, a toolbar) gets an open and a closed sort of its own, and its layout comes from the sorts, not from hand
   placement. Placed by hand, one effect had its screen settings in three places.
   - **Groups move whole.** Each group most of the free sorts agree on goes into one section. The check: no pair that
     80 % or more of them keep together is split, except by a hand decision.
   - **Broad groups check, they don't place.** The capped sorts' broad groups break a near tie between two sections,
     and a broad group spread over sections with another between them is listed for the owner. Placing one tool's
     settings by the broad groups alone moved Amount out of Look, and Ink and Pressure into Flaws: its sections are
     finer than people's groups.
   - **Key controls stay in their section.** A control at least half the open sorts want in view without opening
     anything is a key control, at most 8 a screen. Each section shows its key controls and folds the rest; a section
     with none is one folded row. Nothing is shown twice: a key control copied to the top looked like a second effect.
   - **Within a group,** choices before sliders, and sliders by how much they change, where that can be measured. A
     control that barely changes anything is a range to fix; if the sorts also call it unneeded, it is a cut.
   - **The owner's decisions over the sorts** go in a file of their own, applied last, so a new sort keeps them.
   - **Then the paper test** on the folded layout, timed, against the one before.

   In an A/B on effect panels laid out this way (9 tasks × 3 seeds), the right setting was changed in 7 of 25 runs
   against 4 of 27, and the median time fell from 103 s to 78 s. No persona opened a folded section, so fold as little
   as the screen allows.

The tools here: `peeper first-click` and the flow walkthrough on the wireframes, and the order things are noticed
(`peeper clutter`). Findability doesn't need the look, so persona runs on the goals can start here, judged on
structure.

Output: the wireframe screens and states, the narrow layouts, the component inventory.
Gate: the owner has walked the structure, and every component on the screens is in the inventory.

## Stage 3e: the component library

Before any screen is put together, every component in the inventory is built once, as the project's own code on a
headless base (Radix, React Aria) styled by tokens, the way shadcn/ui works. Each component comes with:
- **its states:** default, hover, focus, disabled, waiting, error, changed, and the empty and long-content cases;
- **its keyboard pattern,** from the WAI-ARIA practices (Tab reaches it; inside a composite, the arrows; Escape and
  Tab leave a menu; a slider's arrows move a visible amount);
- **its narrow behaviour,** with its least and most size;
- **its names** for a screen reader;
- **the sizing contract:** a whole number of grid lines tall with the space after it included, one rule that stacks
  them, and utility classes on the same tokens for details, never a selector for one context;
- **an entry on the component sheet:** one page that shows every component in every state.

Check a new class name isn't already in use before adding it: one narrow layout hid every wide dialog by reusing
`.wide`. Before building a control that spans many parts of the product (a Scale shared by 23 effects), list every
part's settings from the live schema; the table shows the families. Every control that opens a list looks like one (a
▾), and keeps focus when it re-renders: give each control a stable name to restore focus to.

The tools here, mostly without a model, on the sheet: `peeper components <url> [--sizes 640x400] [--line 16]`:
- design lint, the grid, and contrast at 200 % zoom;
- a focus ring on every focusable element that a person can't miss: 2 px at 3:1 against what is behind it;
- Tab reaching every control with no trap, menus that let go on Tab and Escape, and each slider's arrows moving it,
  and the number it shows, by at least 1 % of its range;
- nothing past its box at the narrow widths.

Teo and Ren on the sheet itself, one goal per component ("set this slider to 30", "pick the second option"), are not
built yet.

One redesign found each of these on whole screens, by personas tripping, one at a time: the focus outline only on
buttons and fields, menus that swallowed Tab, sliders whose arrows moved 0.01 on −100…100, a custom slider that missed
the shared one's fixes. Each is one fix in a component, tested once.

Output: the library, its sheet, the sheet's checks passing.
Gate: the sheet passes, and the owner has looked at it.

## Stage 3f: the working click-through

Assemble the screens from the library only, on real state, in the library's neutral skin: every screen and state from
the wireframes, every goal reachable. No component is made on a screen; a need the library lacks goes back into the
library. The code stays clean enough to become the build: components from the start, utility classes for details. One
click-through grown without a library reached 581 rules, most of them overrides for one context, and a more specific
old rule silently undid a new one; the real interface then had to be ported from it, its behaviour re-derived from
its boards.

Where its looks are stand-ins (CSS filters for image effects), goals about how something looks test size and layout
only, until the click-through shows real output. Its checks include the waiting states, not only finished ones. If an
existing prototype is ported rather than grown into the build, list its behaviours from its code (every handler,
every timer), not from its boards.

Output: the working click-through and its smoke script (every goal reachable).
Gate: the goals' smoke paths pass, and the owner has walked the structure.

## Decision trials

After stages 2 and 3, write down the product decisions they made (`decisions.yaml`). Run the checks that need no model
on every option. Run personas on a decision (`cardshark decide <decisions.yaml> --run`) only when all three hold:
1. it asks whether people can find and do something, not a question of policy, trust or money;
2. the owner is unsure, or disagrees with the pick;
3. a goal reaches the change. If none does, write a probe goal and check it on one option first.

## Stage 4: visual exploration

Work on the design canvas, not in code: many artboards side by side, comments pinned where they belong. Each concept is
a skin on the library: its tokens and the components' styles, rendered on the click-through's screens and on the
component sheet. A concept that needs a different component changes the library, not one screen.

1. **Spread wide:** three concepts far apart, each with its own components, density and layout. Tokens alone don't
   make a direction. Start from the product's own metaphor, not the median look.
2. **Vary within the pick:** about four variations, on the owner's brief. A brief that names a real practice gives
   variants something to get right.
3. **Go fast:** quick variations on two screens (the busiest and the densest), lint only between picks.
4. **One variant per idea in the owner's critique,** not one merged version.
5. **Choose the typefaces before converging:** a round of faces for the interface text, not only the headers, once
   the look is picked. Each face puts its baselines somewhere else, so every face change redoes the grid's nudges.
6. **Converge by measurement** once the look and the faces are chosen: the grid, the token lint, a phone width every
   round. Work on tokens from the start of this pass, so the nudges and the scaling test apply everywhere.

Write the concept's own rules down as checks (for a print concept: the key plate sits on the baseline grid; only
colour plates drift). The patterns from 3b are fixed here: the concept owns the skin, not the words or the patterns.

- **Before showing a round,** check each artboard's labels against the words list, and take the rationale off the
  artboards.
- **At the first round, check each concept against the product's name.** A concept from the subject and a name from
  elsewhere can both be right, but the owner chooses that knowingly, before rounds of refinement.
- **For an image tool, the interface's neutrality is a requirement,** because it changes how the work is judged. An
  owner's "love the colour, but not neutral enough" separates a colour from its quantity: keep it for what is active.
- **Check a typeface's licence** before it goes on a canvas or into a build. A face the owner names may not be
  web-licensed; a wordmark can be drawn once as artwork.
- **When the product makes artefacts, make the brand's with it,** in the owner's hands: their settings beat an
  agent's in minutes. It also tests the product (stage 1, the owner's own use).
- **For owners who aren't designers,** an unaided loop (variants scored by the panel, the best kept) reached a
  competent, conventional layout on one image tool. It needs a pull toward distinctiveness, since the panel only
  subtracts complaints: keep one far-out variant each generation, and have the panel judge the interface, not the
  picture.

Output: a provisional system (the look, a palette, a type scale, the few components needed to draw screens, each with
its size and the space after it in whole lines).
Gate: the owner picks.

## Stage 5a: mockups

1. **Every screen and its states,** on the canvas, linked as a click-through. Draw the states with the screens.
2. **Measure every round:** render the canvas mirror, check the grid and frame fit, screenshot, then show.
3. **Persona runs on the goals, on the click-through.** On one project nothing tested finding things until the
   build, and most of its failures were findability. Run them here, typical first, before the system is formalised.
4. **List the content decisions drawing made.**
5. **A spacing note changes a component, never one context.** If the note needs a size the contract lacks, add a
   component to the contract. The grid check sees text inside boxes too (a drop-down's value), so a box that puts its
   text off the grid shows up in every place it's used.

The owner's eye catches what no check does: a gesture with two meanings, a misread request. Make looking cheap.

Output: the screens, persona results, decisions.
Gate: the goals pass on the mockups, or the misses are understood.

## Stage 5b: first impressions

A reviewer with no context sees one screenshot (`peeper impression`). They do a five-second test (what is it, who is
it for, what first), pick five reaction cards and rate trust if the screen asks for money. Run a few key screens,
three reviews each. A point raised in two of three is a finding. Act on trust, comprehension and errors; deliberate
style is the owner's. Beside the neutral reviewer, give each archetype a situation mask (its role and situation, no
demographics). Demographic variants are optional and reported as hypotheses; locale only for products that span
languages.

Output: findings and their fixes.

## Stage 5c: the formal system

After the mockups and first impressions, not before. The components and their states exist since stage 3e; this stage
writes the rest down:
- tiers of tokens;
- the concept's rules as checks;
- patterns, voice, and DESIGN.md for agents.

Use `peeper system <name.tokens.json> --css … --out …` (`docs/design-system-practice.md`). Sizes and spaces in rem on
the owner's grid, with a type scale from one ratio, such as √φ (1.272). Moving to tokens should move nothing: check
that with a screenshot diff.

## Stage 6: the build

1. **The real interface is the click-through,** on the formal system: no port. Fake the hard services behind a seam:
   seeded data, a simulated payment provider, an email log, local files. There is no throwaway prototype stage,
   because building is as fast as prototyping.
2. **A smoke script:** one scripted path per goal reaches its success check, and no check passes on the start page
   (`homunc smoke` checks the second half, and each start page, without a model; `homunc init` writes the folder).
   Keep the playtest in the app's own repository, with no machine's paths in it (a `playtest/` folder: the goals'
   builder, a reset, a warm-up, the smoke check, a runner, a cloud setup), so the same goals run on a laptop and in a
   cloud session, and on the old and the new interface alike.
3. **Persona runs on all goals, one seed.** Serve a frozen build (`vite build` into a temp folder, then
   `vite preview`), so edits don't reach a running batch.
4. **`peeper words`, `homunc handoff`,** then fixes ranked by the handoff. Rerun what each fix touches.
5. **Check against a reference** when the owner wants to know how good "good" is:
   - a **control:** the same pitch built from one prompt, no process;
   - a **reference app,** well researched and known for its design, such as a public service's published
     prototypes.
   Same personas, same model and effort. Compare rates, since goal counts differ.
6. **Three seeds** before calling the build done.

Output: the build, its results against the baseline or the reference, the handoff.
Gate: the owner's call, on the results.

## Stage 7: live

Swap the fakes for real services. Run the same goals as regressions.

## The feature pass: a new feature in a running app

Most work on a running app is a feature or a workflow, not a redesign. The pass runs the stages' tests on what the
feature touches, every time one is added, so its layout is tested rather than guessed.
1. **Goals.** Add the goals the feature serves; the owner confirms them (stage 1). Write its flow and show it to the
   owner before anything is walked (stage 3).
2. **Cards from the app,** not written by hand: from its schema, its routes or its menus, so a rerun picks up every
   new and renamed setting. The feature's cards are sorted with the ones they will sit among.
3. **An open sort on the feature's own settings or actions:** its groups, and what is missing or unneeded.
4. **A closed sort onto the places the app has** (its sections, menus, screens): where people would look for the new
   thing, not where it was easiest to put. For a workflow, then the tree test on the goals it touches and the flows
   walkthrough.
5. **The name test** on new and renamed labels (stage 3c).
6. **The layout regenerated** by the rules in stage 3d, the owner's decisions applied last. The split-pairs check,
   then the goals the change touches rerun.

Output: the sort's report, the name test, the regenerated layout.
Gate: the owner looks at the screen, and confirms or drops each missing and unneeded item.

A pass costs about 27 calls for the sort and about 2 a task for the name test. The layout step is a project script
for now, not a command. `peeper layouts` ranks arrangements of a screen's movable blocks by first click, a related
check.

## Costs (Opus 5.5 at low effort)

| Step | Calls |
|---|---|
| Tree test, all goals, one seed | about 110 |
| Flows walkthrough, all goals | about 360 |
| A persona goal run | 10 to 40 (one per action) |
| A goals batch, 24 goals × 2 personas | about 500 to 1,000 |
| First impressions, a screen × 3 | 3 |
| Card sort, a set: 3 archetypes × 3 seeds, open (free and capped) and closed | 27 |
| Name test | about 2 a task and archetype |
| Lints, words, clutter, grid, legibility | none |

Two batches can run at once on an 8 GB laptop (about 0.5 GB each). Three cannot, and neither can anything running ML
models.

## What the process can't see yet

- **Learning.** Personas are always first-time users. A dense layout pays off for regulars, which first-time runs
  undervalue, and a redesign's existing users carry the old app's habits. Habits in the archetype are the partial
  correction; a redesign mode (an expert inventory, changes labelled anchor, bridged or free, a migrating-user
  archetype) is proposed and not built.
- **How much people disagree.** Every sorter is the same model, so sorts agree more than people do. On one app's 41
  sets, three sorts (one per archetype) correlated r 0.89 with the other six. People need about 15 sorters for 0.90
  against a full sample of 168 (Tullis and Wood 2004, in Nielsen's reanalysis), not quite like for like. Two sorts by
  different archetypes agree nearly as well as two by the same one (adjusted Rand 0.60 against 0.70). Read "80 % keep
  these together" as the model's consensus. Sorts by more than one model would help.
- **Pixels.** Contrast is read from CSS, so blend modes and images behind text don't count.
- **Whether the words pass works,** until the A/B test runs.
- **Real people.** All of this is synthetic. Where an owner has users, their triage outranks a persona.

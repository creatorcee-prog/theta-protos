# Round 4 build: crew-4.html

New file: `variants/crew-4.html`. It builds on `crew-3.html` (71/100, and the owner said "more readable, but
less interesting"); the other variants are untouched.
Shots: `shots.js` into the scratchpad `olab-build4`. Both sizes ran at 60 fps with no page errors.

The aim was to keep the readable 2D tree and add life and power without bringing the clutter back.

## Broken items fixed

- **The busy count contradicted the faces.** Counts now come from the same three states that draw an awake,
  working face (`assigned`, `work`, `hand`). Workers no longer blink, so shut eyes only ever mean asleep. A
  cheering worker is counted as free (its job is done) and has happy ^ ^ eyes, not shut ones.
- **Calm showed full load.** Every crew now has 3 workers at every load, and load caps how many may work
  at once: Calm 1, Working 2, Flat out 3. Switching to Calm puts the least-finished jobs down at once, and those
  workers go to sleep. The Calm shot reads "2 of 9 workers busy", with sleeping faces and drifting z's.
- **The bob collided with the bar.** There's no vertical bob while working any more: motion is lean and tilt
  only, and the hop (on saving) and the cheer only go up. Bars sit 1.38 r below each body, and rows are 48 px
  apart, so nothing reaches the row above.
- **Trace lines nearly invisible:** Trace wires are now 1.6 px at 20% (they were 1 px at 8%), and packets draw
  a long trail.
- **Wasted space on desktop:** the crew is always three rows, so the stage height is fixed and fills the
  desktop frame. It no longer shrinks at Calm.

## The four asks

1. **Theta is the hero, two to three times bigger.** The radius went from 29 to 56 (about 2.2 times an agent).
   It's a deep blue orb lit from the upper left, with a shell of Theta's own light dots and a crisp rim. It
   breathes at a pace set by load (slow at Calm, quick at Flat out), and its glow grows with load. Each returned
   result brightens the body, the rim and the dots, and swells it slightly, then it settles.
2. **Load changes the pace.**
   - Job time is 8 s, 4.6 s or 2.4 s.
   - Theta sends a job every 5.5 s, 1.3 s or 0.26 s.
   - Packets travel at ×1.6, ×1 or ×0.6.
   - Every motion (sweeps, tilts, dot shells, dotted-line flow) runs at ×0.5, ×1 or ×1.9 tempo.

   At Calm most of the crew sleeps. At Flat out, switching sends a burst of jobs at once (staggered, not in
   lockstep), and extra jobs queue as outlined dots **stacked on the thread just above each agent**, up to 4.
3. **One designed family, with thicker, higher-contrast lines.** Every character is now a flat colour fill with
   a 2 to 2.6 px dark outline and dark eyes, in one style:
   - Marble: a round body with the family's swirl and a glint.
   - Forms: a rounded block cut into tiles. Workers also have a loose tile floating over their head.
   - Default dots: a scalloped body made of dots.

   Agents are the big members of the family (radius 25, up from 16) with calm faces, and they get drowsy when
   their whole crew is asleep. Workers are the small members (radius 12.5), and only workers are lit by their
   step.

   Props and folders use the same outlined style. The folder now has a back with a tab, a page and a front flap.
   Wires went from 1.25 px to 2 px at 42%, and packets have dark outlines.
4. **Moments of delight:**
   - A worker cheers (a double hop with happy eyes and a smile) when its file lands.
   - The folder flap dips open, a page peeks out, and a few sparks pop over it.
   - Sleepers let a z drift off.
   - A worker says "o" and looks up when a job arrives.
   - The agent swells slightly as jobs and results pass through it.

## Kept from crew-3

- The tree layout, the side spine with arms, threads that land on the avatar tops, fill-only cards, file-name
  fitting with 12 px clear, the wrapping ticker, the phone key row and the sticky phone stage.

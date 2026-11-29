# Round 3 build: crew-3.html

New file: `variants/crew-3.html`. It builds on `crew-2.html` (68/100); the other variants are untouched.
Shots: `shots.js` into the scratchpad `olab-build3`. Both sizes ran at 60 fps with no page errors.

The aim was **restraint and finish**: fewer elements drawn better, workers big enough to read, and one rhythm
that speeds up with load.

## Broken items fixed

- **Phone status line cut off:** the ticker now wraps instead of ellipsizing, and the per-agent summary is
  short: "Trip planner: 3 working, 0 free, 0 waiting".
- **Threads running along card borders:** the cards have no outline any more (a fill one step lighter than the
  stage). Each Theta thread ends with a vertical approach and lands on the top of its agent's avatar.
- **Empty area under the cards:** the canvas height is now computed from the crew size (1, 2 or 3 rows), so
  the cards end just under the folder at every load. Calm is a short picture, not a tall one with a gap.

## Top three changes from the grade

1. **The workers are the subject.** The body radius went from 11.5 to 17.5 px, and from 14 to 21 px on desktop.
   There are at most 3 per agent, in one column, so each act-out reads:
   - **Search:** a 16 px magnifier sweeps and the pupils follow it.
   - **Read:** a page that turns over.
   - **Write:** ink lines drawn under a proper pen.
   - **Saving:** a squash-and-stretch hop with a small smile.

   The eyes now have pupils that look at the work. Free workers shut their eyes.

   On Theta's size, the round 2 and round 3 graders disagree, so I took a middle path: radius 29 px (it was 48;
   round 1 had 33), 110 dots instead of 200 to 300, and **the only glow on screen**. The agent halos are gone.
2. **Load changes the pace, not only the headcount.** Each load sets:
   - how long a job takes (9 s, 5 s or 2.6 s)
   - how often Theta sends one (every 5 s, 1.6 s or 0.3 s)
   - how fast packets travel (×1.5, ×1 or ×0.62)
   - the tempo of every motion: sweeps, scribbles, avatar turns and Theta's breath (×0.6, ×1 or ×1.9)
   - Theta's glow (brighter at Flat out, and it pulses on each result)

   At Flat out, Theta sends jobs faster than the crews can take them, so **jobs queue as dots beside each
   agent** (up to 4). At Calm, workers sit free with eyes shut for long gaps. Headcount still changes (1, 2, 3),
   but now it's the smaller part of the difference.
3. **Geometry:**
   - Each lane has one spine on its left edge, with an arm to each worker and a short run to the folder. The
     props sit on the right, at least 12 px from the card edge at 390 px.
   - File names are short, and the font is fitted at layout so the longest name keeps 12 px clear of the card
     on each side.
   - No dead band (see above).

## Other cuts for restraint

- **Lines:** the Rail mode looked like plumbing, so it's replaced by **Trace**. Trace keeps the wires barely
  visible, and each packet draws a fading trail as it moves.
- **Removed:** the arrival rings, the agent halos, the second line of Theta stats, and the bracket wiring.
- **File in transit:** a small page tinted in the agent's color.

## Where I didn't follow the grade

- **Theta's size:** neither 2.5 times an agent (round 2) nor 60% of crew-2 (round 3). It's about 1.8 times an
  agent and clearly the top of the tree, while the workers, now bigger and the only characters, carry the motion.

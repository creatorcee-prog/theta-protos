# Round 5 build: crew-5.html

New file: `variants/crew-5.html`. It builds on `crew-4.html` (72/100); the other variants are untouched.

- **Shots:** `shots.js` into the scratchpad `olab-build5`. Both sizes ran at 60.5 fps with no page errors.
- **New check:** `docs/orbit-lab/countcheck.js`.

## The count bug, and proof it's fixed

Round 4 said the count was fixed, but it wasn't. Two states disagreed with their drawing:

- **Assigned:** counted busy, but drawn with no prop and no bar.
- **Cheering:** drawn awake, but counted free.

That is exactly the mismatch in `phone-t3000.png`.

**The fix:**

- **Fewer states:** a job now starts the moment it is assigned, so the `assigned` state is gone.
- **Busy until rest:** a worker stays `hand` (busy) while its page travels to the folder and while it cheers.
  It only rests after that.
- **The rule:** busy means exactly two states (`work`, `hand`). Both draw open eyes and a filled bar. Resting
  draws shut eyes and no bar at all.

**The proof:** `countcheck.js` loads the page at 390 px and 1280 px. At each size it samples 52 frames across
Working, Calm, Flat out and back to Working, including frames right after each switch.

- **What the page records:** each frame, it writes down what it actually painted. For each worker, that's
  whether a bar fill was painted and which eyes were drawn, recorded at the moment of painting. It also records
  the numbers it printed under each agent and under Theta.
- **What the check fails on:** a label that differs from the painted busy workers, a Theta total that differs
  from the sum, or a worker painted half busy (a bar with sleeping eyes, or open eyes with no bar).
- **Result:** `104 frames sampled, 0 mismatched`.
- **Can it fail?** I ran it on a mutant copy that leaves the `hand` state out of the label, the old bug class.
  It failed 78 of 104 frames.

## The grade's three changes

1. **The work is big, and you can follow the hand-off.** The last step is now the main event. The page the
   worker just wrote lifts off its hand, arcs over its head, rides the arm and the spine down the rail, and
   drops into the folder.
   - The page is 16 × 20 px at the start: a real sheet with a folded corner, a dark outline and lines in the
     agent's color. It shrinks slightly as it drops in.
   - The worker watches it go. When it lands, the folder flap opens, a page peeks out, sparks pop, and the
     worker cheers.
   - Job and result dots grew from 3.2 to 4.2 px, with dark outlines.
   - Workers grew from radius 12.5 to 14.5.

   Idle workers no longer turn brown. A resting worker is an **outline ghost**: just its family silhouette in a
   50% stroke of its color over the card, with shut eyes. Any fill of yellow at low alpha on a dark ground reads
   olive, so there's no fill at all, and it switches the instant the worker rests. The z glyphs are gone.
2. **One flat visual language.** Theta is now a calm gradient orb in the crew's style: the same dark outline,
   with light from the upper left. There are no dots, star speckle or glass rim. Two slow bands of light drift
   inside, like weather.
   - It's still the biggest thing on screen (radius 56, about 2.2 times an agent).
   - It breathes with load, and each returned result washes it lighter and swells it slightly.

   In the Show view, a dimmed lane now switches to a grey palette instead of fading its colors, so dimmed Money
   is grey, not olive. A canvas `grayscale` filter did the same, but it dropped headless fps to 2 to 4, so it was
   replaced.
3. **A truthful, clean phone layout.**
   - **Counts:** they match the drawing (above).
   - **Spines:** each spine is placed from the measured agent name, at least 10 px clear of the widest label,
     inside the card. Names are 13 px below 420 px width.
   - **Props:** props sit at 1.75 r, to the right of the body. The traveling page starts at the prop and arcs
     over the head, so it never crosses a face.

## Also

- **Desktop:** a "Files saved" panel in the sidebar lists the last six files with how long ago they landed.
  It's real status density, like the dashboard reference, and it fills the space the grade flagged under the
  sidebar. It's hidden on phone.
- **Legend:** updated (the hand-off; faded means resting).

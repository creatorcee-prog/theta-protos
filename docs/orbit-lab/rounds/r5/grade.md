# Round 5 grade: crew-4.html

Shots: `/tmp/claude-0/-home-user/0512b8a6-f7c0-58c1-8427-58304bef7203/scratchpad/olab-r5/` (26 PNGs + report.json). The page has no controls outside #load, #lines and #views, so shots.js covered them all.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 15/20 | `desktop-t3000.png`: the hierarchy reads in about 3 seconds (Theta on top, three agent columns, crews, folders), but the eye lands on the big speckled orb and then has to hunt through 9 tiny workers to see who is working. "What's moving" is a few 6 px dots on hairline threads. |
| Craft | 13/20 | `desktop-load-calm.png`: sleeping workers turn olive/brown (Money's crew looks muddy, not dimmed); the "z" glyphs and loose doc chips (`phone-t3000.png`, by Money worker 1) read as stray pixels; the Theta sphere is glossy and speckled while the agents are flat stickers, so the styles don't match. Props overlap bodies (`phone-views-trip-planner.png`, worker 3's paper covers its face). |
| Feel of work | 12/20 | `desktop-load-flat-out.png` vs `desktop-load-calm.png`: load changes the counts, the orb glow and how many are awake, but the work itself is a 20 px prop icon and a 50 px progress bar per worker. No visible handoff from worker to folder you can follow; at a glance it is a status board, not a crew in motion. |
| Legibility | 11/15 | `phone-lines-dotted.png`: the left branch rail runs into the "J" of Job hunter and the ":" before Trip planner at 390 px. Counts conflict with what is drawn: `phone-t3000.png` says Money "2 of 3 busy" but only one worker has a prop and bar, and Trip planner "0 of 3 busy" shows an awake worker. Labels otherwise don't clip. |
| Fits Theta | 11/15 | `desktop-t800.png`: each agent has its own family (Marble blob, Forms grid, petal flower) and color, on a calm dark ground, which is right. Theta itself is a sci-fi glass ball with a star field, a different visual language from its crew, and the cartoon faces lean toddler-toy rather than the restraint of `voice-orb-close.jpg`. |
| Performance | 10/10 | `report.json`: 60.5 fps desktop, 60 fps phone, no page errors. |

**Total: 72/100.** It is tidy and coherent, a clear step from a 50, but it does not stand next to the references: the orb reference wins on restraint, the dashboard reference wins on dense, legible status, and this sits between them with small, fiddly detail.

## Three changes worth the most points

1. **Make the work big and readable (Feel of work, First look, ~+6).** Give each busy worker one large, clear action (a visible file traveling along the rail into its folder, the folder filling), and let idle workers simply fade. Drop the 20 px prop chips and 50 px bars as the main carrier of meaning.
2. **One visual language (Craft, Fits Theta, ~+5).** Draw Theta in the same flat, clean style as its agents (a calm gradient orb like the reference, no star speckle), and dim sleeping workers by opacity/desaturation toward the background rather than toward olive/brown. Remove the "z" glyphs or make them deliberate.
3. **Truthful, clean phone layout (Legibility, ~+3).** Make "N of 3 busy" always match what's drawn (a busy worker always shows its action and bar). Move the branch rails clear of the agent labels at 390 px and stop props overlapping bodies.

## Broken

- Count/drawing mismatch: `phone-t3000.png` (Money "2 of 3 busy" with one visibly working; Trip planner "0 of 3 busy" with an awake, un-sleeping worker).
- Branch rail collides with agent labels on phone: `phone-lines-dotted.png`, `phone-t3000.png`.
- Prop overlaps worker face: `phone-views-trip-planner.png` (worker 3).
- Desktop leaves a large empty area under the sidebar (`desktop-t3000.png`), minor.

TOTAL: 72/100

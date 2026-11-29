# Round 3 grade: crew-2.html

Shots: taken with `shots.js` into a scratch folder outside the repo (desktop 1280 and phone 390, at 2x). The page has no controls outside #lines, #load and #views, so no extra clicks were needed. report.json: 60.5 fps on desktop and phone, no errors.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 14/20 | `desktop-t3000.png`: a clear top-down tree (Theta, then 3 agent cards, then crews and a folder) reads in about 3 seconds. But the Theta dot-sphere is the brightest and largest thing on screen while the work (the workers) is about 25 px and dim, so the eye lands on the boss and not on what is moving. |
| Craft | 12/20 | `desktop-t800.png`: the Theta-to-agent threads run along and into the top border of the Job hunter and Trip planner cards instead of landing on the avatars. There is an empty 80-130 px band under the cards (`desktop-load-calm.png` is worst). Worker props (doc, magnifier, pencil) are 8-10 px smudges. Rail mode's double strokes look like plumbing (`desktop-load-flat-out.png`). Clean palette and type otherwise. |
| Feel of work | 11/20 | `desktop-t800`/`t3000`/`t6000`: packets travel the threads, busy counts change, eyes shut when a worker is free, and the status line narrates the work, so there is cause. Load mostly adds rows of workers (`desktop-load-calm.png` vs `desktop-load-flat-out.png`). The pace, Theta's glow and how hard each worker moves barely change, so flat out doesn't look strained. |
| Legibility | 11/15 | `phone-views-trip-planner.png`: the status line is cut off ("1 starti..."). In `phone-load-flat-out.png`, "Card receipts.pdf" fills the card edge to edge and props touch the card borders. On desktop, every label is clear and nothing overlaps. |
| Fits Theta | 10/15 | `desktop-views-money.png`: each agent has its own family and color (green marble, gold grid, violet dots) on a dark, calm base, which is good. But next to `voice-orb-close.jpg`, nothing here is restrained: there are three glows, a sphere made of more than 200 dots and many props. The worker creatures are small dot clusters with eyes, not a character with the charm of `pixel-creature.jpg`. |
| Performance | 10/10 | `report.json`: 60.5 fps on both sizes, no page errors. |

## Total

68/100. It's solid and honest, but it isn't a reference. It reads as a well-made internal diagram, not as a hero visual in a top AI app. Nothing in it reaches the restraint of the voice orb or the information density of the agent-builder dashboard.

## Top three changes

1. **Make the workers the subject.** Make the workers 2-3 times bigger with readable act-outs (a clear magnifier sweep, a page flip, a pen stroke), and cut Theta's sphere to about 60% with one soft glow. The focal point should be where the work is happening, not the boss. (First look, Feel, Fits)
2. **Make load change the motion, not only the head-count.** At flat out, show faster packet cadence, queued packets waiting on each thread, a brighter or pulsing Theta and quicker worker loops. At calm, show slow breathing and long idle gaps. Right now `calm` and `flat-out` differ mainly by row count. (Feel)
3. **Fix the geometry.**
   - Land each thread on its agent avatar, not on the card's top border.
   - Remove the dead band below the cards.
   - Give props and file names at least 12 px of padding inside the cards at 390 px.
   - Wrap the phone status line or shorten it, never cut it off.

   (Craft, Legibility)

## Broken

- The phone status line is cut off with an ellipsis in the per-agent views (`phone-views-trip-planner.png`).
- The threads to the side agents overlap the card top borders (`desktop-t800.png`, `desktop-load-flat-out.png`).
- There is a large empty area inside the stage under the cards in every desktop shot, the worst in calm (`desktop-load-calm.png`).
- Nothing else is broken: no errors, and the worker counts add up in every shot I checked.

TOTAL: 68/100

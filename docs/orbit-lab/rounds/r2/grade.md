# Round 2 grade: variants/crew.html

Shots: `node docs/orbit-lab/shots.js docs/orbit-lab/variants/crew.html <scratchpad>/olab-r2` (26 PNGs, kept outside the repo).
The page has no controls outside #load, #lines and #views, so no extra clicks were needed.
Refs checked: voice-orb-close, voice-orb-phone, agent-builder-dashboard, four-glowing-stages, pixel-creature.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 13/20 | desktop-t800: the hierarchy reads in 3 s (Theta on top, three columns, crews, folders), but nothing pulls the eye. Theta's dotted orb is only ~1.5x an agent avatar, and the lower third of each column is empty track with a lone folder at the bottom. |
| Craft | 11/20 | desktop-load-calm and desktop-views-money: Theta's cyan orb gets an olive or green ring that changes from frame to frame, so it looks muddy, not designed. In phone-load-flat-out the file chips sit over the workers' faces and the white squares in transit look like stray pixels. The bracket boxes around the crews are thin, mismatched outlines. |
| Feel of work | 12/20 | desktop-t3000 vs desktop-t6000: workers swap tool glyphs and white squares slide down to the folder, and the ticker narrates it ("Money saved Nov statement.csv"). Load visibly adds workers (5, 10, 24 in desktop-load-calm, t800 and load-flat-out), but the motion is icon swapping, not a crew acting out steps. Packets are flat white chips with no rhythm you can follow, and Theta itself never changes with load. |
| Legibility | 10/15 | Labels are crisp at 390 px (phone-t3000), but phone-views-trip-planner truncates "Nov statement.c…". The worker step glyphs (pen, lines, magnifier) are about 8 px on phone and can't be read, and in phone-load-flat-out the chips overlap the faces. The legend falls below the fold on phone. |
| Fits Theta | 11/15 | desktop-t800: each agent has its own family (green glossy Marble, gold pixel Forms, purple Default dots) and its workers inherit it. That's the strongest part. The workers, though, are generic emoji faces, not small creatures of each family, and the dark, calm look is broken by the busy wiring at Flat out (desktop-load-flat-out). |
| Performance | 10/10 | report.json: 60.5 fps on desktop and phone, no page errors. |

**Total: 67/100.** It's a clear, honest diagram, a real step up in legibility from a 3D scene, but it isn't at reference level. Next to voice-orb-close it lacks a single calm, finished hero shape. Next to agent-builder-dashboard it lacks the status density and the grid discipline that make busy feel controlled. And the workers have none of the charm that pixel-creature shows a small flat character can carry.

## Three changes worth the most points

1. **Make the workers real characters and cut the chips.** Draw each worker as a small creature of its agent's family (a mini Marble blob, a mini pixel Forms block, a mini dot cluster) that acts out its step: it leans in and holds a lens, flips a page, or scribbles. Drop the separate 8 px document chips that collide with the faces. Worth roughly +6 across Feel, Craft and Fits.
2. **Give Theta the focal weight and kill the ring.** Make Theta about twice its current size, remove the olive or green halo ring, and have Theta respond to load (density, pulse rate, glow). Cut the empty run between the crews and the folders by pulling the folders up. Worth roughly +5 across First look and Craft.
3. **Turn the hand-off into one readable rhythm.** One packet at a time, colored by agent, with Theta → agent → worker → folder → back to Theta, and a small per-worker status or progress tick so you can tell idle from working at a glance. Worth roughly +4 across Feel and Legibility.

## Broken

- phone-views-trip-planner: the folder label "Nov statement.c…" is truncated.
- phone-load-flat-out and desktop-views-money: file chips and the white transit squares overlap the worker faces and the folder icon.
- desktop-load-calm, desktop-views-money and phone-lines-dotted: Theta's ring color varies (olive, green, slate) for no visible reason, and the Money agent's gold ring appears and disappears in the same way.
- desktop-t800: a dead vertical band of about 180 px between each crew and its folder at Calm and Working.

TOTAL: 67/100

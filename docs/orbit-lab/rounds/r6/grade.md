# Round 6 grade: crew-5.html

Shots: `/tmp/claude-0/-home-user/0512b8a6-f7c0-58c1-8427-58304bef7203/scratchpad/olab-r6/` (outside the repo).
report.json: desktop 60.5 fps, phone 60.5 fps, no page errors. The page has no controls outside #lines, #load and #views,
so shots.js covered every button.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 15/20 | `desktop-t6000.png`: the orb is plainly in charge and the three agent columns read at once. But the orb is so big and bright that it pulls the eye away from the workers, which are where the action is. The workers are small (about 60 px on a 1240 px stage) and their tool icons are about 30 px, so "what's moving" takes longer than 3 seconds. |
| Craft | 13/20 | `desktop-t800.png`: the agent avatars (green marble, gold grid, purple flower) are clean, and the palette is deliberate. Against that, the orb has a hard black outline and a flat cyan glow that look pasted on, not like the soft light in `voice-orb-close.jpg`. The L-shaped rails sit far left of the workers, which leaves dead space in each card. In `desktop-views-money.png`, the dimmed columns still show grey trace dots and a stray dot near the orb's right edge, which reads as litter. The tool icons (page, pen, magnifier) look like generic clip art. |
| Feel of work | 13/20 | `desktop-load-calm.png` vs `desktop-load-flat-out.png`: load clearly changes the scene (sleepy outlines vs every worker holding a tool, queue dots stacking on the threads), and the file log ticks. But the motion has no visible cause and effect in a still frame: a page sitting on the rail in `desktop-t800.png` (Trip planner, x≈1045) reads as a stray icon, not a delivery. In `desktop-views-job-hunter.png` the counts say "3 of 3 busy / 3 working" while all three workers hold no tool and are cheering. |
| Legibility | 11/15 | `phone-t6000.png`: names, counts and file names fit at 390 px without clipping. But in `phone-load-flat-out.png` the purple trace dot sits right against the "Trip planner" label, and the Job hunter thread dot is lost inside the orb's glow. On desktop the legend column is a paragraph of prose (`desktop-t800.png`), and the "Files saved" card is empty on first load. |
| Fits Theta | 11/15 | `desktop-views-trip-planner` / `phone-views-trip-planner.png`: each agent has its own avatar family and color, and its workers are mini copies, which is the right idea. The dark, rounded panels fit the app. But the cyan orb doesn't match the blue-white, cloud-like voice orb in the refs, and the cute faces plus the clip-art tools pull it toward a kids' app more than a calm assistant. |
| Performance | 10/10 | `report.json`: 60.5 fps on desktop and phone, no errors. |

## Total

**73/100.** It is solid and readable, but it is not at the level of the references. The orb's restraint doesn't match
`voice-orb-close.jpg`, and it lacks the grid discipline of `agent-builder-dashboard.jpg`. The workers, the actual
work, are too small to carry the scene.

## Three changes worth the most points

1. **Make the workers the stars (+5 to +6: first look, feel).** Shrink the orb to about 60% and soften it (no black
   ring, a blue-to-white cloud gradient, a softer glow). Double the worker and tool size, and drop the left
   L-rails so each worker sits on a short rail straight down to its folder.
2. **Make every movement show its cause (+4: feel).** A job dot should travel the thread, land on the agent, and hop
   to a specific worker, which picks up its tool. When it finishes, the page should travel visibly into the folder,
   the folder should bump, and the label should change. No page icon should sit still on a rail.
3. **Clean up the dimmed views and the state (+3: craft, legibility).** Hide queue dots and trace dots for agents
   that are filtered out. Make the counts match what the workers show. Keep trace dots off the labels on phone. Swap
   the desktop prose legend for a compact key, and show something in "Files saved" on first load.

## Broken

- The counts disagree with the picture: `desktop-views-job-hunter.png` says 3 working, but no worker holds a tool.
- The status dot color is wrong: in `desktop-lines-dotted.png`, "Theta gave Job hunter a job" has a purple dot. It
  should be cyan (Theta) or green.
- Filtered views leak grey trace dots in the dimmed columns and near the orb (`desktop-views-money.png`).
- In `phone-load-flat-out.png`, a trace dot touches the "Trip planner" label.
- "Files saved" is an empty card at t=800 ms (`desktop-t800.png`).
- The file log shows five entries all stamped "now" (`desktop-views-job-hunter.png`), so it bursts instead of
  keeping a rhythm.

TOTAL: 73/100

# Round 4 grade: crew-3.html

Shots: run outside the repo (scratchpad `olab-r4/`), 26 PNGs + report.json. The only controls are the #load, #lines and #views buttons, which shots.js covers, so no extra clicks were needed.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 14/20 | `desktop-t3000.png`: the hierarchy reads at once (Theta orb at the top, three columns, workers, folder). But the orb is small and the three agent cards are as heavy as it is, so there is no single focal point. Six to nine faces, bars and file chips all compete. |
| Craft | 13/20 | `desktop-t6000.png`: a clean palette and good type. But the agent avatars are tiny (about 60 px) next to large worker faces, so the hierarchy is inverted. The left tree rails are 1 px and low contrast, and the folder icons are flat boxes. `desktop-views-trip-planner.png`: the middle worker bobs up into the first worker's progress bar, which makes the spacing uneven. |
| Feel of work | 12/20 | `desktop-lines-trace.png`: packets travel Theta, then agent, then worker, then folder, and tool chips (lens, doc, pen) change with the step, so there is cause. Load mostly adds workers rather than speeding anything up (`desktop-load-calm.png` vs `desktop-load-flat-out.png`). Calm shows "3 of 3 workers busy", so calm looks maxed out. The rhythm is a slow cycle of small sprites, not a crew at work. |
| Legibility | 12/15 | `phone-t3000.png`: all labels are readable at 390 px with no clipping, and the legend becomes an inline key. Thread lines in Trace mode almost vanish (`desktop-load-flat-out.png`, Job hunter branch). The status counts contradict the faces (see Broken). |
| Fits Theta | 10/15 | `desktop-t800.png`: the dark, calm look fits. The avatar families (Marble glass ball, Forms tile, Default dots) carry through to the workers, which is good. Next to `pixel-creature.jpg` and `voice-orb-close.jpg`, the creatures read as clip-art: generic googly eyes on every family, and the Marble agent is a smudge, not a designed avatar. |
| Performance | 10/10 | `report.json`: 60.5 fps on desktop, 61 on phone, no page errors. |

## Total

71. It is a tidy, legible diagram, clearly better than a sci-fi render on clarity. But it does not stand next to the references: there is no restraint like the voice orb's, no density-with-order like the dashboard's, and no characterful mascot design.

## Top three changes

1. **Make Theta the hero.** Make the orb two to three times bigger with a calm breathing light that brightens on each returned result. Shrink the workers to small creatures so the order is Theta, then agents, then workers.
2. **Make load change the rhythm, not just the headcount.** Calm should have idle or sleeping workers and slow packets. Flat out should have faster steps, queues stacking beside agents, a brighter orb and hurried motion. Fix the busy counts so they come from the faces.
3. **Redraw the characters as a designed family.** Use real agent avatars at legible size (the Marble swirl, the Forms tile, the Default dot cluster). Workers should be small, flat mascots with their own silhouettes per family instead of the same googly eyes, with chunkier, higher-contrast rails and proper folder or file icons.

## Broken

- **Busy count contradicts the faces.** `desktop-views-job-hunter.png`: the header says "3 of 3 busy" and the footer says "3 working, 0 free", but the third Job hunter worker has its eyes shut (free) and no tool. "9 of 9 workers busy" is shown at the same time.
- **Calm shows full load.** `desktop-load-calm.png`: "3 of 3 workers busy" and "1 of 1 busy" on every agent.
- **Worker bob breaks the layout.** `desktop-views-trip-planner.png`: the bob pushes a worker into the bar above it.
- **Trace lines nearly invisible.** In Trace mode the branch lines to idle agents almost disappear (`desktop-load-flat-out.png`).
- **Wasted space on desktop.** About 350 px of empty space sits below the stage at 1280 width.

TOTAL: 71/100

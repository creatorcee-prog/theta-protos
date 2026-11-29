# Round 1 grade: engine-room.html

Shots: `rounds/r1/shots/` (30 PNGs + `report.json`). Refs: all five in `refs/`.
`report.json`: desktop 17.5 fps, phone 24.5 fps, no page errors.

## Scores

| Area | Score | Evidence |
|---|---|---|
| First look | 11/20 | `desktop-t3000.png`: the cyan core is the brightest thing, but three equally loud neon blooms and ~14 pill labels compete with it; file pills ("Card receipts.pdf") get the same visual weight as agent pills ("Money"), so you can't tell in 3 seconds who's in charge vs. what's a file. The "Money" label sits on Theta's core, not on Money. |
| Craft | 9/20 | `desktop-lines-cable.png`: the cable conduit renders as a chunky white stair-stepped bar that reads as a glitch. `desktop-load-flat-out-9-8-7-.png`, `desktop-views-side.png`: pink and yellow blooms blow out to white and smear into each other (muddy, not soft like `voice-orb-close.jpg`). Glows clip hard at the frame's right edge (`desktop-t800.png`). Two empty grey circles at the top of the phone frame look like leftover placeholder. |
| Feel of work | 12/20 | `desktop-load-calm.png` vs `desktop-load-flat-out-9-8-7-.png`: load does add workers and brightness, and the conduits with relay boxes suggest flow. But the whole thing tumbles on auto-spin, so most motion is the camera, not the work; workers are dots scattered on rings with no visible step or cause. |
| Legibility | 8/15 | Overlaps: "Job hunter files" over "Remote PM jobs.csv" (`desktop-load-flat-out-9-8-7-.png`), "Money files"/"Image 2.png"/"Card receipts.pdf" stacked (`desktop-t3000.png`), "Money"/"Trip planner files"/"Nov statement.csv" pile-up (`desktop-views-side.png`), "+1" badge and the Money cluster clipped at the left edge in the Low view (desk montage, `desktop-views-low.png`). Labels clip at the right edge ("Trail map.pdf", `desktop-load-flat-out-9-8-7-.png`). The stats line under "Theta" is cut off by the viewport in every desktop shot. |
| Fits Theta | 6/15 | `desktop-t6000.png`: saturated neon magenta/gold/cyan sci-fi rendering is the opposite of the calm, restrained look the voice-orb refs set. Agents are generic glow balls with rings, not their own avatars (Marble, Forms, Default dots); only hue tells them apart. Header copy ("Rebuilt from your 5/10 and the three reviews") is dev notes, not product. |
| Performance | 4/10 | `report.json`: 17.5 fps desktop, 24.5 fps phone, both under 30. No page errors. |

**Total: 50/100**

Nothing here stands next to the references: the voice orb wins by restraint and this loses by excess; the
dashboard wins by grid and labels and this has floating, colliding labels.

## Three changes worth the most points

1. **Cut, then cut again (First look, Craft, Fits Theta, ~+12).** Stop the auto-tumble (fixed hero angle,
   gentle drift at most), drop bloom intensity by half so nothing blows out to white, keep glows inside the frame,
   and show file names only on tap or for the one file being written right now. Agent names stay; file pills go.
2. **Lay labels out, don't float them (Legibility, ~+5).** Collision-avoid labels in screen space, clamp them
   inside the frame with a margin, make agent labels a step bigger/bolder than anything else, and fix the clipped
   stats line under "Theta".
3. **Give each agent its avatar and each worker a visible job (Fits Theta, Feel of work, ~+8).** Render Job
   hunter / Money / Trip planner in their own avatar style instead of identical glow-balls, and make a worker's
   step readable (a worker travels to the folder, a file appears, a result runs back up the conduit) so motion has
   a cause. Then budget the frame: fewer particles and blur passes to reach 30 fps headless.

## Broken

- Fps under the 30 floor on both sizes (17.5 desktop, 24.5 phone).
- Phone (390 px): every control press scrolls the visual fully off screen (`phone-lines-*.png`,
  `phone-load-*.png`, `phone-views-*.png` show only the control panels), so you can't see what a button changed.
- Cable conduit renders as a blocky white staircase (`desktop-lines-cable.png`).
- "Money" label drawn on top of Theta's core in several frames (`desktop-t800.png`, `desktop-t6000.png`).
- Stats line under the "Theta" caption is clipped in every desktop shot.
- Empty grey circles in the phone frame's top corners look like unfinished placeholders.

TOTAL: 50/100

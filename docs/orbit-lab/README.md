# Orbit lab: grade, rebuild, repeat

The orbit tree shows Theta, its agents and their workers working together. This folder holds a loop that
grades it until it passes:

1. A **grader** agent grades a variant.
2. Below 90, a **builder** agent gets the report and makes the next version.
3. A new grader grades that version. A fresh one each round, so it doesn't warm to work it has already seen.
4. At 90 or above, it goes to the main session. That session checks the shots itself, then shows the owner.

The loop stops after **4 rounds** even if nothing passes, and the best version goes to the main session with
its scores. The owner gives the final grade, not the loop.

## Files

| Path | What |
|---|---|
| `variants/*.html` | One page per approach. `engine-room.html` is version 5, the 3D one. |
| `refs/` | The owner's reference images (see below). |
| `shots.js` | `node docs/orbit-lab/shots.js <variant> <out>`: desktop and phone screenshots at 3 moments, every line, load and view button, then fps and page errors in `report.json`. |
| `rounds/rN/` | Each round's `shots/`, `grade.md` and `build.md`. |

## References

These set the bar. They aren't templates to copy.

- `voice-orb-phone.jpg` and `voice-orb-close.jpg` show another assistant's voice orb: one calm shape, soft
  light and no clutter. They show how much restraint looks finished.
- `agent-builder-dashboard.jpg` is a dense multi-agent dashboard. It's legible because everything sits on a
  grid with labels and status.
- `four-glowing-stages.jpg` shows four glowing orbs joined by strands, each with its own color and name. It's a
  stock image (watermarked), so use it for mood only.
- `pixel-creature.jpg` is a pixel mascot. It shows that a small, flat, cartoony character can carry a brand.
  It's another product's mascot, so take the idea, never the character.

## Approaches the builder may take

- **3D engine** (`engine-room.html`): a reactor core, conduits and orbiting workers.
- **2D, stationary, cartoony.** It doesn't spin: a flat diagram made of characters, where each agent is drawn
  in its own avatar family (Marble, Forms, Default dots) and workers are small creatures acting out their
  step. It's closer to open-source mascot art than a sci-fi render.
- **The builder's own idea,** if the grade report points somewhere better.

Each approach is its own file in `variants/`. A new approach doesn't overwrite an old one.

## Rubric (100 points, 90 passes)

90 means frontier level: it could ship in a top AI company's app today, next to the references above.

| Area | Points | 90+ looks like |
|---|---|---|
| **First look** | 20 | You get it in 3 seconds: who's in charge, who's working, what's moving. One clear focal point. |
| **Craft** | 20 | Clean edges, a deliberate palette, no muddy glows, no stray pixels. Every element looks designed, not left over. |
| **Feel of work** | 20 | It feels like real machinery or a crew at work: motion has cause and rhythm, and load visibly changes it. |
| **Legibility** | 15 | Every label is readable, never overlaps or clips, and works at phone width (390 px). |
| **Fits Theta** | 15 | Agents look like their own avatars (style, color), and it fits the app's dark, calm look. |
| **Performance** | 10 | 30+ fps in `report.json` (a headless browser with no GPU, so a real phone runs faster), no page errors. |

Calibration: past outside reviews scored version 4 at 65 to 72. The owner gave it 50. A grader that hands out
85+ needs to say what puts it level with the references. A score near the owner's is worth more than a
generous one.

## Grader brief

> You're grading `docs/orbit-lab/variants/<VARIANT>.html`, a visual showing an AI (Theta) with 3 agents and
> their workers at work. Run `node docs/orbit-lab/shots.js docs/orbit-lab/variants/<VARIANT>.html
> docs/orbit-lab/rounds/r<N>/shots`, then look at every screenshot and at the images in
> `docs/orbit-lab/refs/`. Read `docs/orbit-lab/README.md` for the rubric and calibration. Don't read the
> builder's notes or earlier grades. Score each area with one line of evidence (name the screenshot). Then give
> a total, the three changes that would add the most points, and anything broken. Be harsh: 90 means it
> stands next to the references. Write it all to `docs/orbit-lab/rounds/r<N>/grade.md`, and make the last line
> `TOTAL: <n>/100`. Don't edit the variant.

## Builder brief

> Read `docs/orbit-lab/README.md` and `docs/orbit-lab/rounds/r<N>/grade.md`. Make the next version in
> `docs/orbit-lab/variants/`: improve the graded file, or start a new approach if the grade says the approach
> itself is the ceiling. Use one self-contained HTML file, no outside images, and only real Theta names
> (Theta, Job hunter, Money, Trip planner, and real file names). Don't copy any reference. Check it with
> `shots.js` and look at the shots before you finish. Write what you changed and why to
> `docs/orbit-lab/rounds/r<N>/build.md`. Don't grade your own work.

## Running it (main session)

For round N: a grader agent runs with the grader brief. If `TOTAL` is under 90 and N < 4, a builder agent runs
with the builder brief, then round N+1 starts with a new grader. On a pass, or after round 4, the main session
looks at the shots, publishes the best variant to the orbit-tree artifact, and reports each round's score to
the owner.

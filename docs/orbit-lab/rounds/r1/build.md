# Round 1 build: crew.html

New file: `variants/crew.html`. `engine-room.html` is untouched.

## The approach, and why it changed

Round 1 lost most of its points to things the 3D approach causes: camera tumble posing as work, labels floating
in projected space and colliding, bloom blowing out, and 17 to 25 fps. Patching those would still leave a
reactor that doesn't fit Theta's calm look. So this round takes the README's second approach: **2D, stationary,
cartoony.** Nothing spins as a scene, and every position is laid out on a grid, so labels can't collide.

## What's on screen

- **One focal point.** Theta sits at the top center: the largest thing, a dot sphere (Default dots) in its own
  cyan, with a soft halo kept inside the frame. Its name sits above it, so no line runs through a label.
- **Agents in their own avatar families and app colors** (from `web/features/agents.js`): Job hunter is a Marble
  (green glass with light turning inside), Money is a Form (a yellow lattice cube) and Trip planner is Default
  dots (violet). Each has a lane, a calm rounded panel like a dashboard column, with its name and worker count.
- **Workers are little characters** in their agent's family (a glass marble, a rounded tile or a ring of dots)
  with eyes that blink and look at the work. Each one acts out a step: **search** (a swinging magnifier, eyes
  scanning), **read** (holds a page), **write** (lines appear on the page under a pen), then **hand in** (a hop).
  They're original shapes, not the pixel creature: no legs and no blocky silhouette.
- **Motion with a cause.** When a worker hands in, a result dot runs up its wire to the agent, which pulses, and
  a page runs down to the folder, which bumps while its label changes to the file just saved. Agents batch
  results and send them up the curve to Theta, which ripples. Theta sends cyan jobs down to agents.
- **Load changes the crew**: Calm (2, 1, 2), Working (4, 3, 3), Flat out (9, 8, 7). More workers, a faster step
  cycle, more traffic and a quicker Theta.
- **Only one file name per agent**, the last one saved, under its folder. Real names: Cover letter.docx,
  Card receipts.pdf, Zion itinerary.md, and so on. Names are short enough for the 390 px column, and
  `fit()` ellipsizes as a backstop. At 390 px none needed it in the shots.
- **A one-line ticker** under the stage says what just happened ("Money saved Card receipts.pdf", "Theta gave
  Job hunter a new job"). With Show set to one agent, it lists that crew's steps ("2 writing, 2 reading,
  3 searching").

## Controls

- **Load:** Calm, Working, Flat out.
- **Lines:** Thread (a hairline), Dotted (flowing dots) or Rail (a double track). The same style is used for
  every wire.
- **Show:** All, or one agent. The others dim to a quarter, and its lane gets an outline in its color.
- **Phone:** the header, stage and all three control rows fit in 844 px, and the stage is `position: sticky` as a
  backstop, so pressing a control never scrolls the visual away (see the `phone-load-*`, `phone-lines-*` and
  `phone-views-*` shots).

## Craft and performance

- Flat canvas 2D at device pixel ratio with no `shadowBlur` and no bloom. Halos are low-alpha radial fills
  clamped to the avatar.
- Colors are CSS tokens read by the canvas. The product copy has no dev notes.
- `shots.js`: 60.5 fps desktop, 61 fps phone, no page errors.

## Fixed during the build (seen in my own shots)

- `mixW()` returned `rgb()` strings that `rgba()` then parsed as hex, which turned some packets into black dots.
- Theta's arrival ripple crossed its sub line on phone. The ripple is smaller now and Theta sits lower.
- The wiring drew a tall empty box under short crews. Each crew's bottom wire now sits under its last row.
- The Money lattice read as a checkerboard. Back cubes are brighter and the squares rounded.
- Job hunter workers' belly glow read as a frown. It's now a glint arc.
- File names ellipsized at 390 px. They're shorter now.
- Ripples from dimmed agents showed in the focus view. Now they don't.

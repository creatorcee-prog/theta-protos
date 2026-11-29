# Round 2 build: crew-2.html

New file: `variants/crew-2.html`. It builds on `crew.html` (67/100), which is untouched.
Shots: `shots.js` into the scratchpad `olab-build2`. Both sizes ran at 60 fps with no page errors.

## Top three changes from the grade

1. **The workers are real characters, and the chips are gone.** Each worker is a small creature of its agent's
   family:
   - Job hunter: a glass marble with green light pooled at the bottom and a glint.
   - Money: a block of nine shimmering gold tiles (the Forms lattice in miniature).
   - Trip planner: a turning ring of violet dots.

   Each one acts out its step with body language and one prop, held on the **outer** side, away from the faces
   and the wires:
   - **Search:** it leans and sweeps a magnifier up and down, and its eyes follow the lens.
   - **Read:** it holds a page, eyes down, and the pages turn over.
   - **Write:** it scribbles wavy lines in its agent's color under a pen, bobbing as it writes.
   - **Saving:** it hops as the file leaves.

   The 8 px chips are gone. The file in transit is now a small page in the agent's color that travels on the
   wires, never across a face.
2. **Theta has the focal weight, and the coloured rings are gone.** Theta's radius went from 32 to 48 (about
   2.5 times an agent). It still uses Default dots in its own cyan, with larger dots. All arrival rings (the
   olive, green and slate ones) are removed, from Theta and from agents. An arrival now brightens the avatar's
   own glow in its own color.

   Theta responds to load. Calm has 170 dots, a slow turn, a slow breath and a dim glow. Flat out has 300 dots,
   a faster turn and breath, and a brighter glow. The two dot sets crossfade when the load changes.

   The dead band is gone. The folder now sits one row under the last row of workers. The whole picture is
   re-centred in the stage for the current crew size, and slides there smoothly when the load changes.
3. **One readable rhythm per job.** Every job makes the same round trip, and each hop has a cause:
   - Theta sends a job (a dot in the agent's color) down the curve to the agent it picks, the one with the most
     free workers.
   - The agent passes the job down the spine and along an arm to a free worker.
   - The worker searches, reads, then writes.
   - The page goes back along the arm and down the spine into the folder, which bumps while its label changes.
   - A result dot climbs the spine to the agent, then the curve to Theta, which glows.

   Each worker has a **progress bar** under it, which fills in its agent's color. A free worker has an empty grey
   bar and its **eyes shut**, so idle and working read at a glance. Live counts add status density: "3 agents ·
   12 of 17 workers busy" under Theta and "5 of 6 busy" under each agent.

## Broken items fixed

- **Truncated file name** ("Nov statement.c…"): the file label font is now chosen at layout so the longest name
  in any lane fits its column, and names are short. No label is ellipsized in any shot.
- **Chips and transit squares over faces and the folder:** the chips are gone. Each lane's wiring is now **one
  centre spine** with a short arm to each worker. Workers sit in two columns either side of the spine, so
  packets travel only through the gap between the columns.
- **Theta's and Money's rings changing color:** the rings are gone (see 2).
- **Dead vertical band:** gone (see 2).

## Other changes

- **Wiring:** the bracket boxes are gone. A spine with arms is calmer at Flat out and works like a dashboard
  tree.
- **Crew sizes:** Calm 2, 1, 1; Working 4, 3, 3; Flat out 6, 6, 5. The cap is 6 so each creature gets about a
  42 px cell on phone and its prop is readable. Nine per lane forced the 8 px props the grade called
  unreadable.
- **Load switch:** when you raise the load, new workers arrive already working and Theta sends the next job at
  once, so the change is visible in the next frame, not a few seconds later.
- **Phone key:** the legend fell below the fold on phone. The phone header now shows a one-line key (Theta,
  agents, workers, folders) in place of the subtitle. The full legend stays on desktop.
- **Ticker:** when you focus one agent, the ticker lists what its crew is doing (for example "3 searching,
  1 writing, 1 starting, 1 free").

## Where I didn't follow the grade

- The grade's change 3 asks for "one packet at a time". I kept one packet **per job**, with jobs overlapping,
  because otherwise Flat out couldn't look busier than Calm and load would stop changing the motion. Each
  packet still follows the same single route, so you can follow any one dot from start to end.

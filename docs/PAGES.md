# Pages (owner's review, 2026-12-02)

The owner picked keep, condense, archive or delete for each of the 32 screens on the review page
(https://claude.ai/artifact/JP79cXcnt7FYBwfKTAM6T5). `app.js` `reroute()` sends old links to each page's new home,
and `web/features/review.js` moves merged pages into it (`Theta.condense`).

| Page | Pick | Where it lives now |
|---|---|---|
| Home, drawer, chat, Workspace, Artifact viewer, Today, Workers, Apps, Settings (drawer list), Spending & travel, Theta's screen | keep | as is |
| Profile, Personalization, Places, Notifications, Chips, Memory, General, Data and storage | keep | Settings pages |
| Settings (old list) | delete | unreachable; every link opens the drawer's Settings list |
| Settings › Apps | delete | links open the Apps page |
| Settings › Workers and routines | condense | a Workers section on the Settings list |
| Settings › Usage | condense | inside Data and storage |
| Routines & workflows, Call history | condense | sections on the Workers page |
| Artifacts | condense | a section on Workspaces; its drawer row is gone |
| Shop | condense | a section on Spending & travel, which has a drawer row now |
| Network | condense | a section on Settings › Memory |
| Agent sheet | archive (for review) | still in use: making an agent needs it; to be rethought |

Still open (the owner chose condense without a target): Workspaces list, App detail, Privacy and security.
Not done yet: replacing every dot style with Home's dots, pulsing; deleting the old Settings markup;
updating `tests/shots.js` beyond the chat box (it still walks the old Settings › Apps page).

Chat (same day): the box sits at the very bottom (the app fills the screen while the keyboard is down), with no
chips row and no "Suggested" label above it; the suggestion is only the box's placeholder.

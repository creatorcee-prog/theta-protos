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
| Shop | condense, then (Dec 2) its own page | a storefront and cart, drawer › Shop; Spending & travel links to it |
| Network | condense | a section on Settings › Memory |
| Agent sheet | archive (for review) | still in use: making an agent needs it; to be rethought |
| Workspaces list | condense | the one list of workspaces: a workspace's title opens it (the switcher sheet is gone); Watching moved to Workers |
| App detail | condense | opens under its row on the Apps page |
| Privacy and security | condense | Location joins Places, Sign-in joins Profile; approvals stay as the Approval gates page |

The app settings that lived on Settings › Apps (Contacts, Bank accounts, Web browsing, Calendar, Phone calls, Theta's
browser) are at the end of the Apps page. Every page uses the Settings list's look (style.css "one look").
Every dot is Home's glowing dot and pulses (orb.js HOME_DOTS; the dot pickers are gone).
Deleted (Dec 2): the old Settings list and Settings › Apps list (Log out moved to the Settings list's Account group), the globes, Marble, Forms and the acting props (archived in docs/archive/avatars/). Not done yet: server texts that still say "Settings > Apps".

Chat (same day): the box sits at the very bottom (the app fills the screen while the keyboard is down), with no
chips row and no "Suggested" label above it; the suggestion is only the box's placeholder.

## Page map

Every page and how you reach it. `tests/test_pages.py` fails if a page in the code is missing here, or if nothing
opens it, so a new page has to be placed on purpose (add its row here and give it a way in).

| Page | Id | How you get there |
|---|---|---|
| Workspaces | `projects` | drawer › Workspaces; a workspace's title |
| Workspace | `workspace` | a workspace card; the drawer's recent list; the Workspaces list's + (a new workspace) |
| Artifacts | `artifacts` | a section on Workspaces |
| Artifact | `ws-artifact` | an artifact card |
| Today (calendar) | `calendar` | drawer › Today; Home's Today card |
| Workers | `workers` | drawer › Workers; Home › Work |
| Routines | `routines` | a section on Workers |
| Call history | `callhist` | a section on Workers; a call card |
| Apps | `apps` | drawer › Apps; Settings › Apps |
| App detail | `appconn` | opens under its row on Apps (a sheet only when there's no row) |
| Spending & travel | `habits` | drawer › Spending & travel |
| Atlas | `atlas` | drawer › Atlas |
| Library | `library` | drawer › Library |
| A title or person (lookup) | `lookup` | Library › search; a library item's Details |
| Health | `health` | drawer › Health (Day: rings and the day as a timeline; Week: trends. Medications: today's doses with Took/Skip, the list, adding one, and possible interactions and pregnancy/breastfeeding warnings from FDA labels. Its dot is green when Apple Health and Garage Gym are fresh, amber when one is stale, grey when neither is set up) |
| Vantage | `vantage` | drawer › Vantage (its dot is the world level; grey when Vantage isn't running or is out of date) |
| Shop | `shop` | drawer › Shop; the Shop row on Spending & travel (Dec 2: a storefront and cart again, its own page) |
| Network | `network` | a section on Settings › Memory |
| Settings | `settings-top` | the drawer's gear |
| Theta's screen | `live` | a browser card in the chat |
| Agent sheet | `agent-edit` | drawer › New agent; Personalization; the chat's ••• menu |

Settings pages (each opens from a row on the Settings list, or is shown inside another):

| Page | Id | How you get there |
|---|---|---|
| Profile | `profile` | Settings › Profile |
| Personalization | `personalize` | Settings › Personalization |
| Places | `places` | Settings › Places |
| Memory | `memory` | Settings › Memory |
| Chips | `chips` | Settings › Chips |
| Notifications | `notifications` | Settings › Notifications |
| Data and storage | `data` | Settings › Data & Usage |
| Usage | `usage` | inside Data and storage |
| Workers settings | `agentwork` | a section on the Settings list |
| Approval gates | `security` | Settings › Approval Gates |
| App settings | `connections` | sections at the end of Apps |
| Models | `models` | Settings › Primary Model / Models |
| Local Ollama Manager | `ollama-mgr` | Settings › Local Models / Ollama |
| General | `general` | Settings › Look; Settings › Primary Model |

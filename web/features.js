/* Loads each feature's screen from web/features/. A missing file is skipped. Each one uses window.Theta (app.js). */
(() => {
  "use strict";
  const FEATURES = ["calendar", "routines", "calls", "browser", "media", "passkeys"];
  FEATURES.push("live"); // Theta's screen: watch its browser work, take over
  FEATURES.push("openui"); // OpenUI / ChatGPT Intelligent UI reactive composable card runtime
  FEATURES.push("cards"); // the card kit
  FEATURES.push("onboarding"); // the first-run intro, in the chat
  FEATURES.push("contacts"); // Apps > Contacts
  FEATURES.push("approvals"); // approval cards, Settings > Security > Approvals
  FEATURES.push("models"); // Settings > General > Models
  FEATURES.push("bank"); // Apps > Bank accounts
  FEATURES.push("account", "chips", "look", "home", "chiphub", "progress");
  FEATURES.push("agentwork"); // Settings > Workers and routines: routines on/off, workers' chats and files
  FEATURES.push("mentions"); // known names highlighted and suggested in the box (server/vocab.py)
  FEATURES.push("agents"); // the agents beside Theta: Home's row, making and editing one
  FEATURES.push("desktop"); // a mouse can scroll the sideways rows (wheel and drag)
  FEATURES.push("dots", "dotchat", "dothead", "dothome"); // Theta's dots: the engine, the chat (typing, suggestion, reactions), the header, Home and the rest
  FEATURES.push("drawer"); // the swipe-right drawer / desktop sidebar (replaces the tab bar)
  FEATURES.push("projects"); // the menu's Projects & watches (server/projects.py, server/watches.py)
  FEATURES.push("artifacts"); // artifact kind renderers (HTML/table/code/markdown), shared by the workspace sheet
  FEATURES.push("workspace"); // Workspaces: per-project files, threads and artifacts (server/workspaces.py)
  FEATURES.push("shop", "store", "places", "network"); // store: the Shop as a storefront and cart (Dec 2)
  //(retired: the acting props, docs/archive/avatars/props.js) // agents and workers act out what they're doing (searching, sending...) in their own look // Home's Shop and Spending & travel (server/shop.py, server/habits.py); Settings > Places (server/places.py)
  FEATURES.push("appconnect"); // Apps: connecting an app with a key, a sign-in or Theta's browser (server/connectors.py)
  FEATURES.push("voicenote"); // Theta's voice messages in the chat, the waveform in its dots (server/voicenote.py)
  FEATURES.push("dialogs"); // Escape, focus, inert background and swipes for every sheet and menu // home: the smart stack, finds, chips and top stories // look: theme color, the globe's dots, the opening, on every device // Settings: profile, personalization, memory, usage, data; chips (skills)
  FEATURES.push("appuse"); // how you use the app: counts of pages opened and suggestions taken (server/appuse.py)
  FEATURES.push("dotglobe", "atlas", "vantagelens", "vantage", "lookup", "library"); // the dot globe (window.ThetaGlobe), the Atlas (server/atlas.py), Vantage and its lenses (server/vantage_page.py), title and person pages (server/lookup.py), the Library (server/library.py)
  FEATURES.push("meds", "health"); // the Health page: Apple Health and Garage Gym (server/vitals.py, server/gym.py); meds: its Medications section (server/meds.py)
  FEATURES.push("prefs"); // "Which answer do you like more?": the preference test between models (server/prefs.py)
  FEATURES.push("review"); // the Dec 2 page review: merged pages shown inside their new homes (load last)
  FEATURES.push("modelswitch"); // quick model switcher pill in the chat header (Desktop + iPhone)
  FEATURES.push("permpill"); // permissions pill next to the mic in the composer (Request / Default / Auto / Turbo)
  FEATURES.push("desktop_shell"); // desktop Option 1: 60px icon rail, center Home/Pages canvas, Modular Pane, docked right Chat
  const V = "160";
  for (const f of FEATURES) {
    const s = document.createElement("script");
    s.src = "/static/features/" + f + ".js?v=" + V; s.async = false;
    s.onerror = () => s.remove();
    document.body.append(s);
  }
})();

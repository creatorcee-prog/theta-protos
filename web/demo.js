/* Demo mode: a fake Theta backend in the page. It answers the same HTTP API as server/ (docs/SPEC.md) with real
 * Response objects, including a streamed text/event-stream for POST /api/chat, so the app runs the same code
 * path. Used with ?demo=1, or when the API can't be reached. Nothing leaves the page.
 */
(function () {
  "use strict";
  const now = () => Math.floor(Date.now() / 1000);
  let nextId = 100;
  const msgs = [];
  let bot = "theta";  // the chat a demo turn belongs to (agents: each has its own)
  const add = (role, text, meta, t) => { const m = {id: nextId++, bot, role, text, t: t || now(), meta: meta || {}}; msgs.push(m); return m; };
  const agents = [], started = Date.now();
  const demoTrails = [{id: 1, title: "Standing desks under $500", author: "w2.theta@home", t: Math.round(Date.now() / 1000) - 560, uses: 2, trail: 2.8,
    how: "worker job: compare 5 standing desks (web_search, 3 reviews)", source: "message 41",
    body: "FlexiSpot E7 $380 · Uplift V2 $499 · Fully Jarvis $479 · Branch Duo $449 · Vari Electric $495. All 3+ year warranties.",
    tags: [{tag: "desks", by: "w2.theta@home"}, {tag: "shopping", by: "w2.theta@home"}, {tag: "office", by: "theta@home"}]}];
  const demoRoutines = [{id: 1, name: "Morning brief", when_words: "Every day at 7:30 AM", enabled: true, last_run: Math.round(Date.now() / 1000) - 40000},
                        {id: 2, name: "Inbox sweep", when_words: "Weekdays at 5 PM", enabled: false}];  // the demo's own agents (server/agents.py keeps the real ones)
  // the demo's GIFs (server/gifs.py): titled tiles, drawn as inline SVG so nothing is fetched
  const DEMO_GIFS = [["Happy dance", "#4fd3ff"], ["Thumbs up", "#4cd07d"], ["Celebration", "#ffd54a"], ["Snow day", "#a78bfa"], ["Good morning", "#ffb35c"], ["Thank you", "#ff7ab6"]]
    .map(([title, c], i) => ({id: "demo" + (i + 1), title, w: 200, h: 150,
      preview: "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="${c}"/><text x="100" y="82" font-family="sans-serif" font-size="16" fill="#141414" text-anchor="middle">${title}</text></svg>`)}));

  const demoShop = [
    {id: "s1", kind: "pick", title: "Sony WH-1000XM6", price: "$348", was: "$399", why: "Best battery and noise canceling under $400. Down to your target price this morning.", by: "money", url: "https://www.bestbuy.com/",
      prices: [{store: "Amazon", price: 348}, {store: "Best Buy", price: 349.99}, {store: "Target", price: 379.99}], have: false},
    {id: "s7", kind: "pick", title: "Anker 737 power bank", price: "$89.99", why: "Charges your laptop and phone at once, for the trip on the 14th.", by: "theta", prices: [{store: "Amazon", price: 89.99}, {store: "Walmart", price: 92.4}], have: false},
    {id: "s2", kind: "ingredient", meal: "Chicken tikka masala", title: "Chicken thighs", qty: "2 lb", price: "$8.98", have: false},
    {id: "s3", kind: "ingredient", meal: "Chicken tikka masala", title: "Garam masala", have: true},
    {id: "s4", kind: "ingredient", meal: "Chicken tikka masala", title: "Basmati rice", qty: "2 cups", price: "$4.29", have: false},
    {id: "s5", kind: "ingredient", meal: "Veggie tacos", title: "Corn tortillas", qty: "12", price: "$3.49", have: false},
    {id: "s6", kind: "ingredient", meal: "Veggie tacos", title: "Black beans", qty: "2 cans", price: "$2.38", have: false},
    {id: "s8", kind: "ingredient", meal: "Veggie tacos", title: "Avocados", qty: "3", have: false}];
  // what the server adds for the page (server/shop.py view()): aisles, numbers, in the cart
  const AISLES = [["Produce", /avocado|lime|onion|tomato|cilantro/i], ["Meat & seafood", /chicken|beef|pork|fish/i], ["Bakery", /tortilla|bread/i], ["Pantry", /./]];
  const num = v => { const m = String(v || "").match(/\d[\d,]*(\.\d+)?/); return m ? parseFloat(m[0].replace(/,/g, "")) : null; };
  const shopView = () => ({items: demoShop.map(x => ({...x, n: x.n || 1, cart: x.cart !== false, aisle: x.kind === "pick" ? "Picked for you" : AISLES.find(([, r]) => r.test(x.title))[0],
    price_n: num(x.price), was_n: num(x.was), prices: x.prices || [], img: ""})),
    stores: [{key: "instacart", name: "Instacart"}, {key: "walmart", name: "Walmart"}, {key: "target", name: "Target"}, {key: "amazon", name: "Amazon"}],
    watching: [{id: "w1", title: "Kindle Paperwhite", below: 110, last: 129.99}]});
  // a little history, so the chat isn't empty
  const H = now() - 3600 * 20;
  const seed = [
    ["user", "Morning. What's on today?"],
    ["assistant", "Morning. Light day:\n\n- **10:30** dentist (leave by 10:05, there's roadwork on Colfax)\n- **2:00** call with Sam about the hub\n- Trash goes out tonight\n\nThe dentist is the only thing with a hard edge.", {model: "deepseek-chat", tier: "quick", usage: {in: 2841, out: 64, cached: 2304, cost_usd: 0.0003, model: "deepseek-chat"}}],
    ["user", "Remind me what I spent on groceries this month"],
    ["assistant", "**$412** so far in November, about $60 under where you usually are by the 24th. Biggest single run was King Soopers on the 9th ($96).", {model: "deepseek-reasoner", tier: "think", usage: {in: 3120, out: 418, cached: 2816, cost_usd: 0.0011, model: "deepseek-reasoner"}}],
    ["user", "Send me that as a voice note"],
    ["assistant", "Here you go.\n[voice:0d0e0f0a0b0c0d0e0f0a0b0c0d0e0f0a]", {model: "deepseek-chat", tier: "quick", tools: ["voice_note"]}],
    ["user", "What did Sam say about Saturday?"],
    ["assistant", "Sam's in for Saturday and bringing the ladder:\n\n> Hey! Are we still on for the hub install this Saturday? I can bring the ladder and the extra cable.\n\nFrom: Sam Rivera · sam@example.com\n\nWant me to tell him 10 works?", {model: "deepseek-chat", tier: "quick", tools: ["gmail_search", "gmail_read"]}],
    ["user", "Find me the cheapest arc floor lamp and when it'd get here"],
    ["assistant", "**$89 at Lamp Shop**, the lowest of 4 stores, free returns. Delivery quotes are still loading on two of them, so I'll check those again tonight.", {model: "deepseek-chat", tier: "quick", tools: ["progress_update", "web_search"], progress: [{text: "Research completed", state: "done"}, {text: "Comparing findings", state: "done"}, {text: "Verify delivery dates", state: "skipped"}]}],
    ["assistant", "Sorted your newsletters", {task: {title: "Sorted 214 newsletters into Later", state: "done"}}],
    ["user", "Do I need a coat for the game tonight?"],
    ["assistant", "Yes: it's **34°** and dropping to 21° by the time it ends, with light snow after 8.", {model: "deepseek-chat", tier: "quick", tools: ["weather"],
      cards: [{type: "weather", place: "Denver, Colorado", temp: 34, condition: "light snow", hi: 38, lo: 21, unit: "F", as_of: "now",
        hourly: [{time: "6 PM", temp: 33, condition: "cloudy"}, {time: "7 PM", temp: 31, condition: "light snow"}, {time: "8 PM", temp: 29, condition: "light snow"}, {time: "9 PM", temp: 27, condition: "light snow"}]},
        {type: "link", url: "https://www.weather.gov/bou/", title: "Denver/Boulder forecast office", site: "weather.gov", summary: "Winter weather advisory until 5 AM. Snow 1 to 3 inches."}]}],
    ["assistant", "Evening brief: nothing urgent. Your package from the camera shop lands tomorrow before noon, and it's going down to **14°F** tonight, so the hose bib might want a cover.", {proactive: true, source: "brief", level: 3}],
  ];
  seed.forEach((s, i) => add(s[0], s[1], s[2], H + i * 600));
  // the evening brief is stamped at this evening's 6:30 (it read "3:06 AM" when it shared the history's clock)
  const ev = new Date(); ev.setHours(18, 30, 0, 0); if (ev.getTime() > Date.now()) ev.setDate(ev.getDate() - 1);
  const brief = msgs.find(m => m.meta.source === "brief"); if (brief) brief.t = ev.getTime() / 1000;
  msgs.sort((a, b) => a.t - b.t);

  const settings = (() => { try { return JSON.parse(localStorage.getItem("protos:demo-settings")) || null; } catch (e) { return null; } })()
    || {proactive: true, quiet: [22, 7], tz: "America/Denver", loc: null};
  const saveSettings = () => { try { localStorage.setItem("protos:demo-settings", JSON.stringify(settings)); } catch (e) {} };
  const connections = [
    {id: "gmail", name: "Gmail", cat: "Google", connected: true, what: "Search, read, draft and send mail"},
    {id: "calendar", name: "Google Calendar", cat: "Google", connected: true, what: "See and add events, invites with your OK"},
    {id: "drive", name: "Google Drive", cat: "Google", connected: false, what: "Find and read files, make Docs and Slides"},
    {id: "vantage", name: "Vantage", cat: "Theta", connected: true, what: "Events near you and in the world"},
    {id: "search", name: "Web search", cat: "Web", connected: true, what: "Live facts, news and prices, with sources"},
    {id: "phone", name: "Phone calls", cat: "Messaging", connected: false, what: "Theta calls you, and calls others for you with your OK"},
    {id: "slack", name: "Slack", cat: "Messaging", connected: false, what: "Read channels, catch you up and draft replies", setup: "oauth", kind: "oauth"},
    {id: "notion", name: "Notion", cat: "Productivity", connected: false, what: "Search, read and add to your pages", setup: "key", kind: "key"},
    {id: "obsidian", name: "Obsidian", cat: "Productivity", connected: false, what: "Read and add to your vault", setup: "key", kind: "key"},
    {id: "homeassistant", name: "Home Assistant", cat: "Home", connected: false, what: "Lights, locks and the thermostat", setup: "key", kind: "key"},
    {id: "spotify", name: "Spotify", cat: "Media", connected: false, what: "Play, queue and find music", setup: "oauth", kind: "oauth"},
    {id: "github", name: "GitHub", cat: "Developer", connected: false, what: "Issues, pull requests and builds", setup: "key", kind: "key"},
  ];


  // canned replies, picked with the same kind of rules the router uses
  function reply(text) {
    const t = text.toLowerCase();
    if (/\b(code|error|bug|stack|traceback|python|js|function)\b/.test(t))
      return {route: {model: "deepseek-coder", tier: "code", why: "looks like code"},
        text: "Looks like the loop runs one past the end. Change the bound to `i < items.length` and it stops throwing.\n\nIf it still fails, paste the **full** traceback and I'll go line by line."};
    if (/\b(news|today|price|weather|score|latest)\b/.test(t))
      return {route: {model: "deepseek-chat", tier: "search", why: "live facts"},
        text: "Here's the short version from this morning:\n\n1. **Weather:** 31°F now, sunny, high of 44 [1].\n2. **Roads:** I-25 is clear; Colfax still has the lane closure [2].\n3. **Markets:** flat so far [3].",
        sources: [{title: "Denver forecast - National Weather Service", url: "https://www.weather.gov/bou/"},
          {title: "COtrip traveler information", url: "https://www.cotrip.org/"},
          {title: "Stocks open flat ahead of data", url: "https://www.reuters.com/markets/"}]};
    if (/\b(plan|should i|compare|why|vs|decide|budget)\b/.test(t))
      return {route: {model: "deepseek-reasoner", tier: "think", why: "a decision with trade-offs"},
        text: "Short answer: **wait a week**.\n\nWhy:\n- The price usually drops on the 1st.\n- You've got $412 into groceries already, so the month is tighter than it looks.\n- Nothing you need it for happens before the 5th.\n\nWant me to remind you on the 1st?"};
    if (/\b(nudge|remind)\b/.test(t))
      return {route: {model: "deepseek-chat", tier: "quick", why: "a reminder"}, text: "Done. I'll text you at **1:30**."};
    if (/^(hi|hey|hello|yo|morning|evening)\b/.test(t))
      return {route: {model: "deepseek-chat", tier: "quick", why: "short chat"}, text: "Hey. Quiet day so far. What are we working on?"};
    return {route: {model: "deepseek-chat", tier: "quick", why: "short chat"},
      text: "Got it. I'll keep an eye on that and **text you** if anything changes. Anything else before I go quiet?"};
  }

  const json = (obj, status) => new Response(JSON.stringify(obj), {status: status || 200, headers: {"content-type": "application/json"}});
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // made-up but plausible token use, like the server's meta.usage
  function usage(r) {
    const prior = msgs.reduce((n, m) => n + m.text.length, 0), tin = 2600 + Math.round(prior / 4) + (r.sources ? 900 : 0);
    const out = Math.max(12, Math.round(r.text.length / 3.6)), cached = Math.round(tin * 0.82 / 64) * 64;
    const reasoner = r.route.model === "deepseek-reasoner", pin = reasoner ? 0.55 : 0.27, pc = 0.07, pout = reasoner ? 2.19 : 1.1;
    const cost = ((tin - cached) * pin + cached * pc + out * pout) / 1e6;
    return {in: tin, out, cached, cost_usd: Math.round(cost * 1e6) / 1e6, model: r.route.model};
  }
  function chatStream(body, edit) {
    const enc = new TextEncoder();
    let user, deleted = [];
    if (edit) { // like POST /api/messages/edit: rewrite the latest user message, drop the replies after it
      user = edit; user.text = String(body.text || ""); user.meta = Object.assign({}, user.meta, {edited: now()});
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i]; if (m.id <= user.id) break;
        if (m.role === "assistant" && (!m.meta.proactive || m.meta.reply_to === user.id)) { deleted.push(m.id); msgs.splice(i, 1); }
      }
    } else { bot = agents.some(a => a.id === body.bot) ? body.bot : "theta"; user = add("user", String(body.text || ""), {client_id: body.client_id}); }
    const r = reply(user.text);
    let cancelled = false;
    const stream = new ReadableStream({
      async start(ctl) {
        const send = (ev, data) => { if (!cancelled) ctl.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)); };
        if (edit) send("deleted", {ids: deleted, user_id: user.id});
        send("user", user);
        await sleep(250);
        if (!edit && /^\s*(ok(ay)?|k|got it|sounds good|cool|thanks?|thank you|👍)[\s.!]*$/i.test(user.text)) {  // read, no words (server/quiet.py)
          send("route", {model: "none", provider: "theta", tier: "action", why: "read"});
          const meta = {silent: true, read: true, reply_to: user.id};
          if (/thank/i.test(user.text)) { user.meta.reactions = {theta: "❤️"}; meta.reacted = "❤️"; send("user", user); }
          bot = user.bot; const done = add("assistant", "", meta); bot = "theta";
          send("done", done); if (!cancelled) ctl.close(); return;
        }
        send("route", r.route);
        await sleep(r.route.tier === "think" ? 1400 : 700); // a beat of thinking
        const parts = r.text.match(/\S+\s*|\s+/g) || [];
        for (let i = 0; i < parts.length; i += 2) {
          if (cancelled) return;
          send("delta", {text: parts.slice(i, i + 2).join("")});
          await sleep(45 + Math.random() * 70);
        }
        const meta = {model: r.route.model, tier: r.route.tier, why: r.route.why, reply_to: user.id, usage: usage(r)};
        if (r.sources) meta.sources = r.sources;
        if (edit) meta.edited = true;
        bot = user.bot; const done = add("assistant", r.text, meta); bot = "theta";
        send("done", done);
        if (!cancelled) ctl.close();
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, {status: 200, headers: {"content-type": "text/event-stream"}});
  }

  // one proactive text, about 8 s after the app opens
  setTimeout(() => {
    add("assistant", "Heads-up: snow starts around **4 pm** near you, 2–4 inches by morning. Your 2:00 with Sam is across town. Want me to nudge you at 1:30 so you leave early?",
      {proactive: true, source: "vantage", level: 3, actions: [{label: "Yes, nudge me at 1:30", value: "Yes, nudge me at 1:30 to leave for Sam"}, {label: "I'm working from home", value: "I'm not driving today, working from home"}]});
    window.dispatchEvent(new Event("protos:inbox")); // like a push arriving: the app checks its inbox now
  }, 8000);

  async function demoFetch(input, init) {
    init = init || {};
    const u = new URL(typeof input === "string" ? input : input.url, location.href), p = u.pathname, method = (init.method || "GET").toUpperCase();
    let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch (e) {}
    await sleep(60 + Math.random() * 80);
    if (p === "/api/health") return json({ok: true, version: "demo"});
    if (p === "/api/login") return json({ok: true});
    if (p === "/api/bots" && method === "GET") return json([{id: "theta", name: "Theta", builtin: true, address: "theta@home", avatar: {kind: "globe"}}].concat(agents));
    if (p === "/api/vocab") return json({items: [{text: "Theta", kind: "agent", sub: "theta@home", insert: "theta@home"}]
      .concat(agents.map(a => ({text: a.name, kind: "agent", sub: a.address, insert: a.address})))
      .concat([["Sam Rivera", "contact", "Contact"], ["Ana", "contact", "Contact"], ["Morning brief", "chip", "Chip"], ["Inbox sweep", "chip", "Chip"],
        ["Plan my day", "chip", "Chip"], ["w2.theta@home", "worker", "Compare 5 standing desks"], ["Calendar", "app", "App"], ["Gmail", "app", "App"], ["Workers", "app", "App"]]
        .map(([text, kind, sub]) => ({text, kind, sub, insert: text})))});
    if (p === "/api/suggest") {  // server/suggest.py: the first choice chip, else a likely next message
      const m = msgs.find(x => x.id === Number(u.searchParams.get("id"))); if (!m || m.meta.silent) return json({text: ""});
      const a = (m.meta.actions || [])[0];
      return json({id: m.id, text: a ? a.label : /\?\s*$/.test(m.text) ? "Yes please" : /snow|weather|cold/i.test(m.text) ? "What about tomorrow?" : "Thanks!"});
    }
    // the Shop list and the spending and travel log (server/shop.py, server/habits.py)
    if (p === "/api/shop") {
      if (method === "POST" && body.order) return json({text: "Order these from " + ({instacart: "Instacart", walmart: "Walmart", amazon: "Amazon", target: "Target"}[body.order] || body.order) +
        ". Fill the cart in your browser, show me the total, and wait for my OK before checkout:\n" + demoShop.filter(x => !x.have && x.cart !== false).map(x => "- " + x.title + (x.qty ? ` (${x.qty})` : "")).join("\n")});
      if (method === "POST") { for (const x of demoShop) if (x.id === body.id || (body.meal && x.meal === body.meal)) {
        if ("have" in body) x.have = !!body.have; if ("n" in body) x.n = Math.max(1, +body.n || 1); if ("cart" in body) x.cart = !!body.cart; } }
      if (method === "DELETE") { const m = u.searchParams.get("meal"); for (let i = demoShop.length - 1; i >= 0; i--) if (m && demoShop[i].meal === m) demoShop.splice(i, 1); }
      return json(shopView());
    }
    if (p === "/api/network") {  // the network (server/network.py): a small life, dated
      const dd = k => new Date(Date.now() - k * 86400000).toISOString().slice(0, 10);
      const N = [["person-ana", "Ana", 6], ["person-mark", "Mark", 4], ["place-zion", "Zion", 5], ["place-little-valley", "Little Valley", 3], ["project-move", "Move to St. George", 7],
        ["topic-hiking", "Hiking", 6], ["topic-travel", "Travel", 5], ["topic-sleep", "Sleep", 4], ["topic-housing", "Housing", 5], ["topic-running", "Running", 3], ["project-headphones", "Compare headphones", 2]]
        .map(([id, label, count], i) => ({id, label, count, kind: id.split("-")[0], first: dd(120 - i * 5), last: dd(i * 3), months: []}));
      const E = [["person-ana", "place-zion", 3], ["person-ana", "topic-hiking", 3], ["place-zion", "topic-hiking", 3], ["place-zion", "topic-travel", 2], ["person-ana", "topic-travel", 1],
        ["person-mark", "topic-hiking", 1], ["person-mark", "topic-running", 2], ["person-mark", "topic-travel", 1], ["project-move", "place-little-valley", 3], ["project-move", "topic-housing", 4],
        ["place-little-valley", "topic-housing", 2], ["topic-sleep", "topic-running", 1]].map(([a, b, n]) => ({a, b, n, w: n * 0.8, last: dd(n)}));
      const node = u.searchParams.get("node");
      if (node) { const x = N.find(n => n.id === node) || N[0]; return json({node: x, links: E.filter(e => e.a === x.id || e.b === x.id).map(e => { const o = N.find(n => n.id === (e.a === x.id ? e.b : e.a)); return {id: o.id, label: o.label, kind: o.kind, n: e.n, last: e.last}; }),
        entries: [{id: 1, title: "Hiked Angels Landing with Ana", kind: "experience", date: dd(60)}, {id: 2, title: "Planning a December trip to Zion", kind: "info", date: dd(30)}], suggestions: []}); }
      return json({nodes: N, edges: E, suggestions: [{type: "bridge", text: "Mark and Zion have never come up together, but both connect to Hiking and Travel."},
        {type: "recurring", text: "Sleep keeps coming back: Aug, Sep, Oct, Nov."}, {type: "quiet", text: "Compare headphones has gone quiet since Oct 28."},
        {type: "decision", text: "On " + new Date(Date.now() - 10 * 86400000).toLocaleDateString("en-US", {month: "short", day: "numeric"}) + " you decided: rent in Little Valley instead of buying."}],
        timeline: [{id: 5, title: "Decided to rent in Little Valley instead of buying", kind: "decision", date: dd(10)}, {id: 4, title: "Ran 10k with Mark", kind: "experience", date: dd(2)},
          {id: 2, title: "Planning a December trip to Zion", kind: "info", date: dd(30)}, {id: 1, title: "Hiked Angels Landing with Ana", kind: "experience", date: dd(60)}].sort((a, b) => b.date.localeCompare(a.date))});
    }
    if (p === "/api/habits") {
      const d = Math.round(Date.now() / 1000), m0 = new Date(), mk = k => { const x = new Date(m0.getFullYear(), m0.getMonth() - k, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; };
      return json({spending: {connected: true, months: [{month: mk(0), total: 1284.37, cats: {"Groceries": 412.18, "Eating out": 236.4, "Gas & transport": 148.2, "Subscriptions": 61.46, "Shopping": 290.13, "Other": 136}},
        {month: mk(1), total: 1611.02, cats: {}}, {month: mk(2), total: 1398.5, cats: {}}],
        top: [{who: "Smith's Food", amt: 288.4}, {who: "Amazon", amt: 190.13}, {who: "Maverik", amt: 96.2}, {who: "Dutch Bros Coffee", amt: 48.75}],
        subs: [{who: "Netflix.Com", amt: 15.49, last: d - 3 * 86400}, {who: "Spotify", amt: 11.99, last: d - 9 * 86400}, {who: "Icloud", amt: 2.99, last: d - 12 * 86400}]},
        travel: {points: 214, precise: true, away_days: 6, km: 2140, trips: [{start: d - 20 * 86400, end: d - 17 * 86400, km: 190, to: "Las Vegas, Nevada", days: 4}, {start: d - 52 * 86400, end: d - 51 * 86400, km: 480, to: "Salt Lake City, Utah", days: 2}],
          places: [{label: "Work", visits: 18}, {label: "Home", visits: 26}, {label: "Gym", visits: 7}]}});
    }
    if (p === "/api/workers" && method === "GET") {  // two sample jobs: one finished, one working for its first 25 s
      const t0 = Math.round(started / 1000), run = Date.now() - started < 25000;
      return json({spent_usd: 0.0123, cap_usd: 0.25, left_usd: 0.2377, rig: "home", jobs: [
        {id: "jd2", agent: "theta", address: "w2.theta@home", title: "Compare 5 standing desks", state: run ? "running" : "done", started: t0, ended: run ? null : t0 + 25, cost: 0.004,
          doing: run ? {kind: "search", text: "Searching the web for standing desks under $500"} : null},
        {id: "jd1", agent: "theta", address: "w1.theta@home", title: "Sort newsletters into Later", state: "done", started: t0 - 3600, ended: t0 - 3400, cost: 0.0083}]});
    }
    if (p.startsWith("/api/workers/") && method === "POST") return json({ok: true});
    if (p.startsWith("/api/workers/") && method === "GET") return json({id: "jd2", agent: "theta", address: "w2.theta@home", title: "Compare 5 standing desks", state: "done",
      started: Math.round(started / 1000) - 600, ended: Math.round(started / 1000) - 560, cost: 0.004,
      chat: [{role: "user", text: "The job: find 5 well-reviewed standing desks under $500, with price and links."},
             {role: "assistant", text: "", calls: [{name: "trail_search", args: "{\"query\": \"standing desks\"}"}]},
             {role: "tool", tool: "trail_search", text: "Nothing filed matches."},
             {role: "assistant", text: "", calls: [{name: "web_search", args: "{\"query\": \"best standing desk under $500 2026\"}"}]},
             {role: "tool", tool: "web_search", text: "1. FlexiSpot E7 ($380) ... 2. Uplift V2 ($499) ..."},
             {role: "assistant", text: "Five desks under $500: FlexiSpot E7 $380, Uplift V2 $499, Fully Jarvis $479, Branch Duo $449, Vari Electric $495."}],
      files: [demoTrails[0]]});
    if (p === "/api/trails") return json({entries: demoTrails});
    // GIFs (server/gifs.py): the demo's own, drawn as titled tiles — no GIPHY key, nothing leaves the page
    if (p === "/api/gifs" && method === "GET") { const q = (u.searchParams.get("q") || "").toLowerCase(); return json({configured: true, gifs: DEMO_GIFS.filter(g => !q || g.title.toLowerCase().includes(q))}); }
    if (p === "/api/gifs/pick" && method === "POST") { const g = DEMO_GIFS.find(x => x.id === body.id); if (!g) return json({error: "no such GIF"}, 404); return json({ok: true, url: g.preview, w: g.w, h: g.h, title: g.title}); }
    if (p.startsWith("/api/trails/")) return json(Object.assign({}, demoTrails[0], {used: [{by: "theta@home", t: Math.round(started / 1000) - 300, why: "answering which desk fits the office"}]}));
    if (p === "/api/routines" && method === "GET") return json({routines: demoRoutines, runs_today: 1, cap: 12});
    if (p === "/api/routines" && method === "PATCH") { const r = demoRoutines.find(x => x.id === body.id); if (r) r.enabled = !!body.enabled; return json({ok: true, routine: r}); }
    if (p === "/api/routines" && method === "POST") return json({ok: true, started: true});
    if (p === "/api/bots" && method === "POST") {
      const name = String(body.name || "").trim(); if (!name) return json({error: "a name is 1 to 24 letters"}, 400);
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + (agents.length + 1);
      const a = {id, address: id + "@home", name, color: body.color || "#4cd07d", about: body.about || "",
                 instructions: body.instructions || "", apps: body.apps === undefined ? null : body.apps, builtin: false,
                 look: body.look || {style: "urchin", dot: "circle"}, personality: body.personality || {}};
      agents.push(a); return json(a);
    }
    if (p.startsWith("/api/bots/")) {
      const i = agents.findIndex(a => a.id === decodeURIComponent(p.slice(10))); if (i < 0) return json({error: "no such agent"}, 400);
      if (method === "DELETE") { agents.splice(i, 1); return json({ok: true}); }
      Object.assign(agents[i], body); return json(agents[i]);
    }
    if (p === "/api/messages") {
      const before = Number(u.searchParams.get("before")) || Infinity, limit = Number(u.searchParams.get("limit")) || 50;
      const who = u.searchParams.get("bot") || "theta", list = msgs.filter(m => m.id < before && (m.bot || "theta") === who);
      return json({messages: list.slice(Math.max(0, list.length - limit))});
    }
    if (p === "/api/chat" && method === "POST") return chatStream(body);
    if (p === "/api/messages/edit" && method === "POST") {
      const lastUser = [...msgs].reverse().find(m => m.role === "user");
      if (!lastUser || lastUser.id !== Number(body.id)) return json({error: "only your latest message can be edited"}, 409);
      return chatStream(body, lastUser);
    }
    if (p === "/api/feedback" && method === "POST") {
      const m = msgs.find(x => x.id === Number(body.message_id) && x.role === "assistant");
      if (!m) return json({error: "no such reply"}, 404);
      const v = Number(body.vote);
      if (v) feedback.set(m.id, {id: m.id, vote: v, reason: v < 0 ? String(body.reason || "") : "", tier: m.meta.tier, reply: m.text, t: Date.now(), dismissed: false});
      else feedback.delete(m.id);
      if (v) m.meta.vote = v; else delete m.meta.vote;
      return json({ok: true, message_id: m.id, vote: v, lessons: lessons()});
    }
    if (p === "/api/feedback/summary") {
      if (method === "DELETE") {
        const l = lessons().find(x => x.id === u.searchParams.get("id"));
        if (!l) return json({error: "no such lesson"}, 404);
        for (const id of l.rows) { const f = feedback.get(id); if (f) f.dismissed = true; }
      }
      const all = [...feedback.values()];
      return json({lessons: lessons(), likes: all.filter(f => f.vote > 0).length, dislikes: all.filter(f => f.vote < 0).length});
    }
    if (p === "/api/inbox") { const since = Number(u.searchParams.get("since")) || 0; return json({messages: msgs.filter(m => m.id > since)}); }
    if (p === "/api/push/key") return json({key: ""});
    if (p === "/api/push/subscribe" || p === "/api/push/test") return json({ok: true, demo: true});
    if (p === "/api/connections") return json(connections);
    if (p.startsWith("/api/apps/")) {  // an app's connect sheet (server/connectors.py), with made-up steps
      const c = connections.find(x => x.id === p.split("/")[3]) || {}, k = c.kind || "key";
      return json(Object.assign({id: c.id, name: c.name, what: c.what, kind: k, connected: !!c.connected, account: c.connected ? "demo" : "",
        how: k === "key" ? `Make a key in ${c.name}'s settings and paste it here. (Demo: nothing is sent.)` : k === "oauth" ? `Sign in with ${c.name}; Theta gets read access and asks before sending.` : "",
        link: "https://example.com/", ready: true}, k === "key" ? {fields: [{key: "token", label: "Access token", secret: true}]} : {}));
    }
    if (p.startsWith("/api/connections/") && method === "POST") {
      const c = connections.find(x => x.id === p.split("/").pop()); if (c) c.connected = !c.connected; return json(c || {}, c ? 200 : 404);
    }
    if (p === "/api/settings") { if (method === "POST") { Object.assign(settings, body); saveSettings(); } return json(settings); }
    return json({error: "not found"}, 404);
  }

  // feedback -> lessons, the same rules as server/persona.py lessons() (simplified)
  const feedback = new Map();
  const REASONS = [["too long", "too-long", "Disliked: too long \u2192 keep replies shorter"], ["wrong", "wrong", "Disliked: wrong \u2192 check facts, and say plainly when unsure"],
    ["not what i asked", "off-target", "Disliked: not what I asked \u2192 answer the exact question first"], ["tone", "tone", "Disliked: the tone \u2192 plainer and more direct, match their tone"]];
  function lessons() {
    const found = new Map(), likes = new Map();
    const put = (id, text, f) => { const l = found.get(id) || {id, text, t: 0, n: 0, rows: []}; l.n++; l.rows.push(f.id); l.t = Math.max(l.t, f.t); found.set(id, l); };
    for (const f of feedback.values()) {
      if (f.dismissed) continue;
      if (f.vote < 0 && f.reason) {
        const low = f.reason.toLowerCase(), hit = REASONS.find(r => low === r[0] || low.startsWith(r[0] + ":"));
        if (hit) put("d:" + hit[1], hit[2], f); else put("d:x:" + low.slice(0, 60), `Disliked: "${f.reason.slice(0, 80)}" \u2192 avoid that`, f);
      } else if (f.vote > 0) { const k = (f.tier || "quick") + ":" + (f.reply.length <= 320 ? "short" : "detailed"); likes.set(k, (likes.get(k) || []).concat([f])); }
    }
    for (const [k, fs] of likes) if (fs.length >= 3) for (const f of fs) put("l:" + k, `Liked: ${k.split(":")[0]} replies ${k.endsWith("short") ? "that are short" : "that go into detail"} \u2192 keep doing that`, f);
    // demo only: an example of the self-improvement log on each lesson (made-up numbers, as all demo data is)
    const sim = l => ({root_cause: l.id.startsWith("d:") ? "You disliked: " + l.text.split(":")[1].split("\u2192")[0].trim() : "You liked a style of reply",
      rationale: `You disliked ${l.n} ${l.n === 1 ? "reply" : "replies"} for this. The fix: ${l.text.split("\u2192").pop().trim()}.`,
      predicted: {says: "at most half as many replies with this problem", base_pct: 30, target_pct: 15},
      observed: {pct: 12.5, rated: 8, base_pct: 30, verdict: "helping"},
      models: {"deepseek-chat": 75, "deepseek-reasoner": 25}, domains: {"research & web": {n: 5, pct: 20}, "conversation": {n: 3, pct: 0}}});
    return [...found.values()].sort((a, b) => b.t - a.t).slice(0, 6).map(l => Object.assign(l, {sim: sim(l)}));
  }

  window.ThetaDemo = {fetch: demoFetch};
})();

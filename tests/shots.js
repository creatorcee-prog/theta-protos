// Screenshots and smoke checks for the phone app (web/), in demo mode, at iPhone 14 size.
//   node tests/shots.js                     # shots go to $SHOTS_DIR, default <tmp>/protos-shots
// Serves web/ with `python3 -m http.server`, opens /?demo=1, walks home -> chat (working, mid-stream, done,
// a proactive text) -> message actions (the action bar, copy, dislike reasons, source pills, editing) -> Connect apps
// -> Settings, then the login screen (a 401 from a mocked API), a markdown safety check and the "..." button on a
// desktop-sized page. Exits 1 on any console error, page error or failed check.
const {chromium, devices} = require("playwright");
const {spawn} = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const net = require("net");

const ROOT = path.resolve(__dirname, "..");
const OUT = process.env.SHOTS_DIR || path.join(os.tmpdir(), "protos-shots");
fs.mkdirSync(OUT, {recursive: true});

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) problems.push(what); };
const ThetaPropsArchived = r => !r.acting && r.off;  // the props drew nothing (web/features/props.js ARCHIVED)

async function waitUp(url) {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(url); if (r.ok) return; } catch (e) {} await sleep(100); }
  throw new Error("server didn't start");
}

(async () => {
  const port = await freePort();
  const srv = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], {cwd: path.join(ROOT, "web"), stdio: "ignore"});
  const base = `http://127.0.0.1:${port}`;
  let browser;
  try {
    await waitUp(base + "/");
    browser = await chromium.launch();
    const ctx = await browser.newContext({...devices["iPhone 14"], serviceWorkers: "allow"});
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], {origin: base});
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", e => errors.push(String(e)));
    page.on("requestfailed", r => { if (!/\/api\//.test(r.url())) errors.push("request failed: " + r.url()); });
    const shot = async name => {
      const f = path.join(OUT, name + ".png"); await page.screenshot({path: f}); console.log("shot " + f);
      // nothing may stick out sideways (the filter chips scroll on purpose, and so do
      // artifact tables/code: .art-table, .art-code and .art-html-code scroll inside
      // their own boxes, as do a markdown artifact's .md-table/.md-code)
      const wide = await page.evaluate(() => [...document.querySelectorAll("#app *")].filter(e => {
        if (e.closest(".chips, .chp-row, .hf-stack, .hf-row, .lk-row, .sp-launch, .art-table, .art-md .md-table, .art-code, .art-html-code, .art-md .md-code") || !e.getClientRects().length) return false;
        const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1);
      }).map(e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && e.className.baseVal === undefined ? "." + String(e.className).split(" ")[0] : "")).slice(0, 5));
      check(wide.length === 0, name + ": no horizontal overflow" + (wide.length ? ": " + wide.join(", ") : ""));
    };

    // no < back button any more: the chat header's = opens the drawer, and Home in the
    // drawer goes back (drawer.js falls back to history.back() when state.v === "chat")
    const backFromChat = async p => {
      if (await p.evaluate(() => document.getElementById("chat").hidden)) return;
      const open = await p.evaluate(() => document.documentElement.classList.contains("drawer-open")
        || document.documentElement.classList.contains("sb-open"));
      if (!open) { await p.click("#chat .drawer-btn"); await sleep(400); }
      await p.click('#drawer .drawer-row[data-page="home"]');
      await p.waitForSelector("#home:not([hidden])"); await sleep(300);
    };

    await page.goto(base + "/?demo=1");
    // no splash any more: the app opens straight into Home — no #splash element, no boot delay
    const t0 = Date.now();
    await page.waitForSelector("#home:not([hidden])", {timeout: 8000});
    const homeMs = Date.now() - t0;
    check(await page.evaluate(() => !document.getElementById("splash")),
      "no splash on load: no #splash element, Home is the first screen (" + homeMs + " ms to Home)");
    await sleep(500);
    await shot("01-home");
    check(await page.evaluate(() => { const d = document.querySelector("#home-dots"); return !!d && d.getBoundingClientRect().width > 100 && getComputedStyle(document.querySelector("#home-orb")).display === "none"; }), "home shows the dot-matrix grid, not the globe");
    // the opening screen: the globe, Chat | Work mode pills, the Ask Theta... composer — and no tab bar anywhere
    check(await page.evaluate(() => document.querySelectorAll(".tabbar, .tb-float").length === 0), "no bottom tab bar elements render anywhere");
    const homeShell = await page.evaluate(() => { const cs = s => { const e = document.querySelector(s); return e ? getComputedStyle(e).display : "missing"; };
      return {orb: !!document.querySelector("#home-orb"),
        chat: !!document.querySelector("#home-mode-chat"), work: !!document.querySelector("#home-mode-work"),
        composer: !!document.querySelector("#home-composer #home-text"),
        ph: (document.querySelector("#home-text") || {}).placeholder,
        drawerBtn: !!document.querySelector("#home .drawer-btn"),
        newWs: !!document.querySelector("#home-newws"),
        agentsRow: cs("#home .ag-row"), workers: cs("#home .wk")}; });
    check(homeShell.orb && homeShell.chat && homeShell.work && homeShell.composer && homeShell.ph === "Ask Theta..."
      && homeShell.drawerBtn && homeShell.newWs, "Home: dot field, Chat | Work pills, Ask Theta... composer, = and + buttons: " + JSON.stringify(homeShell));
    check(homeShell.agentsRow === "none" && homeShell.workers === "none",
      "Home stays clean: the agents row and workers block are off the opening screen (drawer / Workers screen now)");
    // dot-unification checks (PR #11 follow-up)
    {
      // Home: no "Let Theta text you" opt-in banner on the clean opening screen. The banner slot itself
      // still exists for the two functional states (offline notice, unread proactive text) — the demo
      // seeds an unread proactive text shortly after load, so assert the opt-in is gone, not that the
      // slot is hidden. The opt-in now lives in Settings > Notifications.
      check(await page.evaluate(() => { const bn = document.getElementById("home-banner"); return bn.hidden || !/Let Theta text you/.test(bn.textContent); }), "dot-unification: Home shows no 'Let Theta text you' opt-in banner");
      // Today: open the calendar from the drawer; Day view shows the 24-hour Dot-Dial
      await page.click("#home .drawer-btn"); await sleep(500);
      await page.click('#drawer .drawer-row[data-page="today"]'); await sleep(600);
      await page.waitForSelector("#calendar:not([hidden])", {timeout: 5000});
      check(await page.evaluate(() => { const c = document.querySelector("#calendar .cal-dial canvas"); return !!c && c.getBoundingClientRect().width > 200; }), "dot-unification: Day view shows the 24-hour Dot-Dial");
      check(await page.evaluate(() => /NEXT UP|ALL CLEAR|FIRST UP/.test(document.querySelector("#calendar .cal-dial-c").textContent)), "dot-unification: dial centers on the next event");
      // Month view: the grid, white-circle selected day, cyan today ring, dot density, events header
      await page.click('#calendar .cal-seg [data-mode="month"]'); await sleep(500);
      const month = await page.evaluate(() => ({cells: document.querySelectorAll("#calendar .cal-mday").length,
        sel: !!document.querySelector("#calendar .cal-mday.sel .cal-mnum"),
        today: !!document.querySelector("#calendar .cal-mday.today .cal-mnum"),
        dots: document.querySelectorAll("#calendar .cal-mgrid .cal-dots i").length}));
      check(month.cells >= 35 && month.sel && month.today && month.dots > 0, "dot-unification: Month grid with selected day, today ring and dot density: " + JSON.stringify(month));
      check(await page.evaluate(() => /EVENTS/.test(document.querySelector("#calendar .cal-evhead").textContent)), "dot-unification: month shows the events header");
      // back to Day via the Day Dial link, then close the sheet and the drawer
      await page.click("#calendar .cal-dial-link"); await sleep(500);
      check(await page.evaluate(() => { const d = document.querySelector("#calendar .cal-dial"); return d && d.offsetParent !== null; }), "dot-unification: Day Dial returns to the dial");
      await page.keyboard.press("Escape"); await sleep(500);
      await page.evaluate(() => { if (!document.getElementById("calendar").hidden) window.Theta.close(); });
      await sleep(400);
      await page.evaluate(() => { if (document.documentElement.classList.contains("drawer-open")) window.Theta.drawer.close(); });
      await sleep(300);
      check(await page.evaluate(() => document.getElementById("calendar").hidden && !document.getElementById("home").hidden), "dot-unification: back on Home after the calendar checks");
    }
    // the Chat | Work router: empty Work tap opens the Workspaces list, empty Chat tap opens Primary Chat
    await page.click("#home-mode-work"); await sleep(700);
    check(await page.evaluate(() => document.querySelector("#home-mode-work").getAttribute("aria-pressed") === "true"
      && !document.getElementById("projects").hidden
      && document.querySelector('#projects [role="tab"][aria-selected="true"]').textContent === "Workspaces"),
      "tapping Work with an empty composer arms the Work pill and opens the Workspaces list");
    await page.evaluate(() => window.Theta.close()); await sleep(400);
    await page.click("#home-mode-chat"); await sleep(700);
    check(await page.evaluate(() => !document.getElementById("chat").hidden), "tapping Chat with an empty composer opens the persistent Primary Chat");
    await backFromChat(page);

    // chat: history, then a message that gets a long, streamed reply
    await page.click("#home-dots", {position: {x: 6, y: 6}});
    await page.waitForSelector("#chat:not([hidden])");
    await sleep(400);
    check((await page.$$("#thread .msg")).length >= 4, "history loaded");
    { // the message box is one row: [+] [text] [mic] [send] (a 0.4 change once wrapped them onto separate lines)
      const r = await page.evaluate(() => ["c-plus", "c-text", "c-mic", "c-send"].map(id => document.getElementById(id).getBoundingClientRect()).map(b => ({bottom: b.bottom, left: b.left})));
      const sameRow = r.every(b => Math.abs(b.bottom - r[3].bottom) < 14), ordered = r[0].left < r[1].left && r[1].left < r[2].left && r[2].left < r[3].left;
      check(sameRow && ordered, "message box: +, text, mic and send sit on one row");
    }
    // no chips row and no "Suggested" label above the box (owner, Dec 2): the box sits alone at the bottom
    check(!(await page.$("#chat .chp-row")) && !(await page.$(".dt-sgl")), "no chips row or Suggested label above the chat box");
    await shot("02b-chat-chips");
    { // a message someone sent, quoted by Theta ("> " lines), shows as a received-message card, sender inside it
      await page.waitForSelector("#thread .cm-quoted", {timeout: 12000}).catch(() => {});
      const q = await page.evaluate(() => { const f = document.querySelector("#thread .cm-quoted"); return f && {text: f.innerText, raw: document.querySelector("#thread").innerText.includes("> Hey")}; });
      check(q && /Received/i.test(q.text) && /From\s*Sam Rivera/i.test(q.text) && /Email/i.test(q.text) && !q.raw, "a quoted email shows as a Received card with who sent it, no raw > syntax");
      await page.evaluate(() => document.querySelector("#thread .cm-quoted").scrollIntoView({block: "center"})); await sleep(150);
      await shot("02c-quoted-email");
    }
    { // a multi-step job's phases: a check for each done, and one it never finished shows as not done
      await page.waitForSelector("#thread .pg .pg-step", {timeout: 5000}).catch(() => {});  // the history renders in pieces
      const pg = await page.evaluate(() => [...document.querySelectorAll("#thread .pg .pg-step")].map(r => r.className.split(" ")[1]));
      check(pg.join(",") === "done,done,skipped", "a reply keeps its progress card: " + pg.join(","));
      await page.evaluate(() => { document.querySelector("#thread .pg").scrollIntoView({block: "center"});
        // and the live card while working: in progress spins, to come shows a clock
        const live = Theta.progressCard([{text: "Research completed", state: "done"}, {text: "Comparing findings", state: "active"}, {text: "Verification pending", state: "pending"}]);
        // shown in the finished card's place, so the shot never looks like two cards for one turn
        const done = document.querySelector("#thread .pg"); live.id = "pg-live"; done.after(live); done.hidden = true; });
      await sleep(200); await shot("02d-progress");
      await page.evaluate(() => { document.getElementById("pg-live").remove(); document.querySelector("#thread .pg").hidden = false; });
    }
    { // long replies: headings by level, rules, tables, and code that scrolls inside the bubble instead of being cut off
      const r = await page.evaluate(() => { const box = document.createElement("div"); box.className = "msg a text";
        box.append(window.ThetaApp.md("# A\n\n### B\n\n---\n\n| Time | What |\n|---|---|\n| 9:00 AM | Breakfast |\n\n```\n" + "x".repeat(200) + "\n```"));
        document.getElementById("thread").append(box);
        const pre = box.querySelector("pre");
        const out = {h3: !!box.querySelector("h3"), h4: !!box.querySelector("h4"), hr: !!box.querySelector("hr"), th: box.querySelectorAll("th").length,
          pre: pre.scrollWidth > pre.clientWidth, fits: box.getBoundingClientRect().right <= innerWidth + 1};
        box.hidden = true; return out; });
      check(r.h3 && r.h4 && r.hr && r.th === 2 && r.pre && r.fits, "replies render headings, rules and tables, and long code scrolls inside the bubble: " + JSON.stringify(r));
    }
    const usage0 = (await page.$$("#thread .usage .u-txt")).length;
    check(usage0 >= 2, "history replies show their token use");
    await page.fill("#c-text", "Should I buy the new camera now or wait? Compare it for me");
    await page.click("#c-send");
    await page.waitForSelector("#thread .pending-orb", {timeout: 2000});
    check(await page.$("#thread .pending-orb .dt-bub canvas") !== null, "Theta's typing bubble is three tiny globes of its dots");
    check(await page.evaluate(() => [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.startsWith("Should I buy"))), "user bubble shown at once");
    await sleep(500);
    await shot("03-chat-working");
    await page.waitForSelector("#thread .msg.a.streaming", {timeout: 6000});
    const usageMid = await page.evaluate(() => { const s = document.querySelector("#thread .msg.a.streaming"); return s ? {streaming: true, line: !!(s.nextElementSibling && s.nextElementSibling.matches(".usage")) || !!s.querySelector(".usage")} : {streaming: false}; });
    check(usageMid.streaming && !usageMid.line, "no token line while the reply streams");
    await sleep(500);
    await shot("04-chat-mid-stream");
    await page.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000});
    await sleep(700);
    await shot("05-chat-done");
    const last = await page.evaluate(() => { const e = [...document.querySelectorAll("#thread .msg.a")].find(x => x.textContent.startsWith("Short answer"));
      return e ? {bold: !!e.querySelector("strong"), list: !!e.querySelector("ul li"), id: e.dataset.id} : {}; });
    check(last.bold && last.list, "reply renders bold and bullets");
    check(!!last.id, "reply reconciled with the stored message id");
    const useLine = await page.evaluate(id => { const r = document.querySelector(`[data-key="m${id}"] .usage .u-txt`); return r ? r.textContent : ""; }, last.id);
    check(/^[\d,]+ in · [\d,]+ out · \$0\.\d{4}$/.test(useLine), "token line under the finished reply: " + useLine);
    await page.evaluate(id => document.querySelector(`[data-key="m${id}"] .usage`).scrollIntoView({block: "center"}), last.id);
    await sleep(200);
    await shot("05b-token-line");
    { // the header sits on a scrim above the thread, so the Theta title never collides with a bubble:
      // with the thread at the top, and scrolled until the first bubble sits just below the title
      // (messages do pass behind the scrim when scrolled further — that is the design — so the
      // scrolled position pins the first bubble just under the title instead of under the header)
      const overlap = await page.evaluate(() => {
        const sc = document.querySelector("#chat .scroller");
        const title = () => document.querySelector("#chat-name").getBoundingClientRect();
        const hit = () => [...document.querySelectorAll("#thread .msg")].some(m => { const b = m.getBoundingClientRect(), t = title();
          return b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top; });
        sc.scrollTop = 0;
        const atTop = hit();
        const first = document.querySelector("#thread .msg");
        sc.scrollTop += first.getBoundingClientRect().top - (title().bottom + 10); // first bubble to 10px below the title
        const scrolled = hit();
        sc.scrollTop = sc.scrollHeight; // back to the newest message
        return {atTop, scrolled};
      });
      check(!overlap.atTop && !overlap.scrolled, "the Theta title never overlaps a message bubble, at the top or scrolled just under it: " + JSON.stringify(overlap));
    }

    // a short reply lands whole (never streams)
    await page.fill("#c-text", "hey");
    await page.click("#c-send");
    const streamedShort = await page.waitForSelector("#thread .msg.a.streaming", {timeout: 1500}).then(() => true).catch(() => false);
    await page.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 8000});
    check(!streamedShort, "a short reply appears whole");

    // the proactive text arrives about 8 s in, with choices
    await page.waitForSelector("#thread .actions .act", {timeout: 14000});
    await sleep(1400);
    await shot("06-chat-proactive");
    check((await page.$$("#thread .actions .act")).length >= 2, "proactive offer shows choice chips");

    // the action bar (long-press; right-click in a desktop browser): Copy, Copy with prompt, Like, Dislike + the Model line
    const openBarOn = async pred => {
      const h = await page.evaluateHandle(pred);
      await h.asElement().evaluate(e => e.scrollIntoView({block: "center"})); await sleep(250); // above the composer, as a person would
      const bb = await h.asElement().boundingBox();
      await h.asElement().click({button: "right", position: {x: 8, y: bb.height / 2}}); await sleep(250); // the padding, not a link
      return page.$eval("#msgbar", e => (e.hidden ? null : {text: e.textContent, labels: [...e.querySelectorAll(".mb-acts button")].map(b => b.getAttribute("aria-label"))}));
    };
    const heyReply = () => { const m = [...document.querySelectorAll("#thread .msg.a[data-id]")].find(e => e.textContent.startsWith("Hey.")); m.scrollIntoView({block: "center"}); return m; };
    let barNow = await openBarOn(heyReply);
    check(!!barNow && ["Copy", "Copy with prompt", "Like", "Dislike"].every(l => barNow.labels.includes(l)), "action bar on a reply: " + (barNow ? barNow.labels.join(", ") : "not shown"));
    check(!!barNow && /Model: deepseek-chat/.test(barNow.text), "the bar's Model line says which model answered: " + (barNow ? barNow.text.replace(/\s+/g, " ").slice(-70) : ""));
    await shot("07-chat-action-bar");
    await page.click('#msgbar [aria-label="Copy with prompt"]');
    await page.waitForFunction(() => !document.getElementById("toast").hidden && document.getElementById("toast").textContent === "Copied", null, {timeout: 2000});
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    check(clip === "You: hey\n\nTheta: Hey. Quiet day so far. What are we working on?", "Copy with prompt puts You/Theta on the clipboard: " + JSON.stringify(clip).slice(0, 80));
    check(await page.$eval("#msgbar", e => e.hidden), "the bar closes after Copy");
    barNow = await openBarOn(heyReply);
    await page.keyboard.press("Escape");
    check(await page.$eval("#msgbar", e => e.hidden), "Escape closes the action bar");

    // dislike: one tap records it, then "What was off?" chips
    await openBarOn(heyReply);
    await page.click('#msgbar [aria-label="Dislike"]');
    await page.waitForSelector("#msgbar .mb-chip");
    const chips = await page.$$eval("#msgbar .mb-chip", e => e.map(x => x.textContent));
    check(chips.join("|") === "Too long|Wrong|Not what I asked|Tone", "dislike asks what was off: " + chips.join(", "));
    await shot("08-dislike-reasons");
    await page.click("#msgbar .mb-chip >> text=Too long");
    await sleep(500);
    check(await page.evaluate(() => [...document.querySelectorAll("#thread .msg.a")].find(e => e.textContent.startsWith("Hey.")).closest(".item").querySelector(".voted.down") !== null), "the reply shows it was disliked");

    // sources: [n] citations become domain pills, plus a Sources row
    await page.fill("#c-text", "What's the latest news today?");
    await page.click("#c-send");
    await page.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000});
    await sleep(600);
    const cites = await page.evaluate(() => {
      const it = [...document.querySelectorAll("#thread .item")].pop(), a = [...it.querySelectorAll(".msg a.cite")];
      return {inline: a.map(x => x.textContent), ok: a.every(x => x.href.startsWith("https://") && x.target === "_blank" && /noopener/.test(x.rel)),
        tray: (it.querySelector(".tray-sum") || {}).textContent || "", raw: /\[\d\]/.test(it.querySelector(".msg").textContent)};
    });
    check(cites.inline.join(",") === "weather.gov,cotrip.org,reuters.com" && cites.ok && !cites.raw, "citations render as https pills by the claim: " + cites.inline.join(", "));
    // the sources fold into the dropdown under the reply (with any events, weather, links), and open to one row each
    check(/3 sources/.test(cites.tray), "the sources are in the dropdown under the reply: " + cites.tray);
    await page.evaluate(() => [...document.querySelectorAll("#thread .item")].pop().querySelector(".tray-sum").click());
    check(await page.evaluate(() => [...document.querySelectorAll("#thread .item")].pop().querySelectorAll(".tray-list .tray-src").length) === 3, "and open to a row per source");
    await shot("09-source-pills");
    barNow = await openBarOn(() => { const m = [...document.querySelectorAll("#thread .msg.a[data-id]")].pop(); m.scrollIntoView({block: "center"}); return m; });
    check(!!barNow && barNow.labels.some(l => /^Sources/.test(l)), "the bar offers Sources when there are some");
    await page.click('#msgbar [aria-label^="Sources"]');
    await sleep(200);
    check((await page.$$("#msgbar .mb-src")).length === 3, "Sources lists every source");
    await shot("09b-sources-in-bar");
    await page.keyboard.press("Escape");

    // edit your last message: only the latest one offers Edit
    barNow = await openBarOn(() => { const m = [...document.querySelectorAll("#thread .msg.u[data-id]")][0]; m.scrollIntoView({block: "center"}); return m; });
    check(!!barNow && !barNow.labels.includes("Edit message"), "an older message has no Edit");
    await page.keyboard.press("Escape");
    barNow = await openBarOn(() => { const m = [...document.querySelectorAll("#thread .msg.u[data-id]")].pop(); m.scrollIntoView({block: "center"}); return m; });
    check(!!barNow && barNow.labels.includes("Edit message"), "your latest message offers Edit: " + JSON.stringify(barNow) + JSON.stringify(await page.evaluate(() => [...window.ThetaApp.state.msgs.values()].filter(m => m.role === "user").map(m => [m.id, m.text]))));
    await page.click('#msgbar [aria-label="Edit message"]');
    await sleep(300);
    check(await page.inputValue("#c-text") === "What's the latest news today?" && await page.isVisible("#edit-chip"), "Edit fills the composer and shows the Editing chip");
    await shot("10-editing");
    await page.fill("#c-text", "hey again");
    const before = await page.$$eval("#thread .msg", e => e.length);
    await page.click("#c-send");
    await page.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000});
    await sleep(600);
    const after = await page.evaluate(() => {
      const us = [...document.querySelectorAll("#thread .msg.u")], last = us.pop();
      return {n: document.querySelectorAll("#thread .msg").length, text: last.textContent, edited: !!last.closest(".item").querySelector(".edited"),
        cites: document.querySelectorAll("#thread .msg a.cite").length, reply: [...document.querySelectorAll("#thread .msg.a")].pop().textContent, chip: document.getElementById("edit-chip").hidden};
    });
    check(after.text === "hey again" && after.edited && after.chip, "the edited message keeps its place, marked Edited");
    check(after.cites === 0 && after.reply.startsWith("Hey.") && after.n === before, "the old reply is replaced by a new one: " + after.reply.slice(0, 40));
    await shot("10b-edited");

    // Apps: the "..." menu's Connect opens the Apps page. Settings > Apps is gone (the owner's Dec 2 page review):
    // each app's own settings moved to the end of Apps, and an app's connect panel opens under its row
    await page.click("#chat-more");
    await page.click('#menu [data-act="connect"]');
    await page.waitForSelector("#apps:not([hidden]) .ax-row", {timeout: 4000});
    await sleep(450);
    await shot("08-connections");
    const conn = await page.evaluate(() => ({rows: document.querySelectorAll("#apps .ax-row").length,
      pill: [...document.querySelectorAll("#apps .ax-pill, #apps .count-pill")].map(e => e.textContent).join(" "),
      soon: [...document.querySelectorAll("#apps .ax-stat")].filter(e => e.textContent === "Soon").length,
      appSettings: [...document.querySelectorAll("#apps .app-settings h3")].map(h => h.textContent),
      wide: document.documentElement.scrollWidth > innerWidth}));
    check(conn.rows >= 5 && /\d+ connected/.test(conn.pill), "the Apps page lists apps with the connected count: " + JSON.stringify(conn));
    check(conn.soon === 0, "no app is left as Soon");
    check(conn.appSettings.includes("Contacts"), "each app's own settings sit at the end of Apps: " + conn.appSettings.join(", "));
    check(!conn.wide, "no sideways scroll on Apps");
    await page.evaluate(() => { const r = [...document.querySelectorAll("#apps .ax-row")].find(x => /Notion/.test(x.textContent)); r.scrollIntoView({block: "center"}); r.click(); });
    await page.waitForSelector("#apps .ax-detail .ac-field input[type=password]", {timeout: 4000}).catch(() => {});
    check(await page.evaluate(() => !!document.querySelector("#apps .ax-detail .ac-field input[type=password]") && /Connect/.test(document.querySelector("#apps .ax-detail .ac-go").textContent)),
          "an app's connect panel opens under its row: how to make the key, a hidden field, Connect");
    await shot("08b-connect-app");
    await page.evaluate(() => window.Theta.close()); await sleep(400);

    // Settings, from the gear in the drawer (the Home avatar button is gone)
    await backFromChat(page);
    // the new Settings top sheet: iOS rows with a monochrome icon, a live value and ›,
    // Background Runner as a real switch on its row
    await page.click("#home .drawer-btn"); await sleep(500);
    await page.click('#drawer [aria-label="Settings"]');
    await page.waitForSelector("#settings-top:not([hidden])");
    await sleep(600);
    await shot("09-settings");
    const stTop = await page.evaluate(() => ({rows: [...document.querySelectorAll("#settings-top .st-row")].map(r => r.textContent.replace(/\s+/g, " ").trim()),
      icons: document.querySelectorAll("#settings-top .ios-ico").length,
      vals: [...document.querySelectorAll("#settings-top .ios-val")].map(v => v.textContent),
      runner: !!document.querySelector('#settings-top [aria-label="Background Runner"]')}));
    check(stTop.rows.some(t => /Background Runner/.test(t)) && stTop.icons >= 5 && stTop.vals.some(v => /\$0\.25\/day/.test(v)) && stTop.runner,
      "Settings opens on iOS rows with icons and live values, Background Runner as a switch: " + JSON.stringify(stTop));
    // one Settings list (the old one is gone): a row opens its page, which has back and no extra X; back returns here
    check(await page.evaluate(() => !!document.querySelector('#settings-top [data-from="agentwork"] #set-worker-budget')),
      "the workers' settings sit on the Settings list itself");
    await page.click('#settings-top .st-row >> text=Profile');
    await page.waitForSelector("#tab-profile:not([hidden])");
    check(await page.isVisible("#settings-back") && await page.isHidden("#settings-x"), "a Settings page has back and no extra X");
    await page.click("#settings-back");
    await page.waitForSelector("#settings-top:not([hidden])");
    check(await page.waitForSelector("#settings", {state: "hidden", timeout: 3000}).then(() => true, () => false), "back returns to the Settings list");
    const closeAll = async () => { for (let i = 0; i < 5; i++) { if (!(await page.evaluate(() => !!(history.state && history.state.sheet)))) break;
      await page.evaluate(() => Theta.close()); await sleep(350); } };
    await closeAll();
    // open one Settings page from a clean slate, and wait until it shows (a close's popstate can land late)
    const openPage = async pg => { await closeAll(); for (let i = 0; i < 3; i++) {
      await page.evaluate(p => Theta.open("settings", p), pg);
      if (await page.waitForSelector(`#settings:not([hidden]) #tab-${pg}:not([hidden])`, {timeout: 2500}).then(() => true, () => false)) return;
      await closeAll(); } };
    for (const [pg, sel, name] of [["profile", "#acc-name", "09e-profile"], ["personalize", "#tab-personalize .pz-row", "09f-personalization"], ["places", "#tab-places .pl-f", "09f2-places"],
      ["memory", "#tab-memory .mem-line", "09g-memory"], ["chips", "#tab-chips .chp-item", "09h-chips"], ["usage", "#tab-usage .use-card", "09i-usage"], ["agentwork", "#tab-agentwork .aw-row", "09m-agentwork"],
      ["data", "#tab-data .dat-state", "09j-data"]]) {
      // usage lands in Data and storage, agentwork on the Settings list
      if (pg === "agentwork") { await closeAll(); await page.evaluate(() => Theta.open("settings", "agentwork")); } else await openPage(pg);
      await page.waitForSelector(sel, {timeout: 4000});
      await sleep(300);
      await shot(name);
      if (pg === "personalize") { // Theta first, then your agents and New agent, then the intro
        const pz = await page.evaluate(() => ({rows: [...document.querySelectorAll("#tab-personalize .pz-row b")].map(b => b.textContent), secs: [...document.querySelectorAll("#tab-personalize h3")].map(h => h.textContent)}));
        check(pz.rows[0] === "Theta" && pz.secs.join() === "Theta,Your agents,Intro", "Personalization: Theta, your agents, the intro: " + JSON.stringify(pz));
      }
      if (pg === "agentwork") { // routines on/off; a worker's chat and what it filed
        const sw = await page.$("#tab-agentwork .aw-row input[type=checkbox]");
        const before = sw ? await sw.isChecked() : null;
        if (sw) { await page.click("#tab-agentwork .aw-row label.switch"); await sleep(300); }
        check(sw && (await sw.isChecked()) !== before, "a routine can be switched on or off here");
        const jobs = await page.$$("#tab-agentwork button.aw-row");
        if (jobs.length) { await jobs[0].click(); await page.waitForSelector("#tab-agentwork .aw-chat .aw-msg", {timeout: 4000}).catch(() => {}); }
        const det = await page.evaluate(() => ({steps: document.querySelectorAll("#tab-agentwork .aw-msg").length, calls: document.querySelectorAll("#tab-agentwork .aw-msg.call").length,
          files: document.querySelectorAll("#tab-agentwork .aw-file").length}));
        check(det.steps >= 3 && det.calls >= 1 && det.files >= 1, "a worker opens to its whole chat (tool calls too) and what it filed: " + JSON.stringify(det));
        await shot("09m2-worker-chat");
        await page.click("#tab-agentwork .aw-back").catch(() => {}); await sleep(300);
      }
      if (pg === "agentwork") { // how workers run is set here (it was under Usage): the daily budget, 25 cents to start
        const v = await page.$eval("#set-worker-budget", e => e.selectedOptions[0].textContent).catch(() => "");
        check(v === "25¢", "Settings > Workers and routines has the workers' daily budget, at 25¢: " + v);
        check(await page.isChecked("#set-helpers").catch(() => false), "and the helpers-on-every-message switch, on");
        check(await page.$("#set-drafts") !== null && !(await page.isChecked("#set-drafts")), "and the two-drafts switch, off to start");
      }
      if (pg === "chips") { // Suggested: skills from other agents, adapted; nothing is added until you tap Add
        await page.waitForSelector("#tab-chips .chh-item", {timeout: 4000}).catch(() => {});
        check(await page.$("#tab-chips .chh-item .chh-tx") !== null, "chips: suggested chips adapted from other agents' skills show");
        await page.click("#tab-chips .chh-item .chh-tx"); await sleep(200);
        await page.evaluate(() => document.querySelector("#tab-chips .chh").scrollIntoView());
        await shot("09h2-chips-suggested");
        const before = await page.$$eval("#tab-chips .chp-item", n => n.length);
        await page.click("#tab-chips .chh-btns .btn-dark"); await sleep(300);
        check(!await page.$("#tab-chips .chh-item") && before >= 1, "chips: Add takes the suggestion off the list");
      }
      await closeAll();
    }
    await openPage("chips");
    await page.click("#tab-chips .chp-item .chp-txt");
    await page.waitForSelector("#tab-chips .chp-edit textarea");
    check((await page.inputValue("#tab-chips .chp-edit textarea")).length > 0, "a chip opens to its steps");
    await closeAll();
    await openPage("personalize"); await page.click("#tab-personalize .pz-row");
    { // Theta's look, in its own sheet: live globes to swipe through for style, dots and opening (not menus of names)
      await page.waitForSelector("#agent-edit .lk-row .lk-tile canvas", {timeout: 4000}).catch(() => {});
      const n = await page.$$eval("#agent-edit .lk-row", rs => rs.map(r => r.querySelectorAll(".lk-tile canvas").length));
      // one dot now (Home's, Dec 2): its row is built but hidden
      check(n.join(",") === "6,5,10,1,3", "look: color, style in three rows (Default 6, Marble 5, Forms 10), one dot and opening (3, with Sweep) each show live previews: " + n.join(","));
      check(await page.$$eval("#agent-edit .lk-fam", e => e.map(x => x.textContent).join(",")) === "Default,Marble,Forms", "the styles are grouped as Default, Marble and Forms");
      { // each Form opens with its own animation (web/orb9.js) and ends; it draws light while it plays
        const r = await page.evaluate(() => Promise.all(ThetaOrb9.styles.map(s => new Promise(res => {
          const cv = document.createElement("canvas"); cv.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px"; document.body.append(cv);
          const o = ThetaOrb.mount(cv, {dots: 200, style: s}); let done = false; o.opening("converge", () => { done = true; }, 2);
          setTimeout(() => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let lit = 0; for (let i = 3; i < d.length; i += 4) lit += d[i];
            setTimeout(() => { res([s, o.open ? null : true, done, Math.round(lit / (d.length / 4))]); cv.remove(); }, 1500); }, 700);
        }))));
        check(r.length === 10 && r.every(x => x[2] && x[3] > 0), "each of the 10 Forms plays its own opening, lit, and it ends: " + JSON.stringify(r));
      }
      { // a glass style (Generation 8) draws light in its preview tile
        const lit = await page.evaluate(() => { const cv = [...document.querySelectorAll("#agent-edit .lk-row")][1].querySelectorAll("canvas")[0];
          const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); });
        check(lit > 8, "the Ribbons preview draws light (mean alpha " + Math.round(lit) + ")");
      }
      await page.click("#agent-edit .lk-groups .lk-row >> nth=0 >> .lk-tile >> nth=2");
      await page.evaluate(() => document.querySelector("#agent-edit .lk-row").scrollIntoView({block: "start"})); await sleep(700);
      await shot("09k-look");
      await page.click("#agent-edit .ag-save"); await sleep(400);
      check(await page.evaluate(() => ThetaOrb.style === "lumen" && localStorage.getItem("theta:style") === "lumen"), "picking a style and saving applies it");
      await page.evaluate(() => { ThetaOrb.setStyle("urchin"); });
      { // Sweep: light sweeps across the whole canvas first, then the globe takes over and the opening ends
        const r = await page.evaluate(() => new Promise(res => {
          const cv = document.createElement("canvas"); cv.style.cssText = "position:fixed;left:0;top:0;width:300px;height:300px"; document.body.append(cv);
          const o = ThetaOrb.mount(cv, {dots: 200, style: "ribbons"}); let done = false;
          o.opening("sweep", () => { done = true; }, 1.5);
          setTimeout(() => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let s = 0, edge = 0;
            for (let i = 3; i < d.length; i += 4) { s += d[i]; const px = (i - 3) / 4, x = px % cv.width; if (x < cv.width * 0.15) edge += d[i]; }
            setTimeout(() => { res({lit: s / (d.length / 4), edge, done}); cv.remove(); }, 2600);
          }, 500);
        }));
        check(r.lit > 4 && r.edge > 0 && r.done, "Sweep: light reaches the edges of the screen, then the globe takes over and it ends: " + JSON.stringify(r));
      }
    }
    await page.evaluate(() => Theta.open("settings", "general")); await sleep(300);
    check((await page.textContent("#set-loc-note")).includes("10 km"), "location note says rounded to about 10 km");
    check(await page.evaluate(() => !!document.querySelector("#tab-places #set-loc") && [...document.querySelectorAll("#apps .app-settings h3")].some(h => h.textContent === "Contacts")
      && !document.querySelector("#tab-general #set-loc")), "sharing location is under Places (Privacy and security was split up), not General");
    check(await page.isChecked("#set-usage"), "Show token use is on by default");
    await page.evaluate(() => Theta.open("settings", "memory")); await sleep(400);  // what Theta learned sits with what it remembers
    await page.waitForSelector("#tab-memory #set-lessons .lesson", {timeout: 3000}).catch(() => {});
    const les = await page.$$eval("#set-lessons .lesson b", e => e.map(x => x.textContent));
    check(les.some(t => /too long/.test(t)), "Settings lists what Theta learned: " + les.join(" | "));
    await page.click("#set-lessons details.sim summary").catch(() => {});
    { const t = await page.$eval("#set-lessons details.sim", d => d.innerText).catch(() => "");
      check(["Root cause", "Why this fix", "Predicted", "Observed", "Models", "Where"].every(k => t.includes(k)), "each lesson's details read: root cause, why, predicted, observed %, models %, where"); }
    await page.evaluate(() => document.getElementById("set-lessons").scrollIntoView({block: "center"}));
    await sleep(300);
    await shot("09c-settings-lessons");
    await page.evaluate(() => Theta.open("settings", "general")); await sleep(300);
    await page.click("#set-usage");
    check(await page.evaluate(() => document.documentElement.classList.contains("no-usage") && localStorage.getItem("protos:show-usage") === "0"), "turning token use off hides it (stored on the phone)");
    await page.click("#set-usage");
    // developer details off: what anyone who doesn't run Theta sees (no token lines, no lesson internals, no models)
    await page.click("#set-dev"); await sleep(300);
    check(await page.evaluate(() => !document.documentElement.classList.contains("dev")
      && getComputedStyle(document.querySelector("#set-usage").closest(".row-set")).display === "none"
      && [...document.querySelectorAll("details.sim")].every(d => getComputedStyle(d).display === "none")),
      "developer details off: token use and lesson internals are hidden");
    await shot("09l-settings-no-dev");
    await page.click("#set-dev"); await sleep(200);
    check(await page.evaluate(() => document.documentElement.classList.contains("dev")), "and back on for the account that runs Theta");
    await page.evaluate(() => Theta.open("settings", "memory")); await sleep(300);
    await page.click("#set-lessons .lesson button");
    await sleep(400);
    check(!(await page.$$eval("#set-lessons .lesson b", e => e.map(x => x.textContent))).some(t => /too long/.test(t)), "a lesson can be removed");
    await closeAll();
    await openPage("notifications");
    { // every sheet: focus inside, background inert, Escape closes it and focus goes back to what opened it
      await sleep(150);
      const st = await page.evaluate(() => ({inside: document.getElementById("settings").contains(document.activeElement),
        active: (document.activeElement || {}).id || (document.activeElement || {}).tagName,
        inert: document.getElementById("home").inert || document.getElementById("chat").inert}));
      check(st.inside && st.inert, "an open sheet holds focus and the screen behind it is inert" + (st.inside && st.inert ? "" : ": " + JSON.stringify(st)));
    }
    await sleep(200);
    await shot("09d-settings-alerts");
    check(await page.isVisible("#set-push") || await page.isVisible("#set-proactive"), "the Alerts tab has the notification settings");

    // markdown is built safely
    const safe = await page.evaluate(() => {
      const d = document.createElement("div");
      d.append(window.ThetaApp.md("<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](http://x.test) [c](https://ok.test) **bold** `code`\n1. one\n2. two"));
      return {img: !!d.querySelector("img"), links: [...d.querySelectorAll("a")].map(a => a.href), strong: !!d.querySelector("strong"), code: !!d.querySelector("code"), ol: d.querySelectorAll("ol li").length};
    });
    check(!safe.img && safe.links.length === 1 && safe.links[0] === "https://ok.test/" && safe.strong && safe.code && safe.ol === 2, "markdown: no raw HTML, https links only");

    check(errors.length === 0, "no console errors" + (errors.length ? ": " + errors.join(" | ") : ""));

    // the login screen: a real (mocked) API that answers 401
    const p2 = await ctx.newPage();
    const e2 = []; p2.on("pageerror", e => e2.push(String(e)));
    await p2.route("**/api/**", route => {
      const u = new URL(route.request().url());
      if (u.pathname === "/api/health") return route.fulfill({json: {ok: true, version: "0.test"}});
      if (u.pathname === "/api/login") return route.fulfill({status: 401, json: {error: "bad key"}});
      return route.fulfill({status: 401, json: {error: "sign in"}});
    });
    await p2.goto(base + "/");
    await p2.waitForSelector("#login:not([hidden])", {timeout: 8000});
    await sleep(500);
    await p2.fill("#login-key", "wrong");
    await p2.click("#login-form button");
    await p2.waitForFunction(() => document.getElementById("login-err").textContent.length > 0);
    const f = path.join(OUT, "10-login.png"); await p2.screenshot({path: f}); console.log("shot " + f);
    check(e2.length === 0, "login page has no errors" + (e2.length ? ": " + e2.join(" | ") : ""));

    // large text (the iPhone's text size at about 150%): everything scales with it, nothing runs off the side
    const p5 = await ctx.newPage();
    const e5 = []; p5.on("pageerror", e => e5.push(String(e))); p5.on("console", m => { if (m.type() === "error") e5.push(m.text()); });
    await p5.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "26px"; }); });
    await p5.goto(base + "/?demo=1");
    await p5.waitForSelector("#home:not([hidden])", {timeout: 8000}); await sleep(900);
    const big = await p5.evaluate(() => ({title: parseFloat(getComputedStyle(document.querySelector("#home-mode-chat")).fontSize),
      wide: [...document.querySelectorAll("#app *")].filter(e => !e.closest(".chips, .chp-row, .hf-stack, .hf-row, .lk-row, .sp-launch, .art-table, .art-md .md-table, .art-code, .art-html-code, .art-md .md-code") && e.getClientRects().length
        && e.getBoundingClientRect().right > innerWidth + 1).length}));
    check(big.title > 20 && big.wide === 0, "with large text the app scales up and nothing sticks out sideways: " + JSON.stringify(big));
    await p5.screenshot({path: path.join(OUT, "11-large-text.png")});
    await p5.click("#home-dots", {position: {x: 6, y: 6}}); await sleep(700);
    await p5.screenshot({path: path.join(OUT, "11b-large-text-chat.png")});
    { // Workspaces at large text: the screen and the Context detent open, nothing sticks out sideways
      await p5.evaluate(() => window.Theta.workspace.open("demo"));
      await p5.waitForSelector("#workspace:not([hidden])", {timeout: 4000});
      await sleep(600);
      await p5.screenshot({path: path.join(OUT, "11c-large-text-workspace.png")});
      const bigWs = await p5.evaluate(() => ({title: (document.querySelector("#workspace .ws-title") || {}).textContent,
        wide: [...document.querySelectorAll("#workspace *")].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).length}));
      check(/Job hunt/.test(bigWs.title || "") && bigWs.wide === 0, "large text: the workspace opens and nothing sticks out sideways: " + JSON.stringify(bigWs));
      await p5.click("#workspace .ws-ctxpill");
      await p5.waitForSelector(".ws-detent", {timeout: 3000});
      await sleep(300);
      const bigCtx = await p5.evaluate(() => { const d = document.querySelector(".ws-detent"), r = d.getBoundingClientRect();
        return {h: Math.round(r.height), vh: innerHeight, tabs: [...d.querySelectorAll(".ws-seg button")].map(b => b.textContent)}; });
      check(bigCtx.h <= Math.round(bigCtx.vh * 0.62) + 1 && bigCtx.tabs.join("|") === "Files (2)|Instructions|Memory",
        "large text: the Context sheet stays a medium detent with its three tabs: " + JSON.stringify(bigCtx));
      await p5.screenshot({path: path.join(OUT, "11d-large-text-context.png")});
      check(e5.length === 0, "large-text workspace: no errors" + (e5.length ? ": " + e5.join(" | ") : ""));
    }
    await p5.close();

    // a server that's down (a 503, then back): never the built-in demo's made-up data, and it reconnects by itself
    const p4 = await ctx.newPage();
    let up = false;
    await p4.route("**/api/**", route => {
      const u = new URL(route.request().url());
      if (!up) return route.fulfill({status: 503, json: {error: "restarting"}});
      if (u.pathname === "/api/health") return route.fulfill({json: {ok: true, version: "0.test"}});
      if (u.pathname.startsWith("/api/messages")) return route.fulfill({json: {messages: []}});
      return route.fulfill({json: {}});
    });
    await p4.goto(base + "/");
    await p4.waitForSelector("#home:not([hidden])", {timeout: 12000});
    await sleep(600);
    const down = await p4.evaluate(() => ({demo: window.ThetaApp.state.demo, body: document.body.innerText}));
    check(!down.demo && !/Sam|Dentist/.test(down.body), "a server that's down never shows the demo's made-up data");
    check(/Can't reach Theta/.test(down.body), "it says it can't reach Theta and keeps trying");
    up = true;
    await p4.waitForFunction(() => window.ThetaApp.state.ready, null, {timeout: 15000}).catch(() => {});
    check(await p4.evaluate(() => window.ThetaApp.state.ready && !window.ThetaApp.state.demo), "and picks up by itself once the server's back");
    await p4.close();

    // a mouse: the "..." beside a bubble opens the bar, Escape closes it and gives focus back
    const dctx = await browser.newContext({viewport: {width: 1100, height: 800}});
    const p3 = await dctx.newPage();
    const e3 = []; p3.on("pageerror", e => e3.push(String(e)));
    await p3.goto(base + "/?demo=1");
    await p3.waitForSelector("#home:not([hidden])", {timeout: 8000});
    { // a wide window shows Home and the chat side by side
      await sleep(600);
      const w = await p3.evaluate(() => { const h = document.getElementById("home").getBoundingClientRect(), c = document.getElementById("chat").getBoundingClientRect();
        return {both: !document.getElementById("chat").hidden, side: c.left >= h.right - 1 && c.width > 300}; });
      check(w.both && w.side, "a desktop window shows Home and the chat side by side" + (w.both && w.side ? "" : ": " + JSON.stringify(w)));
      { const f = path.join(OUT, "12-desktop-two-pane.png"); await p3.screenshot({path: f}); console.log("shot " + f); }
      // a row that scrolls sideways moves with the mouse wheel (it looked cut off: a wheel only went up and down).
      // Home has no sideways rows anymore (the feed is gone), so this checks the chat's chips row, visible
      // beside Home in the two-pane desktop layout.
      const box = await p3.evaluate(() => { const e = document.querySelector("#chat .chp-row");
        if (!e || e.scrollWidth <= e.clientWidth + 20) return null;
        e.scrollIntoView({block: "center"}); const r = e.getBoundingClientRect();
        return {x: r.left + r.width / 2, y: r.top + r.height / 2}; });
      if (box) {
        await p3.mouse.move(box.x, box.y); await p3.mouse.wheel(0, 240); await sleep(300);
        const left = await p3.evaluate(() => document.querySelector("#chat .chp-row").scrollLeft);
        check(left > 0, "the mouse wheel scrolls a sideways row on desktop: " + left);
      }  // the chips row was that row; with no sideways row left there's nothing to check
    }
    { // the glass styles' opening (ignite) plays and hands over, with no errors
      const ms = await p3.evaluate(() => new Promise(res => {
        const c = document.createElement("canvas"); c.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;z-index:99"; document.body.append(c);
        const o = ThetaOrb.mount(c, {style: "ribbons"}), t0 = performance.now();
        o.opening("converge", () => { const k = o.open; res(Math.round(performance.now() - t0)); o.destroy(); c.remove(); }, 1);
        setTimeout(() => res(-1), 5000);
      }));
      check(ms > 1200 && ms < 3000, "the glass globe's opening plays and finishes: " + ms + " ms");
    }
    { // the keyboard: Escape closes a sheet and focus returns to the control that had it
      // (Settings opens from the drawer's gear; the drawer closes on navigate, the gear goes
      // inert, and drawer.js hands focus back to the = button that opened the drawer — so
      // focus lands on the Home = button, not on the gear, and never on the body)
      await p3.click("#home .drawer-btn"); await sleep(500);
      await p3.focus('#drawer [aria-label="Settings"]'); await p3.keyboard.press("Enter"); await sleep(500);
      await p3.keyboard.press("Escape"); await sleep(500);
      const r = await p3.evaluate(() => ({hidden: document.getElementById("settings-top").hidden,
        back: document.activeElement && document.activeElement.getAttribute("aria-label"),
        inHome: !!(document.activeElement && document.activeElement.closest("#home"))}));
      check(r.hidden && r.back === "Menu" && r.inHome, "Escape closes a sheet and puts focus back on what opened it" + (r.hidden && r.back === "Menu" && r.inHome ? "" : ": " + JSON.stringify(r)));
      await p3.evaluate(() => window.Theta.drawer.close()); await sleep(300);
    }
    await p3.click("#home-dots", {position: {x: 6, y: 6}});
    await p3.waitForSelector("#thread .msg.a[data-id]");
    await sleep(500);
    const reply1 = (await p3.$$("#thread .msg.a[data-id]"))[0];
    await reply1.hover();
    const more = await reply1.$(".more-btn");
    check(!!more && await more.isVisible(), "a mouse gets a ... button beside the bubble");
    await more.click();
    await sleep(200);
    check(await p3.evaluate(() => !document.getElementById("msgbar").hidden && document.activeElement.closest("#msgbar") !== null), "... opens the bar with focus in it");
    await p3.keyboard.press("Escape");
    check(await p3.evaluate(() => document.getElementById("msgbar").hidden && document.activeElement.classList.contains("more-btn")), "Escape closes it and returns focus");
    { // the suggested next message (server/suggest.py): greyed in the empty box; the send button sends it as is
      await p3.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000}).catch(() => {});
      await p3.waitForFunction(() => document.getElementById("composer").classList.contains("has-suggest"), null, {timeout: 6000}).catch(() => {});
      const sg = await p3.evaluate(() => ({on: document.getElementById("composer").classList.contains("has-suggest"), ph: document.getElementById("c-text").placeholder,
        label: document.getElementById("c-send").getAttribute("aria-label")}));
      // the send button's label carries the full suggestion; the placeholder shows it truncated
      // with … when the box is narrow (the desktop sidebar leaves the chat 349px wide)
      const full = sg.label.replace(/^Send: /, "");
      check(sg.on && sg.ph && !/^Ask /.test(sg.ph) && sg.label.startsWith("Send: ") && full.startsWith(sg.ph.replace(/…$/, "")),
        "after a reply the box suggests the next message: " + JSON.stringify(sg));
      { const f = path.join(OUT, "17-suggested.png"); await p3.screenshot({path: f}); console.log("shot " + f); }
      await p3.click("#c-send");
      await p3.waitForFunction(t => [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.trim() === t), full, {timeout: 6000}).catch(() => {});
      const sent = await p3.evaluate(t => [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.trim() === t), full);
      check(sent, "and one tap sends it");
    }
    { // GIFs from the + sheet (server/gifs.py; the demo answers with its own): the tile opens a search, a pick goes into the box
      await p3.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000}).catch(() => {});
      await p3.click("#c-plus"); await p3.click("#att-gif");
      await p3.waitForSelector("#gif-grid button", {timeout: 4000}).catch(() => {});
      const n = await p3.$$eval("#gif-grid button", b => b.length);
      await p3.click("#gif-grid button >> nth=0"); await sleep(500);
      const q = await p3.evaluate(() => ({gifs: document.getElementById("gifs").hidden, queued: document.querySelectorAll("#attach-chip > *").length}));
      check(n > 0 && q.gifs && q.queued > 0, "the GIFs tile opens a GIF search, and a pick goes into the box: " + JSON.stringify({n, ...q}));
    }
    { // "thanks" needs no words: no reply bubble, a heart on their message and "Read" under it (server/quiet.py)
      await p3.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000}).catch(() => {});
      await p3.fill("#c-text", "thanks!"); await p3.click("#c-send");
      await p3.waitForFunction(() => !window.ThetaApp.state.streaming && document.querySelector("#thread .receipt.read"), null, {timeout: 8000}).catch(() => {});
      const q = await p3.evaluate(() => { const rows = [...document.querySelectorAll("#thread .item")];
        const u = rows.filter(r => r.dataset.role === "user" && /thanks!/.test(r.textContent)).pop(), next = u && u.nextElementSibling;
        const later = next ? [...rows].slice(rows.indexOf(next) + 1).some(r => r.dataset.role === "assistant") : false;
        return {silentNext: !!(next && next.classList.contains("silent") && !next.querySelector(".msg")), heart: !!(u && /❤️/.test(u.textContent)),
          read: !!(u && u.querySelector(".receipt.read")) || later}; });
      check(q.silentNext && q.heart && q.read, "a thank-you gets Read and a heart, no reply bubble: " + JSON.stringify(q));
    }
    { // a message sent while Theta answers waits above the box (the box stays free) and sends itself when the reply ends
      await p3.fill("#c-text", "What's the weather tomorrow?"); await p3.click("#c-send");
      await p3.waitForFunction(() => window.ThetaApp.state.streaming, null, {timeout: 6000}).catch(() => {});
      await p3.fill("#c-text", "And the day after?"); await p3.click("#c-send"); await sleep(200);
      const q = await p3.evaluate(() => ({items: document.querySelectorAll("#c-queued .q-item").length, box: document.getElementById("c-text").value,
        sent: [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.includes("And the day after"))}));
      check(q.items === 1 && q.box === "" && !q.sent, "a message sent mid-reply waits above the box, which is free again: " + JSON.stringify(q));
      { const f = path.join(OUT, "13-queued.png"); await p3.screenshot({path: f}); console.log("shot " + f); }
      await p3.waitForFunction(() => [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.includes("And the day after")), null, {timeout: 20000}).catch(() => {});
      const after = await p3.evaluate(() => ({items: document.querySelectorAll("#c-queued .q-item").length,
        sent: [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.includes("And the day after"))}));
      check(after.sent && after.items === 0, "and it sends itself once the reply is done: " + JSON.stringify(after));
    }
    { // Workspaces on desktop: the screen opens, the feed stays capped, nothing sticks out sideways
      await p3.evaluate(() => window.Theta.workspace.open("demo"));
      await p3.waitForSelector("#workspace:not([hidden])", {timeout: 4000});
      await sleep(500);
      { const f = path.join(OUT, "13b-desktop-workspace.png"); await p3.screenshot({path: f}); console.log("shot " + f); }
      const dw = await p3.evaluate(() => ({title: (document.querySelector("#workspace .ws-title") || {}).textContent,
        feed: Math.round(document.querySelector("#workspace .ws-feed").getBoundingClientRect().width),
        wide: [...document.querySelectorAll("#workspace *")].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).length}));
      check(/Job hunt/.test(dw.title || "") && dw.feed <= 700 && dw.wide === 0, "desktop: the workspace opens, feed capped, nothing sticks out: " + JSON.stringify(dw));
      await p3.click("#workspace .ws-more"); await sleep(300);
      await p3.click('.ws-pop button >> text=Close workspace'); await sleep(300);
      check(await p3.isHidden("#workspace"), "desktop: Close workspace in the ••• menu closes the workspace");
    }
    check(e3.length === 0, "desktop page has no errors" + (e3.length ? ": " + e3.join(" | ") : ""));
    await dctx.close();

    { // a question card (type "ask"): pick per question, several where allowed, then Send; the answer is the next message
      const actx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2});
      const pq = await actx.newPage(); const eq = []; pq.on("pageerror", e => eq.push(String(e)));
      await pq.goto(base + "/?demo=1&cards=1"); await pq.waitForSelector("#home:not([hidden])", {timeout: 8000}); await pq.click("#home-dots", {position: {x: 6, y: 6}});
      await pq.waitForSelector("#thread .cards-ask", {timeout: 8000}).catch(() => {});
      await pq.evaluate(() => document.querySelector("#thread .cards-ask").scrollIntoView({block: "center"})); await sleep(300);
      const opts = await pq.$$("#thread .cards-ask .cards-opt");
      await opts[0].click(); await opts[2].click(); await opts[3].click(); await sleep(200);
      { const f = path.join(OUT, "18-ask-card.png"); await (await pq.$("#thread .cards-ask")).screenshot({path: f}); console.log("shot " + f); }
      await pq.$eval("#thread .cards-ask .cards-ask-send", b => b.click()); await sleep(1200);
      const r = await pq.evaluate(() => ({sent: [...document.querySelectorAll("#thread .msg.u")].map(e => e.textContent).pop() || "",
        used: document.querySelector("#thread .cards-ask").classList.contains("used")}));
      check(/Day: Friday/.test(r.sent) && /Extras: Remind me the night before, Block travel time/.test(r.sent) && r.used,
            "a question card sends each answer (several where allowed) and closes: " + JSON.stringify(r));
      check(eq.length === 0, "question card: no page errors" + (eq.length ? ": " + eq.join(" | ") : ""));
      await actx.close();
    }
    { // Theta's dots (web/features/dots.js and friends): the iMessage chat, the header with what's waiting orbiting the
      // pill, a finished card folding into a receipt, Undo unfolding it, the typing globes, and the agents around Home
      const dctx2 = await browser.newContext({...devices["iPhone 14"]});
      const pd = await dctx2.newPage(); const ed = []; pd.on("pageerror", e => ed.push(String(e))); pd.on("console", m => { if (m.type() === "error") ed.push(m.text()); });
      const dshot = async name => { const f = path.join(OUT, name + ".png"); await pd.screenshot({path: f}); console.log("shot " + f); };
      await pd.goto(base + "/?demo=1&dots=1"); await pd.waitForSelector("#home:not([hidden])", {timeout: 8000});
      await pd.evaluate(async () => { await window.Theta.post("/api/bots", {name: "Money", color: "#fbbf24"}); await window.Theta.post("/api/bots", {name: "Trips", color: "#a78bfa"}); await window.Theta.agents.reload(); });
      await sleep(2600);
      await dshot("19-dots-home");
      check(await pd.evaluate(() => !!document.querySelector("#home .dk-orbit") && window.Theta.agents.list().length === 3), "Home: the agents orbit Theta's globe");
      await pd.click("#home-dots", {position: {x: 6, y: 6}}); await pd.waitForSelector("#thread .dr", {timeout: 8000}).catch(() => {}); await sleep(900);
      const look = await pd.evaluate(() => { const u = document.querySelector("#thread .msg.u"), a = document.querySelector("#thread .msg.a"), h = getComputedStyle(document.querySelector(".chat-head"));
        return {bg: getComputedStyle(document.getElementById("chat")).backgroundColor, u: u && getComputedStyle(u).backgroundColor, a: a && getComputedStyle(a).backgroundColor,
          head: h.backgroundImage, blur: h.backdropFilter, pill: document.getElementById("chat-name").getAttribute("aria-label"), more: !!document.querySelector("#chat-more canvas")}; });
      check(look.bg === "rgb(0, 0, 0)" && look.u === "rgb(10, 132, 255)" && look.a === "rgb(38, 38, 41)", "the chat is iMessage: black, blue for you, gray for Theta: " + JSON.stringify(look));
      // the header fade is the scrim now (black-to-transparent + blur), not the old 0.9-stop gradient
      check(/linear-gradient/.test(look.head) && /rgba\(0, 0, 0, 0\)/.test(look.head) && /blur\(12px\)/.test(look.blur || "") && look.more,
        "the header is a scrim — a black-to-transparent fade + blur, no bar — and the ... button is Theta's dots: " + JSON.stringify({head: look.head, blur: look.blur}));
      check(/2 waiting for you/.test(look.pill || ""), "what's waiting (a draft and a question) orbits the pill: " + look.pill);
      await dshot("20-dots-chat");
      await pd.click("#chat-name"); await pd.waitForSelector(".dh-panel", {timeout: 3000}).catch(() => {}); await sleep(700);
      await dshot("21-dots-waiting");
      await pd.click(".dh-panel .dh-b.go");
      // wait for the receipt fade (.35s updIn) to settle instead of a fixed 400ms snapshot: the
      // snapshot raced the animation with ~50ms of slack and read it mid-fade (op 0.969) on this
      // branch — the receipt does reach opacity 1, just after the snapshot. Same final state,
      // asserted the same way; only the wait is robust now.
      await pd.waitForFunction(() => { const r = document.querySelector(".dh-panel .dr"); return r && getComputedStyle(r).opacity === "1"; }, null, {timeout: 3000}).catch(() => {});
      const fold = await pd.evaluate(() => { const r = document.querySelector(".dh-panel .dr"), t = [...document.querySelectorAll("#thread .dr")].find(x => /Sent the email to Dana Kim/.test(x.textContent));
        return {panel: r && r.textContent, op: r ? getComputedStyle(r).opacity : null, thread: !!t}; });
      check(/Sent the email to Dana Kim/.test(fold.panel || "") && fold.op === "1" && fold.thread, "approving folds the row into a receipt, readable within 0.4 s, and the card in the chat too: " + JSON.stringify(fold));
      await pd.keyboard.press("Escape"); await sleep(300);
      await pd.evaluate(() => document.querySelector("#thread .dr-undo").scrollIntoView({block: "center"})); await sleep(300);
      await dshot("22-dots-receipts");
      await pd.click("#thread .dr-undo"); await sleep(260);
      check(await pd.evaluate(() => !!document.querySelector("#thread .dr-uc")), "Undo unfolds the dot into a card of what's being put back");
      await dshot("23-dots-undo");
      await sleep(1600);
      check(await pd.evaluate(() => [...document.querySelectorAll("#thread .dr")].some(x => /14 emails are back in your Inbox/.test(x.textContent)) && !document.querySelector("#thread .dr-uc")),
            "and folds into a new receipt once it's done");
      await pd.fill("#c-text", "hi"); await pd.click("#c-send");
      await pd.waitForSelector("#thread .pending-orb .dt-bub", {timeout: 3000}).catch(() => {}); await sleep(400);
      await dshot("24-dots-typing");
      await pd.waitForFunction(() => !window.ThetaApp.state.streaming, null, {timeout: 15000}).catch(() => {}); await sleep(700);
      check(await pd.evaluate(() => { const a = [...document.querySelectorAll("#thread .msg.a")].pop(); return !!a && a.classList.contains("dots-in") && !document.querySelector("#thread .pending-orb"); }),
            "the typing globes burst into the reply, whose words fade in");
      check(ed.length === 0, "dots: no page errors" + (ed.length ? ": " + ed.join(" | ") : ""));
      await dctx2.close();
    }
    { // the dots with Reduce Motion on, on a P3 screen: nothing flies, words and receipts show at once, colors in P3
      const rctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, reducedMotion: "reduce"});
      const pr = await rctx.newPage(); const er = []; pr.on("pageerror", e => er.push(String(e)));
      const rcdp = await rctx.newCDPSession(pr);
      await rcdp.send("Emulation.setEmulatedMedia", {features: [{name: "color-gamut", value: "p3"}, {name: "prefers-reduced-motion", value: "reduce"}]});
      await pr.goto(base + "/?demo=1&dots=1"); await pr.waitForSelector("#home:not([hidden])", {timeout: 8000});
      await sleep(1200);
      await pr.click("#home-dots", {position: {x: 6, y: 6}}); await pr.waitForSelector("#thread .dr", {timeout: 8000}).catch(() => {}); await sleep(600);
      await pr.click("#chat-name"); await pr.waitForSelector(".dh-panel", {timeout: 3000}).catch(() => {});
      await pr.click(".dh-panel .dh-b.go"); await sleep(60);
      const rm = await pr.evaluate(() => {
        const running = document.getAnimations().filter(a => a.playState === "running" && a.effect && a.effect.target
          && /\b(dr|dt|dk|dh|vn)/.test(String(a.effect.target.className && a.effect.target.className.baseVal !== undefined ? a.effect.target.className.baseVal : a.effect.target.className)));
        const r = document.querySelector(".dh-panel .dr");
        return {still: window.ThetaDots && window.ThetaDots.still(), running: running.length, receipt: r && r.textContent, op: r ? getComputedStyle(r).opacity : null,
          p3: document.documentElement.classList.contains("p3"), dot: (() => { const d = document.querySelector("#thread .dr-dot"); return d ? getComputedStyle(d).backgroundColor : null; })(),
          col: window.ThetaDots ? window.ThetaDots.col(195, 85, 65, 1) : null};
      });
      const moreDrawn = await pr.evaluate(() => { const c = document.querySelector("#chat-more canvas"); if (!c || !c.width) return false;
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; });
      check(moreDrawn, "Reduce Motion: the header's ... is still drawn in Theta's dots (a canvas made while hidden draws once it shows)");
      check(rm.still && rm.running === 0, "Reduce Motion: the dots don't move (no running dot animations): " + JSON.stringify({still: rm.still, running: rm.running}));
      check(/Sent the email to Dana Kim/.test(rm.receipt || "") && rm.op === "1", "and a receipt reads at once, 60 ms after the tap: " + JSON.stringify({receipt: rm.receipt, op: rm.op}));
      check(rm.p3 && /display-p3/.test(rm.dot || "") && /display-p3/.test(rm.col || ""), "on a P3 screen the dots' colors are Display P3: " + JSON.stringify({dot: rm.dot, col: rm.col}));
      { const f = path.join(OUT, "25-dots-still.png"); await pr.keyboard.press("Escape"); await sleep(200); await pr.screenshot({path: f}); console.log("shot " + f); }
      // the voice-note bubble comes from demo history, which renders in pieces —
      // wait for its canvas before reading, or the check races the render.
      await pr.waitForSelector(".vn canvas", {timeout: 5000}).catch(() => {});
      await pr.evaluate(() => { const v = document.querySelector(".vn"); if (v) v.scrollIntoView({block: "center"}); }); await sleep(300);
      const vn = await pr.evaluate(() => { const v = document.querySelector(".vn"), c = v && v.querySelector("canvas");
        return {there: !!v, w: c ? c.width : 0, t: v && v.querySelector(".vn-time").textContent}; });
      check(vn.there && vn.w > 200 && vn.t === "0:06", "a voice note shows as a bubble with its waveform in dots and its length: " + JSON.stringify(vn));
      { const f = path.join(OUT, "26-voice-note.png"); await pr.screenshot({path: f}); console.log("shot " + f); }
      check(er.length === 0, "still dots: no page errors" + (er.length ? ": " + er.join(" | ") : ""));
      await rctx.close();
    }
    { // the drawer (replaces the tab bar): = opens it, all six pages + Recent Workspaces + the Chat pill;
      // Workspaces opens the Projects sheet, the Chat pill always returns to the persistent Primary Chat
      const tctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2});
      const pt = await tctx.newPage(); const et = []; pt.on("pageerror", e => et.push(String(e)));
      await pt.goto(base + "/?demo=1"); await pt.waitForSelector("#home:not([hidden])", {timeout: 8000}); await sleep(800);
      check(await pt.evaluate(() => document.querySelectorAll(".tabbar, .tb-float").length === 0), "the drawer screen: zero tab bar elements");
      await pt.click("#home .drawer-btn"); await sleep(500);
      { const f = path.join(OUT, "28-drawer.png"); await pt.screenshot({path: f}); console.log("shot " + f); }
      const dr = await pt.evaluate(() => ({open: document.documentElement.classList.contains("drawer-open"),
        rows: [...document.querySelectorAll("#drawer .drawer-row")].map(b => b.dataset.page),
        recent: [...document.querySelectorAll("#drawer .drawer-sec-t")].map(e => e.textContent),
        chat: !!document.querySelector("#drawer .drawer-chat"),
        active: (document.querySelector("#drawer .drawer-row.on") || {}).dataset}));
      // the owner's Dec 2 page review: Artifacts joined Workspaces, and Spending & travel ("money") got a row
      check(dr.open && dr.rows.join() === "home,workspaces,money,today,workers,apps" && dr.recent.includes("Recent Workspaces") && dr.chat && dr.active.page === "home",
        "the drawer opens with all six pages, Recent Workspaces, the Chat pill, Home active: " + JSON.stringify(dr));
      await pt.click('#drawer .drawer-row[data-page="workspaces"]'); await sleep(1000);
      check(await pt.evaluate(() => !document.getElementById("projects").hidden && document.querySelector('#projects [role="tab"][aria-selected="true"]').textContent === "Workspaces"),
        "Workspaces in the drawer opens the Projects sheet on the Workspaces segment");
      await pt.click("#projects .drawer-btn"); await sleep(500);
      check(await pt.evaluate(() => !!document.querySelector('#drawer .drawer-row[data-page="workspaces"].on')),
        "the drawer marks Workspaces active while the Projects sheet is open");
      await pt.click("#drawer .drawer-chat"); await sleep(1000);
      check(await pt.evaluate(() => !document.getElementById("chat").hidden && document.querySelector("#chat-name span").textContent === "Theta"),
        "the drawer's Chat pill always returns to the persistent Primary Chat");
      await pt.evaluate(() => window.Theta.suggest("What do you mean what needs me, can you list them all out for me please")); await sleep(300);
      const sg = await pt.evaluate(() => { const t = document.getElementById("c-text"); return {h: Math.round(t.getBoundingClientRect().height), ph: t.placeholder, label: document.getElementById("c-send").getAttribute("aria-label")}; });
      check(sg.h < 50 && /…$/.test(sg.ph) && /list them all out for me please$/.test(sg.label), "a long suggestion stays one line, cut with …, and sends in full: " + JSON.stringify(sg));
      check(et.length === 0, "drawer: no page errors" + (et.length ? ": " + et.join(" | ") : ""));
      await tctx.close();
    }
    { // swipes: right from the left edge opens the drawer, left on the drawer/scrim closes it;
      // a swipe left on the chat's thread still shows the messages' times
      const sctx = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
      const ps = await sctx.newPage(), cdp = await sctx.newCDPSession(ps);
      const swipe = async (x1, y1, x2, y2) => {
        await cdp.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x: x1, y: y1}]});
        for (let i = 1; i <= 6; i++) { await cdp.send("Input.dispatchTouchEvent", {type: "touchMove", touchPoints: [{x: x1 + (x2 - x1) * i / 6, y: y1 + (y2 - y1) * i / 6}]}); await sleep(16); }
        await cdp.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []}); await sleep(600);
      };
      const drawerOpen = () => ps.evaluate(() => document.documentElement.classList.contains("drawer-open"));
      await ps.goto(base + "/?demo=1"); await ps.waitForSelector("#home:not([hidden])", {timeout: 8000}); await sleep(1000);
      check(!(await drawerOpen()), "the drawer starts closed");
      await swipe(8, 400, 220, 400);
      check(await drawerOpen(), "swiping right from the left edge opens the drawer");
      await swipe(220, 400, 8, 400);
      check(!(await drawerOpen()), "swiping left on the drawer closes it");
      await swipe(200, 400, 330, 400);
      check(!(await drawerOpen()), "a swipe starting mid-screen does not open the drawer");
      await ps.click("#home-dots", {position: {x: 6, y: 6}}); await ps.waitForSelector("#chat:not([hidden])"); await sleep(500);
      await cdp.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x: 300, y: 400}]});
      for (let i = 1; i <= 4; i++) { await cdp.send("Input.dispatchTouchEvent", {type: "touchMove", touchPoints: [{x: 300 - 40 * i, y: 400}]}); await sleep(16); }
      const peek = await ps.evaluate(() => document.getElementById("thread").classList.contains("peek"));
      await cdp.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []}); await sleep(600);
      check(peek, "swiping the thread left peeks the messages' times");
      await sctx.close();
    }
    { // agents: make one from a ready-made start on Home, chat with it, and Theta's chat stays its own
      const actx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2});
      const pa = await actx.newPage(); const ea = []; pa.on("pageerror", e => ea.push(String(e)));
      await pa.goto(base + "/?demo=1");
      await pa.click("#home .drawer-btn"); await sleep(500);
      await pa.waitForSelector("#drawer .drawer-agents .ag-new", {timeout: 15000}).catch(async e => {
        console.log("DEBUG", JSON.stringify(await pa.evaluate(() => ({home: !!document.querySelector("#home:not([hidden])"), drawer: document.documentElement.classList.contains("drawer-open"),
          agents: !!document.querySelector(".drawer-agents"),
          view: [...document.querySelectorAll(".view")].map(v => v.id + ":" + v.hidden), url: location.href, theta: !!window.Theta,
          splash: !!document.getElementById("splash")}))), ea);
        throw e; });
      await pa.click("#drawer .drawer-agents .ag-new"); await pa.waitForSelector("#agent-edit:not([hidden]) .ag-starts button", {timeout: 4000});
      await pa.click("#agent-edit .ag-starts button:first-child"); await sleep(200);
      check(await pa.inputValue("#agent-edit #ag-name") === "Job hunter", "a ready-made start fills in the agent's form");
      { // one sheet, in order: a live preview with name and job, then Look (shape, color, dots), Instructions (and apps), Personality
        const sh = await pa.evaluate(() => ({h: [...document.querySelectorAll("#agent-edit .ag-h")].map(x => x.textContent), pv: !!document.querySelector("#agent-edit .ag-pv"),
          job: !!document.querySelector("#agent-edit #ag-job"), forms: document.querySelectorAll("#agent-edit .lk-groups .lk-row").length,
          apps: document.querySelectorAll("#agent-edit .ag-apps button").length, seg: document.querySelectorAll("#agent-edit .ag-seg").length}));
        check(sh.pv && sh.job && sh.h.join(",") === "Start from,Look,Instructions,Personality" && sh.forms === 3 && sh.apps > 1 && sh.seg === 4,
          "making an agent is one sheet: preview, name and job, Look, Instructions with apps, Personality: " + JSON.stringify(sh));
        await pa.click("#agent-edit .lk-groups .lk-row >> nth=2 >> .lk-tile >> nth=4");  // Forms: Flock
        await pa.click('#agent-edit .ag-seg[aria-label="Warmth"] button[data-v="more"]'); await sleep(200);
      }
      { const f = path.join(OUT, "14-agent-new.png"); await pa.screenshot({path: f}); console.log("shot " + f); }
      await pa.click("#agent-edit .ag-save");
      await pa.waitForSelector("#chat:not([hidden])", {timeout: 5000});
      await sleep(600);
      const head = await pa.evaluate(() => ({name: document.querySelector("#chat-name span").textContent, ph: document.getElementById("c-text").placeholder,
        msgs: document.querySelectorAll("#thread .msg").length}));
      check(head.name === "Job hunter" && head.ph === "Ask Job hunter", "the new agent's chat opens under its own name: " + JSON.stringify(head));
      { const ag = await pa.evaluate(() => { const a = window.ThetaApp.state.agents.find(x => x.name === "Job hunter"); return a && {look: a.look, warmth: a.personality && a.personality.warmth}; });
        check(ag && ag.look.style === "flock" && ag.warmth === "more", "it keeps its own look and personality: " + JSON.stringify(ag)); }
      check(await pa.evaluate(() => { const i = document.querySelector('#menu [data-act="agent-edit"]'); return !i.hidden && i.textContent.trim() === "Edit Job hunter"; }),
        "the chat's ... menu edits the open agent, by name");
      await pa.fill("#c-text", "Any new roles near me?"); await pa.click("#c-send");
      await pa.waitForFunction(() => !window.ThetaApp.state.streaming && document.querySelectorAll("#thread .msg.a").length > 0, null, {timeout: 15000}).catch(() => {});
      await sleep(400);
      { const f = path.join(OUT, "15-agent-chat.png"); await pa.screenshot({path: f}); console.log("shot " + f); }
      { // names the app knows: "@" suggests them, Enter takes one (an agent as its address), and it's highlighted
        await pa.click("#c-text"); await pa.keyboard.type("ask @job"); await sleep(300);
        const opts = await pa.$$eval(".mn-pop:not([hidden]) .mn-t b", e => e.map(x => x.textContent));
        await pa.keyboard.press("Enter"); await sleep(200);
        const v = await pa.inputValue("#c-text"), marks = await pa.$$eval(".hl-mirror mark", e => e.map(x => x.textContent));
        // the bottom stack (message box, then the tab bar under it) stays docked at the bottom of the screen
        const pos = await pa.evaluate(() => ({box: Math.round(document.querySelector("#chat .composer-wrap").getBoundingClientRect().bottom), vh: innerHeight}));
        check(opts.includes("Job hunter") && /^ask job-hunter[\w-]*@home $/.test(v) && marks.some(m => /@home$/.test(m)),
              "'@' suggests the app's names; Enter puts in the agent's address, highlighted: " + JSON.stringify({opts, v, marks}));
        check(pos.vh - pos.box < 40, "the message box stays at the bottom of the screen: " + JSON.stringify(pos));
        await pa.fill("#c-text", "");
      }
      await backFromChat(pa);
      // the workers moved off Home to the top-level Workers screen: three sections, and
      // ACTIVE lists the running worker at its own address
      await pa.click("#home .drawer-btn"); await sleep(400);
      await pa.click('#drawer .drawer-row[data-page="workers"]'); await sleep(700);
      const wkr = await pa.evaluate(() => ({pill: (document.querySelector("#workers .wk-pill") || {}).textContent,
        secs: [...document.querySelectorAll("#workers .wk-sec")].map(e => e.textContent),
        active: [...document.querySelectorAll("#workers .wk-card small")].map(e => e.textContent)}));
      check(wkr.pill === "1 running" && wkr.secs.join("|") === "Waiting for your OK|Active|Done"
        && wkr.active.some(t => /^w\d+\.[a-z0-9-]+@home · /.test(t)) && wkr.active.some(t => /Reading reviews/.test(t)),
        "Workers has its three sections and lists the running worker at its address with its live step: " + JSON.stringify(wkr));
      // DONE rows are slim now: title + a relative time from when it finished, no address
      const doneRows = await pa.evaluate(() => [...document.querySelectorAll("#workers .wk-histrow")].map(e => e.textContent));
      check(doneRows.some(t => /Sony WH-1000XM6 · \d+[mh] ago/.test(t)) && !doneRows.some(t => /theta@home/.test(t)),
        "DONE rows show title + a relative time, no address: " + JSON.stringify(doneRows));
      // workers-overflow regression (PR #11 follow-up)
      // the Workers screen used to overflow sideways at 390px (its .wk grid's implicit auto column sized
      // to the DONE rows' nowrap history line), and no shot() ran while it was open, so the suite's
      // overflow check never saw it: take its screenshot here (which runs that check) and assert the
      // section, card, Stop pill and history row right edges all fit the sheet.
      await shot("15b-workers");
      { const w = await pa.evaluate(() => { const r = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().right) : null; };
          return {sec: r("#workers .wk-sec"), card: r("#workers .wk-card"), stop: r("#workers .wk-stop"), hist: r("#workers .wk-hist"),
            bodyScroll: document.querySelector("#workers .sheet-body").scrollWidth}; });
        check(w.sec <= 390 && w.card <= 390 && w.stop <= 390 && w.hist <= 390 && w.bodyScroll <= 390,
          "Workers fits at 390px: no section, card, Stop pill or history row runs past the right edge: " + JSON.stringify(w)); }
      await pa.evaluate(() => window.Theta.close()); await sleep(400);
      await pa.click("#home .drawer-btn"); await sleep(500);
      { const f = path.join(OUT, "16-drawer-agents.png"); await pa.screenshot({path: f}); console.log("shot " + f); }
      await pa.mouse.click(360, 400); await sleep(400); // the scrim closes the drawer
      await pa.click("#home-dots", {position: {x: 6, y: 6}}); await pa.waitForSelector("#chat:not([hidden])"); await sleep(600);
      const back = await pa.evaluate(() => ({name: document.querySelector("#chat-name span").textContent,
        leaked: [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.includes("Any new roles"))}));
      check(back.name !== "Job hunter" && !back.leaked, "Home's globe opens Theta's own chat, without the agent's messages: " + JSON.stringify(back));
      await backFromChat(pa);
      await pa.click("#home .drawer-btn"); await sleep(400);
      await pa.click('#drawer .drawer-agents .ag-chip >> text=Job hunter'); await sleep(700);
      const again = await pa.evaluate(() => [...document.querySelectorAll("#thread .msg.u")].some(e => e.textContent.includes("Any new roles")));
      check(again, "and the agent's chat still has its own messages");
      check(ea.length === 0, "agents: no page errors" + (ea.length ? ": " + ea.join(" | ") : ""));
      { // Apps live in the drawer now (the Home apps row is gone with the feed): grouped
        // INTEGRATIONS / SYSTEM CONNECTIVITY, and Shop still opens from there
        await pa.evaluate(() => Theta.close && Theta.close()); await sleep(300);
        await backFromChat(pa);
        await pa.waitForSelector("#home:not([hidden])");
        await pa.click("#home .drawer-btn"); await sleep(400);
        await pa.click('#drawer .drawer-row[data-page="apps"]'); await sleep(700);
        const apps = await pa.evaluate(() => ({secs: [...document.querySelectorAll("#apps .ax-sec")].map(e => e.textContent),
          rows: [...document.querySelectorAll("#apps .ax-row b")].map(e => e.textContent),
          icons: document.querySelectorAll("#apps .ax-row .app-ico svg").length,
          letters: [...document.querySelectorAll("#apps .ax-row .ax-ic")].filter(e => !e.classList.contains("app-ico")).length,
          subs: [...document.querySelectorAll("#apps .ax-row .ax-txt span")].map(e => ({t: e.textContent, trunc: e.scrollWidth > e.clientWidth + 1}))}));
        check(apps.secs.join("|") === "Connected|Integrations|System connectivity" && apps.rows.length >= 4,
          "Apps pins Connected at the top, then INTEGRATIONS and SYSTEM CONNECTIVITY: " + JSON.stringify(apps));
        check(apps.icons === apps.rows.length && apps.letters === 0,
          "every app row shows a monochrome SVG icon, no letter box: " + JSON.stringify({icons: apps.icons, rows: apps.rows.length, letters: apps.letters}));
        check(apps.subs.every(s => !s.trunc),
          "no app subtitle is cut off mid-word: " + JSON.stringify(apps.subs.filter(s => s.trunc)));
        await pa.evaluate(() => window.Theta.open("shop")); await pa.waitForSelector("#shop:not([hidden]) .sp-card", {timeout: 4000}).catch(() => {});
        const sh = await pa.evaluate(() => ({cards: [...document.querySelectorAll("#shop .sp-card > b")].map(b => b.textContent), stores: document.querySelectorAll("#shop .sp-stores button").length,
          had: document.querySelectorAll("#shop .sp-it.have").length, links: [...document.querySelectorAll("#shop .sp-it a")].every(a => a.href.startsWith("https://"))}));
        check(sh.cards.join() === "Picked for you,Chicken tikka masala,Veggie tacos" && sh.stores === 4 && sh.had === 1 && sh.links,
          "Shop: what agents picked, then each meal's ingredients, a store to order from, links to find each: " + JSON.stringify(sh));
        { const f = path.join(OUT, "27-shop.png"); await pa.screenshot({path: f}); console.log("shot " + f); }
        await pa.click("#shop .sp-order"); await sleep(900);
        const sent = await pa.evaluate(() => [...document.querySelectorAll("#thread .msg.u")].map(m => m.textContent).pop() || "");
        check(/Order these from Instacart/.test(sent) && /Chicken thighs/.test(sent) && !/Garam masala/.test(sent) && /wait for my OK/.test(sent),
          "Order sends Theta one message: what you don't have, and checkout waits for your OK: " + sent.slice(0, 80));
        await pa.evaluate(() => Theta.open("habits")); await pa.waitForSelector("#habits:not([hidden]) .sp-big", {timeout: 4000}).catch(() => {});
        const hb = await pa.evaluate(() => ({big: (document.querySelector("#habits .sp-big") || {}).textContent, cards: [...document.querySelectorAll("#habits .sp-card > b")].map(b => b.textContent)}));
        check(hb.big === "$1,284" && ["Where it went (30 days)", "Looks like subscriptions", "Trips", "Visits this month"].every(c => hb.cards.includes(c)),
          "Spending & travel: this month by category, where it went, subscriptions, trips and visits: " + JSON.stringify(hb));
        { const f = path.join(OUT, "28-habits.png"); await pa.screenshot({path: f}); console.log("shot " + f); }
        // Shop now opens inside Spending & travel, so more than one sheet entry can be open here: close them all
        for (let i = 0; i < 5 && await pa.evaluate(() => !!(history.state && history.state.sheet)); i++) { await pa.evaluate(() => Theta.close()); await sleep(350); }
      }
      { // agents act out what they're doing (web/features/props.js): the chat's typing globe, and a running worker on Home
        const r = await pa.evaluate(() => new Promise(res => {
          const row = document.createElement("div"); row.className = "pending-row"; const pend = document.createElement("div"); pend.className = "pending-orb";
          pend.style.cssText = "width:40px;height:40px"; row.append(pend); document.getElementById("thread").append(row);
          Theta.emit("activity", {kind: "search", text: "Searching the web for desks", state: "start"});
          setTimeout(() => { const cv = pend.querySelector(".prop-cv"), d = cv ? cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data : [];
            let lit = 0; for (let i = 3; i < d.length; i += 4) lit += d[i];
            Theta.emit("activity", {text: "Thinking"});
            const off = !pend.classList.contains("acting"); row.remove();
            res({acting: !!cv, lit: Math.round(lit / Math.max(1, d.length / 4)), off, kinds: ThetaProps.KINDS.length,
                 file: ThetaProps.kindOf({kind: "write", text: "Filing it under desks"}), wait: ThetaProps.kindOf({text: "Waiting for your OK"})}); }, 400);
        }));
        // the props are archived (owner, Dec 2: the matrix is every avatar and shows the work itself): nothing acts out
        // on the typing globe, and steps are still classified for whoever needs them
        check(ThetaPropsArchived(r) && r.kinds === 10 && r.file === "file" && r.wait === "wait",
          "the props are archived: the typing globe doesn't act out, steps are still classified: " + JSON.stringify(r));
        await backFromChat(pa);
        // the Home workers block (and its acting-out props canvas) is gone with the feed: the live
        // step now shows on the Workers screen, asserted above — nothing to check for on Home
        const hm = await pa.evaluate(() => new Promise(res => {
          const ag = Theta.agents.list().find(x => x.id !== "theta");
          Theta.emit("workers", {jobs: [{agent: "theta", state: "running", doing: {kind: "send", text: "Sending the email"}}].concat(ag ? [{agent: ag.id, state: "running", doing: {kind: "search", text: "Searching"}}] : [])});
          // the Home centerpiece is now the flat dot-matrix grid, not the globe: the acting-globe
          // overlay (.home-prop) is hidden on Home by design (home.js), so read the grid canvas
          // (#home-dots) for the "it paints" signal instead; activity itself lives on Workers.
          setTimeout(() => { const cv = document.querySelector("#home-dots"), d = cv && cv.width ? cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data : [];
            let lit = 0; for (let i = 3; i < d.length; i += 4) lit += d[i];
            const out = {globe: document.querySelector("#home .home-orb-wrap").classList.contains("acting"), lit: Math.round(lit / Math.max(1, d.length / 4)),
                         chip: ag ? !!document.querySelector(`#home .ag-chip[data-agent="${ag.id}"].acting .chip-prop`) : null};
            Theta.emit("workers", {jobs: []});
            out.idle = !document.querySelector("#home .home-orb-wrap").classList.contains("acting"); res(out); }, 500);
        }));
        // the acting props are archived (Dec 2): Home's dot grid paints, and nothing acts out over it
        check(!hm.globe && hm.lit > 1 && hm.idle, "Home: the dot grid paints, and the archived props don't act out: " + JSON.stringify(hm));
      }
      await actx.close();
    }
    { // HDR (web/hdr.js): on a P3 screen the colors are in P3; the glow layer's light goes past SDR white, more as it
      // talks, and fades to nothing (read from a GPU texture: headless Chromium can't read a WebGPU canvas back)
      const hb = await chromium.launch({args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=swiftshader", "--use-vulkan=swiftshader", "--disable-vulkan-surface"]});
      const hctx = await hb.newContext({viewport: {width: 390, height: 844}}), ph = await hctx.newPage();
      const cdp = await hctx.newCDPSession(ph);
      await cdp.send("Emulation.setEmulatedMedia", {features: [{name: "color-gamut", value: "p3"}]});
      await ph.goto(base + "/?demo=1"); await ph.waitForSelector("#home:not([hidden])", {timeout: 8000});
      const c = await ph.evaluate(() => ({p3: document.documentElement.classList.contains("p3"), accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
        sw: !!document.getElementById("set-hdr")}));
      check(c.p3 && /^color\(display-p3 /.test(c.accent) && c.sw, "on a P3 screen the theme's colors are in Display P3, and Settings has an HDR switch: " + JSON.stringify(c));
      const peak = await ph.evaluate(async () => {
        if (!navigator.gpu) return null;
        const ad = await navigator.gpu.requestAdapter(); if (!ad) return null;
        const dev = await ad.requestDevice(), N = 64, lin = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        const mod = dev.createShaderModule({code: ThetaHDR._shader});
        const pipe = dev.createRenderPipeline({layout: "auto", vertex: {module: mod, entryPoint: "vs"}, fragment: {module: mod, entryPoint: "fs", targets: [{format: "rgba16float"}]}});
        const f16 = x => { const e = (x >> 10) & 31, m = x & 1023; return e === 0 ? m / 1024 * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15); };
        const one = async level => {
          const tex = dev.createTexture({size: [N, N], format: "rgba16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
          const buf = dev.createBuffer({size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
          const c1 = ThetaHDR.hslRgb(195, 90, 72).map(lin), c2 = ThetaHDR.hslRgb(215, 95, 58).map(lin);
          dev.queue.writeBuffer(buf, 0, new Float32Array([N, N, 32, 32, 16, level, 1, 0, c1[0], c1[1], c1[2], 1, c2[0], c2[1], c2[2], 1]));
          const bind = dev.createBindGroup({layout: pipe.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: buf}}]});
          const out = dev.createBuffer({size: N * N * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), enc = dev.createCommandEncoder();
          const pass = enc.beginRenderPass({colorAttachments: [{view: tex.createView(), loadOp: "clear", clearValue: {r: 0, g: 0, b: 0, a: 0}, storeOp: "store"}]});
          pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.draw(3); pass.end();
          enc.copyTextureToBuffer({texture: tex}, {buffer: out, bytesPerRow: N * 8}, [N, N]); dev.queue.submit([enc.finish()]);
          await out.mapAsync(GPUMapMode.READ); const h = new Uint16Array(out.getMappedRange());
          const px = (x, y) => Math.max(...Array.from(h.slice((y * N + x) * 4, (y * N + x) * 4 + 3)).map(f16));
          return {center: px(32, 32), corner: px(1, 1)};
        };
        return {idle: await one(0), speaking: await one(1)};
      }).catch(e => ({err: String(e)}));
      if (peak && !peak.err) {
        check(peak.idle.center > 1.05 && peak.idle.center < 1.7 && peak.speaking.center > peak.idle.center && peak.speaking.center < 2.8 && peak.idle.corner === 0,
              "the HDR glow is brighter than SDR white (more while speaking, capped under about 2.5x) and fades to nothing: " + JSON.stringify(peak));
      } else console.log("skip HDR glow check (no WebGPU here): " + JSON.stringify(peak));
      await hb.close();
    }
    { // Workspaces (web/features/workspace.js): the demo Job-hunt workspace — a turn working
      // (auto-expanded CoT, 3-dot indicator, live status), then finished (one quiet row),
      // the Context medium-detent sheet, and the artifact sheet
      const errs0 = errors.length;
      await page.goto(base + "/?demo=1");
      await page.waitForSelector("#home:not([hidden])", {timeout: 8000});
      await sleep(500);
      check(await page.evaluate(() => !!window.Theta.workspace && typeof window.Theta.workspace.open === "function"
        && typeof window.Theta.workspace.projectsSection === "function"), "the workspace feature registers on window.Theta");
      await page.click("#home .drawer-btn"); await sleep(400);
      await page.click('#drawer .drawer-row[data-page="workspaces"]');
      await page.waitForSelector("#projects:not([hidden])", {timeout: 4000});
      await sleep(500);
      const entry = await page.evaluate(() => ({title: (document.querySelector("#projects .pj-title") || {}).textContent,
        plus: !!document.querySelector("#projects .pj-plus"),
        tabs: [...document.querySelectorAll("#projects .pj-seg button")].map(b => b.textContent),
        secs: [...document.querySelectorAll("#projects .pj-sec")].map(e => e.textContent),
        cards: [...document.querySelectorAll("#projects .pj-card b")].map(b => b.textContent),
        meta: [...document.querySelectorAll("#projects .pj-meta")].map(b => b.textContent),
        // workspace cards (the ones with the glowing dot) must carry no summary line;
        // legacy Research rows still show their goal, clamped — that is their contract
        wsCards: [...document.querySelectorAll("#projects .pj-ws")].filter(c => c.querySelector(".pj-wsdot")).map(c => ({
          title: (c.querySelector("b") || {}).textContent, dot: !!c.querySelector(".pj-wsdot"),
          chev: (c.querySelector(".pj-chev") || {}).textContent, sum: !!c.querySelector(".pj-sum")})),
        running: [...document.querySelectorAll("#projects .pj-runrow")].map(r => r.textContent),
        hist: [...document.querySelectorAll("#projects .pj-histrow")].map(r => r.textContent)}));
      // Watching moved to the Workers page (Dec 2 page review): one section, so the segmented control hides
      check(entry.title === "Workspaces" && entry.plus && entry.tabs.join("|") === "Workspaces",
        "Workspaces header + circular + button, one section (Watching lives on Workers): " + JSON.stringify({title: entry.title, plus: entry.plus, tabs: entry.tabs}));
      check(entry.secs.join("|") === "Active Workers|Workspaces|Research|History",
        "running workers pin under Active Workers, the list under Workspaces, then Research and History: " + JSON.stringify(entry.secs));
      check(entry.cards.includes("Job hunt") && entry.meta.some(t => /2 files · 1 artifact · /.test(t) && /ago/.test(t)),
        "the Workspaces tab lists the demo workspace with counts + last-active: " + JSON.stringify(entry.meta));
      check(entry.wsCards.length >= 1 && entry.wsCards.every(c => c.dot && c.chev === "›" && !c.sum),
        "workspace cards show only the glowing dot, title, chevron and metadata — no instructions line on the card: " + JSON.stringify(entry.wsCards));
      check(entry.running.length === 1 && /Bose QC Ultra/.test(entry.running[0]) && /running/.test(entry.running[0]),
        "running workers pin to the top with a live strip: " + JSON.stringify(entry.running));
      check(entry.hist.some(t => /Sony WH-1000XM6/.test(t)),
        "done workers collapse to slim history rows: " + JSON.stringify(entry.hist));
      // living dots: the workspace card's dot breathes (shared dot-breathe keyframe)
      const lvAnim = await page.evaluate(() => { const d = document.querySelector("#projects .pj-wsdot");
        return d ? getComputedStyle(d).animationName : null; });
      check(lvAnim === "dot-breathe", "the workspace dot breathes (living-dot animation active): " + lvAnim);
      // bottom scroll padding: the last card must clear the bottom of the screen (no floating tab bar to clear anymore)
      const bleed = await page.evaluate(() => { const body = document.querySelector("#projects .sheet-body");
        body.scrollTop = body.scrollHeight;
        const last = [...document.querySelectorAll("#projects .pj-card")].pop();
        const r = last.getBoundingClientRect();
        return {cardBottom: Math.round(r.bottom), viewBottom: innerHeight}; });
      check(bleed.cardBottom <= bleed.viewBottom, "no card bleeds past the bottom of the screen: " + JSON.stringify(bleed));
      // Artifacts is a section at the end of Workspaces now (the owner's Dec 2 page review; its drawer row is gone):
      // the demo artifacts, title + version + workspace — and the HTML filter pill fully visible, not clipped
      check(await page.evaluate(() => !document.querySelector('#drawer .drawer-row[data-page="artifacts"]') && !!document.querySelector('#drawer .drawer-row[data-page="money"]')),
        "the drawer has Spending & travel and no Artifacts row");
      await page.waitForSelector('#projects [data-from="artifacts"] .af-card', {timeout: 4000});
      await page.evaluate(() => document.querySelector('#projects [data-from="artifacts"]').scrollIntoView({block: "start"}));
      await sleep(500);
      const arts = await page.evaluate(() => [...document.querySelectorAll("#artifacts .af-card")].map(c => c.textContent));
      check(arts.some(t => /Cover Letter/.test(t) && /v1/.test(t) && /Job hunt/.test(t)),
        "the Artifacts page lists artifacts with title, version and workspace: " + JSON.stringify(arts));
      const pill = await page.evaluate(() => {
        const pills = document.querySelector("#artifacts .af-pills");
        const max = pills.scrollWidth - pills.clientWidth;
        const fadeMatches = pills.classList.contains("fade-x-r") === (max > 2 && pills.scrollLeft < max - 2);
        const b = [...pills.querySelectorAll("button")].find(x => x.textContent === "HTML");
        if (!b) return {fadeMatches, found: false};
        b.scrollIntoView({inline: "center", block: "nearest"});
        const r = b.getBoundingClientRect();
        return {fadeMatches, found: true, left: Math.round(r.left), right: Math.round(r.right), w: innerWidth,
          trunc: b.scrollWidth > b.clientWidth + 1};
      });
      check(pill.found && pill.fadeMatches && pill.left >= 0 && pill.right <= pill.w && !pill.trunc,
        "the HTML filter pill is fully visible once scrolled to, not clipped mid-word (fade matches the scroll state): " + JSON.stringify(pill));
      await page.evaluate(() => window.Theta.close()); await sleep(400);
      { // living dots respect Reduce Motion: the same workspace dot has no animation there
        const mctx = await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: "reduce"});
        const pm = await mctx.newPage(); const em = []; pm.on("pageerror", e => em.push(String(e)));
        await pm.goto(base + "/?demo=1"); await pm.waitForSelector("#home:not([hidden])", {timeout: 8000}); await sleep(500);
        await pm.click("#home .drawer-btn"); await sleep(500);
        await pm.click('#drawer .drawer-row[data-page="workspaces"]');
        await pm.waitForSelector("#projects:not([hidden])", {timeout: 4000}); await sleep(400);
        const anim = await pm.evaluate(() => { const d = document.querySelector("#projects .pj-wsdot");
          return d ? getComputedStyle(d).animationName : null; });
        check(anim === "none", "Reduce Motion: the living dots are still (no dot-breathe): " + anim);
        check(em.length === 0, "reduced-motion workspaces: no page errors" + (em.length ? ": " + em.join(" | ") : ""));
        await mctx.close();
      }
      // the Projects entry is broken in demo, so drive the four states through the public API instead
      await page.evaluate(() => window.Theta.workspace.open("demo"));
      await page.waitForSelector("#workspace:not([hidden])", {timeout: 4000});
      await sleep(500);
      const wsHead = await page.evaluate(() => ({title: document.querySelector("#workspace .ws-title").textContent,
        sub: document.querySelector("#workspace .ws-sub").textContent,
        ctx: document.querySelector("#workspace .ws-ctxpill").textContent,
        drawerBtn: !!document.querySelector("#workspace .drawer-btn"),
        note: (document.querySelector("#workspace .ws-note") || {}).textContent || ""}));
      check(/Job hunt/.test(wsHead.title) && /Balanced/.test(wsHead.sub) && /Context \(2\)/.test(wsHead.ctx),
        "the Workspace screen: Job hunt, theta@home · Balanced, Context (2): " + JSON.stringify(wsHead));
      check(wsHead.drawerBtn, "the Workspace header carries the = drawer button next to its close button");
      // the drawer keeps Workspaces active while a workspace is open (the tab bar used to do this)
      await page.click("#workspace .drawer-btn"); await sleep(500);
      check(await page.evaluate(() => !!document.querySelector('#drawer .drawer-row[data-page="workspaces"].on')),
        "the drawer keeps Workspaces active while a workspace is open");
      await page.mouse.click(360, 400); await sleep(400); // the scrim closes the drawer
      // header: the sheet already pads for the safe area, so the head must not add it again
      // (BUG: padding-top: calc(var(--sat) + 10px) put the header 128px down at sat=59px)
      const headTop = await page.evaluate(() => {
        document.documentElement.style.setProperty("--sat", "59px");
        const t = Math.round(document.querySelector("#workspace .ws-head").getBoundingClientRect().top);
        document.documentElement.style.removeProperty("--sat");
        return t; });
      check(headTop <= 80, "the header sits near the top with a 59px safe area (not a whole safe-area lower): " + headTop + "px");
      const clip = await page.evaluate(() => { const t = document.querySelector("#workspace .ws-title"), s = document.querySelector("#workspace .ws-sub");
        return {titleClip: t.scrollWidth > t.clientWidth + 1, subClip: s.scrollWidth > s.clientWidth + 1}; });
      check(!clip.titleClip && !clip.subClip, "the header title/subtitle never clip at 390px: " + JSON.stringify(clip));
      const sendEmpty = await page.evaluate(() => { const b = document.querySelector("#workspace .ws-send");
        return getComputedStyle(b).backgroundColor; });
      check(sendEmpty === "rgba(255, 255, 255, 0.12)", "with an empty box the Send circle is dim dark glass: " + sendEmpty);
      check(/Demo mode/.test(wsHead.note), "demo mode says so instead of calling the API (BUG: the note never survives opening — openWorkspace renders it, then the sheet's on-open refresh() re-renders the feed and demoNoteShown is already true, so it is wiped and never re-added)");
      // the finished turn from the demo thread: one quiet collapsed row
      const old = await page.evaluate(() => { const c = document.querySelector("#workspace .ws-cot");
        return c ? {status: c.querySelector(".ws-status").textContent, open: c.querySelector(".ws-cot-body").style.display !== "none",
          chev: c.querySelector(".ws-chev").textContent} : null; });
      check(old && /^Thought for 6s · 3 tools used · 2 files checked$/.test(old.status) && !old.open && old.chev === "⌄",
        "a finished turn collapses to one quiet row: " + JSON.stringify(old));
      // the Send button is actually tappable (the floating tab bar used to cover the composer — it is gone now)
      const hit = await page.evaluate(() => { const s = document.querySelector("#workspace .ws-send").getBoundingClientRect();
        const el = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2);
        return el ? (el.closest("button") || el).outerHTML.slice(0, 110) : null; });
      check(/ws-send/.test(hit || ""), "the Send button is tappable: " + hit);
      // send a turn: while it works the CoT is expanded, with the 3-dot indicator and live status
      // (keyboard Enter: the Send button itself is under the floating tab bar, see the check above)
      await page.fill("#workspace .ws-composer textarea", "Draft a cover letter for the Acme role using my resume.");
      // the Send circle's background-color animates over .15s (the app's global button
      // transition), so wait for it to settle on white before reading it
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#workspace .ws-send")).backgroundColor === "rgb(255, 255, 255)", null, {timeout: 2000});
      const sendState = await page.evaluate(() => { const b = document.querySelector("#workspace .ws-send");
        const cs = getComputedStyle(b); return {bg: cs.backgroundColor, color: cs.color, attach: !!document.querySelector("#workspace .ws-attach")}; });
      check(sendState.bg === "rgb(255, 255, 255)" && sendState.color === "rgb(0, 0, 0)" && sendState.attach,
        "with text present the Send arrow is black (#000000) in a white button, and the + attach button is there: " + JSON.stringify(sendState));
      await page.press("#workspace .ws-composer textarea", "Enter");
      await page.waitForFunction(() => document.querySelector("#workspace .ws-send").getAttribute("aria-label") === "Stop", null, {timeout: 3000});
      await sleep(1500);
      const mid = await page.evaluate(() => { const rows = [...document.querySelectorAll("#workspace .ws-msg-a")], last = rows.pop();
        const c = last.querySelector(".ws-cot"), dot = c.querySelector(".ws-dots i");
        return {status: c.querySelector(".ws-status").textContent, open: c.querySelector(".ws-cot-body").style.display !== "none",
          chev: c.querySelector(".ws-chev").textContent, dots: c.querySelectorAll(".ws-dots i").length,
          dotBg: dot ? getComputedStyle(dot).backgroundColor : null,
          dotTops: [...c.querySelectorAll(".ws-dots i")].map(d => Math.round(d.getBoundingClientRect().top)),
          hair: getComputedStyle(c).borderLeftColor,
          rows: [...c.querySelectorAll(".ws-cot-body > *")].map(e => e.textContent),
          ph: document.querySelector("#workspace .ws-composer textarea").placeholder,
          loading: document.body.innerText.includes("Loading...")}; });
      check(mid.open && mid.dots === 3 && mid.dotBg === "rgb(110, 231, 255)" && mid.chev === "⌃"
        && /Checking (Resume\.pdf|Acme job post\.md)|Drafting/.test(mid.status) && mid.rows.length >= 1,
        "mid-work: the CoT auto-expands, 3 blue-cyan dots, live status, thought rows: " + JSON.stringify(mid));
      check(mid.dotTops[1] < mid.dotTops[0] && mid.dotTops[1] < mid.dotTops[2] && mid.hair === "rgba(255, 255, 255, 0.12)",
        "mid-work: the middle dot sits raised above the outer two (arch) and the expanded CoT has its hairline: " + JSON.stringify({tops: mid.dotTops, hair: mid.hair}));
      check(mid.ph === "Steer theta@home…" && !mid.loading, "while working the box steers, and nothing says Loading...");
      await shot("29-ws-midwork");
      await page.waitForFunction(() => document.querySelector("#workspace .ws-send").getAttribute("aria-label") === "Send", null, {timeout: 10000});
      await sleep(400);
      const fin = await page.evaluate(() => { const rows = [...document.querySelectorAll("#workspace .ws-msg-a")], last = rows.pop();
        const c = last.querySelector(".ws-cot");
        const dot = c.querySelector(".ws-dots i");
        return {status: c.querySelector(".ws-status").textContent, open: c.querySelector(".ws-cot-body").style.display !== "none",
          chev: c.querySelector(".ws-chev").textContent, art: !!last.querySelector(".ws-art"),
          dots: c.querySelectorAll(".ws-dots").length, calm: !!c.querySelector(".ws-dots.ws-calm"),
          anim: dot ? getComputedStyle(dot).animationName : null,
          hair: getComputedStyle(c).borderLeftColor,
          reply: (last.querySelector(".ws-reply") || {}).textContent || ""}; });
      check(fin && /^Thought for 2s · 3 tools used · 2 files checked$/.test(fin.status) && !fin.open && fin.chev === "⌄" && fin.art,
        "when done it collapses to one quiet row, with the saved artifact card: " + JSON.stringify(fin));
      check(fin.dots === 1 && fin.calm && fin.anim === "none" && fin.hair === "rgba(0, 0, 0, 0)",
        "collapsed CoT row: calm (frozen, dimmed) 3-dot indicator stays left of the row, no hairline: " + JSON.stringify({dots: fin.dots, calm: fin.calm, anim: fin.anim, hair: fin.hair}));
      check(/short draft/.test(fin.reply), "the finished reply lands under the collapsed row");
      await shot("29b-ws-finished");
      // no bare Branch/Rewind buttons under replies: one ··· menu button each, and the menu
      // holds Copy, Branch from here, Rewind to here (Like/Dislike deliberately absent)
      const acts = await page.evaluate(() => ({rowBtns: [...document.querySelectorAll("#workspace .ws-rowacts button")].map(b => b.textContent),
        bare: [...document.querySelectorAll("#workspace .ws-msg-a button")].some(b => b.textContent === "Branch from here" || b.textContent === "Rewind to here")}));
      check(acts.rowBtns.length > 0 && acts.rowBtns.every(t => t === "···") && !acts.bare,
        "no bare Branch/Rewind buttons under replies — one ··· menu button each: " + JSON.stringify(acts));
      await page.click("#workspace .ws-msg-a:last-child .ws-menu-btn");
      await sleep(300);
      const menuItems = await page.evaluate(() => [...document.querySelectorAll(".ws-pop button")].map(b => b.textContent));
      check(["Copy", "Branch from here", "Rewind to here", "Save as Artifact"].every(t => menuItems.includes(t)),
        "the action menu contains Copy, Branch from here, Rewind to here, Save as Artifact: " + menuItems.join(", "));
      const popRect = await page.evaluate(() => { const p = document.querySelector(".ws-pop"); if (!p) return null;
        const r = p.getBoundingClientRect(); return {left: Math.round(r.left), right: Math.round(r.right), w: innerWidth}; });
      check(popRect && popRect.left >= 0 && popRect.right <= popRect.w,
        "the action menu sits 100% inside the viewport (left-anchored + clamped): " + JSON.stringify(popRect));
      await page.click(".ws-pop button >> text=Copy");
      await sleep(200);
      check(await page.evaluate(() => !document.querySelector(".ws-pop")), "the menu closes after Copy");
      // hero: a fresh thread shows "Start the thread"; sending the first message collapses it
      await page.click("#workspace .ws-more");
      await sleep(300);
      await page.click(".ws-pop button >> text=New thread");
      await sleep(400);
      check(await page.evaluate(() => { const h = document.querySelector("#workspace .ws-hero");
        return !!h && h.textContent.includes("Start the thread"); }), "a new thread shows the Start the thread hero");
      await page.fill("#workspace .ws-composer textarea", "Draft a cover letter for the Acme role using my resume.");
      await page.press("#workspace .ws-composer textarea", "Enter");
      await page.waitForFunction(() => document.querySelector("#workspace .ws-send").getAttribute("aria-label") === "Stop", null, {timeout: 3000});
      const heroMid = await page.evaluate(() => { const h = document.querySelector("#workspace .ws-hero");
        return h ? h.classList.contains("ws-hero-hide") : "gone"; });
      check(heroMid === true || heroMid === "gone", "sending the first message cross-fades and collapses the hero: " + heroMid);
      await page.waitForFunction(() => document.querySelector("#workspace .ws-send").getAttribute("aria-label") === "Send", null, {timeout: 10000});
      await sleep(400);
      const heroFin = await page.evaluate(() => ({hero: !!document.querySelector("#workspace .ws-hero"),
        handoff: !!document.querySelector("#workspace .cards-handoff"),
        moveBtn: (document.querySelector("#workspace .cards-handoff") || {}).textContent || ""}));
      check(!heroFin.hero, "after the first message the hero is gone");
      check(heroFin.handoff && /Move to Workspace/.test(heroFin.moveBtn),
        "the done event's handoff card renders under the reply: " + JSON.stringify(heroFin));
      // Context: a medium-detent sheet (62vh), drag handle, Files/Instructions/Memory tabs
      await page.click("#workspace .ws-ctxpill");
      await page.waitForSelector(".ws-detent", {timeout: 3000});
      await sleep(300);
      const ctx = await page.evaluate(() => { const d = document.querySelector(".ws-detent"), r = d.getBoundingClientRect();
        return {h: Math.round(r.height), vh: innerHeight, grab: !!d.querySelector(".grab"),
          head: (d.querySelector(".ws-detent-head b") || {}).textContent,
          gauge: (d.querySelector(".ws-gauge") || {}).textContent,
          tabs: [...d.querySelectorAll(".ws-seg button")].map(b => b.textContent),
          files: d.innerText}; });
      check(ctx.grab && ctx.head === "Workspace Context" && ctx.gauge === "22% used · Compact" && ctx.tabs.join("|") === "Files (2)|Instructions|Memory",
        "Context opens as a sheet: drag handle, gauge, three tabs: " + JSON.stringify({grab: ctx.grab, head: ctx.head, gauge: ctx.gauge, tabs: ctx.tabs}));
      check(ctx.h <= Math.round(ctx.vh * 0.62) + 1 && ctx.h > 200, "the Context sheet is a medium detent (62vh), not a full-screen void: " + ctx.h + " of " + ctx.vh);
      check(/Resume\.pdf/.test(ctx.files) && /Acme job post\.md/.test(ctx.files), "the Files tab lists the workspace files with summaries");
      // a real tap on a Context text box must focus it and take typing (BUG: the detent lived on
      // document.body, outside dialogs.js's modal bookkeeping, so any #app mutation yanked focus
      // back to the workspace's close button and no detent input would take text)
      const nameBox = await (await page.$(".ws-add input")).boundingBox();
      await page.touchscreen.tap(nameBox.x + nameBox.width / 2, nameBox.y + nameBox.height / 2);
      await sleep(250);
      await page.keyboard.type("z");
      await sleep(150);
      const nameTyped = await page.evaluate(() => ({active: document.activeElement === document.querySelector(".ws-add input"),
        value: document.querySelector(".ws-add input").value}));
      check(nameTyped.active && nameTyped.value === "z", "tapping the Files name box focuses it and typing lands: " + JSON.stringify(nameTyped));
      await page.evaluate(() => { document.querySelector(".ws-add input").value = ""; });
      await shot("29c-ws-context");
      await page.click('.ws-detent .ws-seg button >> text=Memory');
      await sleep(200);
      check(await page.evaluate(() => document.querySelector(".ws-detent").innerText.includes("Prefers concise cover letters")),
        "the Memory tab shows the workspace-scoped facts");
      await page.click("#workspace .ws-ctxpill"); // toggles the sheet shut
      await sleep(200);
      check(await page.$(".ws-detent") === null, "the Context sheet closes");
      // Artifact: version switcher, Copy/Export pills
      await page.click('#workspace .ws-art [aria-label="Open artifact"]');
      await page.waitForSelector("#ws-artifact:not([hidden])", {timeout: 4000});
      await sleep(300);
      const art = await page.evaluate(() => ({vers: [...document.querySelectorAll("#ws-artifact .ws-avers button")].map(b => b.textContent),
        pills: [...document.querySelectorAll("#ws-artifact .ws-aactions button")].map(b => b.textContent),
        body: document.querySelector("#ws-artifact .ws-acontent").textContent}));
      check(art.vers.join() === "v1" && ["Copy", "Export .md", "Export .txt", "Export .pdf", "Save to Workspace Context", "Run in Background"].every(p => art.pills.includes(p)),
        "the artifact sheet: version switcher and Copy/Export pills: " + JSON.stringify(art));
      check(/Dear Acme hiring team/.test(art.body), "the artifact sheet shows the saved version");
      await shot("29d-ws-artifact");
      await page.evaluate(() => window.Theta.close());
      // wait for the close (250ms closeSheetEl timer) to settle instead of a fixed 300ms snapshot:
      // the snapshot raced the timer with ~50ms of slack and read the sheet mid-close on this branch.
      // Same final state asserted (artifact hidden, workspace open); only the wait is robust now.
      await page.waitForFunction(() => document.getElementById("ws-artifact").hidden && !document.getElementById("workspace").hidden, null, {timeout: 3000}).catch(() => {});
      check(await page.isHidden("#ws-artifact") && !await page.isHidden("#workspace"), "closing the artifact sheet leaves the workspace open");
      { // Artifact rendering per kind (tests/artifact_fixtures.json, one fixture each for
        // html/table/code/markdown): the sheet renders each kind with its own view.
        // Fixtures open through the public T.workspace.openArtifact — no DEMO
        // fixture entries needed (demo mode renders the passed artifact as-is;
        // only the version switcher stays empty, since DEMO.artifacts has no
        // matching title). A sandboxed srcdoc iframe is opaque-origin, so the
        // preview check reads its srcdoc text, not its contentDocument.
        const ART_FIX = JSON.parse(fs.readFileSync(path.join(__dirname, "artifact_fixtures.json"), "utf8"));
        const openArtFixture = async f => {
          await page.evaluate(fx => window.Theta.workspace.openArtifact(fx), f);
          await page.waitForSelector("#ws-artifact:not([hidden])", {timeout: 4000});
          await sleep(300);
        };
        const closeArtFixture = async () => {
          await page.evaluate(() => window.Theta.close());
          // same settled-state wait as the first artifact close above (250ms closeSheetEl timer
          // vs a fixed 300ms snapshot raced and lost consistently on this branch)
          await page.waitForFunction(() => document.getElementById("ws-artifact").hidden && !document.getElementById("workspace").hidden, null, {timeout: 3000}).catch(() => {});
          return await page.isHidden("#ws-artifact") && !await page.isHidden("#workspace");
        };
        // HTML: a sandboxed iframe with srcdoc + a Preview/Code toggle that switches cleanly
        await openArtFixture(ART_FIX.html);
        const html = await page.evaluate(() => {
          const sheet = document.querySelector("#ws-artifact");
          const f = sheet.querySelector("iframe.art-html-preview");
          const vis = el => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none";
          return {iframe: !!f,
            sandbox: f ? (f.getAttribute("sandbox") || "").split(/\s+/).filter(Boolean) : [],
            srcdoc: f ? (f.getAttribute("srcdoc") || f.srcdoc || "") : "",
            toggle: [...sheet.querySelectorAll(".art-view-toggle [data-art-view]")].map(b => b.getAttribute("data-art-view")),
            iframeVis: vis(f)};
        });
        check(html.iframe && html.sandbox.includes("allow-scripts") && html.srcdoc.includes("<h1>Hello Acme</h1>")
          && html.toggle.join() === "preview,code" && html.iframeVis,
          "html artifact: sandboxed iframe with srcdoc + Preview/Code toggle: " + JSON.stringify({...html, srcdoc: html.srcdoc.slice(0, 60)}));
        await shot("29e-art-html");
        await page.click('#ws-artifact [data-art-view="code"]');
        await sleep(200);
        const codeView = await page.evaluate(() => {
          const sheet = document.querySelector("#ws-artifact");
          const vis = el => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none";
          const pre = sheet.querySelector("pre.art-html-code");
          const f = sheet.querySelector("iframe.art-html-preview");
          return {codeShown: vis(pre), codeText: pre ? pre.textContent : "", iframeShown: vis(f)};
        });
        check(codeView.codeShown && codeView.codeText.includes("<h1>Hello Acme</h1>") && !codeView.iframeShown,
          "html artifact: Code shows the raw source and hides the preview: " + JSON.stringify(codeView).slice(0, 200));
        await page.click('#ws-artifact [data-art-view="preview"]');
        await sleep(200);
        const backView = await page.evaluate(() => {
          const sheet = document.querySelector("#ws-artifact");
          const vis = el => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none";
          return {iframeShown: vis(sheet.querySelector("iframe.art-html-preview")), codeShown: vis(sheet.querySelector("pre.art-html-code"))};
        });
        check(backView.iframeShown && !backView.codeShown, "html artifact: Preview restores the iframe: " + JSON.stringify(backView));
        check(await closeArtFixture(), "html artifact: closing the sheet leaves the workspace open");
        // Table: a real <table> with thead/tbody, Copy CSV, zero raw pipe characters
        await openArtFixture(ART_FIX.table);
        const tbl = await page.evaluate(() => {
          const sheet = document.querySelector("#ws-artifact");
          const t = sheet.querySelector("div.art-table > table");
          return {table: !!t,
            th: t ? [...t.querySelectorAll("thead th")].map(x => x.textContent) : [],
            rows: t ? t.querySelectorAll("tbody tr").length : 0,
            cells: t ? [...t.querySelectorAll("tbody td")].map(x => x.textContent) : [],
            copyCsv: !!sheet.querySelector("button.art-copy-csv"),
            pipes: (sheet.textContent.match(/\|/g) || []).length,
            sep: sheet.textContent.includes("|---|---|")};
        });
        check(tbl.table && tbl.th.join() === "Role,Pay,Remote" && tbl.rows === 2 && tbl.cells.includes("$140–170k")
          && tbl.copyCsv && tbl.pipes === 0 && !tbl.sep,
          "table artifact: a real table with thead/tbody, Copy CSV, zero raw pipes: " + JSON.stringify(tbl));
        await shot("29f-art-table");
        check(await closeArtFixture(), "table artifact: closing the sheet leaves the workspace open");
        // Code: pre > code with a line number per source line, a language badge, Copy
        await openArtFixture(ART_FIX.code);
        const code = await page.evaluate(fx => {
          const sheet = document.querySelector("#ws-artifact");
          const pre = sheet.querySelector("pre.art-code");
          const codeEl = pre && pre.querySelector("code");
          const ln = pre ? pre.querySelectorAll(".art-ln").length : 0;
          const ol = pre ? pre.querySelectorAll("ol li").length : 0;
          return {pre: !!pre, code: !!codeEl, lines: Math.max(ln, ol),
            // the fixture is fence-wrapped (```python … ```): the renderer strips
            // the fences for display and reads the language from the fence
            expected: fx.content.split("\n").filter(l => !/^\s*```/.test(l)).length,
            lang: (sheet.querySelector(".art-lang") || {}).textContent || "",
            copy: !!sheet.querySelector("button.art-copy"),
            text: codeEl ? codeEl.textContent.includes("def fizzbuzz") : false};
        }, ART_FIX.code);
        check(code.pre && code.code && code.lines === code.expected && code.lang.trim() === "python" && code.copy && code.text,
          "code artifact: pre > code with a line number per line, language badge, Copy: " + JSON.stringify(code));
        await shot("29g-art-code");
        check(await closeArtFixture(), "code artifact: closing the sheet leaves the workspace open");
        // Markdown: headings, list, embedded pipe-table, fenced code with Copy — and
        // no raw pipe syntax, no horizontal page overflow at 390px
        await openArtFixture(ART_FIX.markdown);
        const md = await page.evaluate(() => {
          const sheet = document.querySelector("#ws-artifact");
          const copyBtn = sheet.querySelector("button.art-copy, button.md-copy");
          // the sheet renders markdown with T.md(..., {realHeadings: true}), so #
          // and ## keep their true h1/h2 levels (chat flattens them to h3/h4/h5);
          // T.md tables are bare <tr>s under table (no thead/tbody), <th> for the header
          return {h1: [...sheet.querySelectorAll("h1")].map(x => x.textContent),
            h2: [...sheet.querySelectorAll("h2")].map(x => x.textContent),
            li: sheet.querySelectorAll("ul li").length,
            table: !!sheet.querySelector(".md-table table"),
            th: [...sheet.querySelectorAll(".md-table th")].map(x => x.textContent),
            tableRows: sheet.querySelectorAll(".md-table table tr").length,
            sep: sheet.textContent.includes("|---|---|"),
            pipes: (sheet.textContent.match(/\|/g) || []).length,
            pre: !!sheet.querySelector("pre > code"),
            copy: !!copyBtn, copyClass: copyBtn ? copyBtn.className : "",
            scrollW: document.documentElement.scrollWidth, innerW: innerWidth};
        });
        check(md.h1.includes("Lisbon trip") && md.h2.includes("Getting there") && md.li >= 2
          && md.table && md.th.join() === "Day,Plan" && md.tableRows === 3 && !md.sep && md.pipes === 0 && md.pre && md.copy,
          "markdown artifact: headings, list, embedded table, fenced code with Copy (" + md.copyClass + "): " + JSON.stringify(md));
        check(md.scrollW <= 390, "markdown artifact: no horizontal page overflow at 390px: scrollWidth " + md.scrollW + " of " + md.innerW);
        await shot("29h-art-markdown");
        check(await closeArtFixture(), "markdown artifact: closing the sheet leaves the workspace open");
      }
      // the title opens the Workspaces page, the one list of workspaces (the switcher sheet was a second copy of it;
      // the owner's Dec 2 page review). Tapping the workspace there opens it again.
      await page.click("#workspace .ws-title");
      await page.waitForSelector("#projects:not([hidden]) .pj-ws", {timeout: 4000});
      check(await page.$(".ws-detent") === null && await page.isVisible("#projects .pj-ws"), "a workspace's title opens the Workspaces page");
      await page.click("#projects .pj-ws");
      // the row tap re-opens the workspace (load + render + T.open): let it settle
      // before closing, or the X click races the open transition and gets dropped
      await page.waitForSelector("#workspace:not([hidden])", {timeout: 4000});
      await sleep(600);
      await page.click("#workspace .ws-more"); await sleep(300);
      await page.click('.ws-pop button >> text=Close workspace'); await sleep(400);
      check(await page.isHidden("#workspace"), "Close workspace in the ••• menu closes the workspace");
      check(errors.length === errs0, "workspace: no console errors" + (errors.length > errs0 ? ": " + errors.slice(errs0).join(" | ") : ""));
    }
  } catch (e) {
    problems.push(String(e && e.stack || e));
    console.error(e);
  } finally {
    if (browser) await browser.close();
    srv.kill();
  }
  console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall good");
  process.exit(problems.length ? 1 : 0);
})();

/* shop: two "apps" on Home (a row of buttons under the greeting) and the sheets they open.
 * - Shop (server/shop.py): what the agents picked for you (why, price, link, who picked it) and every planned meal's
 *   ingredients, grouped by meal. Check off what you already have; Order sends one message to Theta, which fills
 *   the cart at the store you pick in its browser and waits for your yes at checkout. Each item also links to a
 *   search for it at that store.
 * - Spending & travel (server/habits.py): this month and last by category, where the money went, what looks like a
 *   subscription; trips away from home, days away, and visits to your places.
 * DOM nodes only, never innerHTML. Styles prefixed sp-. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el, svg} = T;
  const css = document.createElement("style");
  css.textContent = `
.sp-launch { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; margin: 10px -16px 4px; padding: 0 16px; }
.sp-launch::-webkit-scrollbar { display: none; }
.sp-app { flex: none; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px 0 10px; border-radius: var(--r-pill); background: var(--card); font-size: var(--fs-sm); }
.sp-app svg { width: 20px; height: 20px; }
.sp-app em { font-style: normal; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--accent); color: #000; font-size: var(--fs-2xs); font-weight: 700; display: grid; place-items: center; }
.sp { display: flex; flex-direction: column; gap: 10px; padding: 4px 0 24px; max-width: 640px; margin: 0 auto; }
.sp h3 { margin: 12px 4px 0; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.sp-card { background: var(--card); border-radius: 18px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.sp-card > b { font-size: var(--fs-body); }
.sp-it { display: flex; align-items: center; gap: 10px; min-height: 40px; }
.sp-it input { width: 22px; height: 22px; flex: none; accent-color: var(--accent); }
.sp-it .sp-t { flex: 1; min-width: 0; display: grid; }
.sp-it .sp-t span { overflow-wrap: anywhere; }
.sp-it .sp-t small { color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.sp-it.have .sp-t span { text-decoration: line-through; color: var(--muted); }
.sp-it a { flex: none; color: var(--im-blue, #0a84ff); font-size: var(--fs-sm); text-decoration: none; padding: 6px 2px; }
.sp-stores { display: flex; gap: 6px; flex-wrap: wrap; }
.sp-stores button { min-height: 36px; padding: 0 14px; border-radius: 999px; background: var(--fill); font-size: var(--fs-sm); color: var(--text-2); }
.sp-stores button[aria-pressed="true"] { background: var(--text); color: var(--bg); font-weight: 600; }
.sp-order { min-height: 50px; border-radius: 999px; background: var(--text); color: var(--bg); font-weight: 600; }
.sp-sub { color: var(--muted); font-size: var(--fs-sm); }
.sp-meal-x { align-self: flex-start; color: var(--muted); font-size: var(--fs-xs); padding: 4px 0; }
.sp-bars { display: grid; gap: 6px; }
.sp-bar { display: grid; grid-template-columns: 9em 1fr auto; gap: 8px; align-items: center; font-size: var(--fs-sm); }
.sp-bar i { height: 8px; border-radius: 4px; background: var(--accent); display: block; }
.sp-row { display: flex; justify-content: space-between; gap: 10px; font-size: var(--fs-sm); }
.sp-row span:last-child { color: var(--text-2); flex: none; }
.sp-big { font-size: 1.9rem; font-weight: 600; letter-spacing: -.01em; }
`;
  document.head.append(css);
  const money = v => "$" + Number(v || 0).toLocaleString(undefined, {minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0});
  const day = t => new Date(t * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric"});
  const monthName = m => { const [y, mo] = m.split("-").map(Number); return new Date(y, mo - 1, 1).toLocaleDateString(undefined, {month: "long"}); };

  // ---------------------------------------------------------------- Home: the apps row
  let shopCount = 0;
  function launcher() {
    const hello = document.querySelector("#home .hf-hello"); if (!hello) return;
    let row = document.querySelector("#home .sp-launch");
    if (!row) { row = el("div", "sp-launch"); row.setAttribute("aria-label", "Apps"); }
    const after = hello.nextElementSibling && hello.nextElementSibling.classList.contains("hf-row") ? hello.nextElementSibling : hello;
    after.after(row);
    row.replaceChildren();
    const app = (icon, label, open, n) => { const b = el("button", "sp-app"); b.type = "button"; b.append(svg(icon), el("span", null, label)); if (n) b.append(el("em", null, String(n)));
      b.addEventListener("click", open); row.append(b); };
    app("i-bag", "Shop", () => T.open("shop"), shopCount);
    app("i-gauge", "Spending & travel", () => T.open("habits"));
    app("i-grid", "Network", () => T.open("network"));
    app("i-book", "Projects", () => T.open("projects"));
  }
  async function countShop() {
    try { const j = await T.api("/api/shop"); shopCount = (j.items || []).filter(x => !x.have).length; } catch (e) { shopCount = 0; }
    launcher();
  }
  T.on("home-rendered", () => setTimeout(launcher, 0));
  setTimeout(countShop, 1800);

  // ---------------------------------------------------------------- Shop
  const shop = T.sheet("shop", "Shop", () => renderShop());
  T.menu && T.menu("Shop", "i-bag", "shop");
  let store = T.store("theta:store") || "instacart";
  async function renderShop() {
    const box = el("div", "sp");
    let j = {items: [], stores: []};
    try { j = await T.api("/api/shop"); } catch (e) { box.append(el("p", "sp-sub", "Couldn't load the list.")); shop.body.replaceChildren(box); return; }
    const items = j.items || [], picks = items.filter(x => x.kind === "pick"), meals = {};
    for (const x of items) if (x.kind === "ingredient") (meals[x.meal || "Other"] = meals[x.meal || "Other"] || []).push(x);
    shopCount = items.filter(x => !x.have).length; launcher();
    if (!items.length) {
      box.append(el("p", "sp-sub", "Nothing yet. When Theta or an agent picks something for you, or plans meals, it lands here, ready to order."));
      shop.body.replaceChildren(box); return;
    }
    const searchUrl = (title) => ({instacart: "https://www.instacart.com/store/s?k=", walmart: "https://www.walmart.com/search?q=", amazon: "https://www.amazon.com/s?k=",
      target: "https://www.target.com/s?searchTerm="}[store] || "https://www.google.com/search?tbm=shop&q=") + encodeURIComponent(title);
    const item = x => {
      const r = el("div", "sp-it" + (x.have ? " have" : "")), cb = el("input"); cb.type = "checkbox"; cb.checked = !!x.have; cb.setAttribute("aria-label", "Have it: " + x.title);
      cb.addEventListener("change", async () => { r.classList.toggle("have", cb.checked); try { await T.post("/api/shop", {id: x.id, have: cb.checked}); } catch (e) {} });
      const t = el("div", "sp-t"); t.append(el("span", null, x.title + (x.qty ? ` · ${x.qty}` : "") + (x.price ? ` · ${x.price}` : "")));
      const sub = [x.why, x.kind === "pick" && x.by && x.by !== "theta" ? "picked by " + x.by : ""].filter(Boolean).join(" · "); if (sub) t.append(el("small", null, sub));
      const a = el("a", null, x.url ? "Open" : "Find"); a.href = x.url || searchUrl(x.title); a.target = "_blank"; a.rel = "noopener";
      r.append(cb, t, a); return r;
    };
    // where to order: one tap picks the store for every Find link and the order
    const stores = el("div", "sp-stores");
    for (const s of j.stores || []) { const b = el("button", null, s.name); b.type = "button"; b.setAttribute("aria-pressed", String(s.key === store));
      b.addEventListener("click", () => { store = s.key; T.store("theta:store", store); renderShop(); }); stores.append(b); }
    const order = el("button", "sp-order", "Order what I don't have"); order.type = "button";
    order.addEventListener("click", async () => {
      try { const o = await T.post("/api/shop", {order: store}); T.close(); setTimeout(() => T.send(o.text), 300); } catch (e) { T.toast("Couldn't start the order."); }
    });
    box.append(el("p", "sp-sub", "Picked by your agents, and the ingredients for every planned meal. Check what you have; Theta fills the cart and waits for your yes at checkout."),
      el("h3", null, "Order from"), stores);
    if (picks.length) { const c = el("div", "sp-card"); c.append(el("b", null, "Picked for you"), ...picks.map(item)); box.append(c); }
    for (const [m, xs] of Object.entries(meals)) {
      const c = el("div", "sp-card"), x = el("button", "sp-meal-x", "Remove this meal"); x.type = "button";
      x.addEventListener("click", async () => { try { await T.http("/api/shop?meal=" + encodeURIComponent(m), {method: "DELETE"}); renderShop(); } catch (e) {} });
      c.append(el("b", null, m), ...xs.map(item), x); box.append(c);
    }
    box.append(order);
    shop.body.replaceChildren(box);
  }

  // ---------------------------------------------------------------- Spending & travel
  const hab = T.sheet("habits", "Spending & travel", () => renderHabits());
  T.menu && T.menu("Spending & travel", "i-gauge", "habits");
  async function renderHabits() {
    const box = el("div", "sp");
    hab.body.replaceChildren(el("p", "sp-sub", "Loading…"));
    let j;
    try { j = await T.api("/api/habits"); } catch (e) { hab.body.replaceChildren(el("p", "sp-sub", "Couldn't load it.")); return; }
    const sp = j.spending || {}, tr = j.travel || {};
    box.append(el("h3", null, "Spending"));
    if (!sp.connected && !(sp.months || []).length) {
      const c = el("div", "sp-card"), go = el("button", "sp-order", "Connect a bank"); go.type = "button";
      go.addEventListener("click", () => T.open("settings", "connections"));
      c.append(el("span", "sp-sub", "Connect your bank (read-only) and Theta logs where the money goes, by month and category, and spots subscriptions."), go); box.append(c);
    } else {
      const m = (sp.months || [])[0];
      if (m) {
        const c = el("div", "sp-card"), prev = (sp.months || [])[1];
        c.append(el("span", "sp-sub", monthName(m.month) + (sp.connected ? "" : " (saved; bank not connected now)")), el("span", "sp-big", money(m.total)));
        if (prev) c.append(el("span", "sp-sub", `${monthName(prev.month)}: ${money(prev.total)}`));
        const bars = el("div", "sp-bars"), max = Math.max(...Object.values(m.cats || {}), 1);
        for (const [cat, amt] of Object.entries(m.cats || {})) { const r = el("div", "sp-bar"), i = el("i"); i.style.width = Math.max(3, amt / max * 100) + "%";
          const w = el("span"); w.append(i); r.append(el("span", null, cat), w, el("span", null, money(amt))); bars.append(r); }
        c.append(bars); box.append(c);
      }
      if ((sp.top || []).length) { const c = el("div", "sp-card"); c.append(el("b", null, "Where it went (30 days)"));
        for (const x of sp.top) { const r = el("div", "sp-row"); r.append(el("span", null, x.who), el("span", null, money(x.amt))); c.append(r); } box.append(c); }
      if ((sp.subs || []).length) { const c = el("div", "sp-card"); c.append(el("b", null, "Looks like subscriptions"));
        for (const x of sp.subs) { const r = el("div", "sp-row"); r.append(el("span", null, x.who), el("span", null, money(x.amt) + " · last " + day(x.last))); c.append(r); } box.append(c); }
      if ((sp.months || []).length > 2) { const c = el("div", "sp-card"); c.append(el("b", null, "By month"));
        for (const x of sp.months.slice(0, 12)) { const r = el("div", "sp-row"); r.append(el("span", null, monthName(x.month) + " " + x.month.slice(0, 4)), el("span", null, money(x.total))); c.append(r); } box.append(c); }
    }
    box.append(el("h3", null, "Travel"));
    if (!tr.points) {
      const c = el("div", "sp-card"), go = el("button", "sp-order", "Set up places and location"); go.type = "button";
      go.addEventListener("click", () => T.open("settings", "places"));
      c.append(el("span", "sp-sub", "Nothing logged yet. Theta logs where you've been from your shared location, and, with the iPhone Shortcut in Settings > Places, your visits to home, work and your other places."), go);
      box.append(c);
    } else {
      const c = el("div", "sp-card");
      const r1 = el("div", "sp-row"); r1.append(el("span", null, "Days away from home (90 days)"), el("span", null, String(tr.away_days))); c.append(r1);
      const r2 = el("div", "sp-row"); r2.append(el("span", null, "Distance logged"), el("span", null, `${Number(tr.km).toLocaleString()} km`)); c.append(r2);
      if (!tr.precise) c.append(el("small", "sp-sub", "From rounded locations (about 10 km): trips show, visits to places don't. The Shortcut in Settings > Places makes them exact."));
      box.append(c);
      if ((tr.trips || []).length) { const t = el("div", "sp-card"); t.append(el("b", null, "Trips"));
        for (const x of tr.trips) { const r = el("div", "sp-row"); r.append(el("span", null, x.to || "Away"), el("span", null, `${day(x.start)} · ${x.days} day${x.days === 1 ? "" : "s"} · ${x.km} km`)); t.append(r); } box.append(t); }
      if ((tr.places || []).length) { const t = el("div", "sp-card"); t.append(el("b", null, "Visits this month"));
        for (const x of tr.places) { const r = el("div", "sp-row"); r.append(el("span", null, x.label), el("span", null, `${x.visits}×`)); t.append(r); } box.append(t); }
    }
    hab.body.replaceChildren(box);
  }
})();

/* store: the Shop (server/shop.py), as a store (owner, Dec 2: the "A + C" mockups).
 * The storefront: your agents' picks as big cards (picture, price and the price before a drop, why it was picked, every
 * store's price with the cheapest in green, which agent picked it), each planned meal as a kit you put in the cart in
 * one tap, and the prices Theta is watching. The bag opens the cart: pick a store, items sorted into aisles with
 * quantity steppers, what you already have struck through, a total from the prices that are known, and the order
 * button, which sends Theta one message: it fills the cart in its browser and waits for your yes before paying.
 * Reached from the drawer's Shop row and the Shop row on Spending & travel. DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el, svg} = T;
  const css = document.createElement("style");
  css.textContent = `
#shop .sheet-body { padding-bottom: 110px; }
#shop .sx-search { display: flex; align-items: center; gap: 8px; background: var(--fill); border-radius: 12px; padding: 0 12px; }
#shop .sx-search svg { width: 16px; height: 16px; color: var(--muted); flex: none; }
#shop .sx-search input { flex: 1; min-width: 0; background: none; border: 0; outline: none; color: var(--text); font-size: var(--fs-m); padding: 10px 0; }
#shop .sx-chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 10px -16px 0; padding: 0 16px; }
#shop .sx-chips::-webkit-scrollbar { display: none; }
#shop .sx-chips button { flex: none; padding: 7px 12px; border-radius: 999px; background: var(--fill); color: var(--muted); font-size: var(--fs-s); }
#shop .sx-chips button[aria-pressed="true"] { background: var(--text); color: #000; font-weight: 600; }
#shop .sx-hero { display: grid; grid-auto-flow: column; grid-auto-columns: 84%; gap: 10px; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; margin: 0 -16px; padding: 0 16px; }
#shop .sx-hero.one { grid-auto-columns: 100%; }
#shop .sx-hero::-webkit-scrollbar { display: none; }
#shop .sx-card { scroll-snap-align: start; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 20px; overflow: hidden; }
#shop .sx-img { position: relative; display: grid; place-items: center; overflow: hidden; background: radial-gradient(120% 90% at 30% 20%, #2b4c7e, #0f1d33); }
#shop .sx-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
#shop .sx-img > svg { width: 42%; height: 42%; color: rgba(255,255,255,.9); }
#shop .sx-card .sx-img { aspect-ratio: 16 / 10; }
#shop .sx-badge { position: absolute; top: 8px; left: 8px; font-size: 11px; font-weight: 700; padding: 3px 7px; border-radius: 999px; background: #ff9f43; color: #000; }
#shop .sx-badge.soft { background: rgba(0,0,0,.55); color: var(--text); font-weight: 600; border: 1px solid rgba(255,255,255,.15); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
#shop .sx-body { padding: 12px 14px 14px; display: grid; gap: 6px; }
#shop .sx-row { display: flex; align-items: center; gap: 10px; }
#shop .sx-row > div { flex: 1; min-width: 0; }
#shop .sx-title { font-size: var(--fs-m); }
#shop .sx-price { font-weight: 700; font-variant-numeric: tabular-nums; }
#shop .sx-was { color: var(--muted); text-decoration: line-through; font-size: var(--fs-xs); margin-left: 5px; font-weight: 400; }
#shop .sx-why { font-size: var(--fs-s); color: var(--text-2); line-height: 1.4; }
#shop .sx-why b { color: var(--accent); font-weight: 600; }
#shop .sx-stores { display: flex; gap: 6px; flex-wrap: wrap; }
#shop .sx-stores a { font-size: var(--fs-xs); padding: 3px 8px; border-radius: 8px; background: var(--fill); color: var(--muted); text-decoration: none; font-variant-numeric: tabular-nums; }
#shop .sx-stores a.best { background: rgba(76,208,125,.14); color: var(--good); }
#shop .sx-by { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); color: var(--muted); }
#shop .sx-by i { width: 7px; height: 7px; border-radius: 50%; background: var(--c); box-shadow: 0 0 6px var(--c); }
#shop .sx-add { width: 34px; height: 34px; border-radius: 50%; background: var(--text); color: #000; display: grid; place-items: center; flex: none; }
#shop .sx-add svg { width: 16px; height: 16px; }
#shop .sx-add.in { background: var(--good); }
#shop .sx-kits { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
#shop .sx-kit { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; overflow: hidden; text-align: left; }
#shop .sx-kit .sx-img { aspect-ratio: 4 / 3; }
#shop .sx-kit .sx-body { padding: 10px 12px 12px; gap: 4px; }
#shop .sx-kit b { font-size: var(--fs-sm); }
#shop .sx-list { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 0 12px; }
#shop .sx-li { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 8px 0; }
#shop .sx-li + .sx-li { border-top: 1px solid rgba(255,255,255,.06); }
#shop .sx-li .sx-img { width: 46px; height: 46px; border-radius: 12px; flex: none; }
#shop .sx-li .sx-img > svg { width: 52%; height: 52%; }
#shop .sx-li .t { flex: 1; min-width: 0; text-align: left; }
#shop .sx-li .t b { display: block; font-size: var(--fs-sm); font-weight: 500; }
#shop .sx-li .t span { font-size: var(--fs-xs); color: var(--muted); }
#shop .sx-li.have { opacity: .45; } #shop .sx-li.have .t b { text-decoration: line-through; }
#shop .sx-pill { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: var(--fill); color: var(--muted); margin-left: 5px; font-weight: 400; }
#shop .sx-step { display: inline-flex; align-items: center; border-radius: 999px; background: var(--fill); flex: none; }
#shop .sx-step button { width: 30px; height: 30px; display: grid; place-items: center; font-size: 17px; }
#shop .sx-step span { min-width: 18px; text-align: center; font-size: var(--fs-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
#shop .sx-x { color: var(--muted); font-size: 12px; padding: 6px 2px 6px 4px; }
#shop .sx-storepick { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
#shop .sx-storepick button { display: grid; justify-items: center; gap: 4px; padding: 10px 4px; border-radius: 14px; background: var(--fill); font-size: var(--fs-xs); color: var(--muted); }
#shop .sx-storepick button[aria-pressed="true"] { background: rgba(79,211,255,.14); box-shadow: inset 0 0 0 1.5px var(--accent); color: var(--text); }
#shop .sx-logo { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; font-weight: 800; font-size: 14px; color: #fff; }
#shop .sx-sum { margin-top: 12px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 12px 14px; display: grid; gap: 6px; font-size: var(--fs-sm); }
#shop .sx-sum div { display: flex; justify-content: space-between; gap: 10px; color: var(--text-2); font-variant-numeric: tabular-nums; }
#shop .sx-sum div.total { color: var(--text); font-weight: 700; font-size: var(--fs-m); padding-top: 6px; border-top: 1px solid rgba(255,255,255,.06); }
#shop .sx-gate { display: flex; gap: 8px; align-items: flex-start; font-size: var(--fs-xs); color: var(--muted); margin-top: 10px; line-height: 1.4; }
#shop .sx-gate svg { width: 14px; height: 14px; flex: none; margin-top: 1px; color: var(--good); }
#shop .sx-bar { position: absolute; left: 12px; right: 12px; bottom: calc(14px + var(--sab, 0px)); z-index: 5; display: flex; align-items: center; gap: 12px; padding: 10px 10px 10px 16px;
  border-radius: 22px; background: rgba(28,28,32,.9); border: 1px solid rgba(255,255,255,.12); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); }
#shop .sx-bar .t { flex: 1; min-width: 0; } #shop .sx-bar .t b { display: block; font-size: var(--fs-m); } #shop .sx-bar .t span { font-size: var(--fs-xs); color: var(--muted); }
#shop .sx-go { background: var(--text); color: #000; font-weight: 700; border-radius: 16px; padding: 11px 16px; white-space: nowrap; }
#shop .sx-go:disabled { opacity: .4; }
#shop .sx-bag { position: relative; }
#shop .sx-bag em { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: var(--accent); color: #000; font: 700 11px/18px system-ui; font-style: normal; text-align: center; }
`;
  document.head.append(css);
  const NS = "http://www.w3.org/2000/svg";
  const draw = (paths, sw) => { const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", sw || "1.6"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
    for (const d of paths) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); } return s; };
  const IC = {bag: ["M5 8h14l-1 12H6z", "M9 8V6a3 3 0 0 1 6 0v2"], plus: ["M12 5v14", "M5 12h14"], check: ["M5 12l4 4 10-10"], search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M20 20l-4-4"],
    shield: ["M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z", "M9 12l2 2 4-4"], back: ["M15 6l-6 6 6 6"],
    pot: ["M4 10h16v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z", "M2 10h20", "M9 6c0-1 1-2 2-2", "M13 6c0-1 1-2 2-2"], tag: ["M3 12V4h8l10 10-8 8z", "M7.5 7.5h.01"],
    leaf: ["M5 19c0-9 6-14 15-14 0 9-5 15-14 15", "M5 19l8-8"], drum: ["M14.5 4.5a5 5 0 0 1 3.5 8.5l-5 5-3.5-3.5 5-5", "M9.5 14.5 6 18a1.5 1.5 0 1 1-2-2l3.5-3.5"],
    milk: ["M8 3h8v3l2 3v12H6V9l2-3z", "M6 12h12"], bread: ["M5 10a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1a1 1 0 0 1-1 1v7H6v-7a1 1 0 0 1-1-1z"],
    snow: ["M12 3v18", "M4 7.5l16 9", "M4 16.5l16-9"], cup: ["M6 8h10v7a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4z", "M16 10h2a2 2 0 0 1 0 4h-2"], jar: ["M8 3h8v3H8z", "M7 6h10v14a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1z", "M7 11h10"]};
  const AISLE = {"Produce": ["leaf", "#2f6b45", "#0f2416"], "Meat & seafood": ["drum", "#7a3a2a", "#2d140e"], "Dairy & eggs": ["milk", "#3a5a6b", "#122029"],
    "Bakery": ["bread", "#7a6a3a", "#2c2410"], "Frozen": ["snow", "#2a5a7a", "#0c1d29"], "Drinks": ["cup", "#5a3a6b", "#1d1226"], "Pantry": ["jar", "#8a4a1a", "#2e1708"],
    "Picked for you": ["tag", "#2b4c7e", "#0f1d33"]};
  const STORES = {instacart: ["#43b02a", "I"], walmart: ["#0071ce", "W"], target: ["#cc0000", "T"], amazon: ["#232f3e", "a"]};
  const money = v => v == null ? "" : "$" + v.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const pic = (x, icon) => {
    const box = el("div", "sx-img"), [ic, a, b] = AISLE[x.aisle] || AISLE.Pantry;
    box.style.background = `radial-gradient(120% 90% at 30% 20%, ${a}, ${b})`;
    if (x.img) { const i = el("img"); i.src = x.img; i.alt = ""; i.loading = "lazy"; i.addEventListener("error", () => { i.remove(); box.append(draw(IC[icon || ic])); }); box.append(i); }
    else box.append(draw(IC[icon || ic]));
    return box;
  };
  const agent = id => { const a = ((T.agents && T.agents.list && T.agents.list()) || []).find(z => z.id === id); return a ? [a.name || id, a.color || "#4fd3ff"] : [id === "theta" ? "Theta" : id, "#4fd3ff"]; };
  const by = id => { const [n, c] = agent(id), s = el("span", "sx-by"), i = el("i"); i.style.setProperty("--c", c); s.append(i, document.createTextNode("picked by " + n)); return s; };

  const sh = T.sheet("shop", "Shop", () => load());
  T.menu && T.menu("Shop", "i-bag", "shop");
  let D = {items: [], stores: [], watching: []}, view = "front", chip = "all", q = "";
  let store = T.store("theta:store") || "instacart";
  const head = sh.root.querySelector(".sheet-head"), bag = el("button", "round sx-bag"); bag.type = "button"; bag.setAttribute("aria-label", "Cart"); bag.append(draw(IC.bag, "1.8"));
  bag.addEventListener("click", () => { view = view === "cart" ? "front" : "cart"; paint(); });
  head.append(bag);
  const bar = el("div", "sx-bar"); sh.root.append(bar);

  async function load() {
    if (T.state.demo) { try { D = await T.api("/api/shop"); } catch (e) {} paint(); return; }
    try { D = await T.api("/api/shop"); } catch (e) { sh.body.replaceChildren(el("p", "fine", "Couldn't load the Shop.")); return; }
    paint();
  }
  const cartItems = () => D.items.filter(x => x.cart && !x.have);
  async function set(body) { try { D = await T.post("/api/shop", body); } catch (e) { T.toast("Couldn't save that."); } paint(); }
  const addBtn = x => { const b = el("button", "sx-add" + (x.cart && !x.have ? " in" : "")); b.type = "button";
    b.setAttribute("aria-label", x.cart ? "Take out of the cart" : "Put in the cart"); b.append(draw(x.cart && !x.have ? IC.check : IC.plus, "2.2"));
    b.addEventListener("click", e => { e.stopPropagation(); set(x.have ? {id: x.id, have: false, cart: true} : {id: x.id, cart: !x.cart}); }); return b; };

  let shown = "";
  function paint() {
    const n = cartItems().length;
    let em = bag.querySelector("em"); if (n) { if (!em) { em = el("em"); bag.append(em); } em.textContent = String(n); } else if (em) em.remove();
    head.querySelector("h2").textContent = view === "cart" ? "Cart" : "Shop";
    sh.body.replaceChildren(view === "cart" ? cart() : front());
    if (shown !== view) { sh.body.scrollTop = 0; shown = view; }
    paintBar();
  }
  function paintBar() {
    const xs = cartItems(), priced = xs.filter(x => x.price_n != null), total = priced.reduce((s, x) => s + x.price_n * (x.n || 1), 0);
    const t = el("div", "t");
    t.append(el("b", null, `${xs.length} item${xs.length === 1 ? "" : "s"}` + (priced.length ? ` · ${money(total)}` : "")),
      el("span", null, view === "cart" ? "Theta waits for your yes before paying" : (xs.length > priced.length && priced.length ? `${xs.length - priced.length} without a price yet` : "Theta fills the cart; you approve")));
    const go = el("button", "sx-go", view === "cart" ? "Have Theta order" : "View cart"); go.type = "button"; go.disabled = !xs.length;
    go.addEventListener("click", view === "cart" ? order : () => { view = "cart"; paint(); });
    bar.replaceChildren(t, go); bar.hidden = !D.items.length;
  }
  async function order() {
    if (T.state.demo) { T.toast("Demo mode: nothing is ordered."); return; }
    try { const o = await T.post("/api/shop", {order: store}); T.close(); setTimeout(() => T.send(o.text), 300); } catch (e) { T.toast((e && e.message) || "Couldn't start the order."); }
  }

  // ---- the storefront
  function front() {
    const f = el("div");
    if (!D.items.length && !D.watching.length) {
      f.append(T.empty ? T.empty("i-bag", "Nothing here yet", "When an agent picks something for you, a price you're watching drops, or Theta plans meals, it shows up here, ready to order.")
        : el("p", "fine", "Nothing here yet."));
      return f;
    }
    const s = el("label", "sx-search"), inp = el("input"); inp.placeholder = "Search your list"; inp.value = q; inp.setAttribute("aria-label", "Search your list");
    inp.addEventListener("input", () => { q = inp.value.trim().toLowerCase(); const pos = inp.selectionStart; paint(); const ni = sh.body.querySelector(".sx-search input"); if (ni) { ni.focus(); ni.setSelectionRange(pos, pos); } });
    s.append(draw(IC.search, "2"), inp); f.append(s);
    const match = x => !q || (x.title + " " + (x.meal || "") + " " + (x.why || "")).toLowerCase().includes(q);
    const picks = D.items.filter(x => x.kind === "pick" && match(x)), deals = picks.filter(x => x.was_n && x.price_n && x.was_n > x.price_n);
    const meals = {}; for (const x of D.items) if (x.kind === "ingredient" && match(x)) (meals[x.meal || "Other"] = meals[x.meal || "Other"] || []).push(x);
    const chips = el("div", "sx-chips");
    for (const [id, label, count] of [["all", "For you", null], ["deals", "Deals", deals.length], ["meals", "Meals", Object.keys(meals).length], ["watching", "Watching", D.watching.length]]) {
      const b = el("button", null, label + (count ? ` ${count}` : "")); b.type = "button"; b.setAttribute("aria-pressed", String(chip === id));
      b.addEventListener("click", () => { chip = chip === id ? "all" : id; paint(); }); chips.append(b);
    }
    f.append(chips);
    const showPicks = chip === "deals" ? deals : chip === "all" ? picks : [];
    if (showPicks.length) {
      f.append(el("h3", "sec", chip === "deals" ? "Deals" : "Picked for you"));
      const hero = el("div", "sx-hero" + (showPicks.length === 1 ? " one" : ""));
      for (const x of showPicks) hero.append(card(x));
      f.append(hero);
    }
    if ((chip === "all" || chip === "meals") && Object.keys(meals).length) {
      f.append(el("h3", "sec", "Meals"));
      const kits = el("div", "sx-kits");
      for (const [m, xs] of Object.entries(meals)) {
        const k = el("button", "sx-kit"); k.type = "button";
        const im = pic({aisle: "Pantry"}, "pot"); im.append(el("span", "sx-badge soft", `${xs.length} items`));
        const need = xs.filter(x => !x.have), inCart = need.length && need.every(x => x.cart), priced = need.filter(x => x.price_n != null);
        const b = el("div", "sx-body"), row = el("div", "sx-row"), tx = el("div");
        tx.append(el("b", null, m), el("div", "sx-by", priced.length === need.length && priced.length ? money(priced.reduce((s, x) => s + x.price_n, 0)) : `${need.length} to buy`));
        const add = el("span", "sx-add" + (inCart ? " in" : "")); add.append(draw(inCart ? IC.check : IC.plus, "2.2"));
        row.append(tx, add); b.append(row); k.append(im, b);
        k.addEventListener("click", () => set({meal: m, cart: !inCart}));
        kits.append(k);
      }
      f.append(kits);
    }
    if ((chip === "all" || chip === "watching") && D.watching.length) {
      f.append(el("h3", "sec", "Prices Theta is watching"));
      const l = el("div", "sx-list");
      for (const w of D.watching) {
        const r = el(w.url ? "a" : "div", "sx-li"); if (w.url) { r.href = w.url; r.target = "_blank"; r.rel = "noopener"; r.style.cssText = "color:inherit;text-decoration:none"; }
        const t = el("div", "t"); t.append(el("b", null, w.title), el("span", null, w.below ? `Tells you under ${money(w.below)}` : "Tells you about any drop"));
        r.append(pic({aisle: "Picked for you"}, "tag"), t, el("span", "sx-price", w.last != null ? money(w.last) : "")); l.append(r);
      }
      f.append(l);
    }
    if (q && !showPicks.length && !Object.keys(meals).length) f.append(el("p", "fine", "Nothing on your list matches."));
    return f;
  }
  function card(x) {
    const c = el("div", "sx-card"), im = pic(x);
    if (x.was_n && x.price_n && x.was_n > x.price_n) im.append(el("span", "sx-badge", "-" + Math.round(100 * (1 - x.price_n / x.was_n)) + "%"));
    const b = el("div", "sx-body"), row = el("div", "sx-row"), tt = el("div");
    const pr = el("div", "sx-price", x.price_n != null ? money(x.price_n) : (x.price || "Price not known yet"));
    if (x.was_n && x.price_n && x.was_n > x.price_n) pr.append(el("span", "sx-was", money(x.was_n)));
    tt.append(el("div", "sx-title", x.title), pr); row.append(tt, addBtn(x)); b.append(row);
    if (x.why) { const w = el("div", "sx-why"); w.append(el("b", null, "Why: "), document.createTextNode(x.why)); b.append(w); }
    const prices = (x.prices || []).slice().sort((a, b2) => a.price - b2.price);
    if (prices.length) { const st = el("div", "sx-stores"); prices.forEach((p, i) => { const a = el("a", i === 0 ? "best" : null, `${p.store} ${money(p.price)}`);
      a.href = (D.stores.find(s => s.name.toLowerCase() === p.store.toLowerCase()) ? searchUrl(D.stores.find(s => s.name.toLowerCase() === p.store.toLowerCase()).key, x.title) : x.url) || "#"; a.target = "_blank"; a.rel = "noopener"; st.append(a); }); b.append(st); }
    const meta = el("div", "sx-row"); meta.append(by(x.by));
    if (x.url) { const a = el("a", "sx-by", "Open ↗"); a.href = x.url; a.target = "_blank"; a.rel = "noopener"; a.style.marginLeft = "auto"; meta.append(a); }
    b.append(meta); c.append(im, b); return c;
  }
  const searchUrl = (key, title) => ({instacart: "https://www.instacart.com/store/s?k=", walmart: "https://www.walmart.com/search?q=", amazon: "https://www.amazon.com/s?k=",
    target: "https://www.target.com/s?searchTerm="}[key] || "") + encodeURIComponent(title);

  // ---- the cart
  function cart() {
    const f = el("div");
    const back = el("button", "sx-x"); back.type = "button"; back.append(draw(IC.back, "2")); back.firstChild.style.cssText = "width:14px;height:14px;vertical-align:-2px";
    back.append(document.createTextNode(" Back to the Shop")); back.addEventListener("click", () => { view = "front"; paint(); }); f.append(back);
    f.append(el("h3", "sec", "Order from"));
    const pick = el("div", "sx-storepick");
    for (const s of D.stores) { const [c, l] = STORES[s.key] || ["#555", s.name[0]]; const b = el("button"); b.type = "button"; b.setAttribute("aria-pressed", String(s.key === store));
      const lo = el("span", "sx-logo", l); lo.style.background = c; b.append(lo, document.createTextNode(s.name));
      b.addEventListener("click", () => { store = s.key; T.store("theta:store", store); paint(); }); pick.append(b); }
    f.append(pick);
    const inCart = D.items.filter(x => x.cart || x.have);
    if (!inCart.length) { f.append(el("p", "fine", "The cart is empty. Tap + on anything in the Shop.")); return f; }
    const groups = {};
    for (const x of inCart) (groups[x.aisle] = groups[x.aisle] || []).push(x);
    const order = ["Picked for you", "Produce", "Meat & seafood", "Dairy & eggs", "Bakery", "Frozen", "Drinks", "Pantry"];
    for (const a of Object.keys(groups).sort((p, r) => order.indexOf(p) - order.indexOf(r))) {
      f.append(el("h3", "sec", a));
      const l = el("div", "sx-list");
      for (const x of groups[a]) {
        const r = el("div", "sx-li" + (x.have ? " have" : "")), t = el("button", "t"); t.type = "button";
        const b = el("b", null, x.title); if (x.meal) b.append(el("span", "sx-pill", x.meal));
        const line = x.have ? "You have this · tap to buy it anyway" : [x.qty, x.price_n != null ? money(x.price_n * (x.n || 1)) : "price at the store"].filter(Boolean).join(" · ");
        t.append(b, el("span", null, line));
        t.addEventListener("click", () => set({id: x.id, have: !x.have}));
        const st = el("div", "sx-step"), minus = el("button", null, "−"), cnt = el("span", null, String(x.have ? 0 : x.n || 1)), plus = el("button", null, "+");
        minus.type = plus.type = "button"; minus.setAttribute("aria-label", "One fewer"); plus.setAttribute("aria-label", "One more");
        minus.addEventListener("click", () => (x.n || 1) > 1 ? set({id: x.id, n: (x.n || 1) - 1}) : set({id: x.id, cart: false}));
        plus.addEventListener("click", () => set(x.have ? {id: x.id, have: false} : {id: x.id, n: (x.n || 1) + 1}));
        st.append(minus, cnt, plus);
        r.append(pic(x), t, st); l.append(r);
      }
      f.append(l);
    }
    const xs = cartItems(), priced = xs.filter(x => x.price_n != null), sub = priced.reduce((s, x) => s + x.price_n * (x.n || 1), 0);
    const sum = el("div", "sx-sum"), line = (a, b, cls) => { const d = el("div", cls); d.append(el("span", null, a), el("span", null, b)); sum.append(d); };
    line(`Items with a price (${priced.length} of ${xs.length})`, money(sub) || "$0.00");
    if (xs.length > priced.length) line(`${xs.length - priced.length} priced at the store`, "—");
    line("Estimated so far", money(sub), "total");
    const name = (D.stores.find(s => s.key === store) || {}).name || "the store";
    const gate = el("div", "sx-gate"); gate.append(draw(IC.shield, "2"), document.createTextNode(`Theta fills this cart in its browser at ${name}, shows you the real total with delivery and tax, and stops before paying. Nothing is bought without your yes.`));
    f.append(sum, gate);
    return f;
  }
})();

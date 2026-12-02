/* places: Settings > Places (server/places.py). Home, work and your other places, each found on the map from its
 * address or pinned where you are now; then precise location from an iPhone Shortcut, because Apple's Find My has
 * no API for other apps. The Shortcut posts your exact spot with a location-only token (shown once, here, to paste
 * into the Shortcut; making a new one retires the old). DOM nodes only, never innerHTML. Styles prefixed pl-. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el} = T, $ = id => document.getElementById(id);
  const css = document.createElement("style");
  css.textContent = `
.pl-f { display: grid; gap: 8px; padding: 12px 14px; }
.pl-f input, .pl-f select { width: 100%; background: var(--fill); border: 1px solid var(--fill-2); border-radius: var(--r-m); padding: 11px 12px; font-size: var(--fs-body); color: var(--text); }
.pl-btns { display: flex; gap: 8px; flex-wrap: wrap; }
.pl-btns button { min-height: 40px; padding: 0 14px; border-radius: 999px; background: var(--fill-2); font-size: var(--fs-sm); }
.pl-btns button.pri { background: var(--text); color: var(--bg); font-weight: 600; }
.pl-row { display: flex; align-items: center; gap: 10px; padding: 10px 14px; min-height: 52px; }
.pl-row .pl-t { flex: 1; min-width: 0; display: grid; }
.pl-row .pl-t small { color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.pl-row button { min-height: 36px; padding: 0 12px; border-radius: 999px; background: var(--fill); font-size: var(--fs-sm); color: var(--bad-text); }
.pl-steps { margin: 0; padding: 4px 14px 12px 32px; display: grid; gap: 6px; font-size: var(--fs-sm); color: var(--text-2); }
.pl-tok { font: 500 var(--fs-xs)/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--sunk); border-radius: 10px; padding: 10px 12px; overflow-wrap: anywhere; user-select: all; margin: 0 14px 12px; }
`;
  document.head.append(css);
  const KIND = {home: "Home", work: "Work", other: "Other"};

  async function render() {
    const page = $("tab-places"); if (!page) return;
    let j = {places: [], token_set: false, log_size: 0};
    if (!T.state.demo) { try { j = await T.api("/api/places"); } catch (e) { page.replaceChildren(el("p", "acc-note", "Couldn't load your places.")); return; } }
    else j = {places: [{id: "h", kind: "home", label: "Home", address: "St. George, UT", lat: 37.1}, {id: "w", kind: "work", label: "Work", address: "Tech Ridge", lat: 37.1}], token_set: false, log_size: 42};
    const list = el("div", "group");
    for (const p of j.places) {
      const r = el("div", "pl-row"), t = el("div", "pl-t"), x = el("button", null, "Remove"); x.type = "button";
      t.append(el("b", null, p.label), el("small", null, (p.address || "Pinned where you were") + (p.lat == null ? " · not found on the map" : "")));
      x.addEventListener("click", async () => { if (T.state.demo) { T.toast("Demo mode: nothing changes."); return; } try { await T.http("/api/places?id=" + encodeURIComponent(p.id), {method: "DELETE"}); render(); } catch (e) {} });
      r.append(t, x); list.append(r);
    }
    if (!j.places.length) list.append(el("p", "acc-note", "None yet. Add home first: weather, travel times and your travel log start from it."));
    // add one: kind, a name for "other", the address or "I'm here now"
    const form = el("form", "group pl-f"), kind = el("select"), label = el("input"), addr = el("input");
    for (const [v, l] of Object.entries(KIND)) { const o = el("option", null, l); o.value = v; kind.append(o); }
    kind.value = j.places.some(p => p.kind === "home") ? (j.places.some(p => p.kind === "work") ? "other" : "work") : "home";
    kind.setAttribute("aria-label", "Kind of place"); label.placeholder = "Name (e.g. Gym, Mom's)"; label.setAttribute("aria-label", "Name"); label.maxLength = 40;
    addr.placeholder = "Address"; addr.setAttribute("aria-label", "Address"); addr.autocomplete = "street-address"; addr.maxLength = 200;
    const sync = () => { label.hidden = kind.value !== "other"; }; kind.addEventListener("change", sync); sync();
    const btns = el("div", "pl-btns"), save = el("button", "pri", "Save"), here = el("button", null, "I'm here now"); save.type = "submit"; here.type = "button";
    btns.append(save, here);
    const post = async body => {
      if (T.state.demo) { T.toast("Demo mode: places save on the real server."); return; }
      try { await T.post("/api/places", Object.assign({kind: kind.value, label: kind.value === "other" ? label.value : KIND[kind.value]}, body)); T.toast("Saved."); render(); }
      catch (e) { T.toast((e && e.message) || "Couldn't save that.", 3500); }
    };
    form.addEventListener("submit", e => { e.preventDefault(); if (!addr.value.trim()) { addr.focus(); return; } post({address: addr.value.trim()}); });
    here.addEventListener("click", () => {
      if (!navigator.geolocation) { T.toast("This browser can't share location."); return; }
      here.disabled = true; here.textContent = "Finding you…";
      navigator.geolocation.getCurrentPosition(p => { here.disabled = false; here.textContent = "I'm here now"; post({lat: p.coords.latitude, lon: p.coords.longitude, address: addr.value.trim()}); },
        () => { here.disabled = false; here.textContent = "I'm here now"; T.toast("Couldn't get your location."); }, {enableHighAccuracy: true, timeout: 15000});
    });
    form.append(kind, label, addr, btns);
    // precise location from an iPhone Shortcut (Find My has no API for apps)
    const sc = el("div", "group"), steps = el("ol", "pl-steps"), tok = el("div", "pl-tok"), mk = el("div", "pl-btns"), make = el("button", "pri", j.token_set ? "Make a new token" : "Make a token");
    make.type = "button"; mk.style.padding = "0 14px 12px"; mk.append(make); tok.hidden = true;
    const ping = location.origin + "/api/places/ping";
    for (const s of ["In the Shortcuts app: Automation > New > Arrive (or Leave), pick a place, Run Immediately.",
      "Add “Get Current Location”, then “Get Contents of URL”: " + ping + ", Method POST, Request Body JSON with lat and lon from the location.",
      "Add a header: x-theta-loc, with the token below. Make one automation per place, or a Time of Day one for every few hours."]) steps.append(el("li", null, s));
    make.addEventListener("click", async () => {
      if (T.state.demo) { T.toast("Demo mode: tokens come from the real server."); return; }
      try { const r = await T.post("/api/places/token", {}); tok.textContent = r.token; tok.hidden = false; make.textContent = "Make a new token";
        try { await navigator.clipboard.writeText(r.token); T.toast("Copied. It only shows once; a new one retires this one."); } catch (e) { T.toast("It only shows once: copy it now."); } }
      catch (e) { T.toast("Couldn't make a token."); }
    });
    const st = el("div", "row-set"), stt = el("div", "txt");
    stt.append(el("b", null, "Precise location from your iPhone"), el("span", null, "Apple's Find My has no way in for other apps. A Shortcut can send your exact spot when you arrive or leave a place, so the travel log knows home from work. The token can post a location and nothing else."));
    st.append(stt); sc.append(st, steps, tok, mk);
    const logNote = el("p", "acc-note", j.log_size ? `${j.log_size} location${j.log_size === 1 ? "" : "s"} logged. See them in Spending & travel (in the menu).` : "Nothing logged yet.");
    page.replaceChildren(el("h3", "sec", "Your places"), list, el("h3", "sec", "Add a place"), form, el("h3", "sec", "Location"), sc, logNote);
    const em = $("nav-v-places"); if (em) em.textContent = j.places.length ? String(j.places.length) : "";
  }
  T.on("settings-page", d => { if (d && d.page === "places") render(); });
})();

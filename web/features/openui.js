/* openui: Theta's OpenUI / ChatGPT Intelligent UI composable card runtime.
 * Inspired by thesysdev/openui (Generate vs. Execute, typed component catalog, local reactive state)
 * and CopilotKit/OpenIntelligentUI (safe host callbacks, design-system consistency).
 *
 * Rules: DOM nodes only (never innerHTML), zero eval/new Function, https:// or same-site /api/ links,
 * CSP-safe images only. Works identically on Desktop (>= 1000px) and iPhone PWA (< 1000px).
 */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const NS = "http://www.w3.org/2000/svg";

  // ---------------------------------------------------------------- styles
  const style = document.createElement("style");
  style.textContent = `
/* OpenUI Intelligent Card System — ChatGPT Intelligent UI aesthetic on Quiet Matrix OLED */
.oui-card {
  width: min(100%, 620px);
  background: rgba(22, 22, 26, .84);
  -webkit-backdrop-filter: blur(22px) saturate(1.15);
  backdrop-filter: blur(22px) saturate(1.15);
  border: 1px solid rgba(255, 255, 255, .10);
  border-radius: 20px;
  box-shadow: 0 10px 34px rgba(0, 0, 0, .38), inset 0 1px 0 rgba(255, 255, 255, .06);
  overflow: hidden;
  color: rgba(245, 245, 247, .94);
  font-size: 14px;
  line-height: 1.48;
}
.oui-card-body {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.oui-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, .07);
  background: rgba(255, 255, 255, .02);
}
.oui-card-htxt { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.oui-kicker {
  font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase;
  color: rgba(255, 255, 255, .48);
}
.oui-title {
  font-size: 16px; font-weight: 650; letter-spacing: -.018em; color: #f5f5f7; line-height: 1.28;
}
.oui-sub { font-size: 13px; color: rgba(255, 255, 255, .56); line-height: 1.4; }
.oui-stack { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.oui-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-width: 0; }
.oui-row.between { justify-content: space-between; }
.oui-grid { display: grid; gap: 10px; grid-template-columns: repeat(var(--oui-cols, 2), minmax(0, 1fr)); }
@media (max-width: 560px) {
  .oui-grid { grid-template-columns: repeat(min(var(--oui-cols, 2), 2), minmax(0, 1fr)); }
  .oui-card-body { padding: 15px 16px; }
  .oui-card-head { padding: 14px 16px 12px; }
}
.oui-div { height: 1px; background: rgba(255, 255, 255, .08); border: 0; margin: 2px 0; }

/* Typography & Badges */
.oui-text { margin: 0; font-size: 14px; line-height: 1.52; color: rgba(245, 245, 247, .88); }
.oui-text.muted { color: rgba(255, 255, 255, .54); font-size: 13px; }
.oui-text.lg { font-size: 15.5px; font-weight: 550; color: #f5f5f7; }
.oui-badge {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap;
  background: rgba(255, 255, 255, .08); color: rgba(245, 245, 247, .88);
  border: 1px solid rgba(255, 255, 255, .10);
}
.oui-badge.accent { background: rgba(79, 211, 255, .14); border-color: rgba(79, 211, 255, .28); color: #6ee0ff; }
.oui-badge.good { background: rgba(52, 199, 89, .15); border-color: rgba(52, 199, 89, .28); color: #4cd964; }
.oui-badge.warn { background: rgba(255, 179, 64, .15); border-color: rgba(255, 179, 64, .30); color: #ffc466; }
.oui-badge.bad { background: rgba(255, 69, 58, .15); border-color: rgba(255, 69, 58, .30); color: #ff6961; }

/* Metric / KPI Tile */
.oui-metric {
  padding: 13px 14px; border-radius: 14px;
  background: rgba(255, 255, 255, .04); border: 1px solid rgba(255, 255, 255, .08);
  display: flex; flex-direction: column; gap: 5px; min-width: 0;
}
.oui-metric-lbl { font-size: 12px; font-weight: 500; color: rgba(255, 255, 255, .54); }
.oui-metric-val {
  font-size: 24px; font-weight: 650; letter-spacing: -.025em; color: #fff;
  font-variant-numeric: tabular-nums; line-height: 1.15;
}
.oui-metric-foot { display: flex; align-items: center; gap: 6px; font-size: 12px; color: rgba(255, 255, 255, .52); }
.oui-delta { font-weight: 600; font-variant-numeric: tabular-nums; }
.oui-delta.up { color: #4cd964; }
.oui-delta.down { color: #ff6961; }

/* Interactive Controls (Generate once, Execute locally) */
.oui-ctrl { display: flex; flex-direction: column; gap: 7px; }
.oui-ctrl-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.oui-ctrl-top label { color: rgba(245, 245, 247, .82); font-weight: 500; }
.oui-ctrl-val { font-variant-numeric: tabular-nums; font-weight: 650; color: #fff; font-size: 13.5px; }
.oui-slider {
  -webkit-appearance: none; appearance: none; width: 100%; height: 6px; border-radius: 999px;
  background: rgba(255, 255, 255, .14); outline: none; cursor: pointer;
}
.oui-slider::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none; width: 18px; height: 18px; border-radius: 50%;
  background: #f5f5f7; border: 2px solid #0b0b0e; box-shadow: 0 2px 8px rgba(0, 0, 0, .55);
  transition: transform .12s ease;
}
.oui-slider::-webkit-slider-thumb:hover { transform: scale(1.12); }
.oui-slider::-moz-range-thumb {
  width: 18px; height: 18px; border-radius: 50%; background: #f5f5f7; border: 2px solid #0b0b0e;
}

.oui-toggle-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 9px 12px; border-radius: 12px;
  background: rgba(255, 255, 255, .035); border: 1px solid rgba(255, 255, 255, .07);
}
.oui-toggle-btn {
  width: 40px; height: 23px; border-radius: 999px; border: 0; padding: 2px; cursor: pointer;
  background: rgba(255, 255, 255, .18); transition: background .16s ease; flex: none;
  display: flex; align-items: center;
}
.oui-toggle-btn i {
  display: block; width: 19px; height: 19px; border-radius: 50%; background: #fff;
  transition: transform .16s var(--ease); box-shadow: 0 1px 4px rgba(0, 0, 0, .4);
}
.oui-toggle-btn[aria-checked="true"] { background: var(--accent, #4fd3ff); }
.oui-toggle-btn[aria-checked="true"] i { transform: translateX(17px); }

.oui-seg {
  display: inline-flex; flex-wrap: wrap; gap: 4px; padding: 3px; border-radius: 12px;
  background: rgba(255, 255, 255, .06); border: 1px solid rgba(255, 255, 255, .08);
  width: fit-content; max-width: 100%;
}
.oui-seg-btn {
  padding: 6px 13px; border-radius: 9px; border: 0; background: transparent;
  color: rgba(255, 255, 255, .62); font-size: 12.5px; font-weight: 550; cursor: pointer;
  transition: background .14s ease, color .14s ease;
}
.oui-seg-btn:hover { color: #fff; }
.oui-seg-btn.on { background: rgba(255, 255, 255, .14); color: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.3); }

.oui-input {
  width: 100%; min-height: 38px; padding: 8px 12px; border-radius: 11px;
  background: rgba(0, 0, 0, .34); border: 1px solid rgba(255, 255, 255, .12);
  color: #f5f5f7; font: 400 13.5px/1.3 inherit; outline: none;
  transition: border-color .15s ease;
}
.oui-input:focus { border-color: rgba(79, 211, 255, .50); }
.oui-input::placeholder { color: rgba(255, 255, 255, .38); }

/* Tabs */
.oui-tabs { display: flex; flex-direction: column; gap: 12px; }
.oui-tab-bar {
  display: flex; gap: 4px; padding: 3px; border-radius: 12px;
  background: rgba(255, 255, 255, .05); border: 1px solid rgba(255, 255, 255, .08);
  overflow-x: auto; scrollbar-width: none;
}
.oui-tab-bar::-webkit-scrollbar { display: none; }
.oui-tab {
  padding: 6px 13px; border-radius: 9px; border: 0; background: transparent;
  color: rgba(255, 255, 255, .58); font-size: 12.5px; font-weight: 550; cursor: pointer;
  white-space: nowrap; transition: background .14s ease, color .14s ease;
}
.oui-tab:hover { color: #fff; }
.oui-tab.on { background: rgba(255, 255, 255, .14); color: #fff; }

/* Charts (SVG bar, line, area, donut with hover tooltips) */
.oui-chart-wrap {
  position: relative; padding: 12px 14px; border-radius: 14px;
  background: rgba(255, 255, 255, .03); border: 1px solid rgba(255, 255, 255, .07);
  display: flex; flex-direction: column; gap: 8px;
}
.oui-chart-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.oui-chart-tip {
  font-size: 12px; font-weight: 600; color: var(--accent, #4fd3ff); font-variant-numeric: tabular-nums;
  min-height: 16px;
}
.oui-chart-svg { width: 100%; height: 156px; display: block; overflow: visible; }
.oui-chart-bar { transition: opacity .14s ease, transform .14s ease; cursor: pointer; }
.oui-chart-bar:hover { opacity: 1 !important; filter: brightness(1.18); }
.oui-donut-row { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.oui-donut-leg { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 140px; }
.oui-leg-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; }
.oui-leg-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }

/* Interactive Data Table (sortable + searchable) */
.oui-tbl-tools { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.oui-tbl-search { max-width: 220px; min-height: 32px; padding: 5px 10px; font-size: 12.5px; }
.oui-tbl-wrap { overflow-x: auto; border-radius: 12px; border: 1px solid rgba(255, 255, 255, .08); }
.oui-tbl { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.oui-tbl th {
  text-align: left; padding: 9px 12px; font-size: 11.5px; font-weight: 600;
  color: rgba(255, 255, 255, .56); background: rgba(255, 255, 255, .04);
  border-bottom: 1px solid rgba(255, 255, 255, .08); white-space: nowrap;
  cursor: pointer; user-select: none;
}
.oui-tbl th:hover { color: #fff; }
.oui-tbl td {
  padding: 9px 12px; border-top: 1px solid rgba(255, 255, 255, .06);
  color: rgba(245, 245, 247, .90);
}
.oui-tbl tbody tr:hover td { background: rgba(255, 255, 255, .035); }
.oui-tbl th.num, .oui-tbl td.num { text-align: right; }

/* Progress, Callout, List, Accordion */
.oui-prog { display: flex; flex-direction: column; gap: 6px; }
.oui-prog-track { height: 7px; border-radius: 999px; background: rgba(255, 255, 255, .10); overflow: hidden; }
.oui-prog-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #4fd3ff, #8b7bff); transition: width .24s var(--ease); }

.oui-callout {
  padding: 11px 14px; border-radius: 13px; font-size: 13px; line-height: 1.45;
  background: rgba(79, 211, 255, .09); border: 1px solid rgba(79, 211, 255, .22); color: rgba(240, 248, 255, .92);
}
.oui-callout.good { background: rgba(52, 199, 89, .09); border-color: rgba(52, 199, 89, .24); }
.oui-callout.warn { background: rgba(255, 179, 64, .10); border-color: rgba(255, 179, 64, .26); }
.oui-callout.bad { background: rgba(255, 69, 58, .10); border-color: rgba(255, 69, 58, .26); }

.oui-list { display: flex; flex-direction: column; border-radius: 14px; border: 1px solid rgba(255, 255, 255, .08); overflow: hidden; }
.oui-list-item {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 11px 14px; border: 0; border-top: 1px solid rgba(255, 255, 255, .06);
  background: rgba(255, 255, 255, .02); color: inherit; text-align: left; width: 100%;
  transition: background .14s ease;
}
.oui-list-item:first-child { border-top: 0; }
button.oui-list-item, a.oui-list-item { cursor: pointer; text-decoration: none; }
button.oui-list-item:hover, a.oui-list-item:hover { background: rgba(255, 255, 255, .06); }
.oui-list-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.oui-list-main b { font-size: 13.5px; font-weight: 550; color: #f5f5f7; }
.oui-list-main small { font-size: 12px; color: rgba(255, 255, 255, .52); }
.oui-list-trail { font-size: 13px; font-weight: 600; color: rgba(255, 255, 255, .78); font-variant-numeric: tabular-nums; flex: none; }

.oui-acc { border: 1px solid rgba(255, 255, 255, .08); border-radius: 13px; overflow: hidden; }
.oui-acc-sum {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 11px 14px; border: 0; background: rgba(255, 255, 255, .03);
  color: #f5f5f7; font-size: 13.5px; font-weight: 550; cursor: pointer; text-align: left;
}
.oui-acc-sum:hover { background: rgba(255, 255, 255, .06); }
.oui-acc-body { padding: 12px 14px; border-top: 1px solid rgba(255, 255, 255, .07); }

/* Pill Buttons (ChatGPT style) */
.oui-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.oui-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 8px 16px; min-height: 36px; border-radius: 999px;
  background: rgba(255, 255, 255, .08); border: 1px solid rgba(255, 255, 255, .13);
  color: #f2f2f7; font-size: 13px; font-weight: 550; cursor: pointer; text-decoration: none;
  transition: background .15s ease, border-color .15s ease, transform .12s ease;
}
.oui-btn:hover { background: rgba(255, 255, 255, .15); border-color: rgba(255, 255, 255, .24); }
.oui-btn:active { transform: scale(.97); }
.oui-btn.primary { background: #f5f5f7; border-color: #f5f5f7; color: #0b0b0e; font-weight: 600; }
.oui-btn.primary:hover { background: #fff; }
.oui-btn.danger { background: rgba(255, 69, 58, .15); border-color: rgba(255, 69, 58, .35); color: #ff6961; }
.oui-btn.ghost { background: transparent; border-color: transparent; color: rgba(255, 255, 255, .72); }
.oui-btn.ghost:hover { background: rgba(255, 255, 255, .08); color: #fff; }

.oui-img { width: 100%; border-radius: 14px; display: block; object-fit: cover; max-height: 300px; background: rgba(255,255,255,.04); }
/* Metric tones + fluid value sizing + progress fix (Theta, Dec 2026) */
.oui-metric.accent { background: rgba(79, 211, 255, .07); border-color: rgba(79, 211, 255, .22); }
.oui-metric.good { background: rgba(52, 199, 89, .08); border-color: rgba(52, 199, 89, .22); }
.oui-metric.warn { background: rgba(255, 179, 64, .08); border-color: rgba(255, 179, 64, .24); }
.oui-metric.bad { background: rgba(255, 69, 58, .08); border-color: rgba(255, 69, 58, .24); }
.oui-metric.accent .oui-metric-val { color: #6ee0ff; }
.oui-metric.good .oui-metric-val { color: #4cd964; }
.oui-metric.warn .oui-metric-val { color: #ffc466; }
.oui-metric.bad .oui-metric-val { color: #ff6961; }
.oui-metric-val {
  font-size: clamp(18px, 5.6vw, 24px);
  overflow-wrap: anywhere; word-break: break-word; min-width: 0;
}
.oui-prog-frac { font-variant-numeric: tabular-nums; font-weight: 650; color: #fff; font-size: 13.5px; }

`;
  document.head.append(style);

  // ---------------------------------------------------------------- safe expression evaluator (no eval / new Function)
  const FUNCS = {
    round: (x, d = 0) => { const p = Math.pow(10, Number(d) || 0); return Math.round((Number(x) || 0) * p) / p; },
    floor: x => Math.floor(Number(x) || 0),
    ceil: x => Math.ceil(Number(x) || 0),
    abs: x => Math.abs(Number(x) || 0),
    sqrt: x => Math.sqrt(Math.max(0, Number(x) || 0)),
    pow: (a, b) => Math.pow(Number(a) || 0, Number(b) || 0),
    min: (...xs) => Math.min(...xs.map(Number)),
    max: (...xs) => Math.max(...xs.map(Number)),
    clamp: (x, lo, hi) => Math.max(Number(lo) || 0, Math.min(Number(hi) || 0, Number(x) || 0)),
    fmt: (x, d = 0) => {
      const n = Number(x);
      if (!Number.isFinite(n)) return "0";
      return n.toLocaleString(undefined, { minimumFractionDigits: Number(d) || 0, maximumFractionDigits: Number(d) || 0 });
    },
    usd: (x, d = 0) => {
      const n = Number(x);
      if (!Number.isFinite(n)) return "$0";
      const sign = n < 0 ? "-" : "";
      return sign + "$" + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: Number(d) || 0, maximumFractionDigits: Number(d) || 0 });
    },
    pct: (x, d = 1) => {
      const n = Number(x);
      if (!Number.isFinite(n)) return "0%";
      return n.toFixed(Number(d) || 0) + "%";
    },
  };

  function tokenize(src) {
    const out = [];
    let i = 0;
    const s = String(src || "");
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "'" || ch === '"') {
        const q = ch; i++; let v = "";
        while (i < s.length && s[i] !== q) { if (s[i] === "\\" && i + 1 < s.length) { v += s[i + 1]; i += 2; } else { v += s[i++]; } }
        i++; out.push({ t: "str", v }); continue;
      }
      if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(s[i + 1] || ""))) {
        let j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        out.push({ t: "num", v: parseFloat(s.slice(i, j)) }); i = j; continue;
      }
      if (ch === "$") {
        let j = i + 1;
        while (j < s.length && /[A-Za-z0-9_.]/.test(s[j])) j++;
        out.push({ t: "var", v: s.slice(i + 1, j) }); i = j; continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i;
        while (j < s.length && /[A-Za-z0-9_]/.test(s[j])) j++;
        const id = s.slice(i, j);
        if (id === "true") out.push({ t: "bool", v: true });
        else if (id === "false") out.push({ t: "bool", v: false });
        else if (id === "null") out.push({ t: "null", v: null });
        else out.push({ t: "id", v: id });
        i = j; continue;
      }
      const two = s.slice(i, i + 2);
      if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
      if ("+-*/%^<>!?():,".includes(ch)) { out.push({ t: "op", v: ch }); i++; continue; }
      i++;
    }
    return out;
  }

  function evalExpr(expr, state) {
    if (typeof expr === "number" || typeof expr === "boolean") return expr;
    const toks = tokenize(expr);
    if (!toks.length) return "";
    let pos = 0;
    const peek = () => toks[pos];
    const eat = v => { if (toks[pos] && (v === undefined || toks[pos].v === v)) return toks[pos++]; return null; };

    function parseTernary() {
      let c = parseOr();
      if (eat("?")) {
        const a = parseTernary();
        eat(":");
        const b = parseTernary();
        return c ? a : b;
      }
      return c;
    }
    function parseOr() {
      let l = parseAnd();
      while (peek() && peek().v === "||") { eat(); const r = parseAnd(); l = l || r; }
      return l;
    }
    function parseAnd() {
      let l = parseEq();
      while (peek() && peek().v === "&&") { eat(); const r = parseEq(); l = l && r; }
      return l;
    }
    function parseEq() {
      let l = parseRel();
      while (peek() && (peek().v === "==" || peek().v === "!=")) {
        const op = eat().v; const r = parseRel();
        l = op === "==" ? (l == r) : (l != r);
      }
      return l;
    }
    function parseRel() {
      let l = parseAdd();
      while (peek() && ["<", "<=", ">", ">="].includes(peek().v)) {
        const op = eat().v; const r = parseAdd();
        if (op === "<") l = Number(l) < Number(r);
        else if (op === "<=") l = Number(l) <= Number(r);
        else if (op === ">") l = Number(l) > Number(r);
        else l = Number(l) >= Number(r);
      }
      return l;
    }
    function parseAdd() {
      let l = parseMul();
      while (peek() && (peek().v === "+" || peek().v === "-")) {
        const op = eat().v; const r = parseMul();
        if (op === "+") l = (typeof l === "string" || typeof r === "string") ? String(l) + String(r) : Number(l) + Number(r);
        else l = Number(l) - Number(r);
      }
      return l;
    }
    function parseMul() {
      let l = parsePow();
      while (peek() && ["*", "/", "%"].includes(peek().v)) {
        const op = eat().v; const r = parsePow();
        if (op === "*") l = Number(l) * Number(r);
        else if (op === "/") l = Number(r) === 0 ? 0 : Number(l) / Number(r);
        else l = Number(r) === 0 ? 0 : Number(l) % Number(r);
      }
      return l;
    }
    function parsePow() {
      let l = parseUnary();
      if (peek() && peek().v === "^") { eat(); const r = parsePow(); l = Math.pow(Number(l), Number(r)); }
      return l;
    }
    function parseUnary() {
      if (peek() && peek().v === "-") { eat(); return -Number(parseUnary()); }
      if (peek() && peek().v === "!") { eat(); return !parseUnary(); }
      return parsePrimary();
    }
    function parsePrimary() {
      const tk = peek();
      if (!tk) return 0;
      if (tk.t === "num" || tk.t === "str" || tk.t === "bool" || tk.t === "null") { eat(); return tk.v; }
      if (tk.t === "var") {
        eat();
        return state && Object.prototype.hasOwnProperty.call(state, tk.v) ? state[tk.v] : 0;
      }
      if (tk.t === "id") {
        eat();
        if (peek() && peek().v === "(") {
          eat("(");
          const args = [];
          while (peek() && peek().v !== ")") {
            args.push(parseTernary());
            if (peek() && peek().v === ",") eat(",");
          }
          eat(")");
          const fn = FUNCS[tk.v];
          return fn ? fn(...args) : 0;
        }
        return state && Object.prototype.hasOwnProperty.call(state, tk.v) ? state[tk.v] : tk.v;
      }
      if (tk.v === "(") { eat("("); const v = parseTernary(); eat(")"); return v; }
      return 0;
    }
    try { return parseTernary(); } catch { return 0; }
  }

  function interpolate(val, state) {
    if (val === null || val === undefined) return "";
    if (typeof val !== "string") return String(val);
    if (val.startsWith("=")) return String(evalExpr(val.slice(1), state));
    if (!val.includes("{{")) return val;
    return val.replace(/\{\{([^}]+)\}\}/g, (_, ex) => {
      const v = evalExpr(ex.trim(), state);
      return v === null || v === undefined ? "" : String(v);
    });
  }

  function evalNum(val, state, fb = 0) {
    if (typeof val === "number") return val;
    if (typeof val === "string") {
      if (val.startsWith("=")) { const n = Number(evalExpr(val.slice(1), state)); return Number.isFinite(n) ? n : fb; }
      if (val.includes("{{")) { const n = Number(interpolate(val, state)); return Number.isFinite(n) ? n : fb; }
      if (val.startsWith("$")) { const n = Number(evalExpr(val, state)); return Number.isFinite(n) ? n : fb; }
      const n = Number(val);
      return Number.isFinite(n) ? n : fb;
    }
    return fb;
  }

  function safeUrl(u) {
    if (!u) return null;
    try {
      const x = new URL(String(u), location.href);
      if (x.protocol === "https:") return x.href;
      if (x.origin === location.origin && x.pathname.startsWith("/api/")) return x.pathname + x.search;
    } catch {}
    return null;
  }
  function safeImg(u) {
    const v = String(u || "");
    if (/^\/api\/(media|uploads)\/[A-Za-z0-9._-]{1,80}$/.test(v) && !v.includes("..")) return v;
    if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
    return null;
  }
  const svgEl = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    return n;
  };

  const PALETTE = ["#4fd3ff", "#8b7bff", "#34c759", "#ffb84d", "#ff6a5c", "#f472b6", "#38bdf8", "#a3e635"];

  // ---------------------------------------------------------------- Reactive OpenUI Renderer
  function renderUI(spec) {
    const initial = (spec && typeof spec.state === "object" && spec.state) ? Object.assign({}, spec.state) : {};
    const state = Object.assign({}, initial);
    const subs = new Set();
    const setState = (patch) => {
      if (patch && patch.reset) {
        Object.keys(state).forEach(k => delete state[k]);
        Object.assign(state, initial);
      } else if (patch && typeof patch === "object") {
        Object.assign(state, patch);
      }
      subs.forEach(fn => { try { fn(); } catch {} });
    };
    const bindText = (node, tpl) => {
      const upd = () => { node.textContent = interpolate(tpl, state); };
      upd();
      if (typeof tpl === "string" && (tpl.includes("{{") || tpl.startsWith("="))) subs.add(upd);
    };

    function runAction(act) {
      if (!act) return;
      if (typeof act === "string") { if (T.send) T.send(act); return; }
      if (act.set) { setState(act.set); return; }
      if (act.reset) { setState({ reset: true }); return; }
      if (act.prompt && T.send) { T.send(interpolate(act.prompt, state)); return; }
      if (act.url) { const u = safeUrl(act.url); if (u) window.open(u, "_blank", "noopener,noreferrer"); }
    }

    function renderNode(n, depth) {
      if (!n || typeof n !== "object" || depth > 8) return null;
      const kind = String(n.type || n.component || "Text").toLowerCase();
      let node = null;

      if (kind === "stack" || kind === "vstack" || kind === "column") {
        node = el("div", "oui-stack");
        if (n.gap != null) node.style.gap = Math.max(2, Math.min(32, Number(n.gap) || 12)) + "px";
        for (const c of (n.children || [])) { const cn = renderNode(c, depth + 1); if (cn) node.append(cn); }
      } else if (kind === "row" || kind === "hstack") {
        node = el("div", "oui-row" + (n.justify === "between" ? " between" : ""));
        for (const c of (n.children || [])) { const cn = renderNode(c, depth + 1); if (cn) node.append(cn); }
      } else if (kind === "grid") {
        node = el("div", "oui-grid");
        node.style.setProperty("--oui-cols", String(Math.max(1, Math.min(4, Number(n.cols) || 2))));
        for (const c of (n.children || [])) { const cn = renderNode(c, depth + 1); if (cn) node.append(cn); }
      } else if (kind === "divider") {
        node = el("hr", "oui-div");
      } else if (kind === "header") {
        node = el("div", "oui-card-htxt");
        if (n.kicker) { const k = el("div", "oui-kicker"); bindText(k, n.kicker); node.append(k); }
        if (n.title) { const t = el("div", "oui-title"); bindText(t, n.title); node.append(t); }
        if (n.subtitle) { const s = el("div", "oui-sub"); bindText(s, n.subtitle); node.append(s); }
      } else if (kind === "text") {
        const cls = "oui-text" + (n.tone === "muted" ? " muted" : n.size === "lg" ? " lg" : "");
        node = el("p", cls);
        bindText(node, n.text != null ? n.text : (n.value != null ? n.value : ""));
      } else if (kind === "badge") {
        const tone = ["accent", "good", "warn", "bad"].includes(n.tone) ? " " + n.tone : "";
        node = el("span", "oui-badge" + tone);
        bindText(node, n.label != null ? n.label : (n.text || ""));
      } else if (kind === "callout") {
        const tone = ["good", "warn", "bad"].includes(n.tone) ? " " + n.tone : "";
        node = el("div", "oui-callout" + tone);
        bindText(node, n.text || n.message || "");
      } else if (kind === "metric" || kind === "kpi") {
        const mTone = ["accent", "good", "warn", "bad"].includes(n.tone) ? " " + n.tone : "";
        node = el("div", "oui-metric" + mTone);
        const lbl = el("div", "oui-metric-lbl"); bindText(lbl, n.label || "");
        const val = el("div", "oui-metric-val"); bindText(val, n.value != null ? String(n.value) : "—");
        node.append(lbl, val);
        if (n.delta || n.sub) {
          const ft = el("div", "oui-metric-foot");
          if (n.delta) {
            const dEl = el("span", "oui-delta" + (n.trend === "up" ? " up" : n.trend === "down" ? " down" : ""));
            bindText(dEl, String(n.delta));
            ft.append(dEl);
          }
          if (n.sub) { const sEl = el("span"); bindText(sEl, String(n.sub)); ft.append(sEl); }
          node.append(ft);
        }
      } else if (kind === "progress") {
        node = el("div", "oui-prog");
        const top = el("div", "oui-ctrl-top");
        const lbl = el("span", "oui-metric-lbl"); bindText(lbl, n.label || "");
        const pctEl = el("span", "oui-ctrl-val");
        top.append(lbl, pctEl);
        const trk = el("div", "oui-prog-track");
        const fill = el("div", "oui-prog-fill");
        trk.append(fill);
        const upd = () => {
          const max = Math.max(1, evalNum(n.max != null ? n.max : 100, state, 100));
          const raw = evalNum(n.value, state, 0);
          const v = Math.max(0, Math.min(max, raw));
          const p = Math.round((v / max) * 100);
          fill.style.width = Math.min(100, Math.round((raw / max) * 100)) + "%";
          pctEl.className = "oui-prog-frac";
          pctEl.textContent = n.valueLabel ? interpolate(n.valueLabel, state)
            : (max === 100 ? (p + "%") : (evalNum(n.value, state, 0) + " / " + max));
        };
        upd(); subs.add(upd);
        node.append(top, trk);
      } else if (kind === "slider") {
        const key = String(n.bind || n.name || "v");
        const min = Number(n.min != null ? n.min : 0);
        const max = Number(n.max != null ? n.max : 100);
        const step = Number(n.step != null ? n.step : 1);
        if (state[key] === undefined) state[key] = Number(n.value != null ? n.value : min);
        node = el("div", "oui-ctrl");
        const top = el("div", "oui-ctrl-top");
        const lbl = el("label", null, n.label || key);
        const vEl = el("span", "oui-ctrl-val");
        top.append(lbl, vEl);
        const inp = el("input", "oui-slider");
        inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = String(step);
        inp.setAttribute("aria-label", n.label || key);
        const fmtVal = () => {
          const cur = Number(state[key] != null ? state[key] : min);
          inp.value = String(cur);
          if (n.format) vEl.textContent = interpolate(n.format, state);
          else vEl.textContent = (n.prefix || "") + cur.toLocaleString() + (n.suffix || "");
        };
        fmtVal(); subs.add(fmtVal);
        inp.addEventListener("input", () => setState({ [key]: Number(inp.value) }));
        node.append(top, inp);
      } else if (kind === "toggle" || kind === "switch") {
        const key = String(n.bind || n.name || "on");
        if (state[key] === undefined) state[key] = Boolean(n.value);
        node = el("div", "oui-toggle-row");
        const tx = el("div", "oui-list-main");
        tx.append(el("b", null, n.label || key));
        if (n.description) tx.append(el("small", null, n.description));
        const btn = el("button", "oui-toggle-btn");
        btn.type = "button"; btn.setAttribute("role", "switch");
        btn.setAttribute("aria-label", n.label || key);
        btn.append(el("i"));
        const upd = () => btn.setAttribute("aria-checked", String(Boolean(state[key])));
        upd(); subs.add(upd);
        btn.addEventListener("click", () => setState({ [key]: !state[key] }));
        node.append(tx, btn);
      } else if (kind === "select" || kind === "segmented") {
        const key = String(n.bind || n.name || "choice");
        const opts = (n.options || []).map(o => typeof o === "string" ? { label: o, value: o } : o);
        if (state[key] === undefined && opts.length) state[key] = opts[0].value;
        node = el("div", "oui-ctrl");
        if (n.label) node.append(el("label", "oui-metric-lbl", n.label));
        const seg = el("div", "oui-seg");
        const btns = opts.map(o => {
          const b = el("button", "oui-seg-btn", o.label || String(o.value));
          b.type = "button";
          b.addEventListener("click", () => setState({ [key]: o.value }));
          seg.append(b);
          return [b, o.value];
        });
        const upd = () => btns.forEach(([b, v]) => b.classList.toggle("on", state[key] == v));
        upd(); subs.add(upd);
        node.append(seg);
      } else if (kind === "input") {
        const key = String(n.bind || n.name || "q");
        if (state[key] === undefined) state[key] = n.value != null ? String(n.value) : "";
        node = el("div", "oui-ctrl");
        if (n.label) node.append(el("label", "oui-metric-lbl", n.label));
        const inp = el("input", "oui-input");
        inp.type = n.inputType === "number" ? "number" : "text";
        inp.placeholder = n.placeholder || "";
        inp.value = String(state[key]);
        inp.addEventListener("input", () => setState({ [key]: n.inputType === "number" ? Number(inp.value) : inp.value }));
        node.append(inp);
      } else if (kind === "tabs") {
        const panels = n.tabs || n.panels || [];
        const key = String(n.bind || ("_tab_" + Math.random().toString(36).slice(2, 6)));
        if (state[key] === undefined && panels.length) state[key] = panels[0].id || panels[0].label || "0";
        node = el("div", "oui-tabs");
        const bar = el("div", "oui-tab-bar");
        const bodyWrap = el("div", "oui-stack");
        const tabPairs = panels.map((p, idx) => {
          const id = p.id || p.label || String(idx);
          const tb = el("button", "oui-tab", p.label || `Tab ${idx + 1}`);
          tb.type = "button";
          tb.addEventListener("click", () => setState({ [key]: id }));
          bar.append(tb);
          const pane = el("div", "oui-stack");
          for (const ch of (p.children || [])) { const cn = renderNode(ch, depth + 1); if (cn) pane.append(cn); }
          bodyWrap.append(pane);
          return [id, tb, pane];
        });
        const upd = () => {
          tabPairs.forEach(([id, tb, pane]) => {
            const on = state[key] == id;
            tb.classList.toggle("on", on);
            pane.hidden = !on;
          });
        };
        upd(); subs.add(upd);
        node.append(bar, bodyWrap);
      } else if (kind === "chart") {
        node = renderChart(n, state, subs);
      } else if (kind === "table") {
        node = renderTable(n, state, subs);
      } else if (kind === "list") {
        node = el("div", "oui-list");
        for (const it of (n.items || [])) {
          const url = it.url ? safeUrl(it.url) : null;
          const clickable = Boolean(url || it.action || it.prompt);
          const row = el(url ? "a" : clickable ? "button" : "div", "oui-list-item");
          if (url) { row.href = url; if (/^https:/.test(url)) { row.target = "_blank"; row.rel = "noopener noreferrer"; } }
          else if (clickable) { row.type = "button"; row.addEventListener("click", () => runAction(it.action || { prompt: it.prompt })); }
          const main = el("div", "oui-list-main");
          const b = el("b"); bindText(b, it.title || it.label || ""); main.append(b);
          if (it.subtitle || it.detail) { const sm = el("small"); bindText(sm, it.subtitle || it.detail); main.append(sm); }
          row.append(main);
          if (it.value != null || it.badge) {
            const tr = el("span", it.badge ? "oui-badge" : "oui-list-trail");
            bindText(tr, String(it.badge || it.value));
            row.append(tr);
          }
          node.append(row);
        }
      } else if (kind === "accordion") {
        node = el("div", "oui-acc");
        let open = Boolean(n.open);
        const sum = el("button", "oui-acc-sum");
        sum.type = "button";
        const t = el("span"); bindText(t, n.title || "Details");
        const ch = el("span", null, open ? "▴" : "▾");
        sum.append(t, ch);
        const body = el("div", "oui-acc-body oui-stack");
        body.hidden = !open;
        for (const c of (n.children || [])) { const cn = renderNode(c, depth + 1); if (cn) body.append(cn); }
        sum.addEventListener("click", () => { open = !open; body.hidden = !open; ch.textContent = open ? "▴" : "▾"; });
        node.append(sum, body);
      } else if (kind === "steps") {
        node = el("div", "cards-steps");
        for (const st of (n.steps || [])) {
          const sName = ["done", "active", "pending", "failed", "skipped"].includes(st.state) ? st.state : "pending";
          const row = el("div", "cards-step " + sName);
          const dot = el("span", "cards-dot", sName === "done" ? "✓" : sName === "failed" ? "!" : "");
          const tx = el("div", "cards-stxt");
          const b = el("span"); bindText(b, st.text || st.title || ""); tx.append(b);
          if (st.detail) { const sm = el("small"); bindText(sm, st.detail); tx.append(sm); }
          row.append(dot, tx);
          node.append(row);
        }
      } else if (kind === "button") {
        const u = n.url ? safeUrl(n.url) : null;
        const v = ["primary", "danger", "ghost"].includes(n.variant) ? " " + n.variant : "";
        node = el(u ? "a" : "button", "oui-btn" + v);
        bindText(node, n.label || "Action");
        if (u) { node.href = u; if (/^https:/.test(u)) { node.target = "_blank"; node.rel = "noopener noreferrer"; } }
        else {
          node.type = "button";
          node.addEventListener("click", () => runAction(n.action || (n.set ? { set: n.set } : n.prompt ? { prompt: n.prompt } : null)));
        }
      } else if (kind === "buttonrow" || kind === "actions") {
        node = el("div", "oui-btns");
        for (const b of (n.buttons || n.children || [])) {
          const bn = renderNode(Object.assign({ type: "button" }, b), depth + 1);
          if (bn) node.append(bn);
        }
      } else if (kind === "image") {
        const src = safeImg(n.src);
        if (src) {
          node = el("img", "oui-img");
          node.src = src; node.alt = n.alt || ""; node.loading = "lazy";
        }
      }

      if (node && n.when) {
        const updVis = () => { node.hidden = !evalExpr(n.when, state); };
        updVis(); subs.add(updVis);
      }
      return node;
    }

    const wrap = el("div", "oui-card");
    if (spec.title || spec.kicker || spec.subtitle || spec.badge) {
      const head = el("div", "oui-card-head");
      const htxt = el("div", "oui-card-htxt");
      if (spec.kicker) { const k = el("div", "oui-kicker"); bindText(k, spec.kicker); htxt.append(k); }
      if (spec.title) { const t = el("div", "oui-title"); bindText(t, spec.title); htxt.append(t); }
      if (spec.subtitle) { const s = el("div", "oui-sub"); bindText(s, spec.subtitle); htxt.append(s); }
      head.append(htxt);
      if (spec.badge) {
        const b = el("span", "oui-badge accent");
        bindText(b, spec.badge);
        head.append(b);
      }
      wrap.append(head);
    }
    const body = el("div", "oui-card-body");
    for (const c of (spec.children || [])) {
      const cn = renderNode(c, 0);
      if (cn) body.append(cn);
    }
    wrap.append(body);
    return wrap;
  }

  // ---------------------------------------------------------------- Interactive SVG Chart (bar, line, area, donut)
  function renderChart(n, state, subs) {
    const wrap = el("div", "oui-chart-wrap");
    const top = el("div", "oui-chart-top");
    const lbl = el("span", "oui-metric-lbl", n.title || "");
    const tip = el("span", "oui-chart-tip", "");
    top.append(lbl, tip);
    wrap.append(top);
    const body = el("div");
    wrap.append(body);

    const kind = String(n.chartType || n.kind || "bar").toLowerCase();
    const prefix = n.prefix || "", suffix = n.suffix || "";

    const draw = () => {
      body.replaceChildren();
      const raw = Array.isArray(n.data) ? n.data : [];
      const pts = raw.map((d, i) => ({
        label: interpolate(d.label != null ? String(d.label) : String(i + 1), state),
        value: evalNum(d.value, state, 0),
        color: d.color || PALETTE[i % PALETTE.length],
      }));
      if (!pts.length) return;

      if (kind === "donut" || kind === "pie") {
        const row = el("div", "oui-donut-row");
        const total = Math.max(0.0001, pts.reduce((a, b) => a + Math.max(0, b.value), 0));
        const s = svgEl("svg", { viewBox: "0 0 120 120", width: "120", height: "120" });
        s.style.cssText = "width:120px;height:120px;flex:none;";
        const r = 44, circ = 2 * Math.PI * r;
        let off = 0;
        const leg = el("div", "oui-donut-leg");
        pts.forEach(p => {
          const v = Math.max(0, p.value);
          const frac = v / total;
          const dash = frac * circ;
          const c = svgEl("circle", {
            cx: 60, cy: 60, r, fill: "none", stroke: p.color, "stroke-width": 16,
            "stroke-dasharray": `${dash.toFixed(1)} ${circ.toFixed(1)}`,
            "stroke-dashoffset": (-off).toFixed(1),
            transform: "rotate(-90 60 60)",
          });
          c.style.cursor = "pointer";
          c.addEventListener("mouseenter", () => { tip.textContent = `${p.label}: ${prefix}${v.toLocaleString()}${suffix} (${Math.round(frac * 100)}%)`; });
          s.append(c);
          off += dash;
          const li = el("div", "oui-leg-item");
          const lf = el("span"); lf.style.cssText = "display:inline-flex;align-items:center;gap:7px;";
          const dt = el("span", "oui-leg-dot"); dt.style.background = p.color;
          lf.append(dt, document.createTextNode(p.label));
          li.append(lf, el("b", null, `${prefix}${v.toLocaleString()}${suffix}`));
          leg.append(li);
        });
        row.append(s, leg);
        body.append(row);
        return;
      }

      const W = 460, H = 152, padL = 8, padR = 8, padT = 12, padB = 24;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const mx = Math.max(1, ...pts.map(p => p.value));
      const mn = Math.min(0, ...pts.map(p => p.value));
      const span = Math.max(1, mx - mn);
      const yOf = v => padT + plotH - ((v - mn) / span) * plotH;

      const s = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "oui-chart-svg" });
      for (let g = 0; g <= 3; g++) {
        const gy = padT + (plotH * g) / 3;
        s.append(svgEl("line", { x1: padL, y1: gy, x2: W - padR, y2: gy, stroke: "rgba(255,255,255,.07)", "stroke-width": 1 }));
      }

      if (kind === "line" || kind === "area") {
        const coords = pts.map((p, i) => [padL + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW), yOf(p.value)]);
        const dLine = coords.map((c, i) => (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1)).join(" ");
        if (kind === "area") {
          const dArea = dLine + ` L${coords[coords.length - 1][0].toFixed(1)} ${padT + plotH} L${coords[0][0].toFixed(1)} ${padT + plotH} Z`;
          s.append(svgEl("path", { d: dArea, fill: "rgba(79,211,255,.16)" }));
        }
        s.append(svgEl("path", { d: dLine, fill: "none", stroke: "#4fd3ff", "stroke-width": 2.4, "stroke-linecap": "round", "stroke-linejoin": "round" }));
        coords.forEach(([cx, cy], i) => {
          const p = pts[i];
          const dot = svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 4.5, fill: "#4fd3ff", stroke: "#0b0b0e", "stroke-width": 2 });
          dot.style.cursor = "pointer";
          dot.addEventListener("mouseenter", () => { tip.textContent = `${p.label}: ${prefix}${p.value.toLocaleString()}${suffix}`; });
          s.append(dot);
          const tx = svgEl("text", { x: cx.toFixed(1), y: H - 6, fill: "rgba(255,255,255,.46)", "font-size": 10.5, "text-anchor": "middle" });
          tx.textContent = p.label.slice(0, 10);
          s.append(tx);
        });
      } else {
        const step = plotW / pts.length;
        const bw = Math.min(44, Math.max(12, step * 0.58));
        pts.forEach((p, i) => {
          const bx = padL + i * step + (step - bw) / 2;
          const by = yOf(Math.max(0, p.value));
          const bh = Math.max(3, (padT + plotH) - by);
          const rect = svgEl("rect", { x: bx.toFixed(1), y: by.toFixed(1), width: bw.toFixed(1), height: bh.toFixed(1), rx: 5, fill: p.color, opacity: "0.86", class: "oui-chart-bar" });
          rect.addEventListener("mouseenter", () => { tip.textContent = `${p.label}: ${prefix}${p.value.toLocaleString()}${suffix}`; });
          s.append(rect);
          const tx = svgEl("text", { x: (bx + bw / 2).toFixed(1), y: H - 6, fill: "rgba(255,255,255,.46)", "font-size": 10.5, "text-anchor": "middle" });
          tx.textContent = p.label.slice(0, 10);
          s.append(tx);
        });
      }
      body.append(s);
    };
    draw();
    subs.add(draw);
    return wrap;
  }

  // ---------------------------------------------------------------- Interactive Sortable/Searchable Data Table
  function renderTable(n, state, subs) {
    const wrap = el("div", "oui-stack");
    const cols = Array.isArray(n.columns) ? n.columns : [];
    const baseRows = Array.isArray(n.rows) ? n.rows : [];
    let sortCol = -1, sortDir = 1, query = "";

    if (n.title || baseRows.length > 4) {
      const bar = el("div", "oui-tbl-tools");
      bar.append(el("span", "oui-metric-lbl", n.title || `${baseRows.length} rows`));
      if (baseRows.length > 4) {
        const q = el("input", "oui-input oui-tbl-search");
        q.type = "search"; q.placeholder = "Filter rows…"; q.setAttribute("aria-label", "Filter table rows");
        q.addEventListener("input", () => { query = q.value.trim().toLowerCase(); paint(); });
        bar.append(q);
      }
      wrap.append(bar);
    }
    const sc = el("div", "oui-tbl-wrap");
    const tbl = el("table", "oui-tbl");
    sc.append(tbl);
    wrap.append(sc);

    const paint = () => {
      tbl.replaceChildren();
      const resolved = baseRows.map(r => r.map(c => (typeof c === "string" && (c.includes("{{") || c.startsWith("="))) ? interpolate(c, state) : c));
      let rows = query ? resolved.filter(r => r.some(c => String(c).toLowerCase().includes(query))) : resolved.slice();
      if (sortCol >= 0) {
        rows.sort((a, b) => {
          const av = a[sortCol], bv = b[sortCol];
          const an = Number(String(av).replace(/[$,%\s,]/g, "")), bn = Number(String(bv).replace(/[$,%\s,]/g, ""));
          if (Number.isFinite(an) && Number.isFinite(bn) && String(av).trim() !== "" && String(bv).trim() !== "") return (an - bn) * sortDir;
          return String(av).localeCompare(String(bv)) * sortDir;
        });
      }
      const isNumCol = cols.map((_, ci) => resolved.length > 0 && resolved.every(r => typeof r[ci] === "number" || /^[-+$]?\d[\d,.]*%?$/.test(String(r[ci] || "").trim())));
      const thead = el("thead"), hr = el("tr");
      cols.forEach((c, ci) => {
        const th = el("th", isNumCol[ci] ? "num" : null);
        const arrow = sortCol === ci ? (sortDir > 0 ? " ↑" : " ↓") : "";
        th.textContent = String(c) + arrow;
        th.addEventListener("click", () => {
          if (sortCol === ci) sortDir *= -1; else { sortCol = ci; sortDir = 1; }
          paint();
        });
        hr.append(th);
      });
      thead.append(hr);
      const tbody = el("tbody");
      for (const r of rows) {
        const tr = el("tr");
        r.forEach((cell, ci) => {
          const td = el("td", isNumCol[ci] ? "num" : null, cell == null ? "" : String(cell));
          tr.append(td);
        });
        tbody.append(tr);
      }
      tbl.append(thead, tbody);
    };
    paint();
    subs.add(paint);
    return wrap;
  }

  // Register as native Theta card type "ui"
  if (T.card) T.card("ui", c => renderUI(c));

  // Inline ```openui code fence compiler: turns fenced JSON OpenUI specs directly into live interactive cards
  if (T.decorate) {
    T.decorate((m, row) => {
      if (!m || m.role !== "assistant" || !row) return;
      const pres = row.querySelectorAll("pre");
      pres.forEach(pre => {
        const code = pre.querySelector("code");
        if (!code) return;
        const cls = (code.className || "").toLowerCase();
        const raw = (code.textContent || "").trim();
        if (!cls.includes("openui") && !raw.startsWith('{"openui"')) return;
        try {
          const parsed = JSON.parse(raw);
          const spec = parsed.openui && typeof parsed.openui === "object" ? parsed.openui : parsed;
          if (spec && Array.isArray(spec.children)) {
            const card = renderUI(spec);
            card.classList.add("card");
            pre.replaceWith(card);
          }
        } catch {}
      });
    });
  }

  window.ThetaOpenUI = { render: renderUI, evalExpr, interpolate, renderTable, renderChart };
})();

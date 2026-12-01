/* artifact renderers: one shared kind renderer for every place an artifact opens —
 * the workspace sheet (web/features/workspace.js renderArtifactSheet), the Projects >
 * Artifacts tab and Main Chat cards. Rendering lives here, not in workspace.js, because
 * the sheet chrome (version switcher, revision, Copy/Export, Save to Context, Run in
 * Background) is workspace.js's job and the kind body is shared. DOM nodes only, never
 * raw HTML strings with server or model text (artifact content is untrusted): text goes
 * through textContent, the HTML preview through an iframe's srcdoc property.
 * Entry: T.renderArtifactContent(kind, content, artifact) -> DOM node for the sheet body.
 * Table parsing is exposed as T.parseArtifactTable(content) for tests. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;

  const style = document.createElement("style");
  style.textContent = `
/* Artifact renderers (web/features/artifacts.js): #000 OLED dark glass, hairlines. All art- scoped. */
.art-view-toggle { display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.05);
  border: 1px solid rgba(255,255,255,.08); margin-bottom: 12px; }
.art-view-toggle button { flex: 1; min-width: 0; border: 0; border-radius: 999px; padding: 8px 4px; background: none;
  color: var(--text-2); font: inherit; font-size: var(--fs-sm); font-weight: 600; white-space: nowrap; }
.art-view-toggle button.on { background: rgba(255,255,255,.14); color: var(--text); }
.art-html { display: flex; flex-direction: column; gap: 0; min-width: 0; }
.art-html-preview { display: block; width: 100%; height: 55vh; min-height: 340px; border: 1px solid rgba(255,255,255,.08);
  border-radius: 14px; background: #fff; margin: 0 0 12px; }
.art-html-code { white-space: pre; overflow: auto; font: 13px/1.55 ui-monospace, "SF Mono", Menlo, monospace;
  background: #0a0a0c; border: 1px solid rgba(255,255,255,.08); border-radius: 14px; padding: 14px; margin: 0 0 12px;
  max-width: 100%; box-sizing: border-box; }
/* tables: the §2 dark-glass style, shared with markdown pipe-tables (.art-md .md-table) */
.art-table, .art-md .md-table { overflow-x: auto; -webkit-overflow-scrolling: touch; margin: 0 0 12px; max-width: 100%;
  border: 1px solid rgba(255,255,255,.08); border-radius: 14px; box-sizing: border-box; }
.art-table table, .art-md .md-table table { border-collapse: collapse; font-size: var(--fs-body); min-width: 100%; margin: 0; }
.art-table th, .art-table td, .art-md .md-table th, .art-md .md-table td { text-align: left; padding: 8px 12px;
  border-bottom: 1px solid rgba(255,255,255,.08); vertical-align: top; white-space: nowrap; }
.art-table thead th, .art-md .md-table thead th { position: sticky; top: 0; z-index: 1;
  background: rgba(255,255,255,.06); font-weight: 650; }
.art-table tbody tr:nth-child(even) td, .art-md .md-table tbody tr:nth-child(even) td { background: rgba(255,255,255,.02); }
.art-table tbody tr:last-child td, .art-md .md-table tbody tr:last-child td { border-bottom: 0; }
/* code viewer */
.art-code-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.art-lang { font-size: var(--fs-2xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2);
  background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.08); border-radius: 999px; padding: 3px 8px; }
.art-code { margin: 0 0 12px; background: #0a0a0c; border: 1px solid rgba(255,255,255,.08); border-radius: 14px;
  padding: 12px 0; overflow-x: auto; max-width: 100%; box-sizing: border-box;
  font: 13px/1.55 ui-monospace, "SF Mono", Menlo, monospace; color: var(--text); }
.art-code code { display: block; }
.art-line { display: block; white-space: pre; padding: 0 12px 0 0; }
.art-ln { display: inline-block; position: sticky; left: 0; width: 2.5em; margin-right: 12px; padding-left: 12px;
  text-align: right; color: var(--muted); background: #0a0a0c; user-select: none; -webkit-user-select: none; }
.art-kw { color: #7dd3fc; } .art-str { color: #9ece8f; } .art-com { color: #6b7280; font-style: italic; } .art-num { color: #fbbf24; }
/* markdown artifacts: the md() output, unscoped from .msg so tables/code scroll in their own box */
.art-md { min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-body); line-height: 1.5; }
.art-md p { margin: 0 0 8px; } .art-md p:last-child { margin-bottom: 0; }
.art-md h1 { margin: 10px 0 4px; font-size: var(--fs-lg); font-weight: 700; line-height: 1.3; }
.art-md h1:first-child, .art-md h2:first-child, .art-md h3:first-child { margin-top: 0; }
.art-md h2 { margin: 8px 0 4px; font-size: var(--fs-body); font-weight: 650; }
.art-md h3 { margin: 8px 0 2px; font-size: var(--fs-s); font-weight: 650; letter-spacing: .03em; text-transform: uppercase; color: var(--muted); }
.art-md ul, .art-md ol { margin: 0 0 8px; padding-left: 20px; }
.art-md pre { margin: 8px 0 0; padding: 10px 12px; background: #1a1a1a; border-radius: var(--r-m); overflow-x: auto; max-width: 100%; box-sizing: border-box; }
.art-md pre code { background: none; padding: 0; font-size: var(--fs-s); white-space: pre; }
.art-md code { font: 0.8529rem/1.3 ui-monospace, "SF Mono", Menlo, monospace; background: #313131; border-radius: var(--r-xs); padding: 1px 5px; }
.art-md .md-code pre { margin: 0; }
`;
  document.head.append(style);

  const copyText = async (text, okMsg) => {
    try { await navigator.clipboard.writeText(text || ""); T.toast(okMsg || "Copied."); return true; }
    catch (e) { T.toast("Couldn't copy."); return false; }
  };

  // ---- html: live sandboxed preview + code toggle --------------------------------
  // The iframe is only ever mounted in the full-screen sheet, never in the inline
  // thread card (artifactCard stays title + kind · vN + summary + Open Artifact pill).
  function renderHtml(content) {
    const wrap = el("div", "art-html");
    const toggle = el("div", "art-view-toggle");
    toggle.setAttribute("role", "group"); toggle.setAttribute("aria-label", "Artifact view");
    const prevBtn = el("button", "on", "Preview"); prevBtn.type = "button"; prevBtn.setAttribute("data-art-view", "preview");
    const codeBtn = el("button", null, "Code"); codeBtn.type = "button"; codeBtn.setAttribute("data-art-view", "code");
    toggle.append(prevBtn, codeBtn);
    const frame = el("iframe", "art-html-preview");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("srcdoc", content);
    frame.srcdoc = content; // DOM property too, never innerHTML: the source stays inert text until the sandbox runs it
    frame.setAttribute("title", "Artifact preview");
    const codePre = el("pre", "art-html-code", content); codePre.hidden = true;
    const show = which => {
      const preview = which === "preview";
      frame.hidden = !preview; codePre.hidden = preview;
      prevBtn.classList.toggle("on", preview); codeBtn.classList.toggle("on", !preview);
      prevBtn.setAttribute("aria-pressed", String(preview)); codeBtn.setAttribute("aria-pressed", String(!preview));
    };
    prevBtn.setAttribute("aria-pressed", "true"); codeBtn.setAttribute("aria-pressed", "false");
    prevBtn.addEventListener("click", () => show("preview"));
    codeBtn.addEventListener("click", () => show("code"));
    wrap.append(toggle, frame, codePre);
    return wrap;
  }

  // ---- tables: JSON / pipe-table / CSV -> {headers, rows} -------------------------
  function parseCsv(text) {
    const rows = [];
    let row = [], field = "", quoted = false, i = 0;
    const pushField = () => { row.push(field); field = ""; };
    const pushRow = () => { pushField(); rows.push(row); row = []; };
    while (i < text.length) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; }
          else { quoted = false; i++; }
        } else { field += c; i++; }
      } else if (c === '"' && !field) { quoted = true; i++; }
      else if (c === ",") { pushField(); i++; }
      else if (c === "\r") { i++; }
      else if (c === "\n") { pushRow(); i++; }
      else { field += c; i++; }
    }
    if (field || row.length) pushRow();
    return rows.filter(r => r.length > 1 || (r.length === 1 && r[0].trim() !== ""));
  }
  const isSepRow = cells => cells.length && cells.every(c => /^:?-+:?$/.test(c));
  function parseArtifactTable(content) {
    const text = String(content == null ? "" : content).trim();
    if (!text) return null;
    if (text[0] === "[") {
      try {
        const data = JSON.parse(text);
        if (Array.isArray(data) && data.length) {
          if (data.every(r => r && typeof r === "object" && !Array.isArray(r))) {
            const headers = [];
            for (const r of data) for (const k of Object.keys(r)) if (!headers.includes(k)) headers.push(k);
            return {headers, rows: data.map(r => headers.map(h => String(r[h] == null ? "" : r[h])))};
          }
          if (data.every(r => Array.isArray(r))) {
            return {headers: data[0].map(String), rows: data.slice(1).map(r => r.map(String))};
          }
        }
      } catch (e) { /* not JSON: fall through to pipe/CSV */ }
    }
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const pipeLines = lines.filter(l => l.includes("|"));
    if (pipeLines.length) {
      const cells = r => r.replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
      const header = cells(pipeLines[0]);
      let body = pipeLines.slice(1);
      if (body.length && isSepRow(cells(body[0]))) body = body.slice(1);
      if (header.length > 1 || body.length) return {headers: header, rows: body.map(cells)};
    }
    const csv = parseCsv(text);
    if (csv.length) return {headers: csv[0], rows: csv.slice(1)};
    return null;
  }
  function tableToCSV(parsed) {
    const q = v => { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return [parsed.headers, ...parsed.rows].map(r => r.map(q).join(",")).join("\n");
  }
  function renderTable(parsed) {
    const box = el("div", "art-table");
    const table = el("table");
    const thead = el("thead"), hr = el("tr");
    for (const h of parsed.headers) hr.append(el("th", null, h));
    thead.append(hr); table.append(thead);
    const tbody = el("tbody");
    for (const r of parsed.rows) {
      const tr = el("tr");
      for (let i = 0; i < parsed.headers.length; i++) tr.append(el("td", null, r[i] == null ? "" : r[i]));
      tbody.append(tr);
    }
    table.append(tbody); box.append(table);
    return box;
  }

  // ---- code: line numbers + lightweight highlighting ------------------------------
  // No language field on the server record (server/workspaces.py: id, title, version,
  // kind, content, source_files only), so the language comes from a.language / a.lang,
  // a ```lang fence wrapping the content, or the title's file extension (fizzbuzz.py
  // is python). The badge renders only when known.
  const TITLE_LANG = {py: "python", js: "javascript", mjs: "javascript", jsx: "javascript", ts: "typescript",
    tsx: "typescript", html: "html", htm: "html", css: "css", json: "json", md: "markdown", sh: "shell",
    bash: "shell", zsh: "shell", rb: "ruby", go: "go", rs: "rust", java: "java", c: "c", h: "c", cpp: "c++",
    cc: "c++", cs: "csharp", php: "php", sql: "sql", yml: "yaml", yaml: "yaml", xml: "xml", swift: "swift",
    kt: "kotlin", lua: "lua", pl: "perl", r: "r"};
  function artifactLanguage(a, content) {
    if (a) {
      const direct = a.language || a.lang;
      if (typeof direct === "string" && direct.trim()) return direct.trim();
    }
    const fence = /^\s*```\s*([A-Za-z0-9_+-]+)/.exec(String(content || ""));
    if (fence) return fence[1];
    const title = a && typeof a.title === "string" ? a.title : "";
    const ext = /\.([A-Za-z0-9]+)\s*$/.exec(title);
    if (ext) return TITLE_LANG[ext[1].toLowerCase()] || ext[1].toLowerCase();
    return "";
  }
  function stripFence(content) {
    const text = String(content || "");
    const m = /^\s*```[^\n]*\n?/.exec(text);
    if (!m) return text;
    const body = text.slice(m[0].length).replace(/\s*```\s*$/, "");
    return body;
  }
  const KEYWORDS = new Set(("const let var function return if else for while do switch case break continue new class extends " +
    "import from export default try catch finally throw async await yield typeof instanceof in of null true false " +
    "undefined this super static get set void delete def print lambda pass raise except with as global nonlocal " +
    "assert del and or not is None True False elif endif echo local readonly").split(" "));
  // One line, one pass: strings, then // and # comments, then numbers, then keywords.
  // A # or // inside a string is consumed by the string alternative first, so it is
  // never mistaken for a comment. /* */ block comments span lines via blockState.
  const TOKEN = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\\n]|\\.)*`|\/\/[^\n]*|#[^\n]*|\/\*.*?\*\/|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  function highlightLine(line, lc, blockState) {
    if (blockState.inBlock) {
      const end = line.indexOf("*/");
      if (end < 0) { lc.append(el("span", "art-com", line)); return; }
      lc.append(el("span", "art-com", line.slice(0, end + 2)));
      blockState.inBlock = false; line = line.slice(end + 2);
      if (!line) return;
    }
    const start = line.indexOf("/*");
    if (start >= 0 && line.indexOf("*/", start + 2) < 0) {
      highlightTokens(line.slice(0, start), lc);
      lc.append(el("span", "art-com", line.slice(start)));
      blockState.inBlock = true; return;
    }
    highlightTokens(line, lc);
  }
  function highlightTokens(line, lc) {
    let last = 0, m;
    const re = new RegExp(TOKEN.source, "g");
    while ((m = re.exec(line))) {
      if (m.index > last) lc.append(line.slice(last, m.index));
      const tok = m[0];
      if (tok[0] === '"' || tok[0] === "'" || tok[0] === "`") lc.append(el("span", "art-str", tok));
      else if (tok.startsWith("//") || tok.startsWith("#") || (tok.startsWith("/*"))) lc.append(el("span", "art-com", tok));
      else if (/^\d/.test(tok)) lc.append(el("span", "art-num", tok));
      else if (KEYWORDS.has(tok)) lc.append(el("span", "art-kw", tok));
      else lc.append(tok);
      last = re.lastIndex;
    }
    if (last < line.length) lc.append(line.slice(last));
  }
  function renderCode(content, a) {
    const lang = artifactLanguage(a, content);
    const src = stripFence(content);
    const wrap = el("div", "art-code-wrap");
    if (lang) {
      const head = el("div", "art-code-head");
      head.append(el("span", "art-lang", lang));
      wrap.append(head);
    }
    const pre = el("pre", "art-code");
    const code = el("code");
    const lines = src.replace(/\r\n?/g, "\n").split("\n");
    const blockState = {inBlock: false};
    lines.forEach((line, i) => {
      const lineEl = el("span", "art-line");
      lineEl.append(el("span", "art-ln", String(i + 1)));
      const lc = el("span", "art-lc");
      if (line) highlightLine(line, lc, blockState);
      else lc.append("\u00a0"); // an empty line still keeps its height
      lineEl.append(lc);
      code.append(lineEl);
    });
    pre.append(code);
    wrap.append(pre);
    return wrap;
  }

  // ---- entry -----------------------------------------------------------------------
  // The sheet body node for one artifact. Unknown kinds keep the old plain <pre>.
  function renderArtifactContent(kind, content, artifact) {
    const text = String(content == null ? "" : content);
    if (kind === "html") return renderHtml(text);
    if (kind === "table") {
      const parsed = parseArtifactTable(text);
      if (parsed) return renderTable(parsed);
    }
    if (kind === "code") return renderCode(text, artifact || {});
    if (kind === "markdown" && typeof T.md === "function") {
      const wrap = el("div", "art-md");
      // realHeadings: the sheet shows true h1/h2 levels; chat keeps md()'s flat h3/h4/h5
      wrap.append(T.md(text, false, null, {realHeadings: true}));
      return wrap;
    }
    return el("pre", "ws-acontent", text);
  }
  // Extra buttons for the sheet's .ws-aactions row (workspace.js appends them next to
  // Copy/Export). Only the kinds that have something to copy return one.
  function artifactSheetActions(kind, content, artifact) {
    const out = [];
    const text = String(content == null ? "" : content);
    if (kind === "table") {
      const parsed = parseArtifactTable(text);
      if (parsed) {
        const b = el("button", "ws-pill art-copy-csv", "Copy CSV"); b.type = "button";
        b.addEventListener("click", () => { copyText(tableToCSV(parsed), "Copied as CSV."); });
        out.push(b);
      }
    }
    if (kind === "code") {
      const b = el("button", "ws-pill art-copy", "Copy code"); b.type = "button";
      b.addEventListener("click", () => { copyText(stripFence(text), "Copied."); });
      out.push(b);
    }
    return out;
  }

  T.renderArtifactContent = renderArtifactContent;
  T.artifactSheetActions = artifactSheetActions;
  T.parseArtifactTable = parseArtifactTable;
  window.ThetaArtifacts = {renderArtifactContent, artifactSheetActions, parseArtifactTable, tableToCSV, artifactLanguage};
})();

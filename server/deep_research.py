"""Theta Built-in Deep Research Engine (4-stage multi-query cited research).

Pipeline:
  1. Decompose  : structured_json breaks the topic into 3-5 targeted sub-queries
  2. Gather     : parallel web searches + lightweight text extraction on top primary URLs
  3. Gap-Check  : (deep mode) identifies missing facts/numbers and runs 1-2 follow-up queries
  4. Synthesize : writes a structured, inline-cited [n] Markdown report, saves it on disk,
                  and populates ctx["sources"] so Theta UI renders clickable citations.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import html
import os
import re
import time
import urllib.request
from pathlib import Path

from . import models

_TAG_RX = re.compile(r"<(script|style|noscript|svg|head)[^>]*>.*?</\1>", re.I | re.S)
_HTML_RX = re.compile(r"<[^>]+>")
_WS_RX = re.compile(r"\s+")

_PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "queries": {
            "type": "array",
            "items": {"type": "string"},
            "minItems": 2,
            "maxItems": 5,
        },
        "angles": {
            "type": "array",
            "items": {"type": "string"},
        },
    },
    "required": ["queries"],
}

_GAP_SCHEMA = {
    "type": "object",
    "properties": {
        "follow_up_queries": {
            "type": "array",
            "items": {"type": "string"},
            "maxItems": 2,
        },
        "missing": {"type": "string"},
    },
    "required": ["follow_up_queries"],
}


def _reports_dir() -> Path:
    base = Path(os.environ.get("PROTOS_DATA") or (Path.home() / ".local/share/theta-protos"))
    d = base / "research"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (text or "research").lower()).strip("-")
    return (s or "research")[:48]


def _fetch_page_text(url: str, max_chars: int = 2800, timeout: float = 8.0) -> str:
    """Lightweight ad-free HTML text extraction for primary sources."""
    if not url or not url.startswith(("http://", "https://")):
        return ""
    if any(url.lower().endswith(ext) for ext in (".pdf", ".png", ".jpg", ".jpeg", ".mp4", ".zip")):
        return ""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) ThetaResearch/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if "text/" not in ctype and "json" not in ctype and "xml" not in ctype:
                return ""
            raw = resp.read(220_000).decode("utf-8", errors="replace")
        cleaned = _TAG_RX.sub(" ", raw)
        cleaned = _HTML_RX.sub(" ", cleaned)
        cleaned = html.unescape(cleaned)
        cleaned = _WS_RX.sub(" ", cleaned).strip()
        return cleaned[:max_chars]
    except Exception:
        return ""


def _decompose(topic: str, depth: str) -> list[str]:
    n = 5 if depth == "deep" else 3
    try:
        plan = models.structured_json(
            prompt=(
                f"Break this research topic into {n} distinct, high-signal web search queries "
                f"(specific keywords, benchmarks, primary docs, comparisons, recent dates):\n\nTopic: {topic}"
            ),
            schema=_PLAN_SCHEMA,
            system="You are a senior research planner. Output compact, non-overlapping web search queries.",
            max_tokens=320,
            timeout=25.0,
        )
        qs = [str(q).strip() for q in (plan.get("queries") or []) if str(q).strip()]
        if qs:
            return qs[:n]
    except Exception:
        pass
    # Deterministic fallback
    base = topic.strip()
    qs = [base, f"{base} comparison benchmarks", f"{base} official documentation"]
    return qs[:n]


def _search_many(queries: list[str], max_per_query: int = 5) -> list[dict]:
    from . import router
    if not router.search_live():
        return []
    out = []
    seen = set()

    def _one(q):
        try:
            _blk, srcs = router.search_context(q, max_results=max_per_query)
            return q, srcs or []
        except Exception:
            return q, []

    with ThreadPoolExecutor(max_workers=min(4, max(1, len(queries)))) as pool:
        futs = [pool.submit(_one, q) for q in queries]
        for fut in as_completed(futs):
            q, srcs = fut.result()
            for s in srcs:
                url = (s.get("url") or "").strip()
                if not url or url in seen:
                    continue
                seen.add(url)
                out.append({
                    "title": (s.get("title") or url)[:140],
                    "url": url,
                    "snippet": (s.get("snippet") or s.get("content") or "")[:500],
                    "query": q,
                })
    return out


def _enrich_top_sources(sources: list[dict], limit: int = 4) -> None:
    targets = sources[:limit]
    if not targets:
        return
    with ThreadPoolExecutor(max_workers=min(4, len(targets))) as pool:
        futs = {pool.submit(_fetch_page_text, s["url"]): s for s in targets}
        for fut in as_completed(futs):
            s = futs[fut]
            txt = fut.result()
            if txt and len(txt) > len(s.get("snippet") or ""):
                s["extract"] = txt[:2200]


def run_deep_research(topic: str, depth: str = "standard", ctx: dict = None) -> dict:
    """Execute the 4-stage Deep Research pipeline and return {topic, report, sources, saved_path}."""
    topic = str(topic or "").strip()
    if not topic:
        raise ValueError("topic is required")
    depth = "deep" if str(depth or "").strip().lower() == "deep" else "standard"
    t0 = time.monotonic()

    # 1. Decompose
    queries = _decompose(topic, depth)
    # 2. Parallel Gather
    sources = _search_many(queries, max_per_query=5 if depth == "deep" else 4)
    if not sources:
        return {
            "topic": topic,
            "report": "Live web search is not configured or returned no results for this topic.",
            "sources": [],
            "saved_path": "",
            "elapsed_s": round(time.monotonic() - t0, 1),
        }

    # 3. Gap-check & follow-up (deep mode)
    if depth == "deep" and len(sources) >= 2:
        brief_list = "\n".join(f"- {s['title']}: {s['snippet'][:180]}" for s in sources[:10])
        try:
            gap = models.structured_json(
                prompt=(
                    f"Topic: {topic}\n\nInitial findings:\n{brief_list}\n\n"
                    "Identify up to 2 follow-up web queries for any missing primary numbers, benchmarks, or contradictions."
                ),
                schema=_GAP_SCHEMA,
                system="You verify research completeness. Return empty list if coverage is already strong.",
                max_tokens=220,
                timeout=20.0,
            )
            fqs = [str(q).strip() for q in (gap.get("follow_up_queries") or []) if str(q).strip()][:2]
            if fqs:
                more = _search_many(fqs, max_per_query=4)
                have = {s["url"] for s in sources}
                sources.extend(s for s in more if s["url"] not in have)
        except Exception:
            pass

    # Enrich top primary pages
    _enrich_top_sources(sources, limit=4 if depth == "deep" else 2)

    # Register into turn ctx["sources"] so Theta UI turns [n] into clickable citations
    if isinstance(ctx, dict):
        have = {s["url"] for s in ctx.setdefault("sources", [])}
        ctx["sources"].extend({"title": s["title"], "url": s["url"]} for s in sources[:12] if s["url"] not in have)
        pos = {s["url"]: i for i, s in enumerate(ctx["sources"], 1)}
    else:
        pos = {s["url"]: i for i, s in enumerate(sources[:12], 1)}

    # Build compact evidence dossier (bounded so <=20B local models stay sharp)
    dossier_lines = []
    for s in sources[:12]:
        num = pos.get(s["url"], 1)
        body = (s.get("extract") or s.get("snippet") or "")[:900]
        dossier_lines.append(f"[{num}] {s['title']} ({s['url']})\n{body}")
    dossier = "\n\n".join(dossier_lines)[:9500]

    # 4. Synthesize report
    avail = models.available()
    prov = "local" if "local" in avail else (avail[0] if avail else None)
    report = ""
    if prov:
        try:
            report = models.complete(
                prov,
                models.default_model(prov),
                [
                    {
                        "role": "system",
                        "content": (
                            "You are Theta's Deep Research synthesizer. Write a clear, high-signal Markdown report "
                            "grounded ONLY in the provided numbered sources. Cite claims inline with [n]. "
                            "Structure: ## Bottom Line (2-3 sentences), ## Key Findings (concise bullets), "
                            "## Trade-offs & Details (compact table or bullets). Never invent numbers or links."
                        ),
                    },
                    {"role": "user", "content": f"Topic: {topic}\n\nSources:\n{dossier}"},
                ],
                max_tokens=1600,
            ).strip()
        except Exception:
            report = ""
    if not report:
        report = f"## Sources gathered for: {topic}\n\n" + "\n".join(
            f"- [{pos.get(s['url'], i)}] **{s['title']}** — {s['snippet'][:180]} ({s['url']})"
            for i, s in enumerate(sources[:10], 1)
        )

    # Save report artifact to disk
    ts = time.strftime("%Y%m%d-%H%M%S")
    fname = f"{ts}-{_slug(topic)}.md"
    fpath = _reports_dir() / fname
    src_footer = "\n\n## Sources\n" + "\n".join(
        f"- [{pos.get(s['url'], i)}] [{s['title']}]({s['url']})" for i, s in enumerate(sources[:12], 1)
    )
    try:
        fpath.write_text(f"# Deep Research: {topic}\n\n{report}{src_footer}\n", encoding="utf-8")
        saved = str(fpath)
    except OSError:
        saved = ""

    return {
        "topic": topic,
        "depth": depth,
        "queries": queries,
        "report": report,
        "sources": [{"n": pos.get(s["url"], i), "title": s["title"], "url": s["url"]} for i, s in enumerate(sources[:12], 1)],
        "saved_path": saved,
        "elapsed_s": round(time.monotonic() - t0, 1),
    }


def list_reports(limit: int = 20) -> list[dict]:
    d = _reports_dir()
    files = sorted(d.glob("*.md"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    return [{"name": f.name, "path": str(f), "bytes": f.stat().st_size, "mtime": round(f.stat().st_mtime, 1)} for f in files]


def _tool_deep_research(args, ctx):
    res = run_deep_research(args.get("topic") or "", depth=args.get("depth") or "standard", ctx=ctx)
    hdr = f"Deep Research completed in {res['elapsed_s']}s ({len(res['sources'])} sources)"
    if res.get("saved_path"):
        hdr += f" · Saved: {res['saved_path']}"
    return f"{hdr}\n\n{res['report']}"


RESEARCH_TOOLS = [
    {
        "name": "deep_research",
        "risk": "read",
        "description": "Run multi-step, source-cited Deep Research on a topic: decomposes into parallel queries, reads primary sources, verifies gaps, and writes a cited Markdown report saved on disk.",
        "timeout": 120,
        "params": {
            "type": "object",
            "properties": {
                "topic": {"type": "string", "description": "The question, product, technical topic, or comparison to research deeply."},
                "depth": {"type": "string", "enum": ["standard", "deep"], "description": "'standard' (3 queries, fast) or 'deep' (5 queries + gap-check verification pass)."},
            },
            "required": ["topic"],
        },
        "fn": _tool_deep_research,
    },
]


def route_research(req, start):
    from .app import HTTPError, read_json, respond_json
    if req.method == "GET":
        return respond_json(start, {"reports": list_reports()})
    if req.method == "POST":
        body = read_json(req) or {}
        topic = str(body.get("topic") or "").strip()
        if not topic:
            raise HTTPError(400, "topic is required")
        depth = str(body.get("depth") or "standard")
        return respond_json(start, run_deep_research(topic, depth=depth))
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/research": route_research}

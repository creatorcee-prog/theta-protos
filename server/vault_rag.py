"""Local semantic memory search over the linked Obsidian vault using Ollama embeddings.

Uses `nomic-embed-text` (or any configured Ollama embedding model) on http://127.0.0.1:11434 to index
all Markdown files in the user's local Obsidian vault, caching vectors in <PROTOS_DATA>/vault_index.json
keyed by file mtime. Falls back cleanly to fast keyword scoring when Ollama is unavailable.
"""

import json
import math
import os
import re
import threading
import time
import urllib.request
from pathlib import Path

OLLAMA_URL = os.environ.get("OLLAMA_HOST_URL") or "http://127.0.0.1:11434"
EMBED_MODEL = os.environ.get("PROTOS_EMBED_MODEL") or "nomic-embed-text"
CHUNK_CHARS = 900
CHUNK_OVERLAP = 120
MAX_FILES = 400

_lock = threading.Lock()
_cache = {"loaded": False, "path": "", "files": {}}


def _index_file():
    data_dir = Path(os.environ.get("PROTOS_DATA") or (Path.home() / ".local/share/theta-protos"))
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir / "vault_index.json"


def _embed(text):
    """Return embedding vector list[float] from local Ollama, or None if unavailable."""
    try:
        payload = json.dumps({"model": EMBED_MODEL, "prompt": text[:2000]}).encode("utf-8")
        req = urllib.request.Request(
            OLLAMA_URL + "/api/embeddings",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8.0) as r:
            data = json.loads(r.read() or b"{}")
            vec = data.get("embedding")
            if isinstance(vec, list) and vec:
                return vec
    except Exception:
        pass
    return None


def _cosine(a, b):
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return (dot / (na * nb)) if (na and nb) else 0.0


def _strip_frontmatter(text):
    lines = text.splitlines()
    if lines and lines[0].strip() == "---":
        for i in range(1, min(len(lines), 40)):
            if lines[i].strip() == "---":
                return "\n".join(lines[i + 1 :]).strip()
    return text.strip()


def _chunks(text):
    body = _strip_frontmatter(text)
    if not body:
        return []
    if len(body) <= CHUNK_CHARS:
        return [body]
    out, i = [], 0
    while i < len(body) and len(out) < 12:
        part = body[i : i + CHUNK_CHARS].strip()
        if part:
            out.append(part)
        i += CHUNK_CHARS - CHUNK_OVERLAP
    return out


def _load_cache(vault_str):
    if _cache["loaded"] and _cache["path"] == vault_str:
        return
    idx = _index_file()
    if idx.is_file():
        try:
            data = json.loads(idx.read_text(encoding="utf-8"))
            if data.get("vault") == vault_str and isinstance(data.get("files"), dict):
                _cache.update(loaded=True, path=vault_str, files=data["files"])
                return
        except Exception:
            pass
    _cache.update(loaded=True, path=vault_str, files={})


def _save_cache(vault_str):
    try:
        _index_file().write_text(
            json.dumps({"vault": vault_str, "model": EMBED_MODEL, "updated": time.time(), "files": _cache["files"]}),
            encoding="utf-8",
        )
    except Exception:
        pass


def reindex(vault_dir=None, max_new_embeds=60):
    """Incrementally index changed Markdown files in the linked Obsidian vault."""
    if vault_dir is None:
        from . import memory
        vault_dir = memory.obsidian_vault_dir()
    if not vault_dir or not Path(vault_dir).is_dir():
        return {"ok": False, "error": "No local Obsidian vault linked."}
    v = Path(vault_dir).resolve()
    vstr = str(v)
    with _lock:
        _load_cache(vstr)
        files_map = _cache["files"]
        seen = set()
        updated = 0
        embedded = 0
        for md in sorted(v.rglob("*.md"))[:MAX_FILES]:
            rel_parts = md.relative_to(v).parts
            if any(p.startswith(".") for p in rel_parts):
                continue
            rel = str(md.relative_to(v))
            seen.add(rel)
            try:
                mtime = round(md.stat().st_mtime, 2)
            except OSError:
                continue
            entry = files_map.get(rel)
            if entry and entry.get("mtime") == mtime:
                continue
            try:
                raw = md.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            chs = []
            for ch in _chunks(raw):
                vec = _embed(f"{md.stem}\n{ch}") if embedded < max_new_embeds else None
                if vec is not None:
                    embedded += 1
                chs.append({"text": ch, "vec": vec})
            files_map[rel] = {"mtime": mtime, "title": md.stem, "chunks": chs}
            updated += 1
        for stale in [k for k in list(files_map) if k not in seen]:
            files_map.pop(stale, None)
            updated += 1
        if updated:
            _save_cache(vstr)
        total_chunks = sum(len(v.get("chunks") or []) for v in files_map.values())
        vec_chunks = sum(1 for v in files_map.values() for c in (v.get("chunks") or []) if c.get("vec"))
        return {
            "ok": True,
            "vault": vstr,
            "files": len(files_map),
            "chunks": total_chunks,
            "embedded": vec_chunks,
            "updated": updated,
        }


def _keyword_score(query, title, text):
    words = [w for w in re.findall(r"[a-z0-9]{3,}", query.lower()) if w not in ("the", "and", "for", "with", "that", "this", "from", "what", "about")]
    if not words:
        return 0.0
    hay = (title + " " + text).lower()
    hits = sum(1 for w in words if w in hay)
    return (hits / len(words)) * 0.75


def search(query, top_k=4, min_score=0.35):
    """Search the local Obsidian vault semantically (Ollama embeddings) + keyword fallback."""
    from . import memory
    v = memory.obsidian_vault_dir()
    if not v or not str(query or "").strip():
        return []
    reindex(v, max_new_embeds=24)
    q = str(query).strip()
    qvec = _embed(q)
    scored = []
    with _lock:
        _load_cache(str(v.resolve()))
        for rel, info in _cache["files"].items():
            # Skip Theta Memory.md because it is already injected verbatim into the system prompt
            if rel.replace("\\", "/") == "Memory/Theta Memory.md":
                continue
            title = info.get("title") or Path(rel).stem
            best = None
            for ch in info.get("chunks") or []:
                txt = ch.get("text") or ""
                s = _cosine(qvec, ch.get("vec")) if (qvec and ch.get("vec")) else 0.0
                ks = _keyword_score(q, title, txt)
                score = max(s, ks) + (0.08 if s > 0 and ks > 0.25 else 0.0)
                if best is None or score > best[0]:
                    best = (score, txt)
            if best and best[0] >= min_score:
                scored.append({"note": rel[:-3] if rel.endswith(".md") else rel, "score": round(best[0], 3), "snippet": best[1][:650]})
    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]

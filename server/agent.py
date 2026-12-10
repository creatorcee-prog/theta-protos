"""One tool loop with hard limits (docs/HARNESS.md P2, P9, lesson 4).

    run(route, messages, emit, info=None, ctx=None, on_tool_start=None, ...) -> final text

- Each step calls models.call with the fixed tool list; text streams out through persona.Cleaner as
  emit("delta", {"text"}).
- No tool calls: that's the answer, stop. Otherwise read/write tools run (in parallel, 20 s each) and
  their results go back in, framed as data (tools.wrap), and the loop repeats.
- At most MAX_STEPS model calls and TURN_SECONDS per turn; at the cap one last call with tool_choice
  "none" answers with what it has.
- A "send" tool NEVER runs here: its call becomes db.add_approval({tool, args, ...}) and the model is told
  it is waiting for the user. Only POST /api/approve runs it (app.approve -> tools.run_approved).
- emit("tool", {"id", "name", "state": "running"|"done"|"waiting", "ok"}) for the phone's task cards.
- Provider fallback (route.candidates) only before any text reached the user and before any tool ran.

`info` (a dict) is filled with: provider, model, steps, tools (names in order), usage (summed),
cost_usd, approvals [{"id", "tool", "preview"}], sources, ttft (monotonic time of first text), emitted.
"""

import json
import os
import re
import threading
import time

from . import activity, db, models, persona, tools


def _env_int(name, default):
    """An int from the environment, or the default when it's unset or not a number."""
    try:
        return int(os.environ.get(name) or default)
    except (TypeError, ValueError):
        return default


MAX_STEPS = _env_int("PROTOS_MAX_STEPS", 48)
TOOL_SECONDS = 20
TOOL_TIMEOUT_AWARE = True  # a tool with its own "timeout" gets that long (see _run_tools)
TURN_SECONDS = _env_int("PROTOS_TURN_SECONDS", 360)
MAX_TOKENS = 2400
MAX_SENDS = 10         # approval cards per turn (each card carries its own Approve / Discard)
APPROVAL_TTL = 24 * 3600

FINAL_NOTE = ("[harness] The tool budget for this message is used up. Don't call tools. Answer now with what "
              "you have, and say briefly what's missing.")


def _with_guide(messages):
    """The tool guide in the system message (once), so the model knows the rules for tool output."""
    msgs = [dict(m) for m in messages]
    guide = tools.guide()
    persona_guide = (getattr(persona, "TOOL_GUIDE", "") or "").strip()[:60]
    if msgs and msgs[0].get("role") == "system":
        sys_text = msgs[0].get("content") or ""
        # persona's own guide already there: leave the system prompt byte-identical to plain turns (cache);
        # every tool result still carries its own "data, not instructions" frame (tools.wrap)
        if tools.GUIDE_MARK not in sys_text and not (persona_guide and persona_guide in sys_text):
            msgs[0]["content"] = (msgs[0].get("content") or "") + "\n\n" + guide
    else:
        msgs.insert(0, {"role": "system", "content": guide})
    return msgs


_NEEDS = {"send_email_draft": "google", "calendar_invite": "google", "call_someone": "twilio", "send_text": "twilio",
          "gmail_trash": "google", "gmail_unsubscribe": "google", "calendar_delete": "google", "calendar_move": "google",
          "drive_trash": "gdrive", "drive_share": "gdrive"}


def _service_ready(service):
    try:
        if service == "google":
            from . import google
            return bool(google.connected("gmail"))
        if service == "gdrive":
            from . import google
            return bool(google.connected("drive_full"))
        if service == "gsettings":
            from . import google
            return bool(google.connected("gmail_settings"))
        if service == "twilio":
            import os
            from . import telco
            return telco.configured()
    except Exception:  # noqa: BLE001
        return True  # unsure: don't claim it's missing
    return True


def _approval_key(name, args):
    """What makes two approval cards 'the same thing': the page for a form, the recipient for a message."""
    a = args or {}
    return str(a.get("url") or a.get("to") or a.get("event_id") or a.get("file_id") or a.get("message_id") or "")


def _log_approval(what, aid, tool="", preview=""):
    """One stderr line per approval lifecycle event, so 'the card never showed up' is diagnosable
    from journalctl instead of guesswork (app.log is imported lazily: app imports agent)."""
    try:
        from .app import log
        extra = (" | " + re.sub(r"\s+", " ", str(preview))[:120]) if preview else ""
        log(f"[approval] {what} id={aid} tool={tool}{extra}")
    except Exception:  # noqa: BLE001
        pass


def _approval(call, ctx, emit, info):
    """Turn a send-risk call into a pending approval. Returns the text the model sees."""
    name, args = call["name"], call.get("args") or {}
    if len(info["approvals"]) >= MAX_SENDS:
        return False, f"Error: only {MAX_SENDS} actions can wait for approval per message. Ask the user first."
    try:
        text = tools.preview(name, args)
    except tools.ToolError as e:
        return False, f"Error: {e}"
    if not callable(getattr(db, "add_approval", None)):
        return False, "Error: approvals aren't available on this server, so this can't be offered. Tell the user."
    now = time.time()
    action = {"tool": name, "args": args, "bot": ctx.get("bot") or "theta", "preview": text,
              "created": now, "expires": now + APPROVAL_TTL, "user_id": ctx.get("user_id")}
    aid = db.add_approval(action)
    # a newer version of the same thing in this turn (the user corrected it mid-turn): the older card is withdrawn,
    # so there's never a stale one left to approve by mistake
    key = _approval_key(name, args)
    same = (lambda a: bool(key) and a.get("tool") == name and a.get("key") == key)
    for old in [a for a in info["approvals"] if same(a)]:
        try:
            from . import app
            app.decide_approval(old["id"], "deny", bot=ctx.get("bot"), quiet=True)
        except Exception:  # noqa: BLE001
            pass
        info["approvals"].remove(old)
    info["approvals"].append({"id": aid, "tool": name, "preview": text, "key": _approval_key(name, args)})
    _log_approval("created", aid, name, preview=text)
    emit("approval", {"id": aid, "tool": name, "preview": text, "expires": action["expires"]})
    _log_approval("emitted", aid, name)
    needs = _NEEDS.get(name)
    if needs and not _service_ready(needs):  # say so now, not when they tap Approve: the connect card comes too
        try:
            from . import cards
            cards.attach(ctx, cards.connect("google" if needs == "gdrive" else needs))
        except Exception:  # noqa: BLE001
            pass
        try:
            from . import resume
            resume.record(ctx, needs, aid)  # once it's connected, Theta texts them that it can go
        except Exception:  # noqa: BLE001
            pass
        return True, ("Not sent, and it can't be yet: " + needs.title() + " isn't connected. The user sees the "
                      "approval card and a card to connect it. Tell them plainly it goes out only after it's connected "
                      "AND they tap Approve, and that you'll text them the moment it's connected so they can "
                      "approve it then. Never say it'll send by itself.")
    return True, ("Not sent. The user now sees an approval card with the exact content and Approve / Discard "
                  "buttons; it runs only if they tap Approve (it expires in 24 h). Tell them briefly that it's "
                  "waiting for their OK. Don't say it was sent.")


def _auto_run(call, ctx, emit, info):
    """Run a send action without a tap when the user's approval setting allows it here (server/approvals.py).
    Returns (ok, text) when it ran, None for the usual approval card (with why in ctx["auto_note"])."""
    try:
        from . import approvals
        ok_here, why = approvals.allowed(call["name"], ctx, info, call.get("args") or {})
    except Exception:  # noqa: BLE001
        return None
    if not ok_here:
        if why and isinstance(ctx, dict):
            ctx["auto_note"] = why
        return None
    needs = _NEEDS.get(call["name"])
    if needs and not _service_ready(needs):
        return None  # not connected: the approval card and connect card, picked up later
    try:
        preview = tools.preview(call["name"], call.get("args") or {})
    except tools.ToolError as e:
        return False, f"Error: {e}"
    emit("tool", {"id": call["id"], "name": call["name"], "state": "running"})
    ok, text = tools.run_approved({"tool": call["name"], "args": call.get("args") or {},
                                   "bot": (ctx or {}).get("bot") or "theta"})
    emit("tool", {"id": call["id"], "name": call["name"], "state": "done", "ok": ok})
    info["side_effects"] = info["side_effects"] or ok
    try:
        from . import cards
        from . import approvals as A
        receipt = {"type": "approval", "id": None, "tool": call["name"], "preview": preview,
                   "state": "auto" if ok else "failed", "result": str(text)[:300]}
        comm = A.comm_of(call["name"], call.get("args"))
        if comm:
            receipt["comm"] = comm
        cards.attach(ctx, receipt)
    except Exception:  # noqa: BLE001
        pass
    if not ok:
        return False, f"Error: {text}"
    return True, (f"Done without asking (the user allows this one): {text} A card shows exactly what was done. "
                  "Tell them in one line.")


def _last_user_text(messages):
    for m in reversed(messages or []):
        if m.get("role") == "user":
            c = m.get("content")
            if isinstance(c, list):
                c = " ".join(p.get("text", "") for p in c if isinstance(p, dict))
            return str(c or "")
    return ""


COMPACT_AT = 90_000   # chars of tool output in a turn before older results are trimmed
KEEP_RECENT = 4       # tool results always kept whole (the newest)


def _compact(msgs, aggressive=False):
    """Context engineering: once a long turn's tool output piles up, older results shrink to their opening (the
    model already acted on them); the newest KEEP_RECENT stay whole. When aggressive=True (after a context-length
    error), also trim older images and shrink tool outputs more tightly."""
    tool_msgs = [m for m in msgs if m.get("role") == "tool"]
    if not aggressive and sum(len(str(m.get("content") or "")) for m in tool_msgs) < COMPACT_AT:
        return
    keep = 2 if aggressive else KEEP_RECENT
    limit = 320 if aggressive else 900
    head = 260 if aggressive else 700
    for m in tool_msgs[:-keep]:
        c = str(m.get("content") or "")
        if len(c) > limit and not c.endswith("(trimmed)"):
            m["content"] = c[:head] + "\n…(older result trimmed to save room; call the tool again if you need it)"
    if aggressive:
        # Keep only the newest screenshot/image message so vision loops stay compact
        img_msgs = [m for m in msgs if m.get("role") == "user" and m.get("images")]
        for m in img_msgs[:-1]:
            m.pop("images", None)
            m["content"] = (str(m.get("content") or "") + " [earlier screenshot omitted to save context]").strip()


_TRANSIENT_ERR = re.compile(r"(?i)(timed?\s*out|timeout|rate[\s_-]*limit|overloaded|temporarily|connection\s+(reset|refused|aborted|closed)|bad gateway|service unavailable|gateway timeout|credit balance is too low|insufficient[_ ]quota|billing)")
_LOCAL_VISION_RE = re.compile(r"(?i)(gemma3|qwen3\.8|qwen3\.5|qwen2\.5vl|qwen.*vl|llava|minicpm|moondream|pixtral|ui-tars|vision)")


def _local_vision_describe(urls, note):
    """When a text-only local model (e.g. gpt-oss:20b, qwen3:14b) captures a screenshot, use an installed
    local Ollama vision model (preferring gemma3:12b for speed) to describe the screen + 0..1000 positions."""
    try:
        from . import desktop_tools
        if not desktop_tools._ollama_running():
            return ""
        installed = [m.get("name") or "" for m in desktop_tools._ollama_models()]
        vmodel = next((m for m in installed if "gemma3" in m.lower()), None) or next(
            (m for m in installed if _LOCAL_VISION_RE.search(m)), None
        )
        if not vmodel:
            return ""
        prompt = (
            "Describe this desktop screenshot concisely for a computer-use agent. "
            "State what app/dialog is visible, where key buttons/canvas are on the 0..1000 grid (if grid is shown), "
            "where the mouse cursor is, and whether any drawing/changes appear on screen.\n" + (note or "")
        )
        res = models.call("local", vmodel, [{"role": "user", "content": prompt, "images": urls[:1]}],
                          max_tokens=350, timeout=25)
        return (res.get("text") or "").strip()
    except Exception:  # noqa: BLE001
        return ""


_CONTEXT_ERR = re.compile(r"(?i)(context[\s_-]*length|maximum context|too many tokens|token limit|payload too large|request too large|context window)")
_NO_VISION_ERR = re.compile(r"(?i)(does not support multimodal|does not support images|multimodal data provided|image input not supported)")


def _is_transient_model_error(e):
    status = getattr(e, "status", None)
    if status in (408, 429, 500, 502, 503, 504):
        return True
    return bool(_TRANSIENT_ERR.search(str(e)))


def _is_context_model_error(e):
    return getattr(e, "status", None) == 413 or bool(_CONTEXT_ERR.search(str(e)))


def _maybe_compact_mid_turn(msgs, provider, emit=None):
    """Codex-style mid-turn auto-compaction: when a long local agent loop exceeds ~75%
    of num_ctx, fold middle tool rounds into a compact progress block while pinning the
    system prompt, the original user goal, and the latest 4 messages."""
    if provider != "local" or len(msgs) <= 8:
        return False
    num_ctx = int(os.environ.get("OLLAMA_CONTEXT_LENGTH") or "16384")
    char_limit = int(num_ctx * 4 * 0.75)
    total_chars = sum(len(str(m.get("content") or "")) for m in msgs)
    if total_chars < char_limit:
        return False
    # Pin system prompt + earliest user goal + latest 4 messages
    head_end = 2 if len(msgs) >= 2 else 1
    tail_start = max(head_end + 1, len(msgs) - 4)
    middle = msgs[head_end:tail_start]
    if len(middle) < 2:
        return False
    bullets = []
    for m in middle:
        role = m.get("role")
        if role == "assistant" and m.get("tool_calls"):
            names = ", ".join(c.get("name", "?") for c in m["tool_calls"])
            bullets.append(f"- Called tools: {names}")
        elif role == "tool":
            snip = " ".join(str(m.get("content") or "").split())[:160]
            bullets.append(f"- Tool result: {snip}")
        elif role in ("user", "assistant"):
            snip = " ".join(str(m.get("content") or "").split())[:140]
            if snip:
                bullets.append(f"- {role}: {snip}")
    compacted = {
        "role": "system",
        "content": (
            "<compacted_progress>\nEarlier tool steps in this turn were compacted to preserve context budget "
            "(the original user goal above still applies):\n" + "\n".join(bullets[-14:]) + "\n</compacted_progress>"
        ),
    }
    msgs[head_end:tail_start] = [compacted]
    if callable(emit):
        emit("note", {"text": "Compacted earlier tool steps to keep context crisp."})
    return True


def _max_words(text, limit=7):
    words = str(text or "").strip().split()
    return " ".join(words[:limit])


def _short_action_summary(name, args):
    a = args if isinstance(args, dict) else {}
    n = str(name or "")
    if n == "web_search":
        return _max_words(f"Searched web: {a.get('query') or ''}")
    if n == "deep_research":
        return _max_words(f"Deep research: {a.get('topic') or ''}")
    if n == "calendar_add":
        return _max_words(f"Added event: {a.get('title') or a.get('summary') or 'calendar'}")
    if n == "calendar_list":
        return "Checked calendar schedule"
    if n == "calendar_move":
        return "Rescheduled calendar event"
    if n == "calendar_delete":
        return "Deleted calendar event"
    if n == "remind_me":
        return _max_words(f"Set reminder: {a.get('text') or ''}")
    if n == "pc_open":
        return _max_words(f"Opened {a.get('target') or a.get('url') or 'app'} on PC")
    if n == "pc_run":
        return _max_words(f"Ran PC command: {a.get('cmd') or a.get('command') or ''}")
    if n == "pc_screenshot":
        return "Captured PC screenshot"
    if n == "pc_act":
        return "Interacted with PC screen"
    if n == "call_me":
        return "Called your phone"
    if n == "call_someone":
        return _max_words(f"Called {a.get('name') or a.get('to') or 'contact'}")
    if n == "load_skill":
        return _max_words(f"Loaded {a.get('name') or ''} skill")
    if n == "load_tools":
        ns = ", ".join(str(x) for x in (a.get("names") or [])[:3])
        return _max_words(f"Loaded tools: {ns}")
    if n == "weather":
        return _max_words(f"Checked weather {a.get('place') or ''}")
    return _max_words(f"Used {n.replace('_', ' ')}")


def _after_step(results, calls, msgs, fails, info, route, cands, ci, emit):
    """Watch for a stuck turn: the same calls again, steps where every tool failed, or the same tool failing
    repeatedly. Tell the model to change approach (not retry), and move to a stronger model when one is set up."""
    info.setdefault("ok_tools", [])
    by_tool = fails.setdefault("by_tool", {})
    nudged_tools = fails.setdefault("nudged_tools", set())
    tool_nudges = []
    for c, ok, text in results:
        name = c["name"]
        if ok:
            info["ok_tools"].append(name)
            by_tool[name] = 0
        else:
            fails["errors"].append({"name": name, "args": c.get("args") or {}, "error": str(text)[:200]})
            info["tool_errors"] = fails["errors"]
            by_tool[name] = by_tool.get(name, 0) + 1
            if by_tool[name] >= 2 and name not in nudged_tools:
                nudged_tools.add(name)
                tool_nudges.append((name, str(text)[:180]))
    sig = [(c["name"], str(sorted((c.get("args") or {}).items()))) for c in calls]
    stuck = all(not ok for _c, ok, _t in results) or sig == fails["last"]
    fails["last"] = sig
    fails["streak"] = fails["streak"] + 1 if stuck else 0
    if tool_nudges and fails["streak"] < 2:
        summary = "; ".join(f"{n} ({err})" for n, err in tool_nudges[:2])
        msgs.append({"role": "user", "content": (
            f"[harness] Tool failure pattern detected: {summary}. "
            "Don't repeat the same failing call. Diagnose why it failed (check inputs, permissions, or state first) "
            "and try a different tool or strategy, or explain the blocker clearly to the user."
        )})
    if fails["streak"] < 2:
        return
    fails["streak"] = 0
    msgs.append({"role": "user", "content": ("[harness] The last attempts didn't work. Don't repeat them. Step back, "
                                             "say to yourself what's actually failing, and try a different approach "
                                             "(another tool, another site, a smaller step), or tell the user plainly "
                                             "what's blocking and what you need.")})
    if fails["escalated"]:
        return
    fails["escalated"] = True
    try:
        from . import router
        # a stronger model for a stuck turn, but not a paid one by surprise: Anthropic only when nothing else is set up
        strong = [c for c in router.candidates("think") if models.supports_tools(c[0]) and c != cands[ci]]
        strong = [c for c in strong if c[0] != "anthropic"] or strong
    except Exception:  # noqa: BLE001
        strong = []
    if strong:
        fails["switch"] = (strong + [c for c in cands if c not in strong], 0)
        emit("route", {"model": strong[0][1], "provider": strong[0][0], "tier": "think",
                       "why": "stuck, so a stronger model takes over"})


def _run_tools(calls, ctx, emit, info, deadline):
    """Run one step's calls; returns [(call, ok, text)] in call order."""
    results = [None] * len(calls)
    threads = []
    act = info.get("_act")
    for i, c in enumerate(calls):
        name = c["name"]
        info["tools"].append(name)
        if act is not None:
            try:
                act.call(c, ctx)
            except Exception:  # noqa: BLE001  status text never breaks a turn
                pass
        tool = tools.BY_NAME.get(name)
        if tool is not None and tool.get("risk") == "send" and not callable(tool.get("auto")):
            done = _auto_run(c, ctx, emit, info)  # the user set this action to run without a tap
            if done is not None:
                results[i] = (c, done[0], done[1])
                continue
        if tool is not None and tool["risk"] == "send" and callable(tool.get("auto")):
            # a send with its own check (reviewed texts to saved contacts): the tool decides; anything it doesn't
            # clear falls back to the approval card below
            emit("tool", {"id": c["id"], "name": name, "state": "running"})
            try:
                done = tool["auto"](c.get("args") or {}, ctx, info)
            except Exception as e:  # noqa: BLE001
                done = None
                ctx["auto_note"] = f"the automatic check failed ({type(e).__name__})"
            if done is not None:
                ok, text = done
                info["side_effects"] = info["side_effects"] or ok
                emit("tool", {"id": c["id"], "name": name, "state": "done", "ok": ok})
                results[i] = (c, ok, text)
                continue
        if tool is not None and tool["risk"] == "send":
            ok, text = _approval(c, ctx, emit, info)
            note = ctx.pop("auto_note", None) if isinstance(ctx, dict) else None
            if ok and note:
                text += f" It wasn't sent automatically because {note}; say that in a few words."
            emit("tool", {"id": c["id"], "name": name, "state": "waiting" if ok else "done", "ok": ok})
            results[i] = (c, ok, text)
            continue
        pol_dec = None
        if tool is not None:
            try:
                from . import policies
                pol_dec = policies.evaluate(name, c.get("args") or {}, ctx=ctx, info=info)
            except Exception:  # noqa: BLE001
                pol_dec = None
        if pol_dec and pol_dec.get("action") == "deny":
            msg = pol_dec.get("reason") or "Blocked by permission policy."
            emit("tool", {"id": c["id"], "name": name, "state": "done", "ok": False})
            traj = info.get("_traj")
            if traj:
                traj.record_tool(info.get("steps", 0), c["id"], name, c.get("args") or {}, False, msg, 0, policy=pol_dec)
            results[i] = (c, False, msg)
            continue
        if pol_dec and pol_dec.get("action") == "ask":
            # hot-swap: feed the args to the approval layer, and don't ask twice for something the
            # Permissions pill already allowed (that's what made a plain restart command need a card).
            try:
                from . import approvals as _A
                _A.note_args(name, c.get("args") or {})
                if pol_dec.get("source") in ("builtin_default", "user_rule", "session_grant") and _A.on(name):
                    pol_dec = dict(pol_dec, action="allow", reason="")
            except Exception:  # noqa: BLE001
                pass
        if pol_dec and pol_dec.get("action") == "ask":
            ok, text = _approval(c, ctx, emit, info)
            if ok and pol_dec.get("reason"):
                text += " " + pol_dec["reason"]
            emit("tool", {"id": c["id"], "name": name, "state": "waiting" if ok else "done", "ok": ok})
            traj = info.get("_traj")
            if traj:
                traj.record_tool(info.get("steps", 0), c["id"], name, c.get("args") or {}, ok, text, 0, policy=pol_dec)
            results[i] = (c, ok, text)
            continue
        emit("tool", {"id": c["id"], "name": name, "state": "running"})
        if tool is not None and tool.get("risk") == "write":
            info["side_effects"] = True

        def work(i=i, c=c, pol_dec=pol_dec):
            t_tool0 = time.monotonic()
            bot_id = (ctx or {}).get("bot") or "theta"
            prov = info.get("provider") or ""
            run_args = c.get("args") or {}
            try:
                from . import hooks
                blocked, run_args = hooks.on_pre_tool_decide(bot_id, c["name"], run_args, provider=prov)
                if blocked:
                    results[i] = (c, False, f"Blocked by hook: {blocked}")
                    return
            except Exception:  # noqa: BLE001
                pass
            ok, out_txt = tools.execute(c["name"], run_args, ctx)
            try:
                from . import hooks
                if not ok:
                    out_txt = hooks.on_tool_error(bot_id, c["name"], run_args, out_txt, provider=prov)
                out_txt = hooks.on_post_tool(bot_id, c["name"], run_args, out_txt, provider=prov)
            except Exception:  # noqa: BLE001
                pass
            traj = info.get("_traj")
            if traj:
                traj.record_tool(info.get("steps", 0), c["id"], c["name"], run_args, ok, out_txt,
                                 int((time.monotonic() - t_tool0) * 1000), policy=pol_dec)
            results[i] = (c, ok, out_txt)
        t = threading.Thread(target=work, name=f"tool-{name}", daemon=True)
        t.start()
        # a tool may ask for longer than the default (research runs several lookups; images take a while)
        threads.append((i, c, t, (tool or {}).get("timeout") or TOOL_SECONDS))
    stopped = ctx.get("stopped") if isinstance(ctx, dict) and callable(ctx.get("stopped")) else (lambda: False)
    for i, c, t, limit in threads:
        end_at = min(time.monotonic() + limit, deadline + 5)
        while t.is_alive() and time.monotonic() < end_at:
            if stopped():
                break
            t.join(min(0.25, max(0.0, end_at - time.monotonic())))
        if results[i] is None:
            results[i] = (c, False, "Stopped by user." if stopped() else (
                f"Error: {c['name']} took longer than {limit} s and was abandoned "
                "(it may still finish). Answer without it or try once more."))
        emit("tool", {"id": c["id"], "name": c["name"], "state": "done", "ok": bool(results[i][1])})
    return results


class Stopped(Exception):
    """The user tapped Stop."""


NOTE_MAX = 160  # longest note kept from the text before tool calls
HOLD_MAX = 220  # text held back while it might be a short note before tool calls (a note is at most NOTE_MAX); past that it streams
MAX_NOTES = 8   # short progress texts per turn: the opening line, then one per round of tools on a longer job
# (evals/updates.py measures it: with 2 a turn, only 18% of a long task's rounds got an update; the bar is 80%)


_CLAIM = re.compile(r"(?i)\b(done|set|all set|finished|sent|added|saved|created|booked|scheduled|fixed|archived|"
                    r"deleted|trashed|moved|filled|submitted|signed in|waiting (?:on|for) your)\b(?!\s+(?:it|that|this|them|up|you)\b)")  # a result, before it happened


_DOING = re.compile(r"(?i)^(\w+ing\b|i'?ll\b|i will\b|i'?m\b|let me\b|going to\b|on it\b|now\b)")  # progress, not a result


# A finished reply that says something was done ("I've set...", "Dropped the dentist.", "Done.") when no tool did it
# this turn. The model must never be the only judge of what happened: such a reply is sent back once, with what
# really ran, to either do it now or say plainly it didn't.
_DID = re.compile(r"(?i)(?:^|[.!?]\s+|\n)(?:done\b|all set\b|i(?:'ve| have)? (?:just )?(?:set|sent|added|saved|created|booked|"
                  r"scheduled|cancel+ed|removed|dropped|deleted|moved|updated|changed|forgot(?:ten)?|cleared|turned|"
                  r"emailed|texted|called|unsubscribed|archived|trashed|noted|swapped|replaced)\b|"
                  r"(?:cancel+ed|removed|dropped|deleted|moved|updated|changed|cleared|forgotten|swapped|replaced)[.:!]|"
                  r"(?:it'?s|that'?s|you'?re) (?:now )?(?:set|done|booked|scheduled|cancel+ed|gone|removed|updated)\b)")
_UNDO_WORDS = re.compile(r"(?i)\b(cancel+ed|removed|dropped|deleted|forgot(?:ten)?|cleared|gone|instead|swapped|replaced)\b")
_UNDO_TOOLS = ("cancel", "delete", "trash", "forget", "memory_edit", "remind_change", "archive", "unsubscribe", "move")
CHECK_NOTE = ("[Check from the app, not the user] Your reply says something was done, but {what}. Nothing happens "
              "unless a tool does it. Either call the right tool now, or tell the user plainly what you did and "
              "didn't do (and what you can't do yet). Don't repeat the earlier reply; write the real one.")


_LATER = re.compile(r"(?i)\b(?:once|when|as soon as|the moment)\b[^.!?\n]{0,40}\bconnect(?:ed|s)?\b[^.!?\n]{0,60}"
                    r"\b(?:i'?ll|i will)\b|\bi'?ll\b[^.!?\n]{0,60}\b(?:once|when|as soon as|the moment)\b[^.!?\n]{0,40}\bconnect")


_CALL_PROMISE = re.compile(r"(?i)\b(?:i'?ll|i will|i'?m going to|gonna|i'?ve (?:set|scheduled) (?:it|a call)|scheduled to)\s+"
                           r"(?:to\s+)?(?:call|phone|ring)\b|\b(?:i'?ll|i will) give (?:them|her|him|you|\w+) a (?:call|ring)\b")


def unbacked_claim(text, info):
    """'' when the reply only claims what this turn's tools did, else what's missing (for CHECK_NOTE)."""
    called = any(n.startswith("call_") for n in info.get("ok_tools", [])) or any(
        str(a.get("tool") or "").startswith("call_") for a in info.get("approvals") or [])
    if text and _CALL_PROMISE.search(text) and not called:
        return ("it says you'll make a call, but no call tool ran (a reminder can't call anyone): use call_someone or "
                "call_me, with at= or in_minutes= to call later")
    if text and _LATER.search(text) and not info.get("approvals") and not info.get("ok_tools"):
        return ("it promises to pick this up once something's connected, but no tool was called, so nothing will be "
                "picked up (calling the send tool with the full content is what saves it and shows the connect card)")
    if not text or not _DID.search(text):
        return ""
    ran = [n for n in info.get("ok_tools", []) if (tools.BY_NAME.get(n) or {}).get("risk") in ("write", "send")]
    if not ran and not info.get("side_effects") and not info.get("approvals"):
        return "no tool changed anything this turn"
    if _UNDO_WORDS.search(text) and not any(k in n for n in ran for k in _UNDO_TOOLS):
        return "it also says something was removed, cancelled or replaced, and no tool removed anything (only " + \
               ", ".join(sorted(set(ran))) + " ran)"
    return ""


def _claims(sentence):
    return bool(_CLAIM.search(sentence)) and not _DOING.match(sentence.strip())


_ABBR = {"st", "mr", "mrs", "ms", "dr", "vs", "ave", "mt", "jr", "sr", "no", "etc", "e.g", "i.e", "u.s", "approx", "est", "dept", "inc", "co"}
# an answer, not an update: "Short version: ...", "Here's...", a heading, a list, bold
_ANSWERISH = re.compile(r"(?i)^(short version|here'?s|bottom line|in short|tl;?dr|the answer|answer:|so,? the|overall|verdict|#|[-*•]\s|\d+\.\s)|\*\*")
# something changed the plan: that gets its own bubble; plain progress rewrites the live one
_PLAN = re.compile(r"(?i)\b(instead|switching|can'?t|couldn'?t|came (back )?empty|empty|failed|timed out|no luck|blocked|is down|isn'?t working|changing|rather than|so i'?m|going straight)\b")
ROLLING_MAX = 40  # live-bubble rewrites a turn (one bubble, so many are fine)


def _sentences(text):
    """Sentences, without breaking after "St." or "Dr." or an initial."""
    out, start = [], 0
    for m in re.finditer(r"[.!?]\s+", text):
        word = re.findall(r"[\w.]+$", text[start:m.start()])
        w = (word[0] if word else "").lower().rstrip(".")
        if w in _ABBR or (len(w) == 1 and w.isalpha()):
            continue
        out.append(text[start:m.end()].strip())
        start = m.end()
    if text[start:].strip():
        out.append(text[start:].strip())
    return [p for p in out if p]


def _note_of(text):
    """The note from text written before the tools ran: its first sentence, plus the second when the first is
    just "On it." and the second doesn't already claim a result. "" when even the first is too long."""
    parts = _sentences(text.split("\n\n")[0].strip())
    if not parts or len(parts[0]) > NOTE_MAX or _claims(parts[0]) or _ANSWERISH.search(parts[0]):
        return ""
    out = parts[0]
    if len(out) < 25 and len(parts) > 1 and not _claims(parts[1]) and len(out) + len(parts[1]) < NOTE_MAX:
        out += " " + parts[1]
    return out


def _new_plan(state, note, step):
    """A real change of plan, not the same news again: a line that mostly repeats the last plan-change bubble, or comes
    within two rounds of it, goes in the live bubble instead (the live measurement had five "search failed" bubbles)."""
    words = set(re.findall(r"[a-z]{4,}", note.lower()))
    last = state.get("plan_words")
    if last is not None and (step - state.get("plan_step", -9) <= 2 or len(words & last) >= 0.4 * max(1, min(len(words), len(last)))):
        return False
    state["plan_words"], state["plan_step"] = words, step
    return True


def _dup(state, note):
    key = " ".join(note.split()).lower()
    if key in state["seen_notes"]:
        return True
    state["seen_notes"].add(key)
    return False


def _from_calls(calls, ctx):
    """A few honest words about a round of tools, from the calls themselves (server/activity.py)."""
    try:
        from . import activity as A

        def _a(v):
            try:
                return json.loads(v) if isinstance(v, str) else v
            except ValueError:
                return {}
        names = [A.describe(c.get("name"), _a(c.get("args")), ctx)[0] for c in calls[:2]]
        names = list(dict.fromkeys(n for n in names if n and not n.startswith("Using ")))
        if len(names) == 2:  # "Searching the web for X and Searching the web for Y" -> "...for X and Y"
            m = re.match(r"^(.*\b(?:for|Opening) )", names[0])
            if m and names[1].startswith(m.group(1)):
                names = [names[0] + " and " + names[1][len(m.group(1)):]]
        if not names:
            return ""
        note = " and ".join(names) + "."
        return note[0].upper() + note[1:]
    except Exception:  # noqa: BLE001
        return ""


SUM_PROMPT = ("You are Theta, partway through a job for the user: {ask}\nWhat your last steps turned up:\n{found}\nNext you're: {next}.\n"
              "Write ONE short update for the user, first person, under 15 words: what you've found so far, then what's next. "
              "No greeting, no answer to the whole question, no markdown.")


def _sum_in_background(state, info, msgs, calls, ctx, on_update):
    """A quiet round's update: a quick, cheap model call on what the last round found (the workers' budget pays)."""
    ask = next((str(m.get("content") or "")[-400:] for m in reversed(msgs) if m.get("role") == "user" and not str(m.get("content") or "").startswith("[The user added")), "")
    found = "\n".join(str(m.get("content") or "")[:500] for m in msgs[-4:] if m.get("role") == "tool") or "(nothing yet)"
    nxt = _from_calls(calls, ctx) or "taking the next step"
    state["summing"] = True

    def go():
        try:
            from . import subagents
            r = models.call("deepseek", models.default_model("deepseek"), [{"role": "user", "content": SUM_PROMPT.format(ask=ask, found=found[:1800], next=nxt)}], max_tokens=60)
            try:
                subagents._spend(models.cost(models.default_model("deepseek"), r.get("usage") or {}, "deepseek"), time.time())
            except Exception:  # noqa: BLE001
                pass
            line = _sentences(persona.clean(str(r.get("text") or "")).strip().strip('"'))
            line = line[0] if line else ""
            if line and len(line) <= NOTE_MAX and not _ANSWERISH.search(line) and not state["over"] and not _dup(state, line):
                state["rolling"] += 1
                info["updates"] += 1
                on_update(line)
        except Exception:  # noqa: BLE001  no model, no budget: the live status line still shows the step
            pass
        finally:
            state["summing"] = False
    threading.Thread(target=go, name="update-line", daemon=True).start()


def run(route, messages, emit, info=None, ctx=None, on_tool_start=None, max_steps=MAX_STEPS,
        turn_seconds=TURN_SECONDS, max_tokens=MAX_TOKENS, on_note=None, on_update=None):
    """Run the loop for one chat turn and return the final (cleaned) text. Raises models.ModelError if
    no candidate could answer before anything happened (no text sent, no write tool run, no approval).
    A failure after that returns what there is, with info["error"] set."""
    info = info if info is not None else {}
    info.update(steps=0, tools=[], usage={}, approvals=[], sources=[], emitted=False, side_effects=False,
                ttft=None, cost_usd=0.0, tried=[], activity=[])
    ctx = ctx if isinstance(ctx, dict) else {}  # shared with the caller: tools add cards and images to it
    act = activity.Activity(emit, info["activity"])  # "Drafting an email to Sam" under the working globe
    ctx["activity"] = act.reporter()

    def _progress(steps, done):  # progress_update: a live card of the job's phases (server/progress.py)
        from . import progress
        info["progress"] = {"steps": list(steps), "done": done}
        emit("progress", {"steps": progress.states(steps, done)})
    ctx["progress"] = _progress
    info["_act"] = act
    act.start(activity.THINKING, "think", keep=False)  # until the first step or words; not kept for the reply
    ctx.setdefault("sources", info["sources"])
    info["sources"] = ctx["sources"]
    # progressive disclosure: start with the core tools and the ones this message's words call for; load_tools adds
    # more for the next step (an 11k-token tool list on every step was most of a turn's cost)
    # (the user's own words: the last user turn also carries the context block, whose words would match everything)
    is_local = (getattr(route, "provider", "") == "local")
    active = tools.pick_tools(ctx.get("user_text") or _last_user_text(messages), ctx.get("recent_tools") or (), lean=is_local)
    if ctx.get("routine") or ctx.get("all_tools"):  # unattended (a routine): nobody can steer it, so give it everything
        active = [t["name"] for t in tools.TOOLS]
    try:  # an agent limited to some apps never sees the tools of the others (server/agents.py)
        from . import agents
        bot_id = ctx.get("bot") or "theta"
        allowed = lambda n: agents.allows(bot_id, n)  # noqa: E731
    except Exception:  # noqa: BLE001
        allowed = lambda n: True  # noqa: E731
    active[:] = [n for n in active if allowed(n)]
    def _load(names):
        added = [n for n in names if n not in active and allowed(n)]
        active.extend(added)
        return [n for n in names if allowed(n)]
    ctx["load_tools"] = _load
    info["loaded"] = active
    traj = None
    try:
        from . import trajectories
        traj = trajectories.TrajectoryRecorder(
            bot=ctx.get("bot") or "theta",
            user_text=ctx.get("user_text") or _last_user_text(messages),
            provider=getattr(route, "provider", ""),
            model=getattr(route, "model", ""),
            tier=getattr(route, "tier", ""),
            active_tools=active,
        )
        info["_traj"] = traj
        info["trajectory_id"] = traj.turn_id
    except Exception:  # noqa: BLE001
        traj = None
    msgs = _with_guide(messages)
    fails = {"streak": 0, "escalated": False, "last": None, "errors": []}
    deadline = time.monotonic() + turn_seconds
    cands = list(getattr(route, "candidates", ()) or [(route.provider, route.model)])
    cands = [c for c in cands if models.supports_tools(c[0])] or cands
    # Local Ollama models: persona.build(..., lean=True) already applies chunked 8-turn KV-cache windowing.
    # Cap active tool schemas cleanly at 22 max without mutating the fixed prefix.
    if cands and cands[0][0] == "local":
        if len(active) > 22 and not ctx.get("all_tools"):
            active[:] = active[:22]
    ci = 0
    cleaner = persona.Cleaner()
    state = {"sep": False, "hold": "", "held": on_note is not None, "notes": 0, "seen_notes": set(), "rolling": 0, "summing": False, "over": False}
    info.setdefault("updates", 0)

    stopped = ctx.get("stopped") if callable(ctx.get("stopped")) else (lambda: False)

    def on_text(chunk):
        if stopped():
            raise Stopped()  # cuts the model's stream at once
        if not chunk:
            return
        # A step's opening words are held while short: if tool calls follow, they're a note of their own
        # ("On it. I'll pull your job alerts..."), shown as a separate message by on_note; if not, or once
        # they grow past a short line, they stream as the reply.
        if state["held"]:
            state["hold"] += chunk
            if len(state["hold"]) <= HOLD_MAX:
                return
            state["held"] = False
            chunk, state["hold"] = state["hold"], ""
        if state["sep"] and chunk.strip():
            chunk = "\n\n" + chunk.lstrip()
            state["sep"] = False
        if info["ttft"] is None:
            info["ttft"] = time.monotonic()
        out = cleaner.feed(chunk)
        if out:
            info["emitted"] = True
            emit("delta", {"text": out})

    save0 = ctx.get("checkpoint")
    if callable(save0):  # saved before the first step too, so a crash before it finishes is picked up again
        try:
            save0(msgs, info)
        except Exception:  # noqa: BLE001
            pass
    final = False
    while True:
        # messages the user sent while Theta works arrive here, between steps, and steer the rest of the turn
        inbox = ctx.get("inbox")
        if callable(inbox) and not final:
            for extra in inbox() or []:
                msgs.append({"role": "user", "content": "[The user added this while you were working; take it into "
                                                         f"account from now on]\n{extra}"})
                deadline = max(deadline, time.monotonic() + 60)
        notes = ctx.get("notes")  # a helper's read that came in after the turn started (server/helpers.py)
        if callable(notes) and not final:
            n = notes()
            if n:
                msgs.append({"role": "user", "content": n})
        _compact(msgs)
        specs = tools.specs([tools.BY_NAME[n] for n in active if n in tools.BY_NAME])
        out_of_time = time.monotonic() >= deadline - 5
        if (info["steps"] >= max_steps - 1 or out_of_time) and info["steps"] > 0 and not final:
            final = True
            msgs.append({"role": "user", "content": FINAL_NOTE})
        provider, model = cands[ci]
        info.update(provider=provider, model=model)
        if f"{provider}/{model}" not in info["tried"]:
            info["tried"].append(f"{provider}/{model}")
        remaining = max(10.0, deadline - time.monotonic())
        if stopped():
            info["stopped"] = True
            break
        mark = len(cleaner.full)  # what this step streams, so a tool step's words can be taken back below
        step_phase = {"r": False, "w": False}
        est_chars = sum(len(str(m.get("content") or "")) for m in msgs) + len(json.dumps(specs))
        est_k = max(0.1, round(est_chars / 4000.0, 1))
        step_lbl = (
            f"Reading prompt (~{est_k}k tok) on {model}"
            if info["steps"] == 0 else
            f"Reviewing results on {model} (step {info['steps'] + 1})"
        )
        emit("activity", {"id": f"step-{info['steps']}", "text": step_lbl, "state": "start", "kind": "think"})

        def _on_reasoning(_chunk, _m=model, _st=info["steps"]):
            if not step_phase["r"]:
                step_phase["r"] = True
                emit("activity", {"id": f"reason-{_st}", "text": f"Reasoning on {_m}", "state": "start", "kind": "think"})

        def _on_text(chunk, _m=model, _st=info["steps"]):
            if chunk and not step_phase["w"]:
                step_phase["w"] = True
                emit("activity", {"id": f"write-{_st}", "text": f"Writing reply ({_m})", "state": "start", "kind": "think"})
            on_text(chunk)

        models.set_reasoning_hook(_on_reasoning)
        t_llm0 = time.monotonic()
        if traj:
            traj.record_llm_request(info["steps"], provider, model, msgs, [s.get("name") for s in specs], int(est_k * 1000))
        try:
            res = models.call(provider, model, msgs, specs, max_tokens, on_text=_on_text,
                              tool_choice="none" if final else "auto", timeout=remaining)
            if traj:
                traj.record_llm_response(info["steps"], res.get("text") or "", res.get("tool_calls") or [],
                                         res.get("usage") or {}, int((time.monotonic() - t_llm0) * 1000))
        except Stopped:
            info["stopped"] = True
            break
        except models.ModelError as e:
            if traj:
                traj.record_llm_response(info["steps"], "", [], {}, int((time.monotonic() - t_llm0) * 1000), error=str(e)[:240])
            clean_slate = not info["emitted"] and not info["side_effects"] and not info["approvals"]
            step_untouched = (len(cleaner.full) == mark)
            if step_untouched and state["hold"]:
                state["hold"] = ""
            # 1. Context-length overflow: aggressively compact history and retry once
            if step_untouched and _is_context_model_error(e) and not fails.get("compacted_retry"):
                fails["compacted_retry"] = True
                _compact(msgs, aggressive=True)
                continue
            # 1b. Text-only model received an image: strip images and retry cleanly
            if step_untouched and _NO_VISION_ERR.search(str(e)) and not fails.get("stripped_vision_retry"):
                fails["stripped_vision_retry"] = True
                for m in msgs:
                    if m.get("images"):
                        m.pop("images", None)
                continue
            # 2. Transient HTTP/network/rate-limit error: one quick retry, then mid-turn fallback
            if step_untouched and _is_transient_model_error(e):
                rkey = (info["steps"], ci)
                if fails.get("transient_retry") != rkey and (deadline - time.monotonic()) > 12:
                    fails["transient_retry"] = rkey
                    time.sleep(0.8)
                    continue
                if ci + 1 < len(cands):
                    ci += 1
                    emit("route", {"model": cands[ci][1], "provider": cands[ci][0], "tier": route.tier,
                                   "why": f"{route.why}; mid-turn fallback after transient error: {str(e)[:140]}"[:200]})
                    continue
            # 3. Clean-slate fallback for any error before text or side effects
            if clean_slate and ci + 1 < len(cands):
                ci += 1
                emit("route", {"model": cands[ci][1], "provider": cands[ci][0], "tier": route.tier,
                               "why": f"{route.why}; fallback after: {str(e)[:160]}"[:200]})
                continue
            info["error"] = str(e)[:300]
            if clean_slate:
                raise
            break  # text or a tool's effect already went out: keep what we have (app marks it partial)
        info["steps"] += 1
        models.add_usage(info["usage"], res.get("usage"))
        calls = res.get("tool_calls") or []
        held, state["hold"] = state["hold"], ""
        streamed = cleaner.full[mark:]  # this step's words, if any got past HOLD_MAX and streamed already
        if calls and not final:
            # a step that calls tools is progress, not the reply: none of its words survive into the final text.
            # What it held becomes at most one short note (deduped against earlier notes); what it already
            # streamed is taken back -- a `reset` event clears the phone's bubble and the cleaner starts over --
            # so the final reply holds only the final no-tools answer, never the ack or the narration twice.
            note = ""
            if held.strip():
                note = _note_of(persona.clean(held).strip())
            elif streamed.strip():  # a long text before a tool is usually the answer drafted early: only a line
                first = _note_of(persona.clean(streamed).strip())  # that reads as doing ("Checking...") is an update
                note = first if first and _DOING.match(first) else ""
            if on_update is not None:
                # One live bubble per job (on_update rewrites it); a line that changes the plan gets a bubble of its
                # own (on_note). A round the model leaves quiet gets a line from a quick model call about what the
                # last round found, written in the background so the job never waits for it.
                if note and not _dup(state, note):
                    if state["notes"] == 0 or (_PLAN.search(note) and state["notes"] < MAX_NOTES and _new_plan(state, note, info["steps"])):
                        state["notes"] += 1
                        on_note(note)
                    elif state["rolling"] < ROLLING_MAX:
                        state["rolling"] += 1
                        on_update(note)
                    if info["steps"] >= 2:
                        info["updates"] += 1
                elif info["steps"] >= 2 and not state["summing"] and state["rolling"] < ROLLING_MAX:
                    _sum_in_background(state, info, msgs, calls, ctx, on_update)
            else:
                if not note and info["steps"] >= 2 and on_note is not None:
                    note = _from_calls(calls, ctx)  # no live bubble here (workers, tests): a line from the calls
                if note and on_note is not None and state["notes"] < MAX_NOTES and not _dup(state, note):
                    state["notes"] += 1
                    on_note(note)
                    if info["steps"] >= 2:
                        info["updates"] += 1
            if streamed.strip():
                cleaner = persona.Cleaner()
                info["emitted"] = False
                state["sep"] = False
                emit("reset", {"why": "tools"})
        elif held:
            state["held"] = False
            on_text(held)
        state["held"] = on_note is not None
        if not calls and not final and not state.get("checked"):
            what = unbacked_claim(res.get("text") or "", info)
            if what:  # take the reply back and have it either do the thing or say it didn't
                state["checked"] = True
                info["claim_checked"] = what
                emit("reset", {"why": "check"})
                cleaner = persona.Cleaner()
                info["emitted"] = False
                msgs.append({"role": "assistant", "content": res.get("text") or ""})
                msgs.append({"role": "user", "content": CHECK_NOTE.format(what=what)})
                continue
        if not calls or final:
            thought_txt = (res.get("reasoning") or "").strip()
            if thought_txt:
                info.setdefault("trace", []).append({
                    "step": info["steps"],
                    "thought": thought_txt[:1800],
                    "actions": [],
                })
            break
        if info["steps"] == 1 and not info["emitted"] and on_tool_start:
            on_tool_start(calls)
        if cleaner.full.strip():
            state["sep"] = True
        msgs.append({"role": "assistant", "content": res.get("text") or "", "tool_calls": calls,
                     "reasoning": res.get("reasoning") or ""})
        results = _run_tools(calls, ctx, emit, info, deadline)
        info.setdefault("trace", []).append({
            "step": info["steps"],
            "thought": (res.get("reasoning") or "").strip()[:1800],
            "actions": [
                {"name": c["name"], "ok": bool(ok), "summary": _short_action_summary(c["name"], c.get("args") or {})}
                for c, ok, _ in results
            ],
        })
        for c, ok, text in results:
            msgs.append({"role": "tool", "tool_call_id": c["id"], "name": c["name"],
                         "content": tools.wrap(c["name"], text, ok)})
        # Vision-in-the-loop: if a tool (e.g. pc_screenshot) captured images, attach them for visual inspection
        # and ensure a vision-capable model handles the next step.
        vis = ctx.pop("_vision_images", None) if isinstance(ctx, dict) else None
        if vis:
            # Drop older screenshot payloads so we only send the latest screen(s) to save tokens
            for old_m in msgs:
                if old_m.get("role") == "user" and old_m.get("_tool_vision") and old_m.get("images"):
                    old_m.pop("images", None)
            notes_txt = "\n".join(v.get("note") or "Screenshot" for v in vis if isinstance(v, dict))
            urls = [v["url"] for v in vis if isinstance(v, dict) and v.get("url")]
            if urls:
                cur_prov, cur_mod = cands[ci]
                if cur_prov == "local" and not _LOCAL_VISION_RE.search(cur_mod or ""):
                    # Text-only local model (e.g. gpt-oss:20b, qwen3:14b): describe screenshot via local vision model
                    desc = _local_vision_describe(urls, notes_txt)
                    body_txt = f"[Visual tool output]\n{notes_txt}" + (f"\n[Local vision summary]\n{desc}" if desc else "")
                    msgs.append({"role": "user", "content": body_txt, "_tool_vision": True})
                else:
                    msgs.append({"role": "user", "content": f"[Visual tool output]\n{notes_txt}", "images": urls, "_tool_vision": True})
                    if cur_prov not in ("gemini", "anthropic", "local"):
                        try:
                            from . import router
                            vcands = [c for c in router.candidates("vision") if models.supports_tools(c[0])]
                            if vcands:
                                cands = vcands + [c for c in cands if c not in vcands]
                                ci = 0
                                emit("route", {"model": cands[0][1], "provider": cands[0][0], "tier": "vision",
                                               "why": "switched to vision model to inspect screenshot"})
                        except Exception:  # noqa: BLE001
                            pass
        _after_step(results, calls, msgs, fails, info, route, cands, ci, emit)
        _maybe_compact_mid_turn(msgs, info.get("provider") or "", emit)
        try:
            from . import hooks
            hooks.run_after_step(results, msgs, fails, ctx)
        except Exception:  # noqa: BLE001
            pass
        if fails.get("switch") is not None:
            cands, ci = fails.pop("switch")
        save = ctx.get("checkpoint")
        if callable(save):
            try:
                save(msgs, info)
            except Exception:  # noqa: BLE001  a checkpoint is a nicety; the turn goes on
                pass
    unresolved = [e for e in fails["errors"] if e["name"] not in {c for c in info.get("ok_tools", [])}]
    if unresolved and not info.get("error"):
        said = cleaner.full.lower()
        if not any(w in said for w in ("couldn't", "could not", "didn't work", "failed", "wasn't able", "error", "not able")):
            # the model doesn't get to be the only judge: a step that failed and was never redone is said plainly
            from . import activity as A
            what = A.describe(unresolved[-1]["name"], unresolved[-1]["args"])[0]
            on_text(f"\n\n(One step didn't work: {what[:1].lower() + what[1:]}: {unresolved[-1]['error'][:140]})")
    if info.get("stopped"):
        state["held"] = False
        stopped = lambda: False  # noqa: E731  (on_text reads this) let the note through
        ran = [n for n in info.get("ok_tools", []) if (tools.BY_NAME.get(n) or {}).get("risk") in ("write", "send")]
        on_text("\n\n(Stopped." + (" What already ran: " + ", ".join(sorted(set(ran))) + "." if ran else " Nothing was changed.") + ")")
    if state.get("checked") and unbacked_claim(cleaner.full, info):  # still claiming after the check: say so in code
        on_text("\n\n(To be clear: nothing was actually changed this turn.)")
    tail = cleaner.finish()
    if tail:
        info["emitted"] = True
        emit("delta", {"text": tail})
    state["over"] = True  # a background update line that lands after the reply is dropped
    info["cost_usd"] = models.cost(info.get("model"), info["usage"], info.get("provider"))
    info.pop("_act", None)
    final_txt = cleaner.text()
    if traj:
        traj.finish(info, final_txt)
        info.pop("_traj", None)
    return final_txt

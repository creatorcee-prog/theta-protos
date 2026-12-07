"""OpenClaw-style lifecycle hooks + Agent S GUI reflection for server/agent.py.

Lets features subscribe to `before_tool`, `after_tool`, and `after_step` without modifying agent.py.
Includes a built-in GUI reflection hook that spots stagnant GUI click/key streaks and nudges Theta
to inspect `pc_ui_tree` or pivot instead of repeating ineffective actions.
"""

_before_tool = []
_after_tool = []
_after_step = []

_GUI_TOOLS = {"pc_mouse_click", "pc_act", "pc_mouse_stroke", "pc_press_key", "pc_type_text"}


def on_before_tool(fn):
    _before_tool.append(fn)
    return fn


def on_after_tool(fn):
    _after_tool.append(fn)
    return fn


def on_after_step(fn):
    _after_step.append(fn)
    return fn


def run_before_tool(name, args, ctx):
    for fn in list(_before_tool):
        try:
            fn(name, args, ctx)
        except Exception:  # noqa: BLE001
            pass


def run_after_tool(name, args, ok, text, ctx):
    for fn in list(_after_tool):
        try:
            fn(name, args, ok, text, ctx)
        except Exception:  # noqa: BLE001
            pass


def run_after_step(results, msgs, state, ctx):
    """Run all after_step hooks. Hooks may return a non-empty guidance string to append as a harness note."""
    for fn in list(_after_step):
        try:
            note = fn(results, msgs, state, ctx)
            if isinstance(note, str) and note.strip():
                msgs.append({"role": "user", "content": note.strip()})
        except Exception:  # noqa: BLE001
            pass


@on_after_step
def _agent_s_gui_reflection(results, msgs, state, ctx):
    """Agent S-style GUI reflection: if 3 consecutive GUI actions produce no focus/dialog change,
    nudge Theta to read exact UI button coordinates with pc_ui_tree or pivot strategy."""
    gui_res = [(c, ok, text) for c, ok, text in results if c.get("name") in _GUI_TOOLS]
    if not gui_res:
        state["gui_stagnant"] = 0
        return None
    if any("focus changed:" in str(text) for _c, _ok, text in gui_res):
        state["gui_stagnant"] = 0
        return None
    # Count only if no screenshot or ui_tree was taken in the same step
    if any(c.get("name") in ("pc_ui_tree", "pc_focus_window") for c, _ok, _t in results):
        state["gui_stagnant"] = 0
        return None
    state["gui_stagnant"] = state.get("gui_stagnant", 0) + 1
    if state["gui_stagnant"] >= 3 and not state.get("gui_reflected"):
        state["gui_reflected"] = True
        state["gui_stagnant"] = 0
        return (
            "[reflection] Several consecutive GUI actions ran without changing window/dialog focus. "
            "Pause and verify: call pc_ui_tree to get exact native button coordinates, take a clean "
            "pc_screenshot(mode='active', grid=false), or pivot to a keyboard shortcut / pc_run command."
        )
    return None

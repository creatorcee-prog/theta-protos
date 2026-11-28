"""Question cards (server/cards.py, type "ask"): Theta asks like Claude does, 1-4 questions, 2-4 options with a line
each, one pick or several, a short header; checked like every card; the prompt says when to ask that way."""
import os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
from server import cards, db, ext, persona, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


def bad(data):
    try:
        cards.validate("ask", data)
    except Exception as e:  # noqa: BLE001
        return str(e)
    return None


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
c = cards.validate("ask", {"questions": [
    {"question": "Which day?", "header": "Day", "options": [{"label": "Friday (recommended)", "description": "clear calendar"}, "Monday"]},
    {"question": "Extras?", "header": "Extras", "multi": True, "options": [{"label": "Remind me"}, {"label": "Block travel", "detail": "20 min"}]}]})
check("an ask card with two questions is accepted", len(c["questions"]) == 2 and c["questions"][1]["multi"] is True)
check("options keep a label and a description (a plain string is a label)", c["questions"][0]["options"][1] == {"label": "Monday", "description": ""}
      and c["questions"][1]["options"][1]["description"] == "20 min")
check("one option isn't a choice", bad({"questions": [{"question": "x?", "options": ["only"]}]}))
check("past four questions, only the first four are kept (like every card's lists)",
      len(cards.validate("ask", {"questions": [{"question": f"q{i}?", "options": ["a", "b"]} for i in range(5)]})["questions"]) == 4)
check("a question needs its text", bad({"questions": [{"options": ["a", "b"]}]}))
ctx = {"bot": "theta"}
out = tools.execute("show_card", {"type": "ask", "card": {"questions": [{"question": "Which one?", "options": ["A", "B"]}]}}, ctx)
check("show_card makes one for the reply", any(x.get("type") == "ask" for x in ctx.get("cards") or []), (out, ctx.get("cards")))
check("the prompt says when to ask with options", "ask card" in persona.STYLE and "Don't ask what you can find out or just do" in persona.STYLE)
print("all ask tests passed")

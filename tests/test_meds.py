"""Medications (server/meds.py): the list, one reminder per dose with Took/Skipped buttons and an urgent push, a tap on a
button logged without a model turn, the page's routes, the tools, and the context line. Theta records; it never advises."""
import io, json, os, sys, tempfile
from datetime import datetime
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test",
                  PROTOS_TZ="America/Denver")
from server import app, db, druglabel, ext, meds, push, tools  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else b""
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": "", "CONTENT_LENGTH": str(len(data)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(data), "HTTP_X_PROTOS_KEY": "k"}
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()

def lab(generic, brand="", epc=(), **sec):
    return dict({"set_id": "set-" + generic.split()[0], "effective_time": "20260101",
                 "openfda": {"generic_name": [generic.upper()], "brand_name": [brand or generic], "pharm_class_epc": [c + " [EPC]" for c in epc]}},
                **{k: [v] for k, v in sec.items()})


LABELS = {  # openFDA, faked: what each search would find
    "warfarin": [lab("warfarin sodium", "Coumadin", drug_interactions="Drugs that increase bleeding risk, such as ibuprofen, naproxen and sertraline, need closer INR checks.",
                     use_in_specific_populations="8.1 Pregnancy Warfarin is contraindicated in pregnancy. 8.2 Lactation Warfarin was not present in human milk. 8.4 Pediatric Use x")],
    "ibuprofen": [lab("ibuprofen", "Advil", ("Nonsteroidal Anti-inflammatory Drug",), ask_doctor_or_pharmacist="Ask a doctor or pharmacist before use if you are taking a prescription blood thinner.",
                      pregnancy_or_breast_feeding="If pregnant or breast-feeding, ask a health professional before use.")],
    "lisinopril": [lab("lisinopril", "Zestril", ("Angiotensin Converting Enzyme Inhibitor",), drug_interactions="NSAIDs: increased risk of renal impairment.")],
    "sertraline": [lab("sertraline hydrochloride", "Zoloft", ("Selective Serotonin Reuptake Inhibitor",), drug_interactions="Monitor with warfarin.",
                       boxed_warning="Suicidal thoughts and behaviors in young adults.")],
    "zoloft": [lab("sertraline hydrochloride", "Zoloft", ("Selective Serotonin Reuptake Inhibitor",), drug_interactions="Monitor with warfarin.")],
    "vitamin d3": [lab("vitamin d3, vitamin k2", "Combo")],  # a combination product: not this vitamin alone
}
searched = []


def fake_get(search, limit=20):
    searched.append(search)
    name = search.split(":", 1)[1].strip('"')
    if search.startswith("openfda.brand_name") and name == "zoloft":
        return LABELS["zoloft"]
    return LABELS.get(name, []) if search.startswith("openfda.generic_name") else []


druglabel._get = fake_get  # no network in tests
pushed = []
push.notify = lambda title, body, url="/", urgent=False, now=None: pushed.append((title, body, urgent)) or 1  # noqa: E731  (test double)

loc = meds._local()
day = loc.date()
at = lambda hh, mm: datetime(day.year, day.month, day.day, hh, mm, tzinfo=loc.tzinfo).timestamp()  # noqa: E731

# ---------------------------------------------------------------- times and the list
check("times are read in the ways people type them",
      [meds.parse_time(x) for x in ("8am", "8:30 pm", "20:00", "12am", "12 PM", "9")] == ["08:00", "20:30", "20:00", "00:00", "12:00", "09:00"])
check("a time that isn't one is refused", meds.parse_time("25:00") is None and meds.parse_time("13pm") is None and meds.parse_time("soon") is None)
m = meds.add({"name": "Vitamin D", "dose": "2000 IU", "times": "8am, 9pm"}, now=at(0, 1))
check("a medication is added with its times", m["times"] == ["08:00", "21:00"] and m["active"], m)
try:
    meds.add({"name": "X", "times": "whenever"})
    check("a bad time is an error, not a guess", False)
except ValueError:
    check("a bad time is an error, not a guess", True)

# ---------------------------------------------------------------- reminders
sent = meds.tick(at(7, 59))
check("nothing before the dose's time", sent == [])
sent = meds.tick(at(8, 1))
acts = (sent[0].get("meta") or {}).get("actions") if sent else None
check("one reminder when the time comes, with Took/Skipped buttons", len(sent) == 1 and acts and acts[0]["value"] == "Took Vitamin D (8:00 AM)", sent)
check("and an urgent push (quiet hours would hold a night dose)", pushed and pushed[-1][0] == "Medication" and pushed[-1][2] is True, pushed)
check("a dose is reminded once", meds.tick(at(8, 5)) == [])
out = ext.intercept("theta", "Took Vitamin D (8:00 AM)", None)
check("tapping Took logs it without a model turn", out and meds.doses(day, at(8, 6))[0]["status"] == "taken", out)
out = ext.intercept("theta", "Skipped Vitamin D (8:00 AM)", None)
check("a mis-tap is fixed by the other button (the log keeps both, the latest wins)",
      meds.doses(day, at(8, 6))[0]["status"] == "skipped" and len(meds.log()) == 2)
check("ordinary chat isn't claimed", ext.intercept("theta", "I took the dog out", None) is None)

m2 = meds.add({"name": "Magnesium", "times": ["6am"]}, now=at(0, 2))
check("a dose more than a few hours late isn't announced", meds.tick(at(9, 30)) == [])
check("but it shows on the page as not logged", any(d["name"] == "Magnesium" and d["due"] and d["status"] is None for d in meds.doses(day, at(9, 30))))
m3 = meds.add({"name": "Iron", "times": ["9am"]}, now=at(9, 20))
check("a med added after today's time isn't reminded for it", meds.tick(at(9, 25)) == [])

# ---------------------------------------------------------------- routes
s, j = call("GET", "/api/meds")
check("GET lists the meds, today's doses and the week", s == 200 and len(j["meds"]) == 3 and "today" in j and "week" in j, j)
s, j = call("POST", "/api/meds", {"log": {"med_id": m2["id"], "sched": f"{day.isoformat()} 06:00", "status": "taken"}})
check("the page logs a dose", s == 200 and j["entry"]["status"] == "taken", j)
s, j = call("POST", "/api/meds", {"log": {"med_id": "nope", "sched": f"{day.isoformat()} 06:00", "status": "taken"}})
check("an unknown med is a 404", s == 404, j)
s, j = call("POST", "/api/meds", {"log": {"med_id": m2["id"], "sched": "today", "status": "taken"}})
check("a bad dose time is a 400", s == 400, j)
s, j = call("POST", "/api/meds", {"edit": {"id": m3["id"], "dose": "65 mg", "times": "9am, 1pm"}})
check("a med is edited", s == 200 and j["med"]["dose"] == "65 mg" and j["med"]["times"] == ["09:00", "13:00"], j)
s, j = call("POST", "/api/meds", {"remove": m3["id"]})
check("a med is removed; its log stays", s == 200 and len(meds.meds()) == 2)

# ---------------------------------------------------------------- tools and context
T = {t["name"]: t for t in meds.TOOLS}
check("the tools are registered", {"meds_list", "med_add", "med_remove", "med_log"} <= {t["name"] for t in tools.all_tools()}
      if hasattr(tools, "all_tools") else {"meds_list", "med_add", "med_remove", "med_log", "meds_check"} <= set(T))
r = T["med_add"]["run"]({"name": "Fish oil", "times": ["7pm"]}, {})
check("med_add adds", r.startswith("Added Fish oil") and meds.find("fish oil"), r)
r = T["med_log"]["run"]({"name": "fish", "status": "skipped", "time": "7pm"}, {})
check("med_log logs by a partial name", "skipped" in r, r)
r = T["med_add"]["run"]({"name": "Bad", "times": ["noonish"]}, {})
check("a bad call goes back as a tool error", r.startswith("Error:"), r)
r = T["meds_list"]["run"]({}, {})
check("meds_list reads the list and today", "Vitamin D 2000 IU at 8:00 AM, 9:00 PM" in r and "Today:" in r, r)
r = T["med_remove"]["run"]({"name": "nothing like it"}, {})
check("med_remove with no match says so", r.startswith("Error:"), r)
c = meds.context("theta", at(9, 0))
check("the context line lists today's doses and says Theta doesn't advise", "Vitamin D 8:00 AM skipped" in c and "never advises" in c, c)
check("no context line for other agents", meds.context("other", at(9, 0)) == "")

# ---------------------------------------------------------------- FDA labels: interactions, same medicine, pregnancy
check("names lose doses and salts, keep the words that make them one product",
      [druglabel.base(x) for x in ("Sertraline HCl 50 mg", "Magnesium", "Vitamin D3 2000 IU")] == ["sertraline", "magnesium", "vitamin d3"])
r = druglabel.check(["Warfarin", "Ibuprofen", "Lisinopril", "Sertraline", "Zoloft", "Vitamin D3"])
pairs = {tuple(p["meds"]): p for p in druglabel.pairs(r["flags"])}
check("a label that names the other drug is flagged, with its words and a link to the label",
      ("Ibuprofen", "Warfarin") in pairs and "ibuprofen" in pairs[("Ibuprofen", "Warfarin")]["items"][0]["text"]
      and "dailymed" in pairs[("Ibuprofen", "Warfarin")]["items"][0]["source"], pairs.keys())
check("a label that names the other drug's class (NSAIDs) is flagged", ("Ibuprofen", "Lisinopril") in pairs, pairs.keys())
check("a brand and its generic are flagged as the same medicine twice",
      any(i["where"] == "Same medicine" for i in pairs.get(("Sertraline", "Zoloft"), {"items": []})["items"]), pairs.keys())
check("a combination product isn't taken for one vitamin: no label is 'unknown', not 'none'", r["unknown"] == ["Vitamin D3"], r["unknown"])
check("lactation is read out of the specific-populations section", r["labels"]["Warfarin"]["lactation"].startswith("Warfarin was not present"),
      r["labels"]["Warfarin"]["lactation"])
n = len(searched)
druglabel.check(["Warfarin", "Ibuprofen"])
check("labels are cached (no second lookup)", len(searched) == n)
check("the per-turn context never waits on the network: an uncached name is pending", druglabel.label("Prednisone", fetch_new=False).get("pending"))

for x in list(meds.meds()):
    meds.remove(x["id"])
for nm in ("Warfarin", "Ibuprofen"):
    meds.add({"name": nm, "times": []}, now=at(0, 3))
druglabel.label("Warfarin"); druglabel.label("Ibuprofen")
s, j = call("GET", "/api/meds/check")
check("GET /api/meds/check gives the pairs, unknowns and label notes", s == 200 and j["pairs"] and j["pairs"][0]["meds"] == ["Ibuprofen", "Warfarin"], j)
c = meds.context("theta", at(9, 0))
check("the context line names the flagged pair and says to raise it with a pharmacist", "Ibuprofen + Warfarin" in c and "pharmacist" in c, c)
check("pregnancy isn't assumed", meds.profile() == {"pregnant": False, "breastfeeding": False} and "pregnant" not in c.split("pharmacist")[-1])
s, j = call("POST", "/api/meds", {"profile": {"pregnant": True}})
c = meds.context("theta", at(9, 0))
check("once the user says so, the context says it and which labels speak to it", s == 200 and "they are pregnant" in c and "Warfarin" in c.split("pregnant")[-1], c)
r = T["meds_check"]["run"]({}, {})
check("meds_check quotes the label, links it, shows pregnancy sections, and isn't advice",
      "FLAG Ibuprofen + Warfarin" in r and "dailymed" in r and "pregnancy (label): Warfarin is contraindicated" in r and "not medical advice" in r, r)
check("meds_check is marked untrusted (label text is outside text)", T["meds_check"].get("untrusted") is True)
r = T["med_add"]["run"]({"name": "Lisinopril"}, {})
check("adding a med says at once when a label flags it", "Ibuprofen + Lisinopril" in r and "pharmacist" in r, r)

print("\n" + ("ALL PASS" if not FAILED else f"{len(FAILED)} FAILED: {FAILED}"))
sys.exit(1 if FAILED else 0)

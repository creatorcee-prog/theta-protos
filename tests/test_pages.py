"""Every page has a way in, and is on the page map (docs/PAGES.md).

The owner's Dec 2 page review found pages nothing opened (Shop, Spending & travel and Network lost their only door
when Home was rewritten) and duplicates that drifted apart. This guards both, from the code alone:
  - every sheet (T.sheet("id")) is opened somewhere (T.open("id"...), the drawer, or a link), or merged into another
    page (Theta.condense / review.js);
  - every Settings page (app.js TABS) is opened from the Settings list or a T.open("settings", "<tab>") link, or
    merged (app.js reroute(), review.js joinTab);
  - every sheet and Settings page is named on the page map in docs/PAGES.md, in backticks, so a new page has to be
    placed on purpose.
"""
import os
import re
import sys
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WEB = os.path.join(ROOT, "web")


def web_sources():
    out = {}
    for d in (WEB, os.path.join(WEB, "features")):
        for n in os.listdir(d):
            if n.endswith(".js"):
                with open(os.path.join(d, n), encoding="utf-8") as f:
                    out[os.path.relpath(os.path.join(d, n), WEB)] = f.read()
    return out


class Pages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = web_sources()
        cls.all = "\n".join(cls.src.values())
        with open(os.path.join(ROOT, "docs", "PAGES.md"), encoding="utf-8") as f:
            cls.map = f.read()
        cls.sheets = sorted(set(re.findall(r'T\.sheet\("([a-z0-9-]+)"', cls.all)))
        m = re.search(r"const TABS = \[([^\]]+)\]", cls.src["app.js"])
        cls.tabs = [t for t in re.findall(r'"([a-z]+)"', m.group(1)) if t != "root"]

    def opened(self, sheet):
        a = self.all
        return bool(re.search(r'\bopen\("' + re.escape(sheet) + r'"', a)          # T.open / Theta.open("id")
                    or re.search(r'condense\("' + re.escape(sheet) + r'"', a)     # merged into another page
                    or re.search(r'SHEET_OF = \{[^}]*"' + re.escape(sheet) + r'"', a))  # the drawer

    def test_found_the_pages(self):
        self.assertGreaterEqual(len(self.sheets), 10, self.sheets)
        self.assertIn("settings-top", self.sheets)
        self.assertIn("profile", self.tabs)

    def test_every_sheet_has_a_way_in(self):
        missing = [s for s in self.sheets if not self.opened(s)]
        self.assertEqual(missing, [], f"pages nothing opens: {missing} (open them from somewhere, or merge them)")

    def test_every_settings_page_has_a_way_in(self):
        a = self.all
        reroute = re.search(r"function reroute\(sheet, tab\) \{(.*?)\n  \}", self.src["app.js"], re.S).group(1)
        missing = []
        for t in self.tabs:
            listed = re.search(r'navRow\([^)]*"' + t + r'"', a)                      # a row on the Settings list
            linked = re.search(r'open\("settings", ?"' + t + r'"', a)                 # a link from elsewhere
            merged = '"' + t + '"' in reroute or re.search(r'joinTab\("' + t + r'"', a)
            if not (listed or linked or merged):
                missing.append(t)
        self.assertEqual(missing, [], f"Settings pages nothing opens: {missing}")

    def test_every_page_is_on_the_map(self):
        missing = [p for p in self.sheets + self.tabs if f"`{p}`" not in self.map]
        self.assertEqual(missing, [], f"put these on the page map in docs/PAGES.md: {missing}")


if __name__ == "__main__":
    sys.exit(0 if unittest.main(exit=False).result.wasSuccessful() else 1)

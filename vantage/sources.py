"""Source cards: who owns an outlet, who pays for it, and how much weight its claims get.

Ownership and funding are the well-documented facts about each outlet. Vantage ships NO bias or
reliability ratings of its own: those are contested, so the card links to the public raters and
the owner's own 1-5 score (stored locally) is what changes how a source counts.

funding: state      paid for or controlled by a government (any country)
         public     public broadcaster with statutory editorial independence
         private    commercially owned
         nonprofit  nonprofit or trust-owned
         independent reader- or grant-funded, no parent company
weight:  established  an outlet with an editorial process; counts toward "confirmed"
         state        counts, but all outlets of one state count as ONE voice
         social       an account on a social platform; alone it can only make a "rumored" item
"""
from core import store

NEWS = [
    # id, name, feed, owner, funding, country
    ("bbc", "BBC News", "https://feeds.bbci.co.uk/news/world/rss.xml",
     "BBC (UK public corporation, licence fee)", "public", "UK"),
    ("guardian", "The Guardian", "https://www.theguardian.com/world/rss",
     "Guardian Media Group (Scott Trust)", "nonprofit", "UK"),
    ("npr", "NPR", "https://feeds.npr.org/1004/rss.xml",
     "National Public Radio (US nonprofit)", "nonprofit", "US"),
    ("aljazeera", "Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml",
     "Al Jazeera Media Network (funded by the government of Qatar)", "state", "QA"),
    ("dw", "Deutsche Welle", "https://rss.dw.com/rdf/rss-en-world",
     "Deutsche Welle (German federal budget)", "state", "DE"),
    ("france24", "France 24", "https://www.france24.com/en/rss",
     "France Medias Monde (French state-owned)", "state", "FR"),
    ("tass", "TASS", "https://tass.com/rss/v2.xml",
     "Russian federal government", "state", "RU"),
    ("rt", "RT", "https://www.rt.com/rss/news/",
     "ANO TV-Novosti (Russian federal budget)", "state", "RU"),
    ("cgtn", "CGTN", "https://www.cgtn.com/subscribe/rss/section/world.xml",
     "China Media Group (Chinese state)", "state", "CN"),
    ("scmp", "South China Morning Post", "https://www.scmp.com/rss/91/feed",
     "Alibaba Group", "private", "HK"),
    ("kyivindependent", "The Kyiv Independent", "https://kyivindependent.com/news-archive/rss/",
     "Reader-funded, staff-owned", "independent", "UA"),
    ("defensenews", "Defense News", "https://www.defensenews.com/arc/outboundfeeds/rss/?outputType=xml",
     "Sightline Media Group", "private", "US"),
    ("breakingdefense", "Breaking Defense", "https://breakingdefense.com/feed/",
     "Breaking Media", "private", "US"),
    ("twz", "The War Zone", "https://www.twz.com/feed",
     "Recurrent Ventures", "private", "US"),
    ("navalnews", "Naval News", "https://www.navalnews.com/feed/",
     "Naval News (independent trade outlet)", "independent", "FR"),
    ("usni", "USNI News", "https://news.usni.org/feed",
     "U.S. Naval Institute (private nonprofit, not part of the Navy)", "nonprofit", "US"),
    ("bellingcat", "Bellingcat", "https://www.bellingcat.com/feed/",
     "Stichting Bellingcat (Dutch nonprofit, grants and training)", "nonprofit", "NL"),
]

# Official instruments: treated as confirmed for what they measure.
OFFICIAL = [
    ("usgs", "USGS Earthquake Hazards Program", "US government science agency"),
    ("swpc", "NOAA Space Weather Prediction Center", "US government science agency"),
    ("eonet", "NASA EONET", "US government science agency"),
    ("nws", "US National Weather Service", "US government"),
    ("celestrak", "CelesTrak", "Nonprofit; orbital elements from the US Space Force catalog"),
    ("adsblol", "adsb.lol", "Volunteer ADS-B receivers, open data (ODbL)"),
    ("opensky", "OpenSky Network", "Nonprofit research network of volunteer receivers"),
    ("ioda", "IODA (Georgia Tech)", "University research project"),
]

RATERS = [
    ("Media Bias/Fact Check", "https://mediabiasfactcheck.com/?s="),
    ("Ad Fontes Media", "https://adfontesmedia.com/?s="),
    ("Wikipedia", "https://en.wikipedia.org/w/index.php?search="),
]


def family(src):
    """Sources in one family count as one independent voice."""
    if src.get("funding") == "state":
        return "state:" + (src.get("country") or src["id"])
    return src.get("family") or src["id"]


def scores():
    return store().get("source_scores", {})


def set_score(sid, score):
    s = dict(scores())
    if score in (None, 0, "", "0"):
        s.pop(sid, None)
    else:
        s[sid] = max(1, min(5, int(score)))
    store().set("source_scores", s)
    return s


def followed():
    f = store().get("followed")
    return f if f is not None else ["bbc", "npr", "guardian"]


def set_followed(ids):
    store().set("followed", sorted(set(ids)))


def news_sources():
    sc = scores()
    return [{"id": i, "name": n, "feed": f, "owner": o, "funding": fu, "country": c, "kind": "news",
             "weight": "state" if fu == "state" else "established", "score": sc.get(i)}
            for i, n, f, o, fu, c in NEWS]


def credible(src):
    """Does this source count toward confirmation? The owner's score wins either way."""
    sc = src.get("score")
    if sc:
        return sc >= 3
    return src.get("weight") in ("established", "state", "official")


def cards():
    sc = scores()
    fol = set(followed())
    out = []
    for s in news_sources():
        s = dict(s, followed=s["id"] in fol, raters=[{"name": n, "url": u + s["name"].replace(" ", "+")}
                                                      for n, u in RATERS])
        out.append(s)
    for i, n, o in OFFICIAL:
        out.append({"id": i, "name": n, "owner": o, "funding": "official", "kind": "instrument",
                    "weight": "official", "score": sc.get(i)})
    return out

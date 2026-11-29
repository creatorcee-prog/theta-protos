"""Developer apps, each with a key the user makes (server/connectors.py): GitHub (a personal access token), Vercel (an
access token), Linear (a personal API key) and Figma (a personal access token). Mostly reads; making a GitHub or
Linear issue is a write (it's the user's own tracker; nobody is emailed beyond their own watchers).

Tools: github_inbox, github_my_work, github_ci, github_issue_create, vercel_deploys, linear_my_issues,
linear_issue_create, figma_file, figma_comments. Everything a service returns is outside text."""
import re
import urllib.parse

from . import connectors as C
from .tools import ToolError

GH = "https://api.github.com"


def _gh(c, path, method="GET", body=None):
    return C.http(method, GH + path, headers={**C.bearer(c), "Accept": "application/vnd.github+json",
                                             "X-GitHub-Api-Version": "2022-11-28"}, body=body)


def _gh_check(c):
    return "@" + (_gh(c, "/user").get("login") or "?")


def _repo(v):
    v = str(v or "").strip()
    m = re.search(r"github\.com/([\w.-]+/[\w.-]+)", v) or re.fullmatch(r"([\w.-]+/[\w.-]+)", v)
    if not m:
        raise ToolError("repo must be owner/name, like creatorcee-prog/theta-protos")
    return m.group(1).removesuffix(".git")


def _github_inbox(args, ctx):
    c = C.need("github")
    ns = _gh(c, "/notifications?per_page=20") or []
    if not ns:
        return "GitHub: nothing new in the inbox."
    return "GitHub notifications:\n" + "\n".join(
        f"- [{n['repository']['full_name']}] {n['subject']['type']}: {n['subject']['title']} ({n.get('reason')})" for n in ns[:20])


def _github_my_work(args, ctx):
    c = C.need("github")
    me = _gh(c, "/user")["login"]
    out = []
    for label, q in (("Waiting for your review", f"is:open is:pr review-requested:{me}"),
                     ("Your open pull requests", f"is:open is:pr author:{me}"),
                     ("Issues assigned to you", f"is:open is:issue assignee:{me}")):
        items = _gh(c, "/search/issues?per_page=10&q=" + urllib.parse.quote(q)).get("items") or []
        out.append(f"{label} ({len(items)}):" + "".join(
            f"\n- {i['repository_url'].split('/repos/')[-1]}#{i['number']} {i['title']} {i['html_url']}" for i in items))
    return "\n".join(out)


def _github_ci(args, ctx):
    c = C.need("github")
    repo = _repo(args.get("repo"))
    runs = (_gh(c, f"/repos/{repo}/actions/runs?per_page=6") or {}).get("workflow_runs") or []
    if not runs:
        return f"No workflow runs on {repo}."
    return f"Latest runs on {repo}:\n" + "\n".join(
        f"- {r['name']} on {r['head_branch']}: {r.get('conclusion') or r['status']} ({r['created_at'][:16].replace('T', ' ')} UTC) {r['html_url']}"
        for r in runs)


def _github_issue_create(args, ctx):
    c = C.need("github")
    repo = _repo(args.get("repo"))
    title = str(args.get("title") or "").strip()[:200]
    if not title:
        raise ToolError("title is empty")
    i = _gh(c, f"/repos/{repo}/issues", "POST", {"title": title, "body": str(args.get("body") or "")[:6000]})
    return f"Opened {repo}#{i.get('number')}: {title} {i.get('html_url', '')}"


def _gh_home(c, now):
    me = _gh(c, "/user")["login"]
    n = (_gh(c, "/search/issues?per_page=1&q=" + urllib.parse.quote(f"is:open is:pr review-requested:{me}")) or {}).get("total_count", 0)
    return [{"title": f"{n} review{'s' if n != 1 else ''} waiting", "sub": "GitHub", "url": "https://github.com/pulls/review-requested"}] if n else []


C.register({"id": "github", "name": "GitHub", "cat": "Developer", "kind": "key", "what": "Issues, pull requests and builds",
            "fields": [{"key": "token", "label": "Personal access token", "secret": True, "placeholder": "github_pat_…"}],
            "check": _gh_check, "home": _gh_home, "link": "https://github.com/settings/personal-access-tokens/new",
            "how": "On GitHub: Settings > Developer settings > Personal access tokens > Fine-grained > Generate. Give it "
                   "read access to Issues, Pull requests, Actions and Notifications (and Issues: write to let Theta open "
                   "issues), then paste it here."})

# ---------------------------------------------------------------- Vercel

VC = "https://api.vercel.com"


def _vc_check(c):
    u = C.http("GET", VC + "/v2/user", headers=C.bearer(c)).get("user") or {}
    return u.get("username") or u.get("email") or "Vercel"


def _vercel_deploys(args, ctx):
    c = C.need("vercel")
    q = "?limit=10" + ("&app=" + urllib.parse.quote(str(args["project"])) if args.get("project") else "")
    ds = C.http("GET", VC + "/v6/deployments" + q, headers=C.bearer(c)).get("deployments") or []
    if not ds:
        return "No deployments found."
    return "Latest Vercel deployments:\n" + "\n".join(
        f"- {d.get('name')}: {d.get('state') or d.get('readyState')} ({d.get('target') or 'preview'}) https://{d.get('url')}" for d in ds)


def _vc_home(c, now):
    ds = C.http("GET", VC + "/v6/deployments?limit=1", headers=C.bearer(c)).get("deployments") or []
    d = ds[0] if ds else None
    return [{"title": f"{d.get('name')}: {(d.get('state') or '').lower()}", "sub": "Latest deploy", "url": f"https://{d.get('url')}"}] if d else []


C.register({"id": "vercel", "name": "Vercel", "cat": "Developer", "kind": "key", "what": "Deploys and their state",
            "fields": [{"key": "token", "label": "Access token", "secret": True}], "check": _vc_check, "home": _vc_home,
            "link": "https://vercel.com/account/settings/tokens",
            "how": "On Vercel: Account Settings > Tokens > Create. Pick the scope (your account or team), then paste it here."})

# ---------------------------------------------------------------- Linear

LN = "https://api.linear.app/graphql"


def _ln(c, query, variables=None):
    j = C.http("POST", LN, headers={"Authorization": c.get("token", "")}, body={"query": query, "variables": variables or {}})
    if j.get("errors"):
        raise ToolError("Linear: " + str(j["errors"][0].get("message"))[:200])
    return j.get("data") or {}


def _ln_check(c):
    v = _ln(c, "{ viewer { name email } }")["viewer"]
    return v.get("name") or v.get("email")


def _linear_my_issues(args, ctx):
    c = C.need("linear")
    d = _ln(c, "{ viewer { assignedIssues(first: 25, filter: {state: {type: {nin: [\"completed\", \"canceled\"]}}}) "
               "{ nodes { identifier title url priorityLabel state { name } dueDate } } } }")
    ns = d["viewer"]["assignedIssues"]["nodes"]
    if not ns:
        return "Linear: nothing assigned to you that's open."
    return "Your open Linear issues:\n" + "\n".join(
        f"- {i['identifier']} {i['title']} [{i['state']['name']}, {i.get('priorityLabel') or 'no priority'}"
        f"{', due ' + i['dueDate'] if i.get('dueDate') else ''}] {i['url']}" for i in ns)


def _linear_issue_create(args, ctx):
    c = C.need("linear")
    title = str(args.get("title") or "").strip()[:200]
    if not title:
        raise ToolError("title is empty")
    teams = _ln(c, "{ teams { nodes { id key name } } }")["teams"]["nodes"]
    want = str(args.get("team") or "").lower()
    team = next((t for t in teams if want and want in (t["key"].lower(), t["name"].lower())), teams[0] if len(teams) == 1 else None)
    if not team:
        raise ToolError("which team? one of: " + ", ".join(f"{t['key']} ({t['name']})" for t in teams))
    d = _ln(c, "mutation($i: IssueCreateInput!) { issueCreate(input: $i) { issue { identifier url } } }",
            {"i": {"teamId": team["id"], "title": title, "description": str(args.get("description") or "")[:6000]}})
    i = d["issueCreate"]["issue"]
    return f"Made {i['identifier']}: {title} {i['url']}"


C.register({"id": "linear", "name": "Linear", "cat": "Developer", "kind": "key", "what": "Your issues, and new ones",
            "fields": [{"key": "token", "label": "Personal API key", "secret": True, "placeholder": "lin_api_…"}],
            "check": _ln_check, "link": "https://linear.app/settings/account/security",
            "how": "In Linear: Settings > Account > Security & access > Personal API keys > New key, then paste it here."})

# ---------------------------------------------------------------- Figma

FG = "https://api.figma.com/v1"


def _fg(c, path):
    return C.http("GET", FG + path, headers={"X-Figma-Token": c.get("token", "")})


def _fkey(v):
    m = re.search(r"figma\.com/(?:file|design|proto|board)/([A-Za-z0-9]{10,})", str(v or "")) or re.fullmatch(r"([A-Za-z0-9]{10,})", str(v or "").strip())
    if not m:
        raise ToolError("give the Figma file's link")
    return m.group(1)


def _figma_file(args, ctx):
    c = C.need("figma")
    f = _fg(c, f"/files/{_fkey(args.get('url'))}?depth=1")
    pages = [p.get("name") for p in (f.get("document") or {}).get("children") or []]
    return f"{f.get('name')} (edited {str(f.get('lastModified', ''))[:16].replace('T', ' ')} UTC). Pages: {', '.join(pages) or 'none'}."


def _figma_comments(args, ctx):
    c = C.need("figma")
    cs = _fg(c, f"/files/{_fkey(args.get('url'))}/comments").get("comments") or []
    if not cs:
        return "No comments on that file."
    return "Comments, newest first:\n" + "\n".join(
        f"- {x.get('user', {}).get('handle')}: {x.get('message')}{' (resolved)' if x.get('resolved_at') else ''}" for x in cs[:25])


C.register({"id": "figma", "name": "Figma", "cat": "Developer", "kind": "key", "what": "Read files and their comments",
            "fields": [{"key": "token", "label": "Personal access token", "secret": True, "placeholder": "figd_…"}],
            "check": lambda c: "@" + (_fg(c, "/me").get("handle") or "?"), "link": "https://www.figma.com/settings",
            "how": "In Figma: Settings > Security > Personal access tokens > Generate (file content and comments: read), then paste it here."})

_S = {"type": "string"}
TOOLS = [
    {"name": "github_inbox", "risk": "read", "untrusted": True, "run": _github_inbox, "description": "The user's GitHub notifications.",
     "params": {"type": "object", "properties": {}}},
    {"name": "github_my_work", "risk": "read", "untrusted": True, "run": _github_my_work,
     "description": "Pull requests waiting for the user's review, their open PRs, and issues assigned to them.",
     "params": {"type": "object", "properties": {}}},
    {"name": "github_ci", "risk": "read", "untrusted": True, "run": _github_ci, "description": "A repo's latest GitHub Actions runs. Example: {\"repo\": \"owner/name\"}.",
     "params": {"type": "object", "properties": {"repo": _S}, "required": ["repo"]}},
    {"name": "github_issue_create", "risk": "write", "run": _github_issue_create, "description": "Open an issue in one of the user's repos.",
     "params": {"type": "object", "properties": {"repo": _S, "title": _S, "body": _S}, "required": ["repo", "title"]}},
    {"name": "vercel_deploys", "risk": "read", "untrusted": True, "run": _vercel_deploys, "description": "Latest Vercel deployments (optionally one project) and their state.",
     "params": {"type": "object", "properties": {"project": _S}}},
    {"name": "linear_my_issues", "risk": "read", "untrusted": True, "run": _linear_my_issues, "description": "The user's open Linear issues.",
     "params": {"type": "object", "properties": {}}},
    {"name": "linear_issue_create", "risk": "write", "run": _linear_issue_create, "description": "Make a Linear issue (team by key or name when they have several).",
     "params": {"type": "object", "properties": {"title": _S, "description": _S, "team": _S}, "required": ["title"]}},
    {"name": "figma_file", "risk": "read", "untrusted": True, "run": _figma_file, "description": "A Figma file's name, pages and last edit, from its link.",
     "params": {"type": "object", "properties": {"url": _S}, "required": ["url"]}},
    {"name": "figma_comments", "risk": "read", "untrusted": True, "run": _figma_comments, "description": "Comments on a Figma file, from its link.",
     "params": {"type": "object", "properties": {"url": _S}, "required": ["url"]}},
]
RELEVANT = r"\b(github|pull requests?|\bPRs?\b|repo|issues?|ci|builds?|actions|vercel|deploy(s|ment)?|linear|figma|design file)\b"

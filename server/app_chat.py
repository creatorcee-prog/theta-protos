"""Messaging apps (server/connectors.py).
- Discord: a bot the user makes and adds to their servers (a bot token). Theta reads the channels the bot can see
  and catches the user up; posting waits for a tap. Discord doesn't let bots or apps read anyone's DMs.
- Telegram: a bot the user makes with @BotFather (a bot token). Theta reads what's sent to the bot and to groups
  it's in, and sends with a tap. Telegram doesn't let apps read a person's own chats without their phone login.
- Slack: the user's own sign-in (a developer app; SLACK_CLIENT_ID/SECRET). Reads channels and DMs, searches, and
  sends with a tap.
- WhatsApp: no API for personal accounts; WhatsApp Web in Theta's own browser after the user links it once.
Sending is always a "send" tool (an approval card). What people wrote is outside text."""
import re
import time
import urllib.parse

from . import connectors as C
from .tools import ToolError

# ---------------------------------------------------------------- Discord

DC = "https://discord.com/api/v10"


def _dc(c, path, method="GET", body=None):
    return C.http(method, DC + path, headers={"Authorization": "Bot " + c.get("token", "")}, body=body)


def _discord_channels(args, ctx):
    c = C.need("discord")
    out = []
    for g in (_dc(c, "/users/@me/guilds") or [])[:10]:
        chans = [ch for ch in _dc(c, f"/guilds/{g['id']}/channels") or [] if ch.get("type") in (0, 5)]
        out.append(f"{g['name']}: " + ", ".join(f"#{ch['name']} (id={ch['id']})" for ch in chans[:30]))
    return "\n".join(out) or "The bot isn't in any server yet."


def _discord_read(args, ctx):
    c = C.need("discord")
    cid = re.sub(r"\D", "", str(args.get("channel_id") or ""))
    if not cid:
        raise ToolError("channel_id is required (from discord_channels)")
    ms = _dc(c, f"/channels/{cid}/messages?limit={min(100, int(args.get('limit') or 50))}") or []
    return "\n".join(f"[{m['timestamp'][:16].replace('T', ' ')}] {m['author'].get('global_name') or m['author']['username']}: {m.get('content') or '(attachment)'}"
                     for m in reversed(ms)) or "No messages."


def _discord_preview(args):
    return f"**Post in Discord** (channel {args.get('channel_id')})\n> " + str(args.get("text") or "").replace("\n", "\n> ")


def _discord_send(args, ctx):
    c = C.need("discord")
    cid = re.sub(r"\D", "", str(args.get("channel_id") or ""))
    _dc(c, f"/channels/{cid}/messages", "POST", {"content": str(args.get("text") or "")[:1900]})
    return "Posted in Discord."


C.register({"id": "discord", "name": "Discord", "cat": "Messaging", "kind": "key", "what": "Catch you up on your servers",
            "fields": [{"key": "token", "label": "Bot token", "secret": True}],
            "check": lambda c: _dc(c, "/users/@me").get("username"), "link": "https://discord.com/developers/applications",
            "how": "At discord.com/developers: New Application > Bot > Reset Token, copy it. Turn on Message Content Intent "
                   "there. Then OAuth2 > URL Generator: scope bot, permissions Read Message History and Send Messages; open "
                   "that link to add the bot to your servers. Paste the token here. (Discord doesn't let any app read DMs.)"})

# ---------------------------------------------------------------- Telegram


def _tg(c, method, **params):
    j = C.http("POST", f"https://api.telegram.org/bot{c.get('token', '')}/{method}", body=params)
    if not j.get("ok"):
        raise ToolError("Telegram: " + str(j.get("description"))[:200])
    return j.get("result")


def _telegram_read(args, ctx):
    c = C.need("telegram")
    us = _tg(c, "getUpdates", limit=100, allowed_updates=["message", "channel_post"]) or []
    lines = []
    for u in us:
        m = u.get("message") or u.get("channel_post") or {}
        chat = m.get("chat") or {}
        who = (m.get("from") or {}).get("first_name") or chat.get("title") or "?"
        lines.append(f"[{time.strftime('%m-%d %H:%M', time.gmtime(m.get('date', 0)))} UTC] {chat.get('title') or 'DM'} "
                     f"(chat_id={chat.get('id')}) {who}: {m.get('text') or '(media)'}")
    return "\n".join(lines[-60:]) or "Nothing new sent to the bot (Telegram keeps a day of messages for it)."


def _telegram_send(args, ctx):
    c = C.need("telegram")
    _tg(c, "sendMessage", chat_id=args.get("chat_id"), text=str(args.get("text") or "")[:4000])
    return "Sent on Telegram."


C.register({"id": "telegram", "name": "Telegram", "cat": "Messaging", "kind": "key", "what": "Read and send through your bot, with your OK",
            "fields": [{"key": "token", "label": "Bot token (from @BotFather)", "secret": True}],
            "check": lambda c: "@" + (_tg(c, "getMe") or {}).get("username", "?"), "link": "https://t.me/BotFather",
            "how": "In Telegram, message @BotFather: /newbot, pick a name, and copy the token it gives you. Paste it here, then "
                   "message your bot (or add it to a group) so Theta can see those chats."})

# ---------------------------------------------------------------- Slack

SL = "https://slack.com/api"


def _sl(c, method, **params):
    j = C.http("GET", f"{SL}/{method}?" + urllib.parse.urlencode(params), headers=C.bearer(c))
    if not j.get("ok"):
        raise ToolError("Slack: " + str(j.get("error")))
    return j


def _slack_catch_up(args, ctx):
    c = C.need("slack")
    since = time.time() - float(args.get("hours") or 24) * 3600
    convs = _sl(c, "users.conversations", types="public_channel,private_channel,im,mpim", limit=60, exclude_archived="true").get("channels") or []
    out = []
    for ch in convs[:25]:
        ms = _sl(c, "conversations.history", channel=ch["id"], oldest=str(since), limit=15).get("messages") or []
        if ms:
            name = ("#" + ch["name"]) if ch.get("name") else "DM"
            out.append(f"{name} (id={ch['id']}): " + " | ".join((m.get("text") or "")[:160] for m in reversed(ms)))
    return "\n".join(out) or "Nothing new in Slack."


def _slack_search(args, ctx):
    c = C.need("slack")
    ms = (_sl(c, "search.messages", query=str(args.get("query") or ""), count=15).get("messages") or {}).get("matches") or []
    return "\n".join(f"#{(m.get('channel') or {}).get('name', '?')} {m.get('username')}: {m.get('text', '')[:200]} {m.get('permalink', '')}" for m in ms) or "No matches."


def _slack_preview(args):
    return f"**Post in Slack** ({args.get('channel')})\n> " + str(args.get("text") or "").replace("\n", "\n> ")


def _slack_send(args, ctx):
    c = C.need("slack")
    j = C.http("POST", f"{SL}/chat.postMessage", headers=C.bearer(c), body={"channel": args.get("channel"), "text": str(args.get("text") or "")[:3500]})
    if not j.get("ok"):
        raise ToolError("Slack: " + str(j.get("error")))
    return "Posted in Slack."


C.register({"id": "slack", "name": "Slack", "cat": "Messaging", "kind": "oauth", "what": "Read channels, catch you up and draft replies",
            "auth_url": "https://slack.com/oauth/v2/authorize", "token_url": f"{SL}/oauth.v2.access", "token_path": "authed_user",
            "scope_param": "user_scope", "scope_sep": ",",
            "scopes": ["channels:history", "channels:read", "groups:history", "groups:read", "im:history", "im:read", "mpim:history",
                       "mpim:read", "search:read", "chat:write", "users:read"],
            "account": lambda c: (_sl(c, "auth.test") or {}).get("user", ""), "link": "https://api.slack.com/apps"})

# ---------------------------------------------------------------- WhatsApp, in Theta's browser

C.register({"id": "whatsapp", "name": "WhatsApp", "cat": "Messaging", "kind": "browser", "what": "Read and send messages with your OK",
            "site": "https://web.whatsapp.com", "domains": ("web.whatsapp.com", "whatsapp.com"),
            "how": "WhatsApp has no API for personal accounts, so Theta uses WhatsApp Web in its own browser. Open it, then on "
                   "your phone: WhatsApp > Settings > Linked devices > Link a device, and scan the code on Theta's screen. "
                   "Sending still waits for your OK."})

_S = {"type": "string"}
TOOLS = [
    {"name": "discord_channels", "risk": "read", "run": _discord_channels, "description": "The Discord servers and text channels Theta's bot can see.",
     "params": {"type": "object", "properties": {}}},
    {"name": "discord_read", "risk": "read", "untrusted": True, "run": _discord_read, "description": "Recent messages in a Discord channel.",
     "params": {"type": "object", "properties": {"channel_id": _S, "limit": {"type": "integer"}}, "required": ["channel_id"]}},
    {"name": "discord_send", "risk": "send", "run": _discord_send, "preview": _discord_preview, "description": "Post in a Discord channel (the user approves).",
     "params": {"type": "object", "properties": {"channel_id": _S, "text": _S}, "required": ["channel_id", "text"]}},
    {"name": "telegram_read", "risk": "read", "untrusted": True, "run": _telegram_read, "description": "Recent Telegram messages sent to the user's bot or its groups.",
     "params": {"type": "object", "properties": {}}},
    {"name": "telegram_send", "risk": "send", "run": _telegram_send, "preview": lambda a: f"**Telegram message** (chat {a.get('chat_id')})\n> {a.get('text')}",
     "description": "Send a Telegram message from the bot to a chat it's in (the user approves).",
     "params": {"type": "object", "properties": {"chat_id": _S, "text": _S}, "required": ["chat_id", "text"]}},
    {"name": "slack_catch_up", "risk": "read", "untrusted": True, "run": _slack_catch_up, "description": "What's new in the user's Slack channels and DMs (last N hours, default 24).",
     "params": {"type": "object", "properties": {"hours": {"type": "number"}}}},
    {"name": "slack_search", "risk": "read", "untrusted": True, "run": _slack_search, "description": "Search the user's Slack messages.",
     "params": {"type": "object", "properties": {"query": _S}, "required": ["query"]}},
    {"name": "slack_send", "risk": "send", "run": _slack_send, "preview": _slack_preview, "description": "Post in a Slack channel or DM as the user (they approve).",
     "params": {"type": "object", "properties": {"channel": _S, "text": _S}, "required": ["channel", "text"]}},
]
RELEVANT = r"\b(discord|server|channel|telegram|slack|dm|whatsapp|catch me up)\b"

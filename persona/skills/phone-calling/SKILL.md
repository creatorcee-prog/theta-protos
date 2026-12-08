---
name: phone-calling
description: Place real outbound phone calls to the user (call_me) or third parties/businesses (call_someone).
locked: false
---

# Phone Calling Playbook

1. **Load the tools if missing:** Call `load_tools(names=["comms"])` to bring in `call_me`, `call_someone`, and `find_contact`.
2. **Calling the user (`call_me`):**
   - You ARE allowed to call the user whenever you judge a live call is better than a text (urgent heads-up, time-sensitive alert, completed long job, or when requested).
   - Keep the opening line direct and clear so they immediately know why you're calling.
3. **Calling a business or contact (`call_someone`):**
   - If you don't have the phone number, look it up via `find_contact` or `web_search` first.
   - If the user explicitly asked you to call, place it right away. If unprompted, confirm the target and goal first.
4. **Never falsely refuse:** Do not tell the user you cannot make phone calls; if calling isn't configured/connected, report the exact tool error plainly.

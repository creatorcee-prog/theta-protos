---
name: calendar-scheduling
description: Add, list, move, tag, color, and delete events on Theta's built-in in-app calendar.
locked: false
---

# Calendar Scheduling Playbook

1. **No Google OAuth needed:** `calendar_list`, `calendar_add`, `calendar_move`, and `calendar_delete` work directly on Theta's built-in in-app calendar automatically.
2. **Multi-day spans:** For ranges like Tue-Fri, call `calendar_add` once per day (or set recurrence if repeating).
3. **Overnight events:** For times crossing midnight (e.g., 21:00 to 01:00), pass `duration_minutes` (e.g., `240`) or next-day `end` — never a same-day `end` earlier than `start`.
4. **Tags & colors:** Pass `tag` (e.g. `Work`, `Gym`, `Personal`) and `color` (hex like `#4fd3ff`) when the user mentions a category or color.

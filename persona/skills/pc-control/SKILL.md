---
name: pc-control
description: Control the user's KDE Plasma 6 Wayland Linux desktop safely (apps, shell, screenshots, GUI clicks).
locked: false
---

# PC Control Playbook

1. **Choose the right tool:**
   - Open apps, URLs, or files on the user's actual desktop: `pc_open`.
   - Run shell commands, inspect files, or check system state: `pc_run`, `pc_read_file`, `pc_list_dir`.
   - Never use Theta's headless `browse_*` browser when the user wants something opened in their real Firefox/Chrome window.
2. **Look before clicking:**
   - Before any coordinate click/drag (`pc_act`, `pc_mouse_stroke`), call `pc_screenshot` or `pc_ui_tree` first so coordinates are real, not guessed.
   - Verify the result with a follow-up screenshot if the UI state matters.
3. **Finish cleanly:**
   - After a multi-step PC or background job finishes (or if blocked on user input), call `pc_get_attention` so the user gets notified on desktop/phone.

---
name: plan-and-build
description: Structured Plan -> Work -> Review -> Verify workflow for coding, debugging, or multi-step projects.
locked: false
---

# Plan & Build Playbook

1. **Plan:** Define concrete acceptance criteria (`spec.md`) and an ordered checklist (`Plans.md`) before making broad edits.
2. **Work:** Execute one focused step at a time. Read existing code before editing; match local conventions and avoid unrelated refactors.
3. **Review & Verify:** Run syntax checks, linters, or unit tests after every change. Never claim a fix works without running a real verification command.
4. **Long tasks:** For multi-step projects that span many tool calls, use `harness_loop` so each cycle starts with a clean context anchored to `Plans.md`.

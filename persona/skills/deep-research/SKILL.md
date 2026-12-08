---
name: deep-research
description: Run multi-step, source-cited web research with parallel queries, verification, and a saved report.
locked: false
---

# Deep Research Playbook

1. **Prefer the built-in tool:** Call `load_tools(names=["web"])` and run `deep_research(topic=..., depth="standard"|"deep")` for any multi-angle comparison, technical investigation, or product/news deep dive.
2. **Manual fallback (if needed):**
   - Break the topic into 3-5 focused sub-questions.
   - Search with `web_search`, inspect key primary pages with `browse_open` (ad-blocked).
   - Cross-check numbers, dates, and conflicting claims before writing.
3. **Report format:**
   - Lead with the bottom-line answer and best move in 2-3 sentences.
   - Include inline `[1]`, `[2]` citations matching the source list; never invent URLs or numbers.

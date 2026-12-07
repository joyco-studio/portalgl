---
"portalgl": patch
---

Tracked placeholders follow layout changes that move them without resizing them: a sibling growing or shrinking, an element inserted before them, or their parent changing size. Previously their cached position stayed stale until the next window resize or explicit refresh.

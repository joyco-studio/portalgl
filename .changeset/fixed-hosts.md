---
'portalgl': patch
---

Support `position: fixed` hosts. Their views no longer freeze after scrolling: PortalGL used to derive their screen position as "document top − scroll", decided they had scrolled away, and culled them. Fixed hosts now keep their viewport rectangle, skip per-scroll recomputation, and pin the shared canvas while visible. Requires `@joycostudio/metri` with viewport-anchored fixed elements.

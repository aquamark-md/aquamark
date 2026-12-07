---
"@aquamark/core": patch
---

A recipe's `timezone` is now checked against the Zone and Link names of the IANA Time Zone Database, release 2026f, shipped as data in the package (`recipes.TIME_ZONE_NAMES` and `recipes.TIME_ZONE_RELEASE`), instead of against the runtime's own time zone data. Letter case must match the database exactly. A name the database does not hold is refused even where a runtime accepts it, and a listed name is valid even where a runtime cannot compute with it. The new `recipes.zoneSupported` and `recipes.checkRunZone` tell a runner whether this runtime can compute times in a recipe's zone; when it cannot, the run is skipped with `zone_unsupported` (spec 9.3).

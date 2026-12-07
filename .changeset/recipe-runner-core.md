---
"@aquamark/core": patch
---

Add when a recipe is due (spec 9.5) and a judge for a finished run. `recipes.dueAt`, `recipes.scheduledAtOrBefore`, `recipes.scheduledAfter` and `recipes.scheduledTimes` compute a recipe's scheduled times in its zone (UTC without one), moving a time the clocks jump over forward by the jump and scheduling a repeated time once. `recipes.judgeRun` decides from the files before and after a run whether it kept to the limits of spec 9.3, using `checkRunAction`, and names the class of the first limit broken. The conformance adapter answers the new `recipe-due` area.

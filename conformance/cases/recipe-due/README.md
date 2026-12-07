# `recipe-due` (spec 9.5)

Cases for when a recipe is due.

## `op: "due"`

Input:

| Key | Value |
|---|---|
| `recipe` | A document holding the recipe block. Its header always parses in these cases. |
| `approved` | The earliest approval recorded for the block's current text, RFC 3339 in UTC |
| `last_run` | The start of the recipe's last run that counts (spec 9.5), or null when it has never run |
| `now` | The time to answer for |

Answer: `{"due": d, "for": t, "next": n}`, where

- `due` is true when a scheduled time lies after the start point (`last_run`,
  or `approved` when it is null) and at or before `now`;
- `for` is the latest such time, or null when `due` is false;
- `next` is the first scheduled time after both `now` and the start point.

Times in the answer are RFC 3339 in UTC, to the second, ending in `Z`, as
`2026-03-08T07:30:00Z`.

What the cases show: a recipe that has never run waits for its first scheduled
time after its approval; a scheduled time equal to now is due and one a second
later is not; missed times collapse into one run for the latest; a run that
started after a scheduled time covers it; `weekday`, a list of days,
`month-day N`, an hourly window, `hourly` and a list of times; dates and days
of the week are those of the zone, and UTC without one; a time the clocks jump
over moves forward by the jump, and a time the clocks pass twice is scheduled
once, at its first occurrence.

The zones used, `America/New_York`, `Europe/Paris` and `Asia/Tokyo`, have had
the same rules for 2026 in every release of the time zone database since
2007.

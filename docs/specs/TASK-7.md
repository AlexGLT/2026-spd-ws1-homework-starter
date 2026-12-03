# TASK-7 — Estimates in whole hours (spec)

Ticket: [`docs/tickets/TASK-7.md`](../tickets/TASK-7.md)
Status: **approved**

## Behaviour

`createTask` in `lib/tasks.ts` checks `estimateHours` before the insert:

| Input `estimateHours`        | Result                                                       |
|------------------------------|--------------------------------------------------------------|
| omitted (`undefined`)        | task created, `estimateHours: null`                          |
| `null`                       | task created, `estimateHours: null` (decision D3)            |
| integer number `1..40`       | task created with that value                                 |
| anything else                | `RuleViolation("estimateHours must be a whole number 1..40")`, nothing stored |

"Anything else" includes `0`, `41`, `1.5`, `-1`, `NaN`, `Infinity`, strings (`"3"`, `"abc"`), booleans, arrays and objects.
The check is `Number.isInteger(x) && x >= 1 && x <= 40`. There is no type coercion: `"3"` is rejected.

`POST /api/tasks` does not change. It already maps `RuleViolation` to **422** and a created task to **201**.

## Decisions the ticket leaves open

- **D2 — `"3"` and `"abc"` give 422, not 400.** `.claude/rules/api-routes.md` says a wrong type returns 400.
  The ticket asks for 422 with the TASK-7 message, and the ticket wins for this field.
  The route does not check the type of `estimateHours`; `lib/` checks the value. This keeps the rule in `lib/`.
- **D3 — explicit `null` is the same as an omitted field.** The task is stored with `estimate_hours = NULL`.
  JSON clients often send `null` for "no value", and the column allows `NULL`.

## Acceptance criteria

1. `1` and `40` are accepted; `0`, `41`, `1.5`, `"3"` and `"abc"` are rejected with `estimateHours must be a whole number 1..40`.
2. A rejected estimate stores nothing: the task count does not change.
3. `POST /api/tasks` returns 422 for a rejected estimate and 201 for an accepted one.
4. A task without `estimateHours` (or with `null`) is created with `estimateHours: null`.

## Tests (`lib/tasks.test.ts`)

- accepts `1` → stored `1`.
- accepts `40` → stored `40`.
- rejects each of `0`, `41`, `1.5`, `"3"`, `"abc"` → throws `RuleViolation` with the exact message, `listTasks` stays empty.
- omitted `estimateHours` → `estimateHours: null`.
- `estimateHours: null` → `estimateHours: null`.

AC 3 (route) is checked by hand against the dev server, or listed as not verified in the evidence.

## Non-goals

- No database migration. The `estimate_hours` column check stays as it is.
- No UI change.
- No change to title rules or status moves.
- No change to `.claude/rules/api-routes.md`.

## Approval

- Approved by: @AlexGLT on 2026-12-03

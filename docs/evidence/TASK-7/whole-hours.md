# Evidence — TASK-7 whole-hours

- Revision: `d40c7bb9e039b99d688195e5e0f5cc585febe3d7` (`git rev-parse HEAD` before this file was written; clean working tree except the untracked local plan file)
- Ran: 2026-12-03T02:28:22+02:00, Windows 11 Pro 10.0.26300 (Git Bash), Node v24.3.0, npm 11.4.2
- Who ran it: Claude Code (claude-opus-5-5), driven by @AlexGLT
- Spec: [`docs/specs/TASK-7.md`](../../specs/TASK-7.md)

## `npm test`

```text
> ws1-homework-starter@0.1.0 test
> vitest run


 RUN  v5.1.0 D:/projects/.study/2026-spd-ws1-homework-starter

(node:35340) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)

 Test Files  1 passed (1)
      Tests  13 passed (13)
   Start at  02:28:23
   Duration  160ms (tests 40%, import 32%, transform 19%, worker 9%)
```

Exit code: 0

## `npm run typecheck`

```text
> ws1-homework-starter@0.1.0 typecheck
> tsc --noEmit
```

Exit code: 0

## Route check — `POST /api/tasks` (AC 3)

Dev server: `npm run dev` on port 3000, same revision. Requests by curl:

```text
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":1}' http://localhost:3000/api/tasks
{"id":6,"title":"t","status":"todo","assignee":null,"estimateHours":1,"createdAt":"2026-12-03T00:28:26.599Z"}
HTTP 201
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":40}' http://localhost:3000/api/tasks
{"id":7,"title":"t","status":"todo","assignee":null,"estimateHours":40,"createdAt":"2026-12-03T00:28:26.640Z"}
HTTP 201
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":0}' http://localhost:3000/api/tasks
{"error":"estimateHours must be a whole number 1..40"}
HTTP 422
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":41}' http://localhost:3000/api/tasks
{"error":"estimateHours must be a whole number 1..40"}
HTTP 422
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":1.5}' http://localhost:3000/api/tasks
{"error":"estimateHours must be a whole number 1..40"}
HTTP 422
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":"3"}' http://localhost:3000/api/tasks
{"error":"estimateHours must be a whole number 1..40"}
HTTP 422
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":"abc"}' http://localhost:3000/api/tasks
{"error":"estimateHours must be a whole number 1..40"}
HTTP 422
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t"}' http://localhost:3000/api/tasks
{"id":8,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T00:28:26.884Z"}
HTTP 201
$ curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"t","estimateHours":null}' http://localhost:3000/api/tasks
{"id":9,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T00:28:26.934Z"}
HTTP 201
```

## Not verified

- The route check is manual (curl against the dev server). There is no automated route test in the repo.
- No production build (`npm run build`) was run; the change is in `lib/` only.
- Not run on Linux or macOS. CI runs only the trace gate, not the tests.

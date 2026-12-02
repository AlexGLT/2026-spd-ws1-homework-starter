<!-- owner: @AlexGLT · why: proof that both PreToolUse hooks block a violation with exit 2 and let a valid call pass · review-by: 2027-04-24 -->

# Hook evidence

Run on 2026-11-25 with Node v24.3.0. Method: `docs/ai/hook-test.md`.
Exit code 2 blocks the tool call. Exit code 0 allows it. Commands run from the repo root.

## Live session block

The hook also fired in a real Claude Code session. The agent ran a Bash command that named
`001_create_tasks.sql` and also used a write redirect (`>>`). The command only tested the hook. Claude Code stopped the call and showed this message:

```text
PreToolUse:Bash hook error: [node "$CLAUDE_PROJECT_DIR/.claude/hooks/block-applied-migrations.mjs"]: BLOCKED: 001_create_tasks.sql is an applied migration. Do not edit it. Create a new numbered file in db/migrations/ instead (for example 003_<name>.sql). Rule: docs/ai/team-agreement.md, "Editing an applied migration" is L0.
```

## Manual runs with sample payloads

## Hook 1 — block-applied-migrations.mjs

### Block: Edit an applied migration (docs/ai/sample-payload.json)

```bash
echo '{ "tool_name": "Edit", "tool_input": { "file_path": "db/migrations/001_create_tasks.sql" } }' | node .claude/hooks/block-applied-migrations.mjs
```

- stderr: BLOCKED: 001_create_tasks.sql is an applied migration. Do not edit it. Create a new numbered file in db/migrations/ instead (for example 003_<name>.sql). Rule: docs/ai/team-agreement.md, "Editing an applied migration" is L0.
- exit code: **2** (blocked)

### Block: Bash overwrites an applied migration

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"echo x > db/migrations/002_add_task_estimate.sql"}}' | node .claude/hooks/block-applied-migrations.mjs
```

- stderr: BLOCKED: 002_add_task_estimate.sql is an applied migration. Do not edit it. Create a new numbered file in db/migrations/ instead (for example 003_<name>.sql). Rule: docs/ai/team-agreement.md, "Editing an applied migration" is L0.
- exit code: **2** (blocked)

### Allow: Write a new migration (docs/ai/sample-payload-allowed.json)

```bash
echo '{ "tool_name": "Write", "tool_input": { "file_path": "db/migrations/003_add_task_label.sql" } }' | node .claude/hooks/block-applied-migrations.mjs
```

- stderr: (empty)
- exit code: **0** (allowed)

### Allow: Bash only reads an applied migration

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"cat db/migrations/001_create_tasks.sql"}}' | node .claude/hooks/block-applied-migrations.mjs
```

- stderr: (empty)
- exit code: **0** (allowed)

### Re-run after the PR #13 review (2026-12-03)

Node v24.3.0, git 2.54.0. "Applied" now means committed to git (`git ls-files db/migrations`).
For the `003` cases, an untracked `db/migrations/003_tmp_hook_test.sql` existed during the run. It was deleted after.

| Case | Tool | Input | Exit |
|---|---|---|---|
| copy onto an applied file | Bash | `cp /tmp/x.sql db/migrations/001_create_tasks.sql` | **2** |
| copy onto an applied file | PowerShell | `Copy-Item C:/tmp/x.sql -Destination db/migrations/001_create_tasks.sql` | **2** |
| long in-place flag | Bash | `sed --in-place 's/a/b/' db/migrations/001_create_tasks.sql` | **2** |
| glob without a path separator | Bash | `find db/migrations -name '001*' -exec sed -i 's/a/b/' {} \;` | **2** |
| append redirect to an applied file | Bash | `echo x >> db/migrations/001_create_tasks.sql` | **2** |
| edit an applied file | Edit | `db/migrations/001_create_tasks.sql` | **2** |
| redirect target outside `db/migrations/` | Bash | `cat db/migrations/001_create_tasks.sql > /tmp/copy.sql` | **0** |
| edit an untracked new file | Edit | `db/migrations/003_tmp_hook_test.sql` | **0** |
| read | Bash | `cat db/migrations/001_create_tasks.sql` | **0** |
| restore from git | Bash | `git restore db/migrations/001_create_tasks.sql` | **0** |
| copy from an applied file | Bash | `cp db/migrations/002_add_task_estimate.sql db/migrations/003_tmp_hook_test.sql` | **0** |
| earlier case: overwrite | Bash | `echo x > db/migrations/002_add_task_estimate.sql` | **2** |
| earlier case: new file | Write | `db/migrations/003_add_task_label.sql` | **0** |
| backup with the same name | Bash | `cp db/migrations/001_create_tasks.sql /tmp/001_create_tasks.sql` | **0** |
| backup with the same name | Bash | `cat db/migrations/001_create_tasks.sql > /tmp/001_create_tasks.sql` | **0** |
| bare name after `cd` | Bash | `cd db/migrations && echo x > 001_create_tasks.sql` | **2** |
| PowerShell write | PowerShell | `Set-Content db/migrations/001_create_tasks.sql 'x'` | **2** |
| known limit: write word elsewhere | Bash | `rm /tmp/x; cat db/migrations/001_create_tasks.sql` | **2** (false positive) |
| known limit: destination first | Bash | `cp -t db/migrations/ /tmp/001_create_tasks.sql` | **0** (not caught) |

A wider run of 41 edge cases (other redirects, `tee`, `rm`, `mv`, `node -e`, `Out-File`, `Remove-Item`, absolute paths, upper case) gave the expected result for each.

Fallback when git fails (`CLAUDE_PROJECT_DIR` set to a folder outside any git repo): Edit of an existing `001_create_tasks.sql` gives **2**, Edit of a new `009_new.sql` gives **0**.

### Wider test by a sub-agent (2026-12-03)

A sub-agent wrote 277 cases without reading the cases above: bypass attempts, Windows paths, PowerShell, and 37 everyday commands.
After two rounds of fixes, 262 cases match. The 15 that do not match are accepted:

- **11 false positives (exit 2, wanted 0).** A write word and an applied file name are in the same command, but the write goes elsewhere.
  Examples: `cp …/001_create_tasks.sql …/003_x.sql && sed -i … …/003_x.sql`, `… 001_create_tasks.sql | tee /tmp/log.txt`, `echo "a > …/001_create_tasks.sql"`.
  We tried checking each part of a pipe or chain separately. That let `find … -name '001*' | xargs rm` and `p=…; sed -i … $p` through, so we removed it. A false positive costs one retry; a missed write damages a migration.
- **1 known limit (exit 0, wanted 2).** `rsync -a /tmp/migrations/ db/migrations/` copies a whole folder; the hook cannot see the file names.
- **3 wrong expectations.** `001_create_tasks.sql.` and `001_create_tasks.sql ` (trailing space) create new files on Windows. The `/d/…` path given to Edit resolves to `D:\d\…`. None of them touches `001`.

All 37 everyday commands give exit 0. They include `npm test`, `git diff`, reads of migrations, and a new `003` by Edit, redirect, heredoc or `Set-Content`.
A commit message that names an applied file (`git commit -m "move logic; 002_add_task_estimate.sql untouched"`) gives exit 0: the hook removes `-m` / `--message` text first.

Second layer: `.claude/settings.json` denies `Edit(./db/migrations/001_create_tasks.sql)` and `Edit(./db/migrations/002_add_task_estimate.sql)`. Add a line when a new migration is committed.

## Hook 2 — block-env-files.mjs

### Block: Read .env.local (docs/ai/sample-payload-env.json)

```bash
echo '{ "tool_name": "Read", "tool_input": { "file_path": ".env.local" } }' | node .claude/hooks/block-env-files.mjs
```

- stderr: BLOCKED: .env.local is a .env* file. Do not read or change .env* files. They can hold secrets. Ask the user to read or change the file themselves.
- exit code: **2** (blocked)

### Block: Bash reads .env

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"cat .env"}}' | node .claude/hooks/block-env-files.mjs
```

- stderr: BLOCKED: .env is a .env* file. Do not read or change .env* files. They can hold secrets. Ask the user to read or change the file themselves.
- exit code: **2** (blocked)

### Allow: Read a normal file

```bash
echo '{"tool_name":"Read","tool_input":{"file_path":"lib/tasks.ts"}}' | node .claude/hooks/block-env-files.mjs
```

- stderr: (empty)
- exit code: **0** (allowed)


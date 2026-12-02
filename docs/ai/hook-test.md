# Testing a hook without a live session

Use this when your company's managed settings block project hooks on your machine, or to debug a hook.
A `PreToolUse` hook gets a JSON payload on stdin; exit code 2 blocks the call and stderr is the reason.

1. Save a payload, e.g. `docs/ai/sample-payload.json`:

```json
{ "tool_name": "Edit", "tool_input": { "file_path": "db/migrations/001_create_tasks.sql" } }
```

2. Run your hook with it. In Bash or cmd:

```bash
node .claude/hooks/your-hook.mjs < docs/ai/sample-payload.json
```

PowerShell has no `<` redirection; there use:

```powershell
Get-Content docs/ai/sample-payload.json | node .claude/hooks/your-hook.mjs
```

3. Check the exit code: Bash `echo $?`, cmd `echo %ERRORLEVEL%`, PowerShell `$LASTEXITCODE`. Attach the command, the stderr text and the exit code to your PR.

## Results: `block-env-files.mjs` (PR #13 review, item 4)

Run on 2026-12-03. Exit 2 = blocked, exit 0 = allowed.

| Tool | Input | Exit | Expected |
|---|---|---|---|
| Read | `.env` | 2 | ok |
| Read | `D:\repo\.ENV` | 2 | ok |
| Read | `.env.local` | 2 | ok |
| Edit | `.env.local` | 2 | ok |
| Bash | `cat .env` | 2 | ok |
| Bash | `cat .ENV` | 2 | ok |
| Bash | `cat .env.local` | 2 | ok |
| Bash | `cat .env.example .env` | 2 | ok |
| PowerShell | `Get-Content .env` | 2 | ok |
| PowerShell | `Get-Content .ENV` | 2 | ok |
| PowerShell | `Get-Content .env.local` | 2 | ok |
| PowerShell | `Get-Content .env.example, .env.local` | 2 | ok |
| Read | `.env.example` | 0 | ok |
| Read | `.ENV.EXAMPLE` | 0 | ok |
| Bash | `cat .env.example` | 0 | ok |
| PowerShell | `Get-Content .env.example` | 0 | ok |
| Bash | `grep -n process.env.DB_FILE lib/db.ts` | 0 | ok |
| Read | `next-env.d.ts` | 0 | ok |

Second layer: `.claude/settings.json` `deny` has `Read(./.env)` and `Read(./.env.local)`.

### Round 2: sub-agent bypass test

A sub-agent ran 103 more cases. First run: 68 pass, 35 fail. After the fixes: 85 pass, 18 fail.

Fixed:
- `Grep` (`path`, `glob`) and `NotebookEdit` (`notebook_path`) are checked. They are in the hook matcher.
- These characters before `.env` are now found: `@ : , { } -`. Examples: `curl -d @.env …`, `git show HEAD:.env`, `Get-Content -Path:.env`, `Get-Content a.txt,.env`, `cat {.env,}`, `cat ${F:-.env}`.
- Split names are found: `cat ".e"nv`, `cat .e''nv`, Bash `cat .e\nv`.
- Read of `.env.example ` and `.env.example.` (trailing space or dot) is allowed.

Still fail, on purpose (false positives, the safer side): any command that names `.env` as text is blocked.
Examples: `echo .env >> .gitignore`, `git commit -m "ignore .env files"`, `grep -rn ".env" README.md`, `curl https://x/.env`.

Still fail, design limits (string matching cannot see them):
- Shell globs: `cat .en*`, `cat .e?v`, `cat *env*`, `cat .[e]nv`.
- Variables and run-time strings: `f=.e; cat ${f}nv`, `cat .$'env'`, PowerShell `gc (".e" + "nv")`.
- Environment dumps: `printenv`, `env`, `Get-ChildItem Env:`.
- Whole-folder reads: `grep -r SECRET .`, `tar czf x.tgz .`.
- Windows 8.3 short names: `cat ENV~1`, Read `C:\x\ENV~1`.

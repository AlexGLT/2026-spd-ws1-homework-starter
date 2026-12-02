// owner: @AlexGLT · why: applied migrations are tracked in schema_migrations; editing one makes fresh and existing databases differ, so a new migration must be added instead · review-by: 2027-04-24
//
// PreToolUse hook. Blocks changes to an applied migration in db/migrations/.
// "Applied" means committed to git (`git ls-files db/migrations`). If git fails, every existing file counts.
// A new, uncommitted file (for example 003_*.sql) is allowed, so the agent can fix the file it just wrote.
//   - Edit, Write, MultiEdit: checks tool_input.file_path.
//   - Bash, PowerShell: checks tool_input.command. It blocks when:
//       - a redirect (>, >>, >|, >&) writes to an applied file, or
//       - a copy or move command (cp, mv, Copy-Item, install, rsync, ...) has an applied file as its
//         destination, or copies a file with an applied name into db/migrations/, or
//       - the command has a write word (sed -i, tee, rm, Set-Content, writeFileSync, ...) AND names an
//         applied file (by path, or by a glob with *, ?, [] or {}), or names db/migrations/ with no
//         file in it (rm -rf db/migrations). db/ alone counts only with a delete or move word (rm -rf db).
//     The write word and the file can be anywhere in the command (pipes, loops and variables count).
//     The message of a git command (-m, --message) is removed first, so a commit message never counts.
// Second layer: `deny` rules for Edit of each applied file in .claude/settings.json. Add a line there
// when a new migration is committed.
// Known limits: shell checks read the command text only.
//   - A path built from pieces can pass. Some rare write tools are not listed.
//   - rsync of a whole folder into db/migrations/ passes.
//   - git checkout / git restore are allowed, also with an older revision.
//   - False positives: a write word anywhere blocks a read of an applied file in the same command
//     (`cp 001_x.sql 003_x.sql && sed -i … 003_x.sql`, `grep rename 001_x.sql`, `echo "a > 001_x.sql"`).
//     Split such a command into two calls, or use the Edit tool for the new file.
// Copying FROM a migration (cp 002_x.sql 003_x.sql) and reading one into another file are allowed on purpose.
// Exit 2 blocks the call and sends stderr to the agent. Exit 0 allows the call.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

// Words that change a file. Read-only commands (cat, ls, git diff, Get-Content) are not listed.
// Redirects and copy destinations are also checked by their target (steps 1 and 2).
const WRITE_WORDS = [
  /\bsed\b[^|;&\n]*\s(-[a-z]*i|--in-place)/i, // sed -i, sed --in-place
  /\bperl\b[^|;&\n]*\s-[a-z]*i/i, // perl -pi
  /\bawk\b[^|;&\n]*\s-i\s*inplace\b/i, // gawk -i inplace
  /\bsort\b[^|;&\n]*\s(-o|--output)\b/i, // sort -o
  /\b(curl|wget)\b[^|;&\n]*\s(-o|-O|--output)\b/, // curl -o, wget -O
  /\bln\b[^|;&\n]*\s-[a-z]*f/i, // ln -sf
  /\b(tee|rm|rmdir|del|erase|mv|move|ren|rename|truncate|dd|ed|ex|patch)\b/i,
  /\b(Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|Move-Item|Rename-Item|New-Item)\b/i,
  /\b(writeFile|writeFileSync|appendFile|appendFileSync|truncateSync|unlinkSync|rmSync|renameSync|createWriteStream|copyFile|copyFileSync|cpSync)\b/,
  /\bopenSync\([^)]*['"](r\+|[wa])/, // node fs.openSync(p, "w")
  /::(WriteAll\w+|AppendAll\w+|Delete|Move|Copy|Replace)\b/i, // [IO.File]::WriteAllText
  /\bopen\([^)]*['"](r\+|[wax])[tb+]*['"]/, // python open(p, "w"), open(p, mode="r+")
  /\.(write_text|write_bytes|unlink)\(/, // python pathlib
  /\bos\.(remove|unlink|rename|replace)\(/, // python os
  /\s-delete\b/, // find -delete
];
// PowerShell aliases that write, checked as the first word of a command segment only.
const WRITE_ALIASES = /^(sc|ac|clc|ri|rd|mi|rni|ni)$/i;
// Commands whose destination is checked (last operand, -t, --target-directory, -Destination).
const COPY_COMMANDS = /^(cp|copy|Copy-Item|cpi|mv|move|Move-Item|mi|install|rsync)$/i;

let payload;
try {
  payload = JSON.parse(readFileSync(0, "utf8"));
} catch {
  // Unreadable payload: do not block work because of a hook problem.
  process.exit(0);
}

const toolName = payload?.tool_name;
const toolInput = payload?.tool_input ?? {};
const projectDir = process.env.CLAUDE_PROJECT_DIR || payload?.cwd || process.cwd();
const migrationsDir = path.resolve(projectDir, "db", "migrations");

function block(name) {
  console.error(
    `BLOCKED: ${name} is an applied migration. ` +
      `Do not edit it. Create a new numbered file in db/migrations/ instead (for example 003_<name>.sql). ` +
      `Rule: docs/ai/team-agreement.md, "Editing an applied migration" is L0.`
  );
  process.exit(2);
}

// Lower-case base names of the applied migrations.
function appliedMigrations() {
  try {
    const out = execFileSync("git", ["-C", projectDir, "ls-files", "--", "db/migrations"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split("\n").filter(Boolean).map((f) => path.basename(f).toLowerCase());
  } catch {
    try {
      return readdirSync(migrationsDir).map((f) => f.toLowerCase());
    } catch {
      return [];
    }
  }
}

const applied = appliedMigrations();

// A file name without an NTFS stream suffix: "001_x.sql::$DATA" and "001_x.sql:s" write to 001_x.sql.
const stripStream = (name) => name.replace(/:.*$/, "");

// Supports *, ?, [abc], [!abc] and {a,b}. Returns undefined for a pattern it cannot read.
function globToRegExp(glob) {
  let re = "";
  let inClass = false;
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (inClass) {
      if (c === "]") inClass = false;
      re += c === "\\" ? "\\\\" : c;
    } else if (c === "*") re += ".*";
    else if (c === "?") re += ".";
    else if (c === "[") {
      inClass = true;
      re += "[";
      if (glob[i + 1] === "!" || glob[i + 1] === "^") {
        re += "^";
        i++;
      }
    } else if (c === "{") {
      braces++;
      re += "(?:";
    } else if (c === "}" && braces) {
      braces--;
      re += ")";
    } else if (c === "," && braces) re += "|";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  try {
    return new RegExp(`^${re}$`, "i");
  } catch {
    return undefined;
  }
}

// Removes quotes, turns \ into /, resolves ./ and //, drops a trailing /.
function normalize(token) {
  const t = token.replace(/^['"]+|['"]+$/g, "").replace(/\\/g, "/");
  return t ? path.posix.normalize(t).replace(/\/+$/, "") : "";
}

// True for "migrations", "db/migrations", "D:/.../db/migrations". An absolute path must end in db/migrations.
function isMigrationsDir(dir) {
  const d = dir.toLowerCase();
  if (!/(^|\/)migrations$/.test(d)) return false;
  return /^([a-z]:)?\//.test(d) ? /(^|\/)db\/migrations$/.test(d) : true;
}

const isGlob = (s) => /[*?[{]/.test(s);

function split(token) {
  const p = normalize(token);
  const i = p.lastIndexOf("/");
  const base = stripStream(i >= 0 ? p.slice(i + 1) : p).toLowerCase();
  return { p, dir: i >= 0 ? p.slice(0, i) : "", base };
}

// The applied file that a path or glob points to, or undefined.
function appliedTarget(token, commandMentionsDir) {
  const { dir, base } = split(token);
  if (!base || (dir && !isMigrationsDir(dir))) return undefined;
  if (isGlob(base)) {
    if (!dir && !commandMentionsDir) return undefined;
    const re = globToRegExp(base);
    return re && applied.find((name) => re.test(name));
  }
  return applied.find((name) => name === base);
}

const isFolderToken = (token) => {
  const { p } = split(token);
  return p !== "" && isMigrationsDir(p);
};

// db, the parent folder. Counts only with a delete or move word, because "db" is also a common code name.
const DELETE_WORDS = /\b(rm|rmdir|del|erase|rd|mv|move|Remove-Item|ri|Move-Item|mi)\b|\s-delete\b/i;
const isDbToken = (token) => {
  const d = split(token).p.toLowerCase();
  return d === "db" || d.endsWith(`${normalize(projectDir).toLowerCase()}/db`);
};

// A token that names a file in db/migrations/ (or with no folder): *.sql or a glob.
const isFileToken = (token) => {
  const { dir, base } = split(token);
  return base !== "" && (!dir || isMigrationsDir(dir)) && (base.endsWith(".sql") || isGlob(base));
};

// Splits at ; & | and new lines outside quotes. A heredoc keeps the whole command as one segment.
// Used only to find the first word of each command (copy commands, PowerShell aliases).
function segments(command) {
  if (command.includes("<<")) return [command];
  const out = [];
  let current = "";
  let quote = null;
  for (const c of command) {
    if (quote) {
      if (c === quote) quote = null;
      current += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      current += c;
    } else if (";|&\n".includes(c)) {
      out.push(current);
      current = "";
    } else current += c;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

// Words of a segment without a leading \ or a command prefix (command, sudo, exec, builtin, env).
function words(segment) {
  return segment
    .replace(/^\\/, "")
    .replace(/^((command|sudo|exec|builtin|env)\s+)+/i, "")
    .split(/\s+/)
    .filter(Boolean);
}

// The destination and the source operands of a copy or move command.
function copyOperands(args) {
  let dest;
  const operands = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const inline = a.match(/^(--target-directory|-Dest\w*):?=?(.+)$/i);
    if (inline && /[:=]/.test(a)) dest = inline[2];
    else if (/^(-t|--target-directory|-Dest\w*)$/i.test(a)) dest = args[++i];
    else if (/^-(Path|LiteralPath)$/i.test(a)) operands.push(args[++i]);
    else if (!a.startsWith("-")) operands.push(a);
  }
  if (dest === undefined) dest = operands.pop();
  return { dest, sources: operands.filter(Boolean) };
}

// Removes the message of a git command (-m "…", --message=…, -m "$(cat <<'EOF' … EOF )").
function withoutGitMessages(command) {
  if (!/\bgit\b/i.test(command)) return command;
  return command.replace(
    /(\s(?:-m|--message)(?:=|\s+))("\$\(cat\s+<<-?\s*'?(\w+)'?[\s\S]*?\n\s*\3\s*\)"|"(?:[^"\\]|\\.)*"|'[^']*'|\S+)/g,
    "$1MSG"
  );
}

if (FILE_TOOLS.has(toolName) && typeof toolInput.file_path === "string") {
  const target = path.resolve(projectDir, toolInput.file_path);
  const inMigrationsDir = path.dirname(target).toLowerCase() === migrationsDir.toLowerCase();
  const name = stripStream(path.basename(target)).toLowerCase();
  if (inMigrationsDir && applied.includes(name)) {
    block(name);
  }
}

if (SHELL_TOOLS.has(toolName) && typeof toolInput.command === "string") {
  // Remove commit messages and harmless redirects (2>&1, > /dev/null, > $null).
  const command = withoutGitMessages(toolInput.command)
    .replace(/\d*>&\d+/g, " ")
    .replace(/\d*>>?\s*(\/dev\/null|\$null|NUL)\b/gi, " ");
  const mentionsDir = /migrations/i.test(command);

  // 1. Redirect targets: block when the target is an applied file.
  for (const m of command.matchAll(/(?<![-=>])>>?[|&]?\s*(['"]?[^\s'";|&<>()]+['"]?)/g)) {
    const hit = appliedTarget(m[1], mentionsDir);
    if (hit) block(hit);
  }

  // 2. Copy and move commands: check the destination.
  let aliasWrites = false;
  for (const segment of segments(command)) {
    const [first = "", ...args] = words(segment);
    if (WRITE_ALIASES.test(first)) aliasWrites = true;
    if (!COPY_COMMANDS.test(first)) continue;
    const { dest, sources } = copyOperands(args);
    if (!dest) continue;
    const hit = appliedTarget(dest, mentionsDir);
    if (hit) block(hit);
    if (isFolderToken(dest)) {
      // Copy into the folder: the file keeps its name, so check the source names.
      for (const source of sources) {
        const name = split(source).base;
        if (applied.includes(name)) block(name);
      }
    }
  }

  // 3. Write words anywhere in the command, plus an applied file (or the folder) anywhere in it.
  const writes = aliasWrites || WRITE_WORDS.some((word) => word.test(command));
  if (writes) {
    const tokens = command.match(/[^\s'"`;|&<>()=]+/g) ?? [];
    const named = tokens.map((t) => appliedTarget(t, mentionsDir)).find(Boolean);
    if (named) block(named);
    const makesDirectory = /-ItemType\s+Directory\b|\bmkdir\b/i.test(command);
    const namesFolder =
      tokens.some(isFolderToken) || (DELETE_WORDS.test(command) && tokens.some(isDbToken));
    if (applied.length && !makesDirectory && !tokens.some(isFileToken) && namesFolder) {
      block("every file in db/migrations/");
    }
  }
}

process.exit(0);

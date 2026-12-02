// owner: @AlexGLT · why: .env* files hold secrets; the agent must not read or change them, and secrets must not enter the chat context · review-by: 2027-05-25
//
// PreToolUse hook. Blocks any access to a file whose name starts with ".env":
//   - Read, Edit, Write, MultiEdit: checks tool_input.file_path.
//   - NotebookEdit: checks tool_input.notebook_path.
//   - Grep: checks tool_input.path and tool_input.glob (Grep with output_mode "content" shows file text).
//   - Bash, PowerShell: checks every ".env" name in tool_input.command (for example "cat .env").
// Names are compared in lower case: on Windows ".ENV" and ".env" are the same file.
// Trailing dots, spaces and ":stream" suffixes are removed first: on Windows ".env." and ".env::$DATA" are ".env".
// Allowed: ".env.example". It is the committed template and holds no secrets.
// Exit 2 blocks the call and sends stderr to the agent. Exit 0 allows the call.
//
// Known limits (string matching cannot see them; the "deny" rules in settings.json are the second layer):
// shell globs ("cat .en*"), variables ("f=.e; cat ${f}nv"), strings built at run time,
// whole-folder reads ("grep -r SECRET ."), "printenv", Windows 8.3 short names ("ENV~1").

import { readFileSync } from "node:fs";
import path from "node:path";

const PATH_FIELDS = {
  Read: ["file_path"],
  Edit: ["file_path"],
  Write: ["file_path"],
  MultiEdit: ["file_path"],
  NotebookEdit: ["notebook_path"],
  Grep: ["path", "glob"],
};
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const ALLOWED = new Set([".env.example"]);

// A name that starts with ".env", at the start of the command or after one of: space " ' ` / \ = < > ( @ : , { } -
// "process.env.DB_FILE" does not match, because "s" comes before ".env".
const ENV_IN_COMMAND = /(?:^|[\s"'`/\\=<>(@:,{}-])(\.env[^\s"'`;|&<>(),{}]*)/gi;

let payload;
try {
  payload = JSON.parse(readFileSync(0, "utf8"));
} catch {
  // Unreadable payload: do not block work because of a hook problem.
  process.exit(0);
}

function block(what) {
  console.error(
    `BLOCKED: ${what} is a .env* file. ` +
      `Do not read or change .env* files. They can hold secrets. ` +
      `Ask the user to read or change the file themselves. ` +
      `Only .env.example is allowed.`
  );
  process.exit(2);
}

// ".env::$DATA" -> ".env", ".env.example. " -> ".env.example", ".ENV" -> ".env".
function normalize(name) {
  return name
    .replace(/:.*$/, "")
    .replace(/[.\s]+$/, "")
    .toLowerCase();
}

function isBlockedName(name) {
  const n = normalize(name);
  return n.startsWith(".env") && !ALLOWED.has(n);
}

const tool = payload?.tool_name;
const input = payload?.tool_input ?? {};

for (const field of PATH_FIELDS[tool] ?? []) {
  const value = input[field];
  if (typeof value !== "string") continue;
  // A glob such as "**/.env*": check its last part as a name.
  const name = path.basename(value.replace(/[\\/]+$/, ""));
  if (isBlockedName(name)) block(name);
}

if (SHELL_TOOLS.has(tool) && typeof input.command === "string") {
  const command = input.command;
  // Also check a copy without quotes, so that ".e"nv and .e''nv are found.
  // In Bash, also drop "\" before a letter, so that .e\nv is found. PowerShell paths keep "\".
  let joined = command.replace(/["'`]/g, "");
  if (tool === "Bash") joined = joined.replace(/\\(?=[a-z])/gi, "");
  for (const text of [command, joined]) {
    for (const match of text.matchAll(ENV_IN_COMMAND)) {
      if (isBlockedName(match[1])) block(normalize(match[1]));
    }
  }
}

process.exit(0);

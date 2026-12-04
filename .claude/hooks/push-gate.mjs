// 「不直接推 main」閘門：Claude Code 的 PreToolUse Hook。
// Agent 每次要執行 Terminal 指令之前，Claude Code 會先執行這支程式，
// 並把指令用 JSON 從 stdin 傳進來（tool_input.command）。
//   結束代碼 0：放行。  結束代碼 2：擋下，stderr 的文字會交給 Agent。
// 規則：指令裡有 git push，而且「現在在 main 分支」或「指令裡寫了 main」，就擋下。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.stderr.write("[閘門] 讀不到 Claude Code 傳來的內容，先擋下這個指令。請告訴使用者閘門出錯了。\n");
  process.exit(2);
}

const command = String(input.tool_input?.command ?? "");
if (!/\bgit\b[\s\S]*\bpush\b/.test(command)) process.exit(0);

// 現在在哪個分支。PUSH_GATE_BRANCH 只給測試用。
let branch = process.env.PUSH_GATE_BRANCH || "";
if (!branch) {
  try {
    branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: input.cwd || process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    branch = "";
  }
}

const protectedNames = ["main", "master"];
const onProtected = protectedNames.includes(branch);
const mentionsProtected = /(^|[\s:/+])(main|master)(\s|$|["';&|])/.test(command);
if (!onProtected && !mentionsProtected) process.exit(0);

process.stderr.write(
  [
    "[閘門] 不直接推 main：這個 git push 已經被擋下。",
    `現在的分支：${branch || "（查不到）"}`,
    "該怎麼辦：",
    "1. 先停下來，告訴使用者這次推送被閘門擋下了。",
    "2. 開一條新分支（git switch -c 分支名稱），把分支推上去，再請使用者在 GitHub 開 PR。",
    "不要改用其他寫法繞過這個閘門。",
  ].join("\n") + "\n",
);
process.exit(2);
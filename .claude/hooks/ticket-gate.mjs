// 「無票不開發」閘門：Claude Code 的 PreToolUse Hook。
// Agent 每次要用 Edit、Write 改檔之前，Claude Code 會先執行這支程式，
// 並把「它要改哪個檔案」用 JSON 從 stdin 傳進來（tool_input.file_path）。
//   結束代碼 0：放行。
//   結束代碼 2：擋下。寫到 stderr 的文字會交給 Agent，讓它知道為什麼被擋、該怎麼辦。
// 規則只有一條：tickets/ 裡沒有 status 是「開發中」的票，就不可以改 site/ 底下的檔案。
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// 專案的根目錄：這支程式在 .claude/hooks/ 底下，往上兩層。
// GATE_ROOT 只給測試用（在 Mac 上模擬 Windows 的路徑）。
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = process.env.GATE_ROOT || here;

// 把各種寫法的路徑變成同一種才能比較：反斜線換成斜線、Git Bash 的 /c/… 換成 c:/…、
// 去掉 . 和 ..、全部轉小寫（Windows 與 Mac 的檔名不分大小寫）。
function normalize(input) {
  let text = String(input).replace(/\\/g, "/");
  text = text.replace(/^\/([a-zA-Z])\//, "$1:/");
  const drive = /^[a-zA-Z]:/.exec(text)?.[0] ?? "";
  const absolute = text.slice(drive.length).startsWith("/");
  const parts = [];
  for (const part of text.slice(drive.length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return (drive + (absolute ? "/" : "") + parts.join("/")).toLowerCase();
}

const isAbsolute = (text) => /^([a-zA-Z]:)?[\\/]/.test(text);

// 同一個資料夾可能有兩種寫法（例如 Mac 的 /tmp 其實是 /private/tmp）：兩種都算。
function variants(target) {
  const list = [normalize(target)];
  let existing = target;
  let rest = "";
  for (let i = 0; i < 64 && !existsSync(existing); i += 1) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest = rest ? `${path.basename(existing)}/${rest}` : path.basename(existing);
    existing = parent;
  }
  try {
    const real = realpathSync.native(existing);
    list.push(normalize(rest ? `${real}/${rest}` : real));
  } catch {
    // 找不到就只用原本的寫法
  }
  return list;
}

function block(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  block("[閘門] 讀不到 Claude Code 傳來的內容，先擋下這次修改。請告訴使用者閘門出錯了，不要改用其他方法修改檔案。");
}

const toolInput = input.tool_input ?? {};
const target = toolInput.file_path ?? toolInput.notebook_path ?? "";
if (typeof target !== "string" || target === "") process.exit(0);

// 只管 site/ 底下的檔案，其他一律放行
const full = isAbsolute(target) ? target : `${input.cwd || root}/${target}`;
const roots = variants(root);
const inSite = variants(full).some((file) => roots.some((dir) => file.startsWith(`${dir}/site/`)));
if (!inSite) process.exit(0);

// tickets/ 裡有沒有「開發中」的票（看每張票最上面兩條 --- 之間的 status 那一行）
function activeTickets() {
  const dir = path.join(here, "tickets");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => {
    if (!name.toLowerCase().endsWith(".md")) return false;
    const text = readFileSync(path.join(dir, name), "utf8").replace(/^\uFEFF/, "");
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
    const status = /^status:\s*["']?([^"'#\r\n]*)/m.exec(frontmatter)?.[1].trim() ?? "";
    return status === "開發中";
  });
}

if (activeTickets().length > 0) process.exit(0);

block(
  [
    "[閘門] 無票不開發：tickets/ 裡沒有 status 是「開發中」的票，site/ 底下的修改已經被擋下。",
    `被擋下的檔案：${target}`,
    "該怎麼辦：",
    "1. 停下來，告訴使用者這次修改被閘門擋下了，原因是沒有「開發中」的票。",
    "2. 請使用者決定：要開票（用 new-ticket），或把已經有的票改成「開發中」。使用者同意之後再重新修改。",
    "不要改用 Terminal 指令或其他方法繞過這個閘門。",
  ].join("\n"),
);
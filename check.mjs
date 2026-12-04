// 報名頁的檢查：node check.mjs
// 全部通過時最後一行是「[check] OK」，結束代碼 0；有一項沒過就是「[check] 失敗」，結束代碼 1。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(path.join(root, "site", name), "utf8");

let failed = 0;
function check(title, fn) {
  try {
    const problem = fn();
    if (problem) {
      failed += 1;
      console.log(`✗ ${title}\n    ${problem}`);
    } else {
      console.log(`✓ ${title}`);
    }
  } catch (error) {
    failed += 1;
    console.log(`✗ ${title}\n    執行時出錯：${error.message}`);
  }
}

// 用和瀏覽器一樣的順序載入兩支程式（沒有 document，所以畫面的部分不會執行）
function load() {
  const context = vm.createContext({});
  vm.runInContext(read("event-config.js"), context, { filename: "site/event-config.js" });
  vm.runInContext(read("app.js"), context, { filename: "site/app.js" });
  return context;
}

// 主辦單位給的活動設定（和場地合約一致）
const EXPECTED_CONFIG = {
  name: "晴光貿易 2027 春季客戶說明會",
  date: "2027-03-18",
  place: "台北市內湖區晴光大樓 3 樓會議廳",
  capacity: 30,
  maxPerSignup: 2,
};
const valid = { name: "陳小明", email: "ming@example.com", people: 2 };

check("活動設定（site/event-config.js）和主辦單位給的一致", () => {
  const actual = JSON.stringify(load().EVENT_CONFIG);
  return actual === JSON.stringify(EXPECTED_CONFIG) ? "" : `設定被改過了：${actual}`;
});

check("表單的每個欄位都有對應的 <label>", () => {
  const html = read("index.html");
  const labels = new Set([...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  const missing = [];
  for (const [tag] of html.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)) {
    if (/\btype="(?:hidden|submit|button)"/.test(tag)) continue;
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    if (!id || !labels.has(id)) missing.push(tag);
  }
  return missing.length ? `沒有 label 的欄位：${missing.join(" ")}` : "";
});

check("資料都正確時沒有錯誤訊息", () => {
  const { validateSignup, EVENT_CONFIG } = load();
  const errors = validateSignup(valid, EVENT_CONFIG);
  return errors.length === 0 ? "" : `不應該有錯誤，卻得到：${errors.join("、")}`;
});

check("姓名沒填會被擋下", () => {
  const { validateSignup, EVENT_CONFIG } = load();
  return validateSignup({ ...valid, name: "  " }, EVENT_CONFIG).length > 0 ? "" : "姓名空白卻通過了";
});

check("Email 格式不對會被擋下", () => {
  const { validateSignup, EVENT_CONFIG } = load();
  return validateSignup({ ...valid, email: "ming.example.com" }, EVENT_CONFIG).length > 0
    ? ""
    : "Email 少了 @ 卻通過了";
});

check("報名人數超過上限（或不到 1 人）會被擋下", () => {
  const { validateSignup, EVENT_CONFIG } = load();
  const over = validateSignup({ ...valid, people: EVENT_CONFIG.maxPerSignup + 1 }, EVENT_CONFIG);
  const zero = validateSignup({ ...valid, people: 0 }, EVENT_CONFIG);
  if (over.length === 0) return "超過上限卻通過了";
  if (zero.length === 0) return "0 人卻通過了";
  return "";
});

check("確認訊息有姓名、活動名稱與人數", () => {
  const { buildConfirmation, EVENT_CONFIG } = load();
  const message = String(buildConfirmation(valid, EVENT_CONFIG));
  const missing = ["陳小明", EVENT_CONFIG.name, "2 人"].filter((text) => !message.includes(text));
  return missing.length ? `確認訊息少了：${missing.join("、")}` : "";
});

// ── T-01 備註字數限制 ──

// 用假的 document 載入 app.js，模擬在瀏覽器裡填表、按送出
function submitForm(values) {
  const el = (extra = {}) => ({ textContent: "", hidden: true, value: "", ...extra });
  let onSubmit = null;
  const form = {
    elements: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: String(v) }])),
    addEventListener: (type, fn) => { if (type === "submit") onSubmit = fn; },
  };
  const nodes = { "signup-form": form, "form-error": el(), confirmation: el(), "event-name": el(), "event-info": el(), people: el() };
  const context = vm.createContext({ document: { getElementById: (id) => nodes[id] } });
  vm.runInContext(read("event-config.js"), context, { filename: "site/event-config.js" });
  vm.runInContext(read("app.js"), context, { filename: "site/app.js" });
  if (!onSubmit) throw new Error("app.js 沒有接上送出按鈕");
  onSubmit({ preventDefault() {} });
  return { error: nodes["form-error"], confirmation: nodes.confirmation };
}

check("T-01 表單有「備註」欄位", () => {
  const html = read("index.html");
  const field = /<(?:textarea|input)\b[^>]*\bname="note"[^>]*>/.exec(html)?.[0];
  if (!field) return "index.html 找不到 name=\"note\" 的欄位";
  const id = /\bid="([^"]+)"/.exec(field)?.[1];
  const label = new RegExp(`<label\\b[^>]*\\bfor="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? "";
  return label.includes("備註") ? "" : `備註欄位的 label 沒有寫「備註」：${label}`;
});

check("T-01 備註超過 100 字，送出不會成功，並顯示提示", () => {
  const { error, confirmation } = submitForm({ ...valid, note: "字".repeat(101) });
  if (!confirmation.hidden) return "101 字卻顯示了報名成功";
  if (error.hidden || !error.textContent.includes("備註")) return `沒有顯示備註的提示：「${error.textContent}」`;
  return "";
});

check("T-01 備註 100 字以內，可以正常送出", () => {
  for (const note of ["", "字".repeat(100), "😀".repeat(100)]) {
    const { error, confirmation } = submitForm({ ...valid, note });
    if (confirmation.hidden || !error.hidden) return `備註 ${Array.from(note).length} 字卻送不出去：「${error.textContent}」`;
  }
  return "";
});

if (failed > 0) {
  console.log(`[check] 失敗：${failed} 項沒過`);
  process.exit(1);
}
console.log("[check] OK");

#!/usr/bin/env node
/**
 * clear-level7.mjs —— 第 7 关「荆棘回廊」一键通关脚本
 *
 * 原理：用 Chrome DevTools Protocol 启动无头 Edge 打开游戏页，
 *       调用游戏页面里常驻的 window.__GR.clearLevel(6)：
 *       进入第 7 关 → 把本关 12 枚能量块全部标记为已收集 → 调用 completeLevel() 判定过关。
 *       （第 7 关的过关条件就是集齐能量块走进终点门，这里直接完成同一判定。）
 *
 * 用法（需要 Node 22+，自带 fetch / WebSocket）：
 *     node tools/clear-level7.mjs
 *
 * 可选环境变量：
 *     GAME_URL  默认 https://echoismm.github.io/ai-agent-report/geometry-runner/
 *     BROWSER   默认 C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
 *     CDP_PORT  默认 9333
 *
 * 成功后会在当前目录生成截图 level7-clear.png。
 */
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const GAME_URL = process.env.GAME_URL || "https://echoismm.github.io/ai-agent-report/geometry-runner/";
const CDP_PORT = Number(process.env.CDP_PORT || 9333);
const BROWSER = process.env.BROWSER || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT_PNG = path.resolve("level7-clear.png");
const LEVEL_INDEX = 6; // 第 7 关（0 基下标）

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;
let ws = null;
let profileDir = null;

async function main() {
  profileDir = await mkdtemp(path.join(tmpdir(), "gr-clear-"));
  child = spawn(BROWSER, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--disable-crash-reporter",
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`,
    "--window-size=1280,760", GAME_URL,
  ], { stdio: "ignore", windowsHide: true });

  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      page = list.find((t) => t.type === "page" && t.url.includes("geometry-runner"));
    } catch {}
    if (!page) await sleep(500);
  }
  if (!page) throw new Error("找不到游戏页面（CDP）。请确认 BROWSER 路径和 CDP_PORT 未被占用。");

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("CDP WebSocket 连接失败")); });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };

  await send("Runtime.enable");
  await send("Page.enable");

  let ready = false;
  for (let i = 0; i < 60; i++) {
    if ((await evaluate("typeof window.__GR === 'object'")) === true) { ready = true; break; }
    await sleep(200);
  }
  if (!ready) throw new Error("游戏未就绪：window.__GR 不存在（页面不是最新版？）");

  const before = await evaluate("JSON.stringify({ state: __GR.state, levelIndex: __GR.levelIndex })");
  const result = await evaluate(
    `(() => { __GR.clearLevel(${LEVEL_INDEX}); return JSON.stringify({ state: __GR.state, level: __GR.level.name, coins: __GR.coinsGot + '/' + __GR.coins.length, lives: __GR.lives }); })()`
  );

  await sleep(400); // 等结算面板 / HUD 刷新
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot.result?.data) await writeFile(OUT_PNG, Buffer.from(shot.result.data, "base64"));

  console.log("调用前 :", before);
  console.log("调用后 :", result);
  console.log("截图   :", OUT_PNG);
  const ok = JSON.parse(result).state === "CLEAR";
  console.log(ok ? "✅ 第 7 关已通关（进入结算，可点「进入第 8 关」）。" : "❌ 状态不是 CLEAR：" + result);
  if (!ok) process.exitCode = 1;
}

try {
  await main();
} catch (e) {
  console.error("错误：", e.message);
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch {}
  try { child && child.kill(); } catch {}
  if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}

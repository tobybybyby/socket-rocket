/**
 * Full screen cannot be granted to a headless or embedded browser, so this opens a visible
 * Edge or Chrome window for a few seconds, presses the twin's own buttons with real mouse
 * events and records what the browser reports.
 *
 *   node scripts/twin-fullscreen.mjs http://localhost:3218 "C:/path/to/msedge.exe" <temporary profile folder>
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [base, browser, profile] = process.argv.slice(2);
const PORT = 9334;
const child = spawn(browser, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--window-size=1400,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let next = 0;
const waiting = new Map();
const send = (method, params = {}) => {
  const id = ++next;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => waiting.set(id, resolve));
};
const run = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.result.value;
const press = async (label) => {
  const [x, y] = await run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.textContent).trim() === '${label}'); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await sleep(2500);
};
const state = () => run(`({ fullscreen: !!document.fullscreenElement, width: innerWidth, height: innerHeight, screen: [screen.width, screen.height] })`);

const result = {};
try {
  for (let i = 0; i < 60 && !ws; i++) {
    await sleep(500);
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page");
      if (!page) continue;
      ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
      ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); };
    } catch { ws = undefined; }
  }
  await send("Page.enable");
  await send("Page.navigate", { url: `${base}/map` });
  for (let i = 0; i < 60; i++) { await sleep(500); if (await run(`!!document.querySelector('[data-ready="true"]')`)) break; }
  await send("Page.bringToFront");
  await sleep(1500);
  result.before = await state();
  await press("Full screen");
  result.afterButton = await state();
  await press("Leave full screen").catch(() => {});
  result.afterLeaving = await state();
  await press("Presentation");
  result.presentation = await state();
  await press("Exit presentation").catch(() => {});
  result.afterPresentation = await state();
} catch (e) {
  result.failed = String(e);
}
writeFileSync("docs/digital-twin/fullscreen-check.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
if (ws) send("Browser.close");
await sleep(1000);
child.kill();
process.exit(0);

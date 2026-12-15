/**
 * Opens every Phase 7 screen in a headless Chromium browser at several sizes, records errors and
 * page overflow, exercises the main interactions and captures screenshots.
 *
 *   node scripts/analytics-check.mjs http://localhost:3219 "C:/path/to/msedge.exe" <temporary profile folder>
 *
 * Run it against the check server only: it saves a scenario and reviews a recommendation.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [base = "http://localhost:3219", browser, profile] = process.argv.slice(2);
if (base.includes("3218")) throw new Error("This script changes planning records; run it against the check server.");
const SHOTS = path.resolve("docs/analytics/screenshots");
mkdirSync(SHOTS, { recursive: true });

const PORT = 9334;
const child = spawn(browser, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1600,1000", "--no-first-run", "--disable-extensions", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let next = 0;
const waiting = new Map();
let errors = [];

function send(method, params = {}) {
  const id = ++next;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page");
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
        ws.onmessage = (m) => {
          const data = JSON.parse(m.data);
          if (data.id) {
            const w = waiting.get(data.id);
            waiting.delete(data.id);
            if (data.error) w.reject(new Error(data.error.message));
            else w.resolve(data.result);
          } else if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
          else if (data.method === "Log.entryAdded" && data.params.entry.level === "error") errors.push(`${data.params.entry.text} ${data.params.entry.url ?? ""}`);
          else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") errors.push(data.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
        };
        return;
      }
    } catch {}
    await sleep(500);
  }
  throw new Error("The browser did not start");
}
async function run(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function open(url, width, height, mobile = false) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  const started = Date.now();
  await send("Page.navigate", { url: base + url });
  await sleep(250);
  for (let i = 0; i < 80; i++) {
    if (await run("document.readyState === 'complete' && !!document.querySelector('h1, [data-testid=twin-mode]')").catch(() => false)) break;
    await sleep(250);
  }
  const loaded = Date.now() - started;
  await sleep(900);
  return loaded;
}
async function shot(name, full = false) {
  const height = full ? await run("Math.min(2600, document.querySelector('main')?.scrollHeight ?? document.body.scrollHeight)") : null;
  if (height) await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: Math.max(900, height + 80), deviceScaleFactor: 1, mobile: false });
  if (height) await sleep(700);
  const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(r.data, "base64"));
}

const PAGES = [
  ["workforce", "/workforce"], ["workforce-kanban", "/workforce?view=kanban"], ["directory", "/workforce/people"], ["profile", "/workforce/people/U007?data=history"], ["employee-performance", "/workforce/performance"],
  ["planning", "/workforce/planning"], ["assignment", "/workforce/assignment"], ["requirements", "/workforce/requirements"], ["workforce-history", "/workforce/history"],
  ["executive", "/performance"], ["inbound", "/performance/inbound"], ["outbound", "/performance/outbound"], ["flow", "/performance/flow"], ["capacity", "/performance/capacity"], ["inventory", "/performance/inventory"], ["quality", "/performance/quality"], ["equipment", "/performance/equipment"], ["cost", "/performance/cost"],
  ["bottlenecks", "/decisions"], ["simulator", "/decisions/simulator"], ["recommendations", "/decisions/recommendations"], ["report-monthly", "/decisions/reports?report=monthly"], ["kpi", "/decisions/kpi"], ["control-tower", "/"],
];
const SIZES = [["1920x1080", 1920, 1080], ["1440x900", 1440, 900], ["1366x768", 1366, 768], ["tablet", 820, 1180], ["mobile", 390, 844, true]];

const result = { pages: [], interactions: {} };
try {
  await connect();
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  for (const [name, url] of PAGES) {
    const row = { name, loadMs: 0, overflow: [], errors: [] };
    for (const [size, w, h, mobile] of SIZES) {
      errors = [];
      const ms = await open(url, w, h, mobile);
      if (size === "1440x900") row.loadMs = ms;
      const facts = await run(`({ over: Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll("main")].map((m) => m.scrollWidth - m.clientWidth)), broken: /Application error|Unhandled Runtime|This page could not be found|Internal Server Error/.test(document.body.innerText), denied: /Not available for your role/.test(document.body.innerText) })`);
      if (facts.over > 1) row.overflow.push(`${size} +${facts.over}px`);
      if (facts.broken || facts.denied) row.errors.push(`${size}: error page`);
      if (errors.length) row.errors.push(...errors.map((e) => `${size}: ${e.slice(0, 200)}`));
      if (size === "1440x900") await shot(name, true);
      if (size === "mobile" && ["executive", "workforce", "planning", "simulator"].includes(name)) await shot(`${name}-mobile`);
    }
    result.pages.push(row);
    console.log(name, row.loadMs, "ms", row.overflow.join(", "), row.errors.length ? row.errors.slice(0, 3).join(" | ") : "");
  }

  const step = async (name, work) => {
    errors = [];
    try {
      result.interactions[name] = await work();
    } catch (e) {
      result.interactions[name] = `FAILED: ${e.message.slice(0, 200)}`;
    }
    if (errors.length) result.interactions[`${name} errors`] = errors.slice(0, 3);
    console.log(name, "->", JSON.stringify(result.interactions[name]));
  };
  const H = `const wait=(ms)=>new Promise(r=>setTimeout(r,ms)); const set=(el,v)=>{const p=Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p,'value').set.call(el,v); el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));}; const button=(t)=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===t);`;

  await step("employee drawer and twin link", async () => {
    await open("/workforce", 1440, 900);
    return run(`(async()=>{${H} const link=[...document.querySelectorAll('table a')].find(a=>a.href.includes('person=')); link.click(); await wait(1500); const aside=document.querySelector('aside[aria-label$="summary"]'); return { drawer: !!aside, twin: !!aside && [...aside.querySelectorAll('a')].some(a=>a.href.includes('/map?zone=')) }; })()`);
  });
  await step("schedule move is saved and audited", async () => {
    await open("/workforce/planning", 1440, 900);
    return run(`(async()=>{${H} const block=[...document.querySelectorAll('button[draggable=true]')].find(b=>b.title.startsWith('Break 13:00')); block.click(); await wait(200); button('+15 min').click(); await wait(3000); return [...document.querySelectorAll('[role=status]')].map(e=>e.textContent.trim()).join(''); })()`);
  });
  await step("schedule overlap is refused", async () => run(`(async()=>{${H} const block=[...document.querySelectorAll('button[draggable=true]')].find(b=>b.title.startsWith('Break 13:15')); block.click(); await wait(200); button('-30 min').click(); await wait(3000); return [...document.querySelectorAll('[role=status]')].map(e=>e.textContent.trim()).join(''); })()`));
  await step("plan restored", async () => run(`(async()=>{${H} button('Restore the standard plan')?.click(); await wait(3000); return /Standard plan for this day|Standard plan ·/.test(document.body.innerText) || document.body.innerText.includes('Standard plan'); })()`));
  await step("calculator validation", async () => {
    await open("/workforce/requirements", 1440, 900);
    return run(`(async()=>{${H} const label=[...document.querySelectorAll('form[aria-label="Proposed conditions"] label')].find(l=>l.textContent.includes('Wire share')); set(label.querySelector('input'),'40'); await wait(500); return document.querySelector('[role=alert]')?.textContent; })()`);
  });
  await step("scenario comparison and save", async () => {
    await open("/decisions/simulator", 1440, 900);
    return run(`(async()=>{${H} const picking=[...document.querySelectorAll('[data-testid=scenario-table] tr')].find(r=>r.textContent.startsWith('Picking labour'))?.textContent; const name=[...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('Scenario name')).querySelector('input'); set(name,'Browser check'); await wait(200); button('Save as new').click(); await wait(3000); return { picking, saved: document.querySelector('[role=status]')?.textContent.trim() }; })()`);
  });
  await step("recommendation reviewed", async () => {
    await open("/decisions/recommendations", 1440, 900);
    return run(`(async()=>{${H} const b=button('Mark reviewed'); if(!b) return 'no recommendation'; b.click(); await wait(3000); return [...document.querySelectorAll('[role=status]')].map(e=>e.textContent.trim()).join(''); })()`);
  });
  await step("exports", async () => run(`(async()=>{ const out={}; for (const f of ['csv','xls']) { const r=await fetch('/api/analytics/export?report=weekly&data=history&format='+f); const t=await r.text(); out[f]={ status:r.status, bytes:t.length, labelled:t.includes('Synthetic 12-month history') }; } return out; })()`));
  await step("twin analytics layers", async () => {
    await open("/map?zone=PICK&layer=waiting", 1600, 1000);
    await sleep(5000);
    return run(`({ legend: document.querySelector('[aria-label=Legend]')?.textContent, records: /zones with analytics/.test(document.body.innerText) })`);
  });
  await shot("twin-waiting");
  await step("twin 2D analytics plan", async () => {
    await run(`(async()=>{ [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='2D')?.click(); await new Promise(r=>setTimeout(r,1500)); })()`);
    return run(`!!document.querySelector('[data-testid=twin-2d]')`);
  });
  await shot("twin-waiting-2d");
  await step("analyst role restrictions", async () => {
    await send("Network.enable");
    await send("Network.setCookie", { name: "voltflow_persona", value: "U010", url: base });
    await open("/workforce/people/U007", 1440, 900);
    const profile = await run("/Not available for your role/.test(document.body.innerText)");
    await open("/performance/cost", 1440, 900);
    const cost = await run("/Not available for your role|restricted/i.test(document.body.innerText)");
    await open("/workforce", 1440, 900);
    const names = await run("document.body.innerText.includes('Restricted')");
    await send("Network.deleteCookies", { name: "voltflow_persona", url: base });
    return { profileDenied: profile, costDenied: cost, namesHidden: names };
  });
} finally {
  writeFileSync(path.resolve("docs/analytics/browser-check.json"), JSON.stringify(result, null, 2));
  child.kill();
}

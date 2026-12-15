/**
 * Drives the running application in a headless Chromium browser (Microsoft Edge or Chrome) to
 * measure the digital twin, test full screen and 2D/3D switching, and capture screenshots.
 *
 *   node scripts/twin-check.mjs http://localhost:3218 "C:/path/to/msedge.exe" <temporary profile folder>
 *
 * Demonstrations run on the separate simulation copy and are left when the script ends.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [base = "http://localhost:3218", browser, profile] = process.argv.slice(2);
const OUT = path.resolve("docs/digital-twin");
const SHOTS = path.join(OUT, "screenshots");
mkdirSync(SHOTS, { recursive: true });

const PORT = 9333;
const child = spawn(browser, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1600,1000",
  "--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--no-first-run", "--disable-extensions", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let next = 0;
const waiting = new Map();
const errors = [];

function send(method, params = {}) {
  const id = ++next;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = targets.find((t) => t.type === "page");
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
          else if (data.method === "Log.entryAdded" && data.params.entry.level === "error") errors.push(data.params.entry.text + " " + (data.params.entry.url ?? ""));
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

const HELPERS = `
  window.__w = (ms) => new Promise(r => setTimeout(r, ms));
  window.__button = (t) => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === t);
  window.__select = (label, value) => { const s = document.querySelector('select[aria-label="' + label + '"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, value); s.dispatchEvent(new Event('change', { bubbles: true })); };
  window.__view = (key) => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'returns') && [...x.options].some(o => o.value === 'site')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, key); s.dispatchEvent(new Event('change', { bubbles: true })); };
  window.__layer = (name) => [...document.querySelectorAll('input[name=layer]')].find(i => i.parentElement.textContent.trim() === name).click();
`;

async function open(width = 1600, height = 1000, mobile = false) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await send("Page.navigate", { url: `${base}/map` });
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (await run(`!!document.querySelector('[data-ready="true"]')`).catch(() => false)) break;
  }
  await sleep(2500);
  await run(HELPERS);
}

async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
  writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(r.data, "base64"));
  console.log("screenshot", name);
}

/** Measures while the camera is being dragged round, so every frame is a fresh view. */
async function bench(name, ms = 5000, drag = true) {
  const box = await run(`(() => { const r = document.querySelector('[data-testid=twin-3d] canvas').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const measuring = run(`window.__twinBench(${ms})`);
  if (drag) {
    const [x, y] = box;
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    const end = Date.now() + ms - 200;
    for (let i = 0; Date.now() < end; i++) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + Math.sin(i / 18) * 220, y: y + Math.sin(i / 31) * 40, button: "left", buttons: 1 });
      await sleep(16);
    }
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }
  const r = { view: name, ...(await measuring) };
  console.log(JSON.stringify(r));
  return r;
}

const report = { when: new Date().toISOString(), views: [], checks: {} };

try {
  await connect();
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await open();

  report.environment = await run(`(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl.getExtension('WEBGL_debug_renderer_info'); return { userAgent: navigator.userAgent, renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'not reported', devicePixelRatio, viewport: [innerWidth, innerHeight], cores: navigator.hardwareConcurrency }; })()`);
  console.log(report.environment);

  // 1. The views, twice each, balanced quality.
  for (let pass = 1; pass <= 2; pass++) {
    await run(`__view('site')`); await sleep(1800);
    report.views.push(await bench(`Entire site, pass ${pass}`));
    if (pass === 1) await shot("01-site-3d");
    await run(`__view('warehouse')`); await sleep(1800);
    report.views.push(await bench(`Warehouse interior, pass ${pass}`));
    if (pass === 1) { await run(`__view('warehouse')`); await run(`__view('reserve')`); await sleep(1800); await shot("02-interior"); }
  }

  // 2. Quality levels on the whole site.
  for (const q of ["low", "high", "balanced"]) {
    await run(`(async () => { const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'balanced')); if (!s) { __button('Layers and view')?.click(); await __w(500); } const t = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'balanced')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(t, '${q}'); t.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await run(`__view('site')`); await sleep(2000);
    report.views.push(await bench(`Entire site, ${q} quality`));
  }

  // 3. Rack close-up and pallet detail.
  await run(`(async () => { const s = document.querySelector('input[placeholder^="Search or scan"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, 'R10-S03-L03-P01'); s.dispatchEvent(new Event('input', { bubbles: true })); await __w(300); s.form.requestSubmit(); await __w(2000); })()`);
  await run(`(async () => { __button('Locate now')?.click(); await __w(1500); })()`);
  await run(`(async () => { __button('Rack')?.click(); await __w(2500); })()`);
  await shot("03-selected-rack");
  report.views.push(await bench("Rack close-up"));
  await run(`(async () => { __button('Close follow product')?.click(); await __w(500); __button('View rack in detail')?.click(); await __w(2000); })()`);
  await shot("04-pallet-detail");

  // 4. Layers.
  await open();
  await run(`__view('picking')`); await sleep(2000);
  await shot("05-picking-line");
  await run(`__layer('Equipment')`); await run(`__view('warehouse')`); await sleep(2000);
  await shot("09-equipment-layer");
  await run(`__layer('Storage occupancy')`); await run(`__view('reserve')`); await sleep(2000);
  await shot("10-inventory-heatmap");
  await run(`__layer('Reverse logistics')`); await run(`__view('returns')`); await sleep(2000);
  await shot("11-returns-rtv");

  // 5. Demonstrations: guided receipt, active conveyor, outbound loading, breakdown.
  const demoStep = async () => {
    await run(`(async () => { for (let k = 0; k < 40; k++) { const b = __button('Next event'); if (b && !b.disabled) { b.click(); return true; } await __w(250); } return false; })()`);
    await sleep(900);
  };
  const demo = async (value, steps, view) => {
    await run(`(async () => { __select('Start a demonstration', '${value}'); await __w(5000); })()`);
    await run(`__view('${view}')`);
    for (let i = 0; i < steps; i++) await demoStep();
  };
  const leave = () => run(`(async () => { (__button('Exit') ?? __button('Live'))?.click(); await __w(2500); })()`);

  await open();
  await demo("inbound:A", 6, "inbound");
  await sleep(20000);
  await shot("07-inbound-receiving");
  report.views.push(await bench("Guided receipt, camera moving"));
  await leave();

  await open();
  await demo("outbound:H", 6, "picking");
  await sleep(2500);
  await shot("06-active-conveyor");
  report.views.push(await bench("Active conveyor, camera moving"));
  report.views.push(await bench("Active conveyor, camera still", 5000, false));
  await leave();

  await open();
  // Stop as soon as pallets or cartons stand in outbound staging.
  await demo("outbound:A", 0, "outbound");
  for (let i = 0; i < 30; i++) {
    await demoStep();
    if (await run(`fetch('/api/twin').then(r => r.json()).then(d => d.snapshot.staged.length > 0)`)) break;
  }
  await sleep(2000);
  await shot("08-outbound-staging");
  report.views.push(await bench("Outbound staging and loading"));
  await leave();

  await open();
  await demo("outbound:D", 5, "warehouse");
  report.views.push(await bench("Breakdown and exceptions"));
  await leave();

  // 6. Repeated 2D and 3D switching: resources must not pile up.
  await open();
  const before = await run(`window.__twinBench(500)`);
  for (let i = 0; i < 10; i++) await run(`(async () => { __button('2D').click(); await __w(500); __button('3D').click(); await __w(1500); })()`);
  await sleep(3000);
  const after = await run(`window.__twinBench(500)`);
  report.checks.switching = {
    cycles: 10, before: { geometries: before.geometries, textures: before.textures, drawCalls: before.drawCalls }, after: { geometries: after.geometries, textures: after.textures, drawCalls: after.drawCalls },
    canvases: await run(`document.querySelectorAll('canvas').length`), stillIn3d: await run(`!!document.querySelector('[data-testid=twin-3d] canvas')`),
    modelRequests: await run(`performance.getEntriesByType('resource').filter(e => e.name.endsWith('.glb')).map(e => e.name.split('/').pop())`),
    snapshotRequests: await run(`performance.getEntriesByType('resource').filter(e => e.name.includes('/api/twin')).length`),
    heapMb: await run(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null`),
  };
  console.log(report.checks.switching);

  // 7. Presentation and real full screen.
  await open();
  const r = await run(`(async () => { const b = __button('Presentation'); const box = b.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: r[0], y: r[1], button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r[0], y: r[1], button: "left", clickCount: 1 });
  await sleep(2000);
  report.checks.fullscreenProbe = await run(`(async () => { const native = !!document.fullscreenElement; const log = []; if (!native) { const p = document.documentElement.requestFullscreen(); await Promise.race([p.then(() => log.push('granted'), (e) => log.push('refused: ' + e.message)), __w(3000).then(() => log.push('no answer'))]); } return { enteredByButton: native, direct: log.join(), now: !!document.fullscreenElement, enabled: document.fullscreenEnabled, notice: [...document.querySelectorAll('[role=status]')].map((e) => e.textContent) }; })()`);
  console.log(report.checks.fullscreenProbe);
  const full = report.checks.fullscreenProbe.enteredByButton;
  await run(`(async () => { __button('Start').click(); await __w(2500); })()`);
  const scenes = [];
  for (let i = 0; i < 12; i++) {
    scenes.push(await run(`document.querySelector('[aria-label=Presentation] p').textContent + ' | ' + document.querySelector('[aria-label=Presentation] h3').textContent`));
    if (i === 4) { await shot("12-presentation"); report.views.push(await bench("Presentation, reserve scene")); }
    if (i < 11) await run(`(async () => { __button('Next').click(); await __w(900); })()`);
  }
  await run(`(async () => { (__button('Exit presentation') ?? __button('Exit')).click(); await __w(2000); })()`);
  report.checks.presentation = { fullscreenEntered: full, fullscreenAfterExit: await run(`!!document.fullscreenElement`), scenes };
  console.log(report.checks.presentation);

  // 8. Tablet and phone widths.
  report.checks.screens = [];
  for (const [name, w, h, mobile] of [["tablet", 820, 1180, true], ["mobile", 390, 844, true]]) {
    await open(w, h, mobile);
    await shot(`13-${name}`);
    report.checks.screens.push({ name, size: [w, h], horizontalOverflow: await run(`document.documentElement.scrollWidth > innerWidth`), ready: await run(`!!document.querySelector('[data-ready="true"]')`) });
  }
  console.log(report.checks.screens);

  // 9. A missing model file falls back to the 2D plan.
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Network.setBlockedURLs", { urls: ["*.glb"] });
  await send("Page.navigate", { url: `${base}/map` });
  await sleep(9000);
  report.checks.missingModel = await run(`({ plan2d: !document.querySelector('[data-testid=twin-3d] canvas'), message: [...document.querySelectorAll('p')].map(p => p.textContent).find(t => t.startsWith('3D is not available')) ?? null })`);
  await send("Network.setBlockedURLs", { urls: [] });
  console.log(report.checks.missingModel);
} catch (e) {
  report.failed = String(e.stack ?? e);
  console.error(report.failed);
} finally {
  report.errors = [...new Set(errors)].slice(0, 30);
  writeFileSync(path.join(OUT, "browser-check.json"), JSON.stringify(report, null, 2));
  console.log("errors:", report.errors.length, report.errors.slice(0, 8));
  await send("Browser.close").catch(() => {});
  child.kill();
  process.exit(report.failed ? 1 : 0);
}

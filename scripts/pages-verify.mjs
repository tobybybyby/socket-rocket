/** Checks dist-pages before it is uploaded: a root index.html, the twin's assets, and nothing private. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const dir = "dist-pages";
const base = "/socket-rocket/";
const fail = (message) => {
  console.error(`✖ ${message}`);
  process.exit(1);
};

if (!existsSync(dir)) fail(`${dir}/ does not exist. The Pages build did not run.`);
if (!existsSync(join(dir, "index.html"))) fail(`${dir}/index.html is missing: GitHub Pages needs index.html at the root of the artifact.`);
const html = readFileSync(join(dir, "index.html"), "utf8");
if (!html.includes(`${base}assets/`)) fail(`index.html does not reference ${base}assets/: the base path was not applied.`);
if (!html.includes("SOCKET-ROCKET WMS")) fail("index.html does not carry the SOCKET-ROCKET WMS title.");

const required = [
  "models/warehouse-static-r2.glb", "models/warehouse-templates.glb",
  "draco/draco_decoder.wasm", "draco/draco_decoder.js", "draco/draco_wasm_wrapper.js",
  "brand/favicon.svg", "brand/socket-rocket-icon.svg", "brand/socket-rocket-logo-light.svg", "brand/socket-rocket-logo-dark.svg",
  "data/tables.json", "data/twin.json", "data/twin-detail.json", "data/twin-follow.json", "data/twin-replay.json", "data/twin-validation.json", "data/employees.json",
];
for (const f of required) if (!existsSync(join(dir, f))) fail(`Required file missing from ${dir}/: ${f}`);
for (const f of ["models/warehouse-static-r2.glb", "models/warehouse-templates.glb"]) {
  const head = readFileSync(join(dir, f)).subarray(0, 4).toString("ascii");
  if (head !== "glTF") fail(`${f} is not a binary glTF file.`);
}

const files = [];
(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(dir);
const banned = [/\.db(-wal|-shm|-journal)?$/i, /\.blend1?$/i, /(^|[\\/])\.env/i, /\.sqlite3?$/i, /(^|[\\/])backups[\\/]/i, /\.pdf$/i, /\.docx$/i, /\.xlsx$/i, /schema\.prisma$/i, /\.map$/i];
const bad = files.filter((f) => banned.some((re) => re.test(f)));
if (bad.length) fail(`Private or unrelated files in the artifact:\n  ${bad.map((f) => relative(dir, f)).join("\n  ")}`);

const total = files.reduce((n, f) => n + statSync(f).size, 0);
console.log(`✔ ${dir}: ${files.length} files, ${(total / 1048576).toFixed(1)} MB. index.html at the root, twin assets present, no private files.`);

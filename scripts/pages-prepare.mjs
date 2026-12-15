/** Copies the shared static assets into static-demo/public so that the Pages build (and its dev server) serve them under the base path. */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";

const out = "static-demo/public";
const copies = [
  ["public/brand", `${out}/brand`],
  ["public/draco", `${out}/draco`],
  // The first export, warehouse-static.glb, is not used by the scene and is left out.
  ["public/models/warehouse-static-r2.glb", `${out}/models/warehouse-static-r2.glb`],
  ["public/models/warehouse-templates.glb", `${out}/models/warehouse-templates.glb`],
];
rmSync(`${out}/models`, { recursive: true, force: true });
mkdirSync(`${out}/models`, { recursive: true });
for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.error(`Missing ${from}: the Digital Twin cannot be published without it.`);
    process.exit(1);
  }
  cpSync(from, to, { recursive: true });
}
if (!existsSync(`${out}/data/tables.json`)) {
  console.error("The synthetic dataset is missing. Run: npm run pages:data");
  process.exit(1);
}
console.log("Pages assets prepared in static-demo/public.");

import Link from "next/link";
import { DataBadge } from "@/components/data-badge";
import { DataGrid, type GridColumn, type GridRow } from "@/components/data-grid";
import { AlertList, CodeLink, PageHeader, ProgressBar, Section } from "@/components/page-parts";
import { formatDateTime, formatNumber, formatVnd } from "@/domain/format";
import { AGE_BANDS, ageBand, BUCKETS } from "@/domain/inventory";
import { words } from "@/domain/labels";
import { appNow, getDb } from "@/server/db";
import { openExceptions } from "@/server/exceptions";
import { inventorySnapshot, lotRows, VELOCITY_DAYS, type Snapshot } from "@/server/inventory";
import { requireUser } from "@/server/session";
import { cn } from "@/lib/utils";

const VIEWS = {
  overview: "Overview",
  sku: "By SKU",
  location: "By location",
  lpn: "By LPN",
  lot: "By lot",
  condition: "By condition",
  ageing: "Ageing",
  exceptions: "Exceptions",
} as const;
type View = keyof typeof VIEWS;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UNIT_LABEL = { pc: "pieces", coil: "coils" } as const;
type Positions = Snapshot["positions"];

/** Pieces and coils are different units, so they are totalled apart. */
function units(rows: Positions) {
  const total = (uom: string) => rows.filter((p) => p.sku.baseUom === uom).reduce((sum, p) => sum + p.quantity, 0);
  return { pc: total("pc"), coil: total("coil") };
}

function Figure({ label, rows, note, href }: { label: string; rows: Positions; note?: string; href?: string }) {
  const u = units(rows);
  const body = (
    <>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">
        {formatNumber(u.pc)} <span className="text-xs font-normal text-muted-foreground">{UNIT_LABEL.pc}</span>
      </p>
      <p className="text-sm tabular-nums">
        {formatNumber(u.coil)} <span className="text-xs text-muted-foreground">{UNIT_LABEL.coil}</span>
      </p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="panel p-3 hover:border-primary">
      {body}
    </Link>
  ) : (
    <div className="panel p-3">{body}</div>
  );
}

const common: GridColumn[] = [
  { key: "category", label: "Category", filter: true },
  { key: "brand", label: "Brand", filter: true },
  { key: "supplier", label: "Supplier", filter: true, hidden: true },
  { key: "abc", label: "ABC", filter: true },
];
const commonValues = (sku: Positions[number]["sku"]) => ({
  category: words(sku.family),
  brand: sku.brand,
  supplier: sku.supplier?.name ?? "",
  abc: sku.velocityClass,
});

export default async function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  await requireUser();
  const params = await searchParams;
  const view: View = (Object.keys(VIEWS) as View[]).find((v) => v === one(params.view)) ?? "overview";
  const db = await getDb();
  const now = await appNow();
  const snapshot = await inventorySnapshot(db, now.getTime());
  const { positions, summaries } = snapshot;

  const family = one(params.family);
  const initial: Record<string, string[]> = {};
  if (family) initial.category = [words(family)];
  for (const [param, column] of [["supplier", "supplier"], ["zone", "zone"], ["row", "row"], ["status", "status"]] as const) {
    const value = one(params[param]);
    if (value) initial[column] = [value];
  }
  const grid = (name: string, rows: GridRow[], columns: GridColumn[], searchLabel: string) => (
    <DataGrid key={JSON.stringify([view, initial])} name={name} rows={rows} columns={columns} searchLabel={searchLabel} initial={initial} />
  );

  let body: React.ReactNode;

  if (view === "overview") {
    const value = summaries.reduce((sum, s) => sum + (s.value ?? 0), 0);
    const low = summaries.filter((s) => s.status === "Low stock").length;
    const out = summaries.filter((s) => s.status === "Out of stock").length;
    const bucketRows = (b: string) => positions.filter((p) => p.bucket === b);
    const [reserveUsed, reserveTotal] = await Promise.all([
      db.location.count({ where: { type: "RESERVE", balances: { some: {} } } }),
      db.location.count({ where: { type: "RESERVE" } }),
    ]);
    const reservePct = reserveTotal ? (reserveUsed / reserveTotal) * 100 : 0;
    const totals = units(positions);
    const secondary = [
      ...BUCKETS.filter((b) => b !== "Available" && b !== "Pending put-away").map((b) => ({ label: b as string, rows: bucketRows(b) })),
      { label: "Forward picking (also counted above)", rows: positions.filter((p) => p.forward) },
    ];
    const share = (n: number, of: number) => (of ? (n / of) * 100 : 0);
    body = (
      <>
        <section aria-label="Stock totals" className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6 [&>*]:min-w-0">
          <Figure label="Total physical inventory" rows={positions} note="Total inventory across all stock conditions" />
          <Figure label="Available" rows={bucketRows("Available")} href="/inventory?view=condition&status=Available" />
          <div className="panel p-3">
            <p className="text-xs font-medium text-muted-foreground">Inventory value at cost</p>
            <p className="text-base font-semibold tabular-nums break-words sm:text-lg">{formatVnd(value)}</p>
            <p className="text-xs text-muted-foreground">Costs are generated demo values</p>
          </div>
          <Figure label="Pending put-away" rows={bucketRows("Pending put-away")} href="/inbound/putaway" />
          <Link href="/map" className="panel p-3 hover:border-primary">
            <p className="text-xs font-medium text-muted-foreground">Reserve utilisation</p>
            <p className="text-lg font-semibold tabular-nums">{reservePct.toFixed(1)}%</p>
            <ProgressBar value={reserveUsed} max={reserveTotal} limit={85} label="Reserve utilisation" />
            <p className="mt-1 text-xs text-muted-foreground">
              {formatNumber(reserveUsed)} of {formatNumber(reserveTotal)} positions · limit 85%
            </p>
          </Link>
          <Link href="/inventory?view=sku&status=Out%20of%20stock" className={cn("panel p-3 hover:border-primary", out > 0 && "border-tone-danger-fg")}>
            <p className="text-xs font-medium text-muted-foreground">Stockout risk</p>
            <p className="text-lg font-semibold tabular-nums">
              <span className={out ? "text-tone-danger-fg" : ""}>{out}</span> <span className="text-xs font-normal text-muted-foreground">SKUs out of stock</span>
            </p>
            <p className="text-sm tabular-nums">
              <span className={low ? "text-tone-warning-fg" : ""}>{low}</span> <span className="text-xs text-muted-foreground">below the reorder point</span>
            </p>
          </Link>
        </section>
        <Section title="Other stock conditions" description="Each bar is the share of all stock in the same unit. Pieces and coils are never added together.">
          <ul className="grid gap-x-6 gap-y-2 md:grid-cols-2 xl:grid-cols-3">
            {secondary.map(({ label, rows }) => {
              const u = units(rows);
              return (
                <li key={label} className="min-w-0 text-sm">
                  <p className="flex flex-wrap justify-between gap-x-2">
                    <span className="font-medium">{label}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatNumber(u.pc)} {UNIT_LABEL.pc} · {formatNumber(u.coil)} {UNIT_LABEL.coil}
                    </span>
                  </p>
                  <div className="mt-1 grid gap-0.5">
                    {(["pc", "coil"] as const).map((k) => (
                      <ProgressBar key={k} value={u[k]} max={totals[k] || 1} label={`${label}: ${share(u[k], totals[k]).toFixed(1)}% of all ${UNIT_LABEL[k]}`} />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
        <Section title="Condition by category" description="Every unit appears once. Rows add up to the total.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-1.5 text-left">Category</th>
                {BUCKETS.map((b) => (
                  <th key={b} className="px-2 text-right">
                    {b}
                  </th>
                ))}
                <th className="pl-2 text-right">Total</th>
                <th className="pl-2 text-left">Unit</th>
              </tr>
            </thead>
            <tbody>
              {(["WIRE", "WIRING_DEVICE", "PROTECTION"] as const).map((f) => {
                const own = positions.filter((p) => p.sku.family === f);
                const sum = (rows: Positions) => formatNumber(rows.reduce((total, p) => total + p.quantity, 0));
                return (
                  <tr key={f} className="border-b last:border-0">
                    <th className="py-1.5 text-left font-medium">{words(f)}</th>
                    {BUCKETS.map((b) => (
                      <td key={b} className="px-2 text-right">
                        {sum(own.filter((p) => p.bucket === b))}
                      </td>
                    ))}
                    <td className="pl-2 text-right font-semibold">{sum(own)}</td>
                    <td className="pl-2 text-muted-foreground">{f === "WIRE" ? "coils" : "pieces"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      </>
    );
  } else if (view === "sku") {
    const rows: GridRow[] = summaries.map((s) => ({
      id: s.sku.code,
      href: `/products/${s.sku.code}`,
      thumb: words(s.sku.family),
      sku: s.sku.code,
      name: s.sku.name,
      ...commonValues(s.sku),
      onHand: s.onHand,
      available: s.available,
      allocated: s.allocated,
      hold: s.held,
      forward: s.forward,
      uom: s.sku.baseUom,
      primary: s.primary,
      primaryHref: s.primary ? `/locations/${s.primary}` : null,
      zone: s.primaryZone,
      locations: s.locations,
      days: s.daysOfInventory === null ? null : Math.round(s.daysOfInventory),
      status: s.status,
      updated: (() => {
        const times = positions.filter((p) => p.skuId === s.sku.id).map((p) => p.lot.receivedAt.getTime());
        return times.length ? formatDateTime(new Date(Math.max(...times))) : "";
      })(),
    }));
    body = (
      <Section title="Inventory by SKU" description={`Days of inventory = available ÷ average daily shipments over ${VELOCITY_DAYS} days.`}>
        {grid(
          "inventory-by-sku",
          rows,
          [
            { key: "thumb", label: "Image", type: "thumb" },
            { key: "sku", label: "SKU", type: "link" },
            { key: "name", label: "Product name" },
            ...common,
            { key: "onHand", label: "On hand", type: "number" },
            { key: "available", label: "Available", type: "number" },
            { key: "allocated", label: "Allocated", type: "number" },
            { key: "hold", label: "Hold", type: "number" },
            { key: "forward", label: "Forward picking", type: "number" },
            { key: "uom", label: "Unit" },
            { key: "primary", label: "Primary location", type: "link", hrefKey: "primaryHref" },
            { key: "zone", label: "Zone", filter: true },
            { key: "locations", label: "Locations", type: "number" },
            { key: "days", label: "Days of inventory", type: "number" },
            { key: "status", label: "Stock status", type: "badge", filter: true },
            { key: "updated", label: "Latest receipt", hidden: true },
          ],
          "Search SKU or product name",
        )}
      </Section>
    );
  } else if (view === "location" || view === "lpn") {
    const source = view === "lpn" ? positions.filter((p) => p.lpn) : positions;
    const rows: GridRow[] = source.map((p) => ({
      id: String(p.id),
      href: view === "lpn" ? `/lpns/${p.lpn!.code}` : `/locations/${p.location.code}`,
      location: p.location.code,
      locationHref: `/locations/${p.location.code}`,
      zone: p.location.zone?.name ?? "",
      row: p.location.rackRow,
      lpn: p.lpn?.code ?? "Loose cartons",
      lpnHref: p.lpn ? `/lpns/${p.lpn.code}` : null,
      sku: p.sku.code,
      skuHref: `/products/${p.sku.code}`,
      lot: p.lot.lotNo,
      lotHref: `/lots/${p.lotId}`,
      ...commonValues(p.sku),
      quantity: p.quantity,
      uom: p.sku.baseUom,
      condition: p.bucket,
      status: words(p.status),
      age: p.ageDays,
      band: ageBand(p.ageDays),
    }));
    const where: GridColumn[] = [
      { key: "location", label: "Location", type: "link", hrefKey: "locationHref" },
      { key: "zone", label: "Zone", filter: true },
      { key: "row", label: "Rack row", filter: true, hidden: view === "lpn" },
      { key: "lpn", label: "LPN", type: "link", hrefKey: "lpnHref" },
    ];
    body = (
      <Section title={`Inventory by ${view === "lpn" ? "licence plate" : "location"}`}>
        {grid(
          `inventory-by-${view}`,
          rows,
          [
            ...(view === "lpn" ? [where[3], where[0], where[1], where[2]] : where),
            { key: "sku", label: "SKU", type: "link", hrefKey: "skuHref" },
            { key: "lot", label: "Lot", type: "link", hrefKey: "lotHref" },
            ...common.map((c) => ({ ...c, hidden: true })),
            { key: "quantity", label: "Quantity", type: "number" },
            { key: "uom", label: "Unit" },
            { key: "status", label: "Status", type: "badge", filter: true },
            { key: "condition", label: "Bucket", filter: true },
            { key: "age", label: "Age (days)", type: "number" },
            { key: "band", label: "Age band", filter: true, hidden: true },
          ],
          "Search location, LPN, SKU or lot",
        )}
      </Section>
    );
  } else if (view === "lot" || view === "ageing") {
    const lots = lotRows(snapshot);
    const rows: GridRow[] = lots.map((lot) => {
      const first = lot.rows[0];
      return {
        id: String(lot.id),
        href: `/lots/${lot.id}`,
        lot: lot.lotNo,
        sku: first.sku.code,
        skuHref: `/products/${first.sku.code}`,
        ...commonValues(first.sku),
        received: formatDateTime(lot.receivedAt),
        age: first.ageDays,
        band: ageBand(first.ageDays),
        fifo: lot.fifo,
        quantity: lot.rows.reduce((sum, p) => sum + p.quantity, 0),
        uom: first.sku.baseUom,
        places: lot.rows.length,
        condition: [...new Set(lot.rows.map((p) => p.bucket))].join(", "),
      };
    });
    const ordered = view === "ageing" ? [...rows].sort((a, b) => Number(b.age) - Number(a.age)) : rows;
    body = (
      <>
        {view === "ageing" && (
          <section aria-label="Age bands" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {AGE_BANDS.map((band) => (
              <Figure key={band} label={band} rows={positions.filter((p) => ageBand(p.ageDays) === band)} note="Days since receipt" />
            ))}
          </section>
        )}
        <Section title={view === "lot" ? "Inventory by lot" : "Ageing by lot, oldest first"} description="FIFO 1 is the lot to use first for that SKU.">
          {grid(
            `inventory-${view}`,
            ordered,
            [
              { key: "lot", label: "Lot", type: "link" },
              { key: "sku", label: "SKU", type: "link", hrefKey: "skuHref" },
              ...common,
              { key: "received", label: "Received" },
              { key: "age", label: "Age (days)", type: "number" },
              { key: "band", label: "Age band", filter: true },
              { key: "fifo", label: "FIFO", type: "number" },
              { key: "quantity", label: "Quantity", type: "number" },
              { key: "uom", label: "Unit" },
              { key: "places", label: "Positions", type: "number" },
              { key: "condition", label: "Bucket" },
            ],
            "Search lot or SKU",
          )}
        </Section>
      </>
    );
  } else if (view === "condition") {
    const groups = new Map<string, Positions>();
    for (const p of positions) groups.set(`${p.skuId}|${p.bucket}`, [...(groups.get(`${p.skuId}|${p.bucket}`) ?? []), p]);
    const rows: GridRow[] = [...groups].map(([key, list]) => ({
      id: key,
      href: `/products/${list[0].sku.code}`,
      sku: list[0].sku.code,
      name: list[0].sku.name,
      condition: list[0].bucket,
      ...commonValues(list[0].sku),
      quantity: list.reduce((sum, p) => sum + p.quantity, 0),
      uom: list[0].sku.baseUom,
      positions: list.length,
    }));
    body = (
      <Section title="Inventory by condition">
        {grid(
          "inventory-by-condition",
          rows,
          [
            { key: "condition", label: "Bucket", type: "badge", filter: true },
            { key: "sku", label: "SKU", type: "link" },
            { key: "name", label: "Product name" },
            ...common,
            { key: "quantity", label: "Quantity", type: "number" },
            { key: "uom", label: "Unit" },
            { key: "positions", label: "Positions", type: "number" },
          ],
          "Search SKU or name",
        )}
      </Section>
    );
  } else {
    const alerts = (await openExceptions(db, now)).filter((a) => a.department !== "Warehouse" || a.severity === "high");
    body = (
      <Section title="Inventory exceptions" description="Derived from current stock; an item leaves the list when its cause is resolved.">
        <AlertList alerts={alerts} />
      </Section>
    );
  }

  return (
    <>
      <PageHeader title="Inventory" description="One set of balances, derived from the ledger, seen several ways.">
        <DataBadge kind="calculated" />
        <DataBadge kind="simulated" />
      </PageHeader>
      <nav aria-label="Inventory views" className="flex gap-1 overflow-x-auto border-b">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link
            key={v}
            href={`/inventory?view=${v}`}
            aria-current={v === view ? "page" : undefined}
            className={cn("whitespace-nowrap border-b-2 px-3 py-1.5 text-sm", v === view ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground")}
          >
            {VIEWS[v]}
          </Link>
        ))}
        <span className="ml-auto self-center px-2 text-sm">
          <CodeLink href="/transactions">Movement history</CodeLink>
        </span>
      </nav>
      {body}
    </>
  );
}

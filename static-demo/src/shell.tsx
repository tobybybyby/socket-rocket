import { ChevronRight, FlaskConical, Menu as MenuIcon, RotateCcw, Search, Warehouse } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, NavMenu, Sidebar } from "@/components/shell/sidebar";
import { Button } from "@/components/ui/button";
import { Dialog, Popover } from "@/components/ui/overlay";
import { documentTitle } from "@/config/brand";
import { breadcrumbs } from "@/config/navigation";
import { pageTitle } from "@/components/shell/title-sync";
import { usePathname } from "next/navigation";
import { resetLocal } from "./local";
import { useTables } from "./data";

/** Dynamic tab title: "SOCKET-ROCKET WMS | Inventory". */
export function TitleSync() {
  const path = usePathname();
  useEffect(() => {
    document.title = documentTitle(pageTitle(path));
  }, [path]);
  return null;
}

function ProductSearch() {
  const { data } = useTables();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!data || needle.length < 2) return [];
    const skus = data.skus.filter((s) => `${s.code} ${s.name} ${s.brand}`.toLowerCase().includes(needle)).slice(0, 6).map((s) => ({ key: `s${s.code}`, label: String(s.code), sub: String(s.name), href: `/journey?q=${encodeURIComponent(String(s.code))}` }));
    const orders = data.orders.filter((o) => String(o.orderNo).toLowerCase().includes(needle)).slice(0, 3).map((o) => ({ key: `o${o.orderNo}`, label: String(o.orderNo), sub: `${o.customer} · ${o.stage}`, href: `/orders/list?q=${encodeURIComponent(String(o.orderNo))}` }));
    const locations = data.locations.filter((l) => String(l.code).toLowerCase().includes(needle)).slice(0, 3).map((l) => ({ key: `l${l.code}`, label: String(l.code), sub: `Location · ${l.type}`, href: `/map?find=${encodeURIComponent(String(l.code))}` }));
    return [...skus, ...orders, ...locations];
  }, [data, q]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={box} className="relative">
      <label className="relative block">
        <span className="sr-only">Search products, orders and locations</span>
        <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder="Search SKU, order, location" className="field h-8 w-44 lg:w-64" style={{ paddingLeft: "2rem" }} />
      </label>
      {open && hits.length > 0 && (
        <ul className="absolute right-0 z-40 mt-1 max-h-80 w-80 overflow-auto rounded-md border bg-card p-1 shadow-lg">
          {hits.map((h) => (
            <li key={h.key}>
              <Link href={h.href} onClick={() => { setOpen(false); setQ(""); }} className="block rounded px-2 py-1.5 text-sm hover:bg-muted">
                <span className="font-medium">{h.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{h.sub}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ResetDemo({ compact }: { compact?: boolean }) {
  return (
    <Button
      variant="outline"
      size="sm"
      title="Removes the changes made in this browser (saved scenarios, reviews, acknowledgements) and reloads the demo."
      onClick={() => {
        if (window.confirm("Reset the demo? Changes you made in this browser will be removed. The synthetic dataset itself is unchanged.")) {
          resetLocal();
          window.location.reload();
        }
      }}
    >
      <RotateCcw aria-hidden />
      <span className={compact ? "max-xl:sr-only" : undefined}>Reset demo</span>
    </Button>
  );
}

export function TopBar() {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const crumbs = breadcrumbs(path);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card px-3 lg:px-4">
      <Dialog side="left" open={menu} onOpenChange={setMenu} title="SOCKET-ROCKET WMS" className="bg-sidebar text-sidebar-foreground" trigger={<Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu"><MenuIcon /></Button>}>
        <NavMenu badges={{}} onNavigate={() => setMenu(false)} />
      </Dialog>
      <Link href="/" className="lg:hidden" aria-label="Control Tower"><Logo /></Link>
      <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
        <ol className="flex items-center gap-1 text-sm">
          {crumbs.map((c, i) => (
            <li key={c.label} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight className="size-3 text-muted-foreground" aria-hidden />}
              {c.href ? <Link href={c.href} className="truncate text-muted-foreground hover:text-primary">{c.label}</Link> : <span className="truncate font-medium">{c.label}</span>}
            </li>
          ))}
        </ol>
      </nav>
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <ProductSearch />
        <Popover trigger={<Button variant="ghost" size="lg" className="max-md:hidden" aria-label="Warehouse"><Warehouse aria-hidden /><span className="max-2xl:sr-only">Sóng Thần DC</span></Button>}>
          <p className="font-semibold">Sóng Thần distribution centre</p>
          <p className="text-xs text-muted-foreground">Electrical supplies, Sóng Thần industrial park. This is the only warehouse configured.</p>
        </Popover>
        <Popover trigger={<Button variant="outline" size="lg" aria-label="Interactive demo"><FlaskConical aria-hidden /><span className="max-sm:sr-only">Interactive Demo</span></Button>}>
          <p className="font-semibold">Interactive Demo</p>
          <p className="text-xs text-muted-foreground">Every figure comes from a synthetic dataset generated for this demo. Anything you change is kept in this browser only and is never sent anywhere. Use Reset demo to remove it.</p>
        </Popover>
        <ResetDemo compact />
      </div>
    </header>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <TitleSync />
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-2">Skip to content</a>
      <Sidebar badges={{}} />
      <div className="min-w-0 flex-1">
        <TopBar />
        <aside aria-label="Interactive demo" className="flex flex-wrap items-center gap-x-3 border-b bg-tone-info px-3 py-1 text-xs text-tone-info-fg lg:px-4">
          <b>Interactive Demo</b>
          <span>Synthetic dataset. Changes stay in this browser.</span>
        </aside>
        <main id="content" className="space-y-4 p-3 lg:p-5">{children}</main>
      </div>
    </div>
  );
}

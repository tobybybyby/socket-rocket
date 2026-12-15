"use client";

import { Bell, ChevronRight, Clock, FlaskConical, Menu as MenuIcon, Search, User, Warehouse } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertList, type Alert } from "@/components/page-parts";
import { Logo, NavMenu } from "@/components/shell/sidebar";
import { Button } from "@/components/ui/button";
import { Dialog, Popover } from "@/components/ui/overlay";
import { breadcrumbs } from "@/config/navigation";
import { currentShift, type ShiftBlock } from "@/domain/shift";
import { TIME_ZONE } from "@/domain/format";
import { switchPersona } from "@/server/actions";

interface Hit {
  kind: string;
  label: string;
  href: string;
  detail?: string;
}

/** Ctrl+K search. A scanner types a code and presses Enter, which opens the first result. */
function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [state, setState] = useState<{ q: string; hits: Hit[]; failed?: boolean }>({ q: "", hits: [] });
  const [active, setActive] = useState(0);
  const request = useRef<AbortController>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function type(next: string) {
    setQ(next);
    setActive(0);
    request.current?.abort();
    const controller = (request.current = new AbortController());
    if (!next.trim()) return setState({ q: "", hits: [] });
    fetch(`/api/search?q=${encodeURIComponent(next)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { hits: Hit[] }) => setState({ q: next, hits: data.hits }))
      .catch((error: Error) => error.name !== "AbortError" && setState({ q: next, hits: [], failed: true }));
  }

  function go(href: string) {
    setOpen(false);
    setQ("");
    setState({ q: "", hits: [] });
    router.push(href);
  }

  const kinds = [...new Set(state.hits.map((h) => h.kind))];
  const ordered = kinds.flatMap((k) => state.hits.filter((h) => h.kind === k));
  const loading = q.trim() !== "" && state.q !== q;

  return (
    <>
      <Button variant="outline" size="lg" className="min-w-0 justify-start bg-card text-muted-foreground md:w-40 lg:w-48 xl:w-64" onClick={() => setOpen(true)}>
        <Search aria-hidden />
        <span className="truncate max-sm:sr-only">Search or scan</span>
        <kbd className="ml-auto hidden rounded border px-1 text-[10px] md:inline">Ctrl K</kbd>
      </Button>
      <Dialog side="top" open={open} onOpenChange={setOpen} title="Search" description="SKU, product, LPN, lot, location, document, shipment, person or partner">
        <input
          autoFocus
          aria-label="Search or scan a code"
          value={q}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, ordered.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && !loading && ordered[active]) {
              go(ordered[active].href);
            }
          }}
          className="field h-11 w-full text-base"
          placeholder="Scan or type…"
          autoComplete="off"
        />
        <div className="mt-3" aria-live="polite">
          {loading && <p className="text-sm text-muted-foreground">Searching…</p>}
          {!loading && state.failed && <p className="text-sm text-tone-danger-fg">Search failed. Check that the application is running.</p>}
          {!loading && !state.failed && q.trim() && ordered.length === 0 && <p className="text-sm text-muted-foreground">Nothing matches “{q}”.</p>}
          {!loading &&
            kinds.map((kind) => (
              <div key={kind} className="mb-2">
                <p className="text-xs font-semibold text-muted-foreground">{kind}</p>
                <ul>
                  {ordered.map((h, i) =>
                    h.kind !== kind ? null : (
                      <li key={h.href + h.label}>
                        <button
                          type="button"
                          onClick={() => go(h.href)}
                          onMouseEnter={() => setActive(i)}
                          className={`flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left text-sm ${i === active ? "bg-muted" : ""}`}
                        >
                          <span className="font-medium">{h.label}</span>
                          <span className="truncate text-xs text-muted-foreground">{h.detail}</span>
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
        </div>
      </Dialog>
    </>
  );
}

// A clock that renders empty on the server, so server and browser never disagree.
const tick = (onChange: () => void) => {
  const timer = setInterval(onChange, 1000);
  return () => clearInterval(timer);
};
const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

function Clockwork({ blocks }: { blocks: ShiftBlock[] }) {
  const seconds = useSyncExternalStore(tick, () => Math.floor(Date.now() / 1000), () => 0);
  if (!seconds) return <span className="w-44" />;
  const now = new Date(seconds * 1000);
  const shift = currentShift(blocks, now);
  return (
    <div className="hidden items-center gap-2 text-xs xl:flex">
      <Clock className="size-4 text-muted-foreground" aria-hidden />
      <span className="leading-tight">
        <span className="block font-medium">{shift.name}</span>
        <span className="block tabular-nums text-muted-foreground">{clockFormat.format(now)} ICT</span>
      </span>
    </div>
  );
}

export interface TopBarProps {
  user: { code: string; name: string; role: string };
  personas: { code: string; label: string }[];
  alerts: Alert[];
  badges: Record<string, number>;
  blocks: ShiftBlock[];
}

export function TopBar({ user, personas, alerts, badges, blocks }: TopBarProps) {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const crumbs = breadcrumbs(path);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card px-3 lg:px-4">
      <Dialog
        side="left"
        open={menu}
        onOpenChange={setMenu}
        title="SOCKET-ROCKET WMS"
        className="bg-sidebar text-sidebar-foreground"
        trigger={
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
            <MenuIcon />
          </Button>
        }
      >
        <NavMenu badges={badges} onNavigate={() => setMenu(false)} />
      </Dialog>
      <Link href="/" className="lg:hidden" aria-label="Control Tower">
        <Logo />
      </Link>

      <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
        <ol className="flex items-center gap-1 text-sm">
          {crumbs.map((c, i) => (
            <li key={c.label} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight className="size-3 text-muted-foreground" aria-hidden />}
              {c.href ? (
                <Link href={c.href} className="truncate text-muted-foreground hover:text-primary">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate font-medium">{c.label}</span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <div className="ml-auto flex min-w-0 items-center gap-2">
        <GlobalSearch />
        <Popover
          trigger={
            <Button variant="ghost" size="lg" className="max-md:hidden" aria-label="Warehouse">
              <Warehouse aria-hidden />
              <span className="max-2xl:sr-only">Sóng Thần DC</span>
            </Button>
          }
        >
          <p className="font-semibold">Sóng Thần distribution centre</p>
          <p className="text-xs text-muted-foreground">Electrical supplies, Sóng Thần industrial park. This is the only warehouse configured.</p>
        </Popover>
        <Clockwork blocks={blocks} />
        <Popover
          trigger={
            <button type="button" className="flex items-center gap-1 rounded-md bg-tone-warning px-2 py-1 text-xs font-semibold text-tone-warning-fg">
              <FlaskConical className="size-3.5" aria-hidden />
              <span className="max-sm:sr-only">Demo Mode</span>
            </button>
          }
        >
          Stock, users, equipment and integrations are simulated. No hardware, ERP, OMS or WCS is connected. Entries you make are
          marked “Recorded”; generated history is marked “Simulated”.
        </Popover>
        <Popover
          className="w-[min(24rem,calc(100vw-1.5rem))]"
          trigger={
            <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications: ${alerts.length}`}>
              <Bell />
              {alerts.length > 0 && (
                <span className="absolute -right-0.5 -top-0.5 rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">{alerts.length}</span>
              )}
            </Button>
          }
        >
          <div className="max-h-96 overflow-y-auto">
            <AlertList alerts={alerts} />
          </div>
        </Popover>
        <Popover
          trigger={
            <Button variant="ghost" size="lg" aria-label={`User: ${user.role}`}>
              <User aria-hidden />
              <span className="max-xl:sr-only">{user.role}</span>
            </Button>
          }
        >
          <p className="font-semibold">{user.name}</p>
          <p className="mb-3 text-xs text-muted-foreground">
            {user.role} · {user.code}
          </p>
          <form action={switchPersona} className="space-y-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              Demonstration role
              <select name="persona" key={user.code} defaultValue={user.code} className="field w-full">
                {personas.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" size="lg" className="w-full">
              Switch role
            </Button>
          </form>
        </Popover>
      </div>
    </header>
  );
}

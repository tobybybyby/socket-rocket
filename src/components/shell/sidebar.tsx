"use client";

import {
  Activity, BarChart3, Boxes, ChevronDown, ClipboardList, Cog, Gift, Hand, Handshake, Lightbulb, Map, PackageCheck, PanelLeftClose, PanelLeftOpen,
  RefreshCw, Send, Settings, UserCheck, Tag, TrendingUp, Truck, Undo2, Users, type LucideIcon, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { NAV, type NavItem } from "@/config/navigation";
import { cn } from "@/lib/utils";

export const ICONS: Record<string, LucideIcon> = {
  tower: Activity, map: Map, truck: Truck, packageCheck: PackageCheck, boxes: Boxes, refresh: RefreshCw, hand: Hand,
  gift: Gift, send: Send, undo: Undo2, users: Users, cog: Cog, chart: BarChart3, trend: TrendingUp, tag: Tag,
  handshake: Handshake, settings: Settings, clipboard: ClipboardList, board: UserCheck, alert: TriangleAlert, bulb: Lightbulb,
};

/** Socket face, forward-motion pins and a lightning bolt. Same artwork as public/brand/socket-rocket-icon.svg. */
export function Logo() {
  return (
    <svg viewBox="0 0 64 64" className="size-8 shrink-0" role="img" aria-label="SOCKET-ROCKET">
      <rect width="64" height="64" rx="15" fill="#2563eb" />
      <circle cx="33" cy="32" r="22" fill="#102a43" />
      <circle cx="33" cy="32" r="22" fill="none" stroke="#7de0d4" strokeWidth="2.2" opacity=".55" />
      <rect x="15" y="25" width="10" height="4.6" rx="2.3" fill="#7de0d4" />
      <rect x="15" y="35" width="6" height="4.6" rx="2.3" fill="#7de0d4" />
      <path d="M38 11 22 35h9.5L27 53l17-26H34z" fill="#fff" />
    </svg>
  );
}

// The compact preference is kept in the browser.
const KEY = "voltflow.compact";
const subscribe = (onChange: () => void) => {
  window.addEventListener("voltflow:compact", onChange);
  return () => window.removeEventListener("voltflow:compact", onChange);
};
export function useCompact() {
  return useSyncExternalStore(subscribe, () => localStorage.getItem(KEY) === "1", () => false);
}
function setCompact(value: boolean) {
  localStorage.setItem(KEY, value ? "1" : "0");
  window.dispatchEvent(new Event("voltflow:compact"));
}

export function NavMenu({ badges, compact, onNavigate }: { badges: Record<string, number>; compact?: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const [closed, setClosed] = useState<string[]>([]);
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

  const item = (i: NavItem) => {
    const Icon = ICONS[i.icon];
    const childActive = i.children?.some((c) => isActive(c.href)) ?? false;
    const active = i.children ? childActive : isActive(i.href);
    const badge = badges[i.href];
    return (
      <li key={i.href}>
        <Link
          href={i.href}
          onClick={onNavigate}
          title={compact ? `${i.label}${i.phase ? ` (planned, Phase ${i.phase})` : ""}` : undefined}
          aria-label={compact ? i.label : undefined}
          aria-current={active && !i.children ? "page" : undefined}
          className={cn(
            "relative flex min-h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px]",
            compact && "justify-center px-0",
            active ? "bg-sidebar-accent font-medium text-white" : "hover:bg-sidebar-accent/70",
            i.phase && !active && "text-sidebar-foreground/60",
          )}
        >
          {active && <span className="absolute inset-y-1 left-0 w-0.5 rounded bg-sidebar-ring" aria-hidden />}
          <Icon className="size-4 shrink-0" aria-hidden />
          {!compact && <span className="min-w-0 flex-1 truncate">{i.label}</span>}
          {!compact && i.phase && <span className="rounded border border-sidebar-border px-1 text-[10px]" title={`Planned for Phase ${i.phase}`}>P{i.phase}</span>}
          {badge > 0 && (
            <span className={cn("rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-white", compact && "absolute right-1 top-0")}>
              {badge}
              <span className="sr-only"> open exceptions</span>
            </span>
          )}
        </Link>
        {!compact && i.children && (childActive || onNavigate) && (
          <ul className="ml-4 mt-0.5 border-l border-sidebar-border pl-3">
            {i.children.map((c) => {
              // The module's own page matches exactly, so it is not highlighted on its siblings.
              const on = c.href === i.href ? path === c.href : isActive(c.href);
              return (
              <li key={c.href}>
                <Link
                  href={c.href}
                  onClick={onNavigate}
                  aria-current={on ? "page" : undefined}
                  className={cn("block rounded px-2 py-1 text-xs", on ? "font-semibold text-white" : "hover:bg-sidebar-accent/70")}
                >
                  {c.label}
                </Link>
              </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="space-y-3">
      {NAV.map(({ group, items }) => (
        <div key={group}>
          {compact ? (
            <hr className="mx-2 mb-2 border-sidebar-border" />
          ) : (
            <button
              type="button"
              aria-expanded={!closed.includes(group)}
              onClick={() => setClosed((c) => (c.includes(group) ? c.filter((g) => g !== group) : [...c, group]))}
              className="flex w-full items-center justify-between px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60"
            >
              {group}
              <ChevronDown className={cn("size-3", closed.includes(group) && "-rotate-90")} aria-hidden />
            </button>
          )}
          {(compact || !closed.includes(group)) && <ul className="space-y-0.5">{items.map(item)}</ul>}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ badges }: { badges: Record<string, number> }) {
  const compact = useCompact();
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-screen shrink-0 flex-col bg-sidebar text-sidebar-foreground lg:flex",
        compact ? "w-16" : "w-64",
      )}
    >
      <Link href="/" className={cn("flex h-14 items-center gap-2.5 border-b border-sidebar-border px-3", compact && "justify-center px-0")}>
        <Logo />
        {!compact && (
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-semibold tracking-wide text-white">SOCKET-ROCKET WMS</span>
            <span className="block truncate text-[11px] text-sidebar-foreground/70">Electrical Distribution Intelligence</span>
          </span>
        )}
      </Link>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        <NavMenu badges={badges} compact={compact} />
      </div>
      <button
        type="button"
        onClick={() => setCompact(!compact)}
        aria-label={compact ? "Expand menu" : "Collapse menu"}
        className="flex h-10 items-center justify-center gap-2 border-t border-sidebar-border text-xs hover:bg-sidebar-accent"
      >
        {compact ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        {!compact && "Collapse menu"}
      </button>
    </aside>
  );
}

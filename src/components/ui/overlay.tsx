"use client";

/** Dialog, side drawer, dropdown menu and popover, all on Radix so keyboard and focus behave. */
import { X } from "lucide-react";
import { Dialog as D, DropdownMenu as M, Popover as P } from "radix-ui";
import { cn } from "@/lib/utils";

const overlay = "fixed inset-0 z-40 bg-navy/40 data-[state=open]:animate-in data-[state=open]:fade-in";

interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** "right" is the detail drawer, "left" the mobile menu, "top" the command palette. */
  side?: "center" | "right" | "left" | "top";
  className?: string;
}

const PLACE = {
  center: "left-1/2 top-1/2 max-h-[85vh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg",
  top: "left-1/2 top-[10vh] max-h-[75vh] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg",
  right: "inset-y-0 right-0 w-[min(30rem,100vw)] border-l",
  left: "inset-y-0 left-0 w-[min(17rem,85vw)]",
};

export function Dialog({ open, onOpenChange, trigger, title, description, children, side = "center", className }: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className={overlay} />
        <D.Content className={cn("fixed z-50 flex flex-col overflow-y-auto border bg-card shadow-lg", PLACE[side], className)}>
          <div className="flex items-start justify-between gap-3 px-4 pt-3">
            <div>
              <D.Title className="text-sm font-semibold">{title}</D.Title>
              <D.Description className={description ? "text-xs text-muted-foreground" : "sr-only"}>
                {description ?? title}
              </D.Description>
            </div>
            <D.Close className="rounded-md p-1 hover:bg-muted" aria-label="Close">
              <X className="size-4" />
            </D.Close>
          </div>
          <div className="p-4">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Menu({ trigger, children, align = "end" }: { trigger: React.ReactNode; children: React.ReactNode; align?: "start" | "end" }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align={align} sideOffset={4} className="z-50 max-h-80 min-w-44 overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

const itemClass = "flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-highlighted:bg-muted";

export function MenuItem({ children, onSelect, asChild }: { children: React.ReactNode; onSelect?: () => void; asChild?: boolean }) {
  return (
    <M.Item asChild={asChild} onSelect={onSelect} className={itemClass}>
      {children}
    </M.Item>
  );
}

export function MenuCheck({ children, checked, onChange }: { children: React.ReactNode; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <M.CheckboxItem
      checked={checked}
      onCheckedChange={onChange}
      // Stay open so several boxes can be ticked in one go.
      onSelect={(e) => e.preventDefault()}
      className={cn(itemClass, "pl-7 relative")}
    >
      <M.ItemIndicator className="absolute left-2">✓</M.ItemIndicator>
      {children}
    </M.CheckboxItem>
  );
}

export function Popover({ trigger, children, className }: { trigger: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <P.Root>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={6} className={cn("z-50 w-80 rounded-md border bg-popover p-3 text-sm shadow-md", className)}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

"use client";

/** Leaves something out on screens that have their own version of it. */
import { usePathname } from "next/navigation";

export function HideOn({ path, children }: { path: string; children: React.ReactNode }) {
  return usePathname() === path ? null : <>{children}</>;
}

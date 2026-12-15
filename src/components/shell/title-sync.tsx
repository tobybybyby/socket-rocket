"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { breadcrumbs } from "@/config/navigation";
import { documentTitle } from "@/config/brand";

export function pageTitle(path: string) {
  if (path === "/map") return "Digital Twin";
  const crumbs = breadcrumbs(path);
  if (crumbs.length === 1) return crumbs[0].label;
  return `${crumbs[0].label} – ${crumbs[1].label}`;
}

/** Keeps the browser tab title in step with the screen: "SOCKET-ROCKET WMS | Inventory". */
export function TitleSync() {
  const path = usePathname();
  useEffect(() => {
    const title = documentTitle(pageTitle(path));
    const apply = () => { if (document.title !== title) document.title = title; };
    apply();
    // The framework writes its own title after a navigation; put ours back.
    const node = document.querySelector("title");
    const watcher = node ? new MutationObserver(apply) : null;
    if (node && watcher) watcher.observe(node, { childList: true, characterData: true, subtree: true });
    return () => watcher?.disconnect();
  }, [path]);
  return null;
}

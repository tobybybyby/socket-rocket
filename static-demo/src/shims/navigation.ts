import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  window.addEventListener("sr:refresh", cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("sr:refresh", cb);
  };
};

export const currentHash = () => {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return { path: path.startsWith("/") ? path : `/${path}`, query };
};
const snapshotPath = () => currentHash().path;
const snapshotQuery = () => currentHash().query;

export const usePathname = () => useSyncExternalStore(subscribe, snapshotPath, () => "/");
export function useSearchParams() {
  const query = useSyncExternalStore(subscribe, snapshotQuery, () => "");
  return new URLSearchParams(query);
}
export function useRouter() {
  const go = (to: string) => {
    window.location.hash = to.replace(/^#/, "");
  };
  return {
    push: go,
    replace: (to: string) => window.location.replace(`#${to.replace(/^#/, "")}`),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    refresh: () => window.dispatchEvent(new Event("sr:refresh")),
    prefetch: () => {},
  };
}
export const redirect = (to: string) => {
  window.location.replace(`#${to}`);
};
export const notFound = () => {
  throw new Error("Not found");
};

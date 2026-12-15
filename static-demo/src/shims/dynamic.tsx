import { lazy, Suspense, type ComponentType, type ReactNode } from "react";

interface Options { ssr?: boolean; loading?: () => ReactNode }

/** next/dynamic for the browser build: a lazy chunk with the same loading placeholder. */
export default function dynamic<P extends object>(load: () => Promise<{ default: ComponentType<P> } | ComponentType<P>>, options: Options = {}) {
  const Lazy = lazy(async () => {
    const m = await load();
    return "default" in (m as object) ? (m as { default: ComponentType<P> }) : { default: m as ComponentType<P> };
  });
  return function Dynamic(props: P) {
    return (
      <Suspense fallback={options.loading?.() ?? null}>
        <Lazy {...(props as P & object)} />
      </Suspense>
    );
  };
}

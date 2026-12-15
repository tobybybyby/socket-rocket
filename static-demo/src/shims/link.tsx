import type { AnchorHTMLAttributes, ReactNode } from "react";

/** `/inventory?x=1` becomes `#/inventory?x=1`; the Pages demo routes by hash so every address survives a refresh. */
export const toHash = (href: string) => (/^(https?:|mailto:|#|\/api\/)/.test(href) ? href : `#${href.startsWith("/") ? href : `/${href}`}`);

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string | { pathname?: string; query?: Record<string, string> }; children?: ReactNode; prefetch?: boolean; scroll?: boolean; replace?: boolean };

export default function Link({ href, prefetch: _p, scroll: _s, replace: _r, ...rest }: Props) {
  const target = typeof href === "string" ? href : `${href.pathname ?? "/"}${href.query ? `?${new URLSearchParams(href.query)}` : ""}`;
  return <a href={toHash(target)} {...rest} />;
}

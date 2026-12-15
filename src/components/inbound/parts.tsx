/** Pieces shared by the yard and inbound screens. */
import Link from "next/link";
import { Empty } from "@/components/page-parts";
import { TIME_ZONE } from "@/domain/format";
import { toneFor, type Tone } from "@/domain/labels";
import { ToneBadge } from "@/components/status-badge";
import { cn } from "@/lib/utils";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, day: "2-digit", month: "short" });

export const hhmm = (d: Date | null | undefined) => (d ? clock.format(d) : "–");
export const when = (d: Date | null | undefined) => (d ? `${dayMonth.format(d)} ${clock.format(d)}` : "–");
/** Value for a datetime-local field, in Vietnam time. */
export const localValue = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 16);

export const Word = ({ children }: { children: string }) => <ToneBadge tone={toneFor(children)}>{children}</ToneBadge>;

const YARD = [
  ["/yard", "Overview"],
  ["/yard/calendar", "Appointment calendar"],
  ["/yard/vehicles", "Vehicle register"],
  ["/yard/board", "Live dock board"],
  ["/yard/history", "Vehicle history"],
] as const;

const INBOUND = [
  ["/inbound", "Overview"],
  ["/inbound/asn", "ASN"],
  ["/inbound/receiving", "Receiving"],
  ["/inbound/quality", "Quality inspection"],
  ["/inbound/quarantine", "Quarantine"],
  ["/inbound/putaway", "Put-away tasks"],
  ["/inbound/history", "History"],
  ["/inbound/simulation", "Simulation"],
] as const;

export function SubNav({ module, current }: { module: "yard" | "inbound"; current: string }) {
  return (
    <nav aria-label="Section" className="-mb-px flex gap-1 overflow-x-auto border-b lg:flex-wrap">
      {(module === "yard" ? YARD : INBOUND).map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={cn(
            "shrink-0 border-b-2 px-3 py-2 text-sm",
            href === current ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

const EDGE: Record<Tone, string> = {
  neutral: "border-l-border",
  info: "border-l-primary",
  success: "border-l-tone-success-fg",
  warning: "border-l-tone-warning-fg",
  danger: "border-l-tone-danger-fg",
  special: "border-l-tone-special-fg",
};

/** One measure. The coloured edge and the note carry the state; the number stays in the text colour. */
export function Stat({
  label,
  value,
  unit,
  note,
  href,
  tone = "neutral",
  definition,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  note?: string;
  href?: string;
  tone?: Tone;
  definition?: string;
}) {
  const body = (
    <>
      <span className="block text-xs text-muted-foreground">{label}</span>
      <span className="block text-2xl font-semibold leading-tight tabular-nums">
        {value}
        {unit && <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>}
      </span>
      {note && <span className={cn("block text-xs", tone === "warning" || tone === "danger" ? `font-medium text-tone-${tone}-fg` : "text-muted-foreground")}>{note}</span>}
    </>
  );
  const frame = cn("panel block min-w-0 border-l-4 px-3 py-2", EDGE[tone]);
  return href ? (
    <Link href={href} title={definition} className={cn(frame, "hover:bg-muted/50")}>
      {body}
    </Link>
  ) : (
    <div title={definition} className={frame}>
      {body}
    </div>
  );
}

export const Stats = ({ children }: { children: React.ReactNode }) => (
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] sm:gap-3">{children}</div>
);

export function Grid({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  // `relative` keeps screen-reader labels inside the scroll area instead of widening the page.
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap py-1.5 pr-4 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="py-2 pr-4 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Side view of a delivery truck with its container; the fill shows how much is unloaded. */
export function Truck({ filled = 1, className }: { filled?: number; className?: string }) {
  const load = Math.max(0, Math.min(1, filled));
  return (
    <svg viewBox="0 0 96 40" className={cn("h-9 w-24 text-navy", className)} role="img" aria-label={`Vehicle, ${Math.round(load * 100)}% still loaded`}>
      <rect x="2" y="6" width="66" height="24" rx="2" className="fill-muted" stroke="currentColor" strokeWidth="1.5" />
      <rect x={4} y="8" width={62 * load} height="20" className="fill-primary/35" />
      {[1, 2, 3, 4, 5].map((i) => (
        <line key={i} x1={2 + i * 11} y1="6" x2={2 + i * 11} y2="30" stroke="currentColor" strokeWidth=".5" opacity=".35" />
      ))}
      <path d="M70 12h13l9 10v8H70z" fill="currentColor" />
      <path d="M73 15h9l5 6H73z" className="fill-card" />
      {[14, 28, 80].map((x) => (
        <g key={x}>
          <circle cx={x} cy="33" r="5" fill="currentColor" />
          <circle cx={x} cy="33" r="2" className="fill-card" />
        </g>
      ))}
    </svg>
  );
}

// Code 39: nine elements a character, bar and space alternating; 1 marks a wide element.
const CODE39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001", "5": "100110000", "6": "001110000",
  "7": "000100101", "8": "100100100", "9": "001100100", A: "100001001", B: "001001001", C: "101001000", D: "000011001",
  E: "100011000", F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100", K: "100000011", L: "001000011",
  M: "101000010", N: "000010011", O: "100010010", P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110",
  U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000", Z: "011010000", "-": "010000101", "*": "010010100",
};

export function Barcode({ value }: { value: string }) {
  let x = 0;
  const bars: React.ReactNode[] = [];
  for (const char of `*${value}*`) {
    const pattern = CODE39[char] ?? CODE39["-"];
    [...pattern].forEach((wide, i) => {
      const width = wide === "1" ? 3 : 1;
      if (i % 2 === 0) bars.push(<rect key={x} x={x} width={width} height="40" />);
      x += width;
    });
    x += 1;
  }
  return (
    <svg viewBox={`0 0 ${x} 40`} preserveAspectRatio="none" className="h-14 w-full fill-black" role="img" aria-label={`Barcode ${value}`}>
      {bars}
    </svg>
  );
}

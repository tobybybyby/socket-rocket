/** Printable licence-plate label. Printing or reprinting changes no stock. */
import { PrintButton } from "@/components/inbound/forms";
import { Barcode } from "@/components/inbound/parts";

export function LpnLabel({ code, rows }: { code: string; rows: [string, string][] }) {
  return (
    <div className="space-y-2">
      <div className="print-label w-full max-w-sm rounded-md border-2 border-black bg-white p-3 text-black">
        <p className="flex justify-between text-xs font-semibold">
          <span>SOCKET-ROCKET WMS licence plate</span>
          <span>Demonstration</span>
        </p>
        <Barcode value={code} />
        <p className="text-center font-mono text-lg font-bold tracking-widest">{code}</p>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-semibold">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <PrintButton />
    </div>
  );
}

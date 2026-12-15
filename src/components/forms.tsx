"use client";

import { CheckCircle2, CircleAlert, X } from "lucide-react";
import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { blockLocationAction, createSkuAction, reverseAction, updateSkuAction, type ActionState } from "@/server/actions";

/** Result of the last action, shown as a notification until dismissed. */
export function Toast({ state }: { state: ActionState }) {
  const [dismissed, setDismissed] = useState<ActionState>(null);
  const show = state && dismissed !== state;
  const Icon = state?.ok ? CheckCircle2 : CircleAlert;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 max-w-[min(24rem,calc(100vw-2rem))]">
      {show && (
        <div className={`flex items-start gap-2 rounded-lg border bg-card p-3 text-sm shadow-lg ${state.ok ? "text-tone-success-fg" : "text-tone-danger-fg"}`}>
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{state.message}</p>
          <button type="button" aria-label="Dismiss" onClick={() => setDismissed(state)}>
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/** A button that asks before the surrounding form is submitted. Required fields are checked first. */
function ConfirmSubmit({
  label,
  title,
  message,
  variant = "default",
  pending,
}: {
  label: string;
  title: string;
  message: string;
  variant?: "default" | "destructive" | "outline";
  pending: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        type="button"
        size="lg"
        variant={variant}
        disabled={pending}
        onClick={() => button.current!.form!.reportValidity() && setOpen(true)}
      >
        {pending ? "Working…" : label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={title}>
        <p className="mb-4 text-sm">{message}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="lg" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="lg"
            variant={variant === "destructive" ? "destructive" : "default"}
            onClick={() => {
              setOpen(false);
              button.current!.form!.requestSubmit();
            }}
          >
            Confirm
          </Button>
        </div>
      </Dialog>
    </>
  );
}

export function ReverseForm({ transactionId, label }: { transactionId: number; label: string }) {
  const [state, action, pending] = useActionState(reverseAction, null);
  return (
    <form action={action} className="max-w-xl space-y-3">
      <input type="hidden" name="transactionId" value={transactionId} />
      <label className="grid gap-1 text-sm">
        Reason for the reversal
        <input name="reason" required minLength={5} maxLength={200} className="field w-full" />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" required className="mt-1 size-4" />
        <span>I confirm the goods are physically back where this reversal says they are.</span>
      </label>
      <ConfirmSubmit
        variant="destructive"
        pending={pending}
        label={`Reverse ${label}`}
        title={`Reverse ${label}?`}
        message="A new correcting transaction is posted. It cannot be reversed or deleted."
      />
      <Toast state={state} />
    </form>
  );
}

export function BlockForm({ code, blocked }: { code: string; blocked: boolean }) {
  const [state, action, pending] = useActionState(blockLocationAction, null);
  return (
    <form action={action} className="flex max-w-2xl flex-wrap items-end gap-3">
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="blocked" value={String(!blocked)} />
      {!blocked && (
        <label className="grid gap-1 text-sm">
          Type
          <select name="kind" className="field">
            <option value="blocked">Blocked</option>
            <option value="maintenance">Under maintenance</option>
          </select>
        </label>
      )}
      <label className="grid min-w-56 flex-1 gap-1 text-sm">
        Reason
        <input name="reason" required minLength={5} maxLength={200} className="field w-full" />
      </label>
      <ConfirmSubmit
        variant="outline"
        pending={pending}
        label={blocked ? "Unblock location" : "Block location"}
        title={blocked ? `Unblock ${code}?` : `Block ${code}?`}
        message={blocked ? "The location will accept stock again." : "The location will accept no stock until it is unblocked."}
      />
      <Toast state={state} />
    </form>
  );
}

export interface SkuFormValues {
  code: string;
  name: string;
  description: string;
  brand: string;
  subcategory: string;
  barcode: string | null;
  supplierId: number | null;
  unitWeightKg: number;
  unitsPerCarton: number;
  unitsPerPallet: number;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  minQty: number | null;
  maxQty: number | null;
  safetyStockQty: number | null;
  reorderPointQty: number | null;
  preferredZone: string | null;
  valueClass: string;
  velocityClass: string;
  unitCostVnd: number | null;
  sellingPriceVnd: number | null;
  fragile: boolean;
  active: boolean;
  verified: boolean;
}

interface Options {
  suppliers: { id: number; name: string }[];
  zones: { code: string; name: string }[];
}

/** Edits a product when `sku` is given; creates one otherwise. */
export function SkuForm({ sku, suppliers, zones }: Options & { sku?: SkuFormValues }) {
  const [state, action, pending] = useActionState(sku ? updateSkuAction : createSkuAction, null);

  const text = (name: keyof SkuFormValues | "code", label: string, value: string | null = "", required = false) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <input name={name} required={required} defaultValue={value ?? ""} className="field w-full" />
    </label>
  );
  const number = (name: keyof SkuFormValues, label: string, value: number | null | undefined, required = false, step = "1") => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <input type="number" name={name} step={step} min="0" required={required} defaultValue={value ?? ""} className="field w-full" />
    </label>
  );
  const select = (name: string, label: string, value: string | number, options: [string | number, string][]) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <select name={name} defaultValue={value} className="field w-full">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
  const check = (name: string, label: string, value: boolean) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={value} className="size-4" />
      {label}
    </label>
  );
  const abc: [string, string][] = [["A", "A"], ["B", "B"], ["C", "C"]];
  const group = (title: string, children: React.ReactNode) => (
    <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <legend className="mb-2 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );

  return (
    // Remount after a save so the fields show what is stored.
    <form action={action} key={JSON.stringify(sku ?? null)} className="space-y-5">
      {sku && <input type="hidden" name="code" value={sku.code} />}
      {group(
        "Identification",
        <>
          {!sku && text("code", "SKU code", "", true)}
          {text("name", "Product name", sku?.name, true)}
          {text("barcode", "Barcode (8–14 digits)", sku?.barcode)}
          {text("brand", "Brand", sku?.brand)}
          {text("subcategory", "Subcategory", sku?.subcategory)}
          {!sku && select("family", "Category", "PROTECTION", [["WIRE", "Wire"], ["WIRING_DEVICE", "Wiring device"], ["PROTECTION", "Protection"]])}
          {select("supplierId", "Supplier", sku?.supplierId ?? "", [["", "None"], ...suppliers.map((s): [number, string] => [s.id, s.name])])}
          <div className="sm:col-span-2 lg:col-span-4">{text("description", "Description", sku?.description, true)}</div>
        </>,
      )}
      {group(
        "Physical specifications",
        <>
          {!sku && select("baseUom", "Unit of measure", "pc", [["pc", "Piece"], ["coil", "100 m coil"]])}
          {number("unitWeightKg", "Unit weight (kg)", sku?.unitWeightKg, true, "0.001")}
          {number("unitsPerCarton", "Units per carton", sku?.unitsPerCarton, true)}
          {number("unitsPerPallet", "Units per pallet", sku?.unitsPerPallet, true)}
          {number("lengthMm", "Length (mm)", sku?.lengthMm)}
          {number("widthMm", "Width (mm)", sku?.widthMm)}
          {number("heightMm", "Height (mm)", sku?.heightMm)}
        </>,
      )}
      {group(
        "Inventory parameters",
        <>
          {number("minQty", "Minimum inventory", sku?.minQty)}
          {number("maxQty", "Maximum inventory", sku?.maxQty)}
          {number("safetyStockQty", "Safety stock", sku?.safetyStockQty)}
          {number("reorderPointQty", "Reorder point", sku?.reorderPointQty)}
          {select("preferredZone", "Preferred storage zone", sku?.preferredZone ?? "", [["", "None"], ...zones.map((z): [string, string] => [z.code, z.name])])}
          {!sku && select("pickType", "Picking method", "CARTON_FLOW", [["CARTON_FLOW", "Carton flow"], ["PALLET_FACE", "Pallet face"], ["WIRE_CAGE", "Wire cage"]])}
        </>,
      )}
      {group(
        "Commercial and classification",
        <>
          {number("unitCostVnd", "Unit cost (VND)", sku?.unitCostVnd)}
          {number("sellingPriceVnd", "Selling price (VND)", sku?.sellingPriceVnd)}
          {select("velocityClass", "Operational ABC (velocity)", sku?.velocityClass ?? "C", abc)}
          {select("valueClass", "Financial ABC (value)", sku?.valueClass ?? "C", abc)}
        </>,
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {check("active", "Active (not discontinued)", sku?.active ?? true)}
        {check("fragile", "Fragile: never on level 5", sku?.fragile ?? false)}
        {check("verified", "Pack sizes and weight checked against the real goods", sku?.verified ?? false)}
      </div>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Saving…" : sku ? "Save product" : "Create product"}
      </Button>
      <Toast state={state} />
    </form>
  );
}

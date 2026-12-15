"use client";

/** The two shapes of inbound action: a single button, or a short form in a dialog. */
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Toast } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { controlAction } from "@/server/control/actions";
import { inboundAction } from "@/server/inbound/actions";
import { outboundAction } from "@/server/outbound/actions";

/** Operations of the outbound module are prefixed "o.", those of the control modules "c.". */
const actionFor = (op: string) => (op.startsWith("o.") ? outboundAction : op.startsWith("c.") ? controlAction : inboundAction);

type Data = Record<string, string | number>;
type Variant = "default" | "outline" | "destructive" | "secondary";

const hidden = (op: string, data: Data) =>
  Object.entries({ op, ...data }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);

function Submit({ label, variant, size }: { label: string; variant: Variant; size: "sm" | "lg" }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size={size} variant={variant} disabled={pending}>
      {pending ? "Working…" : label}
    </Button>
  );
}

/** A form on the page itself: one button, with any fields passed as children. */
export function ActionForm({
  op,
  data = {},
  label,
  variant = "default",
  size = "sm",
  className,
  children,
}: {
  op: string;
  data?: Data;
  label: string;
  variant?: Variant;
  size?: "sm" | "lg";
  className?: string;
  children?: React.ReactNode;
}) {
  const [state, action] = useActionState(actionFor(op), null);
  return (
    <form action={action} className={className ?? (children ? "flex flex-wrap items-end gap-2" : "inline-flex")}>
      {hidden(op, data)}
      {children}
      <Submit label={label} variant={variant} size={size} />
      <Toast state={state} />
    </form>
  );
}

export function ActionDialog({
  op,
  data = {},
  label,
  title,
  description,
  submit,
  variant = "outline",
  size = "sm",
  children,
}: {
  op: string;
  data?: Data;
  label: string;
  title?: string;
  description?: string;
  submit?: string;
  variant?: Variant;
  size?: "sm" | "lg";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(actionFor(op), null);
  // Close once the server accepts it; a refusal keeps the entries on screen.
  useEffect(() => {
    if (state?.ok) setOpen(false); // eslint-disable-line react-hooks/set-state-in-effect -- reacting to the server's answer
  }, [state]);
  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={title ?? label} description={description}>
        <form action={action} className="grid gap-3">
          {hidden(op, data)}
          {children}
          {state && !state.ok && (
            <p role="alert" className="rounded-md bg-tone-danger px-3 py-2 text-sm text-tone-danger-fg">
              {state.message}
            </p>
          )}
          <div className="flex justify-end">
            <Submit label={submit ?? label} variant="default" size="lg" />
          </div>
        </form>
      </Dialog>
      <Toast state={state?.ok ? state : null} />
    </>
  );
}

/** A field a handheld scanner types into. The demo button stands in for a scanner and says so. */
export function ScanField({ label, expected, name = "scan" }: { label: string; expected?: string | null; name?: string }) {
  const [value, setValue] = useState("");
  return (
    <div className="grid gap-1 text-sm">
      <label className="grid gap-1">
        {label}
        <input name={name} value={value} onChange={(e) => setValue(e.target.value)} required autoComplete="off" autoCapitalize="characters" className="field h-11 w-full font-mono text-base" />
      </label>
      {expected && (
        <button type="button" onClick={() => setValue(expected)} className="justify-self-start text-xs text-primary underline">
          Demo scan: {expected}
        </button>
      )}
    </div>
  );
}

/** Evidence photo with a preview before it is sent. */
export function PhotoField() {
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <div className="grid gap-2 text-sm">
      <label className="grid gap-1">
        Photo evidence (JPEG, PNG or WebP, up to 4 MB)
        <input
          type="file"
          name="photo"
          accept="image/jpeg,image/png,image/webp"
          className="field h-auto w-full py-1.5"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setPreview(file ? URL.createObjectURL(file) : null);
          }}
        />
      </label>
      {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the file just chosen */}
      {preview && <img src={preview} alt="Chosen photo" className="max-h-40 rounded-md border" />}
    </div>
  );
}

export function PrintButton({ label = "Print label" }: { label?: string }) {
  return (
    <Button type="button" variant="outline" size="lg" onClick={() => window.print()}>
      {label}
    </Button>
  );
}

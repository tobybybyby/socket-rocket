"use client";

import { useState } from "react";
import { ActionForm } from "@/components/inbound/forms";
import { Button } from "@/components/ui/button";
import { Field } from "./parts";

interface Props {
  customers: { id: number; label: string }[];
  skus: { code: string; name: string; baseUom: string }[];
  day: string;
}

/** A multi-line order: add as many lines as needed. */
export function NewOrderForm({ customers, skus, day }: Props) {
  const [rows, setRows] = useState([0, 1, 2]);
  return (
    <ActionForm op="o.createOrder" label="Save and confirm order" size="lg" className="grid max-w-3xl gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Customer">
          <select name="customerId" required className="field">
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Requested delivery date">
          <input type="date" name="day" defaultValue={day} required className="field" />
        </Field>
        <Field label="Priority">
          <select name="priority" defaultValue="3" className="field">
            <option value="1">1, urgent</option>
            <option value="2">2, high</option>
            <option value="3">3, normal</option>
          </select>
        </Field>
        <Field label="Delivery window">
          <input name="window" placeholder="Customer default" className="field" />
        </Field>
        <Field label="Special handling">
          <input name="handling" maxLength={120} className="field" />
        </Field>
      </div>
      <datalist id="sku-codes">
        {skus.map((s) => (
          <option key={s.code} value={s.code}>{`${s.name} (${s.baseUom})`}</option>
        ))}
      </datalist>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-semibold">Order lines</legend>
        {rows.map((row, i) => (
          <div key={row} className="flex gap-2">
            <input name="sku" list="sku-codes" required placeholder="Product code" aria-label={`Product, line ${i + 1}`} className="field h-10 min-w-0 flex-1 font-mono" />
            <input name="qty" type="number" min={1} required placeholder="Qty" aria-label={`Quantity, line ${i + 1}`} className="field h-10 w-28" />
            <Button type="button" variant="outline" disabled={rows.length === 1} onClick={() => setRows(rows.filter((r) => r !== row))}>
              Remove
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="justify-self-start" onClick={() => setRows([...rows, Math.max(...rows) + 1])}>
          Add line
        </Button>
      </fieldset>
    </ActionForm>
  );
}

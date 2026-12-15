/** Recorded exceptions with their resolution. */
import Link from "next/link";
import { ActionDialog } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { words } from "@/domain/labels";
import { Field } from "./parts";

export function ExceptionList({ rows }: { rows: { id: number; openedAt: Date; kind: string; entity: string; href: string; detail: string; resolvedAt: Date | null; resolution: string | null }[] }) {
  return (
    <Grid
      head={["Opened", "Kind", "Record", "Detail", "State"]}
      empty="No exceptions."
      rows={rows.map((e) => [
        when(e.openedAt),
        words(e.kind),
        <Link key="l" href={e.href} className="font-medium text-primary hover:underline">{e.entity}</Link>,
        e.detail,
        e.resolvedAt ? (
          `Closed: ${e.resolution}`
        ) : (
          <ActionDialog key="r" op="o.resolve" data={{ id: e.id }} label="Resolve" submit="Close the exception">
            <Field label="How it was resolved"><input name="note" required minLength={5} className="field" /></Field>
          </ActionDialog>
        ),
      ])}
    />
  );
}

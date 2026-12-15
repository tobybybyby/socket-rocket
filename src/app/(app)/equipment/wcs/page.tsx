import { inFleet } from "@/config/fleet";
import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { COMMAND_STATUS, WCS_LABEL } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "WCS Events" };

const FLOW: [string, string][] = [
  ["WMS", "Decides what to do; owns stock, orders and tasks"],
  ["WCS (simulated)", "Turns a task into device commands and collects answers"],
  ["Devices (not connected)", "Conveyor, pick-to-light, scales, printers"],
];

export default async function Wcs() {
  const user = await requireUser();
  const db = await getDb();
  const [commands, equipment] = await Promise.all([db.wcsCommand.findMany({ orderBy: { id: "desc" }, take: 100 }), db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } })]);
  const devices = equipment.filter((e) => /conveyor|light|scale|printer/i.test(e.type));
  const manage = can(user.role, "equipment.manage") || can(user.role, "outbound.supervise");

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/wcs" title="Warehouse Control System" description={`${WCS_LABEL}. Nothing here changes a stock balance.`} />
      <Section title="Who does what">
        <ol className="grid items-stretch gap-2 md:grid-cols-3">
          {FLOW.map(([name, text], i) => (
            <li key={name} className="panel p-3 text-sm">
              <p className="font-semibold">{name}</p>
              <p className="text-muted-foreground">{text}</p>
              <p className="mt-1 text-xs">{i === 0 ? "Sends a command →" : i === 1 ? "← answers and faults" : "Acknowledge, execute, complete or fail"}</p>
            </li>
          ))}
        </ol>
      </Section>
      {manage && (
        <Section title="Send a command">
          <ActionForm op="c.wcsSend" label="Send" size="lg" className="flex flex-wrap items-end gap-3">
            <Field label="Device"><select name="device" className="field"><Options rows={devices.map((e) => [e.code, `${e.code} ${e.type}`])} /></select></Field>
            <Field label="Command"><select name="command" className="field"><Options rows={[["DIVERT", "Divert carton"], ["STOP_AT", "Stop carton"], ["PRINT", "Print label"], ["WEIGH", "Weigh"], ["PING", "Check connection"]]} /></select></Field>
            <Field label="Task reference"><input name="taskRef" className="field w-40" /></Field>
            <Field label="Correlation ID (same ID sends nothing twice)"><input name="correlationId" className="field w-56 font-mono" /></Field>
          </ActionForm>
        </Section>
      )}
      <Section title={`Events (${commands.length})`}>
        <Grid
          head={["Event", "Sent", "Device", "Command", "Task", "Correlation", "Status", "Response", "Retries", "Error", "Resolution", "Device answer"]}
          empty="No command has been sent."
          rows={commands.map((c) => [
            c.code, when(c.createdAt), c.deviceCode, c.command, c.taskRef ?? "–", c.correlationId,
            <Tag key="s" tone={c.status === "COMPLETED" ? "success" : ["FAILED", "TIMED_OUT"].includes(c.status) ? "danger" : "info"}>{c.status.replace("_", " ").toLowerCase()}</Tag>,
            c.responseMs == null ? "–" : `${c.responseMs} ms`, c.retries, c.error ?? "–", c.resolution ?? "–",
            manage ? (
              <span key="a" className="flex gap-1">
                {["SUBMITTED", "ACKNOWLEDGED", "EXECUTING"].includes(c.status) && (
                  <ActionForm op="c.wcsReply" data={{ command: c.code }} label="Simulate">
                    <select name="status" aria-label="Device answer" className="field"><Options rows={COMMAND_STATUS.filter((s) => !["CREATED", "SUBMITTED"].includes(s)).map((s) => [s, s.replace("_", " ").toLowerCase()])} /></select>
                  </ActionForm>
                )}
                {["FAILED", "TIMED_OUT"].includes(c.status) && <ActionForm op="c.wcsRetry" data={{ command: c.code }} label="Send again" variant="outline" />}
              </span>
            ) : "",
          ])}
        />
      </Section>
    </div>
  );
}

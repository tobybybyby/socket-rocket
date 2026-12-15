import { notFound } from "next/navigation";
import { Flow, Inbound, Outbound, type SectionProps } from "@/components/analytics/sections/operations";
import { Capacity, Cost, Equipment, Inventory, Quality } from "@/components/analytics/sections/resources";
import { DataNote, Denied, Filters, Screen } from "@/components/analytics/ui";
import type { Provenance } from "@/domain/analytics/core";
import { analyticsContext, one } from "@/server/analytics/context";

const SECTIONS: Record<string, { title: string; description: string; kinds: Provenance[] }> = {
  inbound: { title: "Inbound performance", description: "Dock, inspection and put-away.", kinds: ["calculated", "benchmark"] },
  outbound: { title: "Outbound performance", description: "Service level, order stages and picking rates.", kinds: ["calculated", "benchmark"] },
  flow: { title: "Material flow", description: "Where work waits and how long each stage takes.", kinds: ["calculated", "benchmark", "estimated"] },
  capacity: { title: "Capacity and utilisation", description: "Each storage and staging area against its own capacity.", kinds: ["benchmark", "calculated", "estimated", "assumption"] },
  inventory: { title: "Inventory performance", description: "Availability, age, movement and condition.", kinds: ["recorded", "calculated", "assumption"] },
  quality: { title: "Quality and returns", description: "Defects, holds, returns and count variances.", kinds: ["calculated"] },
  equipment: { title: "Equipment performance", description: "Availability, failures and workload. Movement speeds shown in the twin are not measurements.", kinds: ["calculated", "assumption"] },
  cost: { title: "Cost analytics", description: "Operating cost in VND from entered rates.", kinds: ["assumption", "calculated"] },
};

export async function generateMetadata({ params }: PageProps<"/performance/[section]">) {
  return { title: SECTIONS[(await params).section]?.title ?? "Performance" };
}

export default async function Page({ params, searchParams }: PageProps<"/performance/[section]">) {
  const { section } = await params;
  const meta = SECTIONS[section];
  if (!meta) notFound();
  const q = await searchParams;
  // Stock exists only in the application records.
  const ctx = await analyticsContext(q, section === "cost" ? "cost.view" : "analytics.view", section === "inventory" ? "recorded" : "history");
  const path = `/performance/${section}`;
  if (!ctx.allowed || !ctx.facts) return <Denied module="performance" current={path} />;
  const props = { ctx: ctx as SectionProps["ctx"], stage: one(q, "stage") };
  return (
    <Screen module="performance" current={path} title={meta.title} description={meta.description}>
      <DataNote source={ctx.source} kinds={[ctx.source === "history" ? "synthetic" : "recorded", ...meta.kinds.filter((k) => k !== "recorded")]} />
      <Filters source={ctx.source} window={ctx.window} department={ctx.filter.department} departments={section === "flow" || section === "cost"} />
      {section === "inbound" && <Inbound {...props} />}
      {section === "outbound" && <Outbound {...props} />}
      {section === "flow" && <Flow {...props} />}
      {section === "capacity" && <Capacity {...props} pallets={one(q, "pallets")} />}
      {section === "inventory" && <Inventory {...props} />}
      {section === "quality" && <Quality {...props} />}
      {section === "equipment" && <Equipment {...props} />}
      {section === "cost" && <Cost {...props} />}
    </Screen>
  );
}

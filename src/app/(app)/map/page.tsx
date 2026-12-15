import type { Metadata } from "next";
import { TwinApp } from "@/components/twin/twin-app";
import { zoneByCode } from "@/domain/spatial";
import { LAYERS, type LayerKey } from "@/domain/twin";
import { isDemoMode } from "@/server/session";
import { currentSnapshot } from "@/server/twin/view";

export const metadata: Metadata = { title: "Warehouse Digital Twin" };

/** `?zone=` and `?layer=` come from the analytics screens, to show where an issue is. */
export default async function DigitalTwinPage({ searchParams }: PageProps<"/map">) {
  const [{ snapshot, info }, query] = await Promise.all([currentSnapshot(), searchParams]);
  const layer = typeof query.layer === "string" && query.layer in LAYERS ? (query.layer as LayerKey) : undefined;
  const zone = typeof query.zone === "string" && zoneByCode(query.zone) ? query.zone : undefined;
  return <TwinApp key={`${layer}-${zone}`} initial={snapshot} initialInfo={info} demoMode={isDemoMode()} start={{ layer, zone }} />;
}

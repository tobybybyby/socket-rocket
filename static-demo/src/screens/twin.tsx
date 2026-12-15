import { TwinApp } from "@/components/twin/twin-app";
import { LAYERS, type LayerKey, type TwinSnapshot } from "@/domain/twin";
import { zoneByCode } from "@/domain/spatial";
import { useSearchParams } from "next/navigation";
import type { EngineInfo } from "@/server/twin/view";
import { useData } from "../data";
import { ErrorNote, Loading } from "./common";

/** The same 2D and 3D twin as the full application; its data comes from the synthetic snapshot. */
export function Twin() {
  const { data, error } = useData<{ snapshot: TwinSnapshot; info: EngineInfo }>("twin.json");
  const q = useSearchParams();
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading what="the Digital Twin snapshot" />;
  const layerParam = q.get("layer");
  const zoneParam = q.get("zone");
  const layer = layerParam && layerParam in LAYERS ? (layerParam as LayerKey) : undefined;
  const zone = zoneParam && zoneByCode(zoneParam) ? zoneParam : undefined;
  return <TwinApp key={`${layer}-${zone}`} initial={data.snapshot} initialInfo={data.info} demoMode={false} start={{ layer, zone }} />;
}

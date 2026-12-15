import { usePathname } from "next/navigation";
import { Restricted } from "./screens/common";
import { ControlTower } from "./screens/control-tower";
import { Decisions, Performance, Workforce } from "./screens/analytics";
import { Journey } from "./screens/journey";
import { OperationsScreen } from "./screens/modules";
import { Twin } from "./screens/twin";
import { Shell } from "./shell";
import { PageHeader } from "@/components/page-parts";
import { PLANNED } from "@/config/navigation";

function Route({ path }: { path: string }) {
  if (path === "/") return <ControlTower />;
  if (path === "/map") return <Twin />;
  if (path === "/journey") return <Journey />;
  if (path.startsWith("/workforce")) return <Workforce path={path} />;
  if (path.startsWith("/performance")) return <Performance path={path} />;
  if (path.startsWith("/decisions")) return <Decisions path={path} />;
  if (path.startsWith("/planned/")) {
    const item = PLANNED.find((p) => p.slug === path.split("/")[2]);
    return (
      <>
        <PageHeader title={item?.label ?? "Planned module"} description={`Planned for Phase ${item?.phase ?? "?"}. Not part of this demo.`} />
        <Restricted title="Planned module">{item ? `This module will cover: ${item.will.join("; ")}.` : "No such module."}</Restricted>
      </>
    );
  }
  if (path === "/settings") {
    return (
      <>
        <PageHeader title="Settings & Audit Logs" />
        <Restricted title="Settings need the full application">Users, permissions and the audit log are stored in the SQLite database of the full application. The Pages demo has no sign-in and no audit log.</Restricted>
      </>
    );
  }
  return <OperationsScreen path={path} />;
}

export function App() {
  const path = usePathname();
  return <Shell><Route path={path} /></Shell>;
}

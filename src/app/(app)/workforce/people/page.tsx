import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { STAGES } from "@/domain/analytics/core";
import { analyticsContext } from "@/server/analytics/context";

export const metadata = { title: "Employee directory" };

export default async function Directory({ searchParams }: PageProps<"/workforce/people">) {
  const { allowed, facts, user } = await analyticsContext(await searchParams, "workforce.view", "recorded");
  const own = !allowed;
  if (own) return <Denied module="workforce" current="/workforce/people" />;
  const named = user.role !== "BUSINESS_ANALYST";
  return (
    <Screen module="workforce" current="/workforce/people" title="Employee directory" description="Direct warehouse staff with their activities and equipment authorisations. Administrative accounts are not part of the headcount.">
      <DataNote source="recorded" kinds={["recorded", "assumption"]} extra="Secondary activities and equipment authorisations are demonstration assumptions: the source documents do not list individual qualifications." />
      <Section title={`Direct staff (${facts!.employees.length})`} description={`${facts!.employees.filter((e) => e.rostered).length} rostered in the active staffing profile`}>
        <DataTable
          head={["ID", "Name", "Primary role", "Secondary activities", "Home area", "Equipment authorisation", "Shift", "Active status"]}
          rows={facts!.employees.map((e): Cell[] => [
            e.code,
            named ? { text: e.name, href: `/workforce/people/${e.code}` } : "Restricted",
            STAGES[e.primary], e.secondary.map((s) => STAGES[s]).join(", "), e.zone, e.equipment.join(", ") || "None",
            e.rostered ? "07:00–16:00" : "Not rostered", !e.active ? "Inactive" : e.rostered ? "Active, rostered" : "Active, station support",
          ])}
        />
      </Section>
    </Screen>
  );
}

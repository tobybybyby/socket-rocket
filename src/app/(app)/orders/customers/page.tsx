import { Grid } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { getDb } from "@/server/db";

export const metadata = { title: "Customers and routes" };

export default async function Customers(props: PageProps<"/orders/customers">) {
  const { route } = (await props.searchParams) as { route?: string };
  const db = await getDb();
  const [routes, customers] = await Promise.all([
    db.deliveryRoute.findMany({ orderBy: { code: "asc" } }),
    db.customer.findMany({ where: route ? { route } : {}, orderBy: { code: "asc" } }),
  ]);
  return (
    <>
      <ModuleHeader module="orders" current="/orders/customers" title="Customers and delivery routes" description="Synthetic master data. Names, addresses, distances and drive times are simulated." />
      <Section title="Route groups" description="A vehicle serves one route group. Staging lanes are given to vehicle trips as needed, not fixed to a route.">
        <Grid
          head={["Route", "Name", "Area", "Distance (simulated)", "Drive time (simulated)"]}
          empty="No routes."
          rows={routes.map((r) => [
            <a key="r" href={`/orders/customers?route=${r.code}`} className="font-medium text-primary hover:underline">{r.code}</a>,
            r.name,
            r.area,
            `${r.distanceKm} km`,
            `${r.driveMinutes} min`,
          ])}
        />
      </Section>
      <Section title={`Customers ${route ? `on ${route} ` : ""}(${customers.length})`}>
        <Grid
          head={["ID", "Name", "Delivery area", "Address (simulated)", "Route", "Stop", "Window", "Priority", "Contact", "Active"]}
          empty="No customers."
          rows={customers.map((c) => [c.code, c.name, c.deliveryArea, c.address, c.route, c.dropSequence, c.timeWindow, c.priority, c.contactRef, c.active ? "Yes" : "No"])}
        />
      </Section>
    </>
  );
}

/** The application menu. `phase` marks a module that a later phase delivers. */
export interface NavLink {
  href: string;
  label: string;
}

export interface NavItem extends NavLink {
  icon: string;
  phase?: number;
  children?: NavLink[];
}

export interface PlannedModule {
  slug: string;
  label: string;
  icon: string;
  phase: number;
  will: string[];
  ready: string;
}

export const PLANNED: PlannedModule[] = [
  { slug: "forecasting", label: "Demand Forecasting", icon: "trend", phase: 8, will: ["Demand history and forecasts", "Stockout prediction", "Replenishment and capacity recommendations"], ready: "Demand history and forecast tables." },
  { slug: "partners", label: "Partner Scorecards", icon: "handshake", phase: 8, will: ["Supplier delivery and quality scores", "Carrier on-time performance", "Customer satisfaction inputs"], ready: "Supplier, carrier and customer masters." },
];

/** Section tabs of the order and outbound modules; the menu shows the same list. */
export const MODULES = {
  workforce: {
    title: "Workforce Management",
    tabs: [["/workforce", "Workforce overview"], ["/workforce/people", "Employee directory"], ["/workforce/performance", "Employee performance"], ["/workforce/planning", "Shift planning"], ["/workforce/assignment", "Task assignment"], ["/workforce/requirements", "Labour requirements"], ["/workforce/history", "Workforce history"]],
  },
  performance: {
    title: "Performance Analytics",
    tabs: [["/performance", "Executive overview"], ["/performance/inbound", "Inbound"], ["/performance/outbound", "Outbound"], ["/performance/flow", "Material flow"], ["/performance/capacity", "Capacity and utilisation"], ["/performance/inventory", "Inventory"], ["/performance/quality", "Quality and returns"], ["/performance/equipment", "Equipment"], ["/performance/cost", "Cost"]],
  },
  decisions: {
    title: "Decision Support",
    tabs: [["/decisions", "Bottleneck analysis"], ["/decisions/simulator", "What-if simulator"], ["/decisions/recommendations", "Recommendations"], ["/decisions/reports", "Historical reports"], ["/decisions/kpi", "KPI dictionary"]],
  },
  orders: {
    title: "Order Management",
    tabs: [["/orders", "Order overview"], ["/orders/list", "Sales orders"], ["/orders/allocation", "Allocation"], ["/orders/backorders", "Backorders"], ["/orders/customers", "Customers and routes"]],
  },
  replenishment: {
    title: "Replenishment",
    tabs: [["/replenishment", "Overview"], ["/replenishment/locations", "Forward pick locations"], ["/replenishment/tasks", "Tasks"], ["/replenishment/tasks?view=emergency", "Emergency"], ["/replenishment/tasks?view=history", "History"]],
  },
  picking: {
    title: "Picking & Waves",
    tabs: [["/picking", "Wave planning"], ["/picking/live", "Live picking board"], ["/picking/line", "Forward picking line"], ["/picking/workstation", "Pick-to-light workstation"], ["/picking/wire", "Wire picking"], ["/picking/exceptions", "Picking exceptions"]],
  },
  packing: {
    title: "Packing & VAS",
    tabs: [["/packing", "Packing overview"], ["/packing/station", "Packing workstations"], ["/packing/kitting", "Kitting work orders"], ["/packing/kits", "Kit catalogue and BOM"], ["/packing/qc", "Final QC"]],
  },
  outbound: {
    title: "Outbound & Dispatch",
    tabs: [["/outbound", "Outbound overview"], ["/outbound/staging", "Staging board"], ["/outbound/loading", "Loading"], ["/outbound/dispatch", "Dispatch schedule"], ["/outbound/dispatch?view=tracking", "Delivery tracking"], ["/outbound/dispatch?view=pod", "Proof of delivery"], ["/outbound/analytics", "Performance"], ["/outbound/simulation", "Fulfilment simulation"]],
  },
  returns: {
    title: "Returns & RTV",
    tabs: [["/returns", "Reverse Logistics Overview"], ["/returns/list", "Customer Returns"], ["/returns/receiving", "Returns Receiving"], ["/returns/inspection", "Return Inspection"], ["/returns/quarantine", "Quarantine"], ["/returns/rtv", "Return to Vendor"], ["/returns/rma", "RMA Management"], ["/returns/history", "Returns History"], ["/returns/analytics", "Quality Analytics"], ["/returns/simulation", "Inventory & Exception Simulation"]],
  },
  control: {
    title: "Inventory Control",
    tabs: [["/control", "Inventory Accuracy"], ["/control/planning", "Cycle Count Planning"], ["/control/counts", "Active Counts"], ["/control/variance", "Variance Investigation"], ["/control/approval", "Adjustment Approval"], ["/control/history", "Adjustment History"]],
  },
  equipment: {
    title: "Equipment & WCS",
    tabs: [["/equipment", "Equipment Overview"], ["/equipment/board", "Live Equipment Board"], ["/equipment/conveyor", "Conveyor Control"], ["/equipment/ptl", "Pick-to-Light Monitoring"], ["/equipment/scales", "Scale Monitoring"], ["/equipment/maintenance", "Equipment Maintenance"], ["/equipment/downtime", "Downtime History"], ["/equipment/wcs", "WCS Events"]],
  },
} as const;

const module_ = (key: keyof typeof MODULES, icon: string): NavItem => {
  const m = MODULES[key];
  return { href: m.tabs[0][0], label: m.title, icon, children: m.tabs.map(([href, label]) => ({ href, label })) };
};

const planned = (slug: string): NavItem => {
  const m = PLANNED.find((p) => p.slug === slug)!;
  return { href: `/planned/${slug}`, label: m.label, icon: m.icon, phase: m.phase };
};

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Overview",
    items: [
      { href: "/", label: "Control Tower", icon: "tower" },
      { href: "/map", label: "Warehouse Digital Twin", icon: "map" },
    ],
  },
  {
    group: "Operations",
    items: [
      {
        href: "/yard",
        label: "Yard & Dock",
        icon: "truck",
        children: [
          { href: "/yard", label: "Yard overview" },
          { href: "/yard/calendar", label: "Appointment calendar" },
          { href: "/yard/vehicles", label: "Vehicle register" },
          { href: "/yard/board", label: "Live dock board" },
          { href: "/yard/history", label: "Vehicle history" },
        ],
      },
      {
        href: "/inbound",
        label: "Inbound & QC",
        icon: "packageCheck",
        children: [
          { href: "/inbound", label: "Inbound overview" },
          { href: "/inbound/asn", label: "ASN management" },
          { href: "/inbound/receiving", label: "Receiving" },
          { href: "/inbound/quality", label: "Quality inspection" },
          { href: "/inbound/quarantine", label: "Quarantine" },
          { href: "/inbound/putaway", label: "Put-away tasks" },
          { href: "/inbound/history", label: "Inbound history" },
          { href: "/inbound/simulation", label: "Run inbound simulation" },
        ],
      },
      {
        href: "/inventory",
        label: "Inventory & Storage",
        icon: "boxes",
        children: [
          { href: "/inventory", label: "Inventory" },
          { href: "/locations", label: "Storage locations" },
          { href: "/journey", label: "Product Journey" },
          { href: "/transactions", label: "Movement ledger" },
        ],
      },
      module_("orders", "clipboard"),
      module_("replenishment", "refresh"),
      module_("picking", "hand"),
      module_("packing", "gift"),
      module_("outbound", "send"),
      module_("returns", "undo"),
      module_("control", "clipboard"),
      { href: "/exceptions", label: "Exception Centre", icon: "alert" },
    ],
  },
  { group: "Resources", items: [{ href: "/resources", label: "Resource Board", icon: "board" }, module_("workforce", "users"), module_("equipment", "cog")] },
  {
    group: "Intelligence",
    items: [
      module_("performance", "chart"),
      module_("decisions", "bulb"),
      planned("forecasting"),
      { href: "/products", label: "SKU Intelligence", icon: "tag" },
      planned("partners"),
    ],
  },
  { group: "Administration", items: [{ href: "/settings", label: "Settings & Audit Logs", icon: "settings" }] },
];

const TITLES: [string, string][] = [
  ["/yard", "Yard & Dock"],
  ["/orders", MODULES.orders.title],
  ["/replenishment", MODULES.replenishment.title],
  ["/picking", MODULES.picking.title],
  ["/packing", MODULES.packing.title],
  ["/outbound", MODULES.outbound.title],
  ["/returns", MODULES.returns.title],
  ["/control", MODULES.control.title],
  ["/exceptions", "Exception Centre"],
  ["/equipment", MODULES.equipment.title],
  ["/workforce", MODULES.workforce.title],
  ["/performance", MODULES.performance.title],
  ["/decisions", MODULES.decisions.title],
  ["/resources", "Resource Board"],
  ["/inbound", "Inbound & QC"],
  ["/transactions", "Movement ledger"],
  ["/locations", "Storage locations"],
  ["/journey", "Product Journey"],
  ["/inventory", "Inventory"],
  ["/products", "Products"],
  ["/lpns", "Licence plates"],
  ["/lots", "Lots"],
  ["/settings", "Settings & Audit Logs"],
  ["/map", "Warehouse Digital Twin"],
];

export function breadcrumbs(path: string): { label: string; href?: string }[] {
  if (path === "/") return [{ label: "Control Tower" }];
  const [, first, second] = path.split("/");
  const root = `/${first}`;
  const label = first === "planned" ? PLANNED.find((p) => p.slug === second)?.label : TITLES.find(([p]) => p === root)?.[1];
  if (!second || first === "planned") return [{ label: label ?? "Not found" }];
  const hasList = ["transactions", "locations", "products", "yard", "inbound", "orders", "replenishment", "picking", "packing", "outbound", "returns", "control", "equipment", "workforce", "performance", "decisions"].includes(first);
  const page = NAV.flatMap((g) => g.items).flatMap((i) => i.children ?? []).find((c) => c.href === `${root}/${second}`)?.label;
  return [{ label: label ?? first, href: hasList ? root : undefined }, { label: page ?? decodeURIComponent(path.split("/").at(-1)!) }];
}

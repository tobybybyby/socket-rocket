/** Delivery phases. Keep in step with IMPLEMENTATION_STATUS.md. */
export const ROADMAP = [
  { phase: 1, title: "Foundation: analysis, documents, database, ledger, roles, demo data", status: "Complete" },
  { phase: 2, title: "App shell, master data and inventory enquiry with full traceability", status: "Complete" },
  { phase: 2.5, title: "Foundation review, enterprise interface and inventory intelligence", status: "Complete" },
  { phase: 3, title: "Yard and dock management, receiving, quality control, put-away", status: "Complete" },
  { phase: 4, title: "Replenishment, order waves, picking, packing and kitting, dispatch", status: "Complete" },
  { phase: 5, title: "Returns, cycle counting, exceptions, WCS monitoring", status: "Complete" },
  { phase: 6, title: "Interactive 2D digital twin", status: "Complete" },
  { phase: 7, title: "Labour management, BI and KPI analytics", status: "Complete" },
  { phase: 8, title: "Demand forecasting, inventory intelligence, supplier and carrier performance", status: "Planned" },
  { phase: 9, title: "Final integration, end-to-end testing, UI refinement, performance and presentation mode", status: "Planned" },
] as const;

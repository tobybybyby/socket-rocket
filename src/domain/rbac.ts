/** Role-based access control. See BUSINESS_RULES.md section 4. The matrix is an assumption (no source defines roles). */
export const ROLES = {
  WAREHOUSE_MANAGER: "Warehouse Manager",
  SHIFT_SUPERVISOR: "Shift Supervisor",
  GATE_OFFICER: "Gate Officer",
  RECEIVING_OPERATOR: "Receiving Operator",
  QC_INSPECTOR: "QC Inspector",
  FORKLIFT_OPERATOR: "Forklift Operator",
  PICKER: "Picker",
  PACKING_VAS_OPERATOR: "Packing and VAS Operator",
  DISPATCH_OFFICER: "Dispatch Officer",
  BUSINESS_ANALYST: "Business Analyst",
  SYSTEM_ADMINISTRATOR: "System Administrator",
  INVENTORY_CONTROLLER: "Inventory Controller",
  MAINTENANCE_TECHNICIAN: "Maintenance Technician",
} as const;

export type RoleCode = keyof typeof ROLES;

export const PERMISSIONS = {
  "yard.manage": "Gate check-in, dock appointments and vehicle visits",
  "inventory.receive": "Receive goods against an ASN",
  "inventory.putaway": "Put away into reserve",
  "inventory.move": "Transfer stock between locations",
  "inventory.replenish": "Replenish pick locations",
  "inventory.pick": "Confirm picks",
  "inventory.pack": "Pack and kit",
  "inventory.stage": "Stage for dispatch",
  "inventory.ship": "Load and ship",
  "inventory.return": "Process customer and supplier returns",
  "inventory.hold": "Put stock on hold or release it",
  "inventory.adjust": "Post stock adjustments",
  "inventory.reverse": "Reverse a transaction",
  "count.perform": "Perform cycle counts",
  "count.approve": "Approve count differences",
  "analytics.view": "View performance analytics",
  "master.manage": "Manage master data and settings",
  "location.block": "Block or unblock a location",
  "inbound.supervise": "Authorise inbound exceptions, reprioritise, reassign and override",
  "outbound.manage": "Create, confirm and allocate store orders",
  "outbound.supervise": "Plan and release waves, resolve outbound exceptions and override",
  "returns.manage": "Record customer returns and collections",
  "returns.approve": "Approve or refuse customer returns",
  "quarantine.decide": "Inspect held goods and decide their disposition",
  "rtv.manage": "Move goods to the vendor-return area and arrange collections",
  "claim.manage": "Manage supplier claims and their settlement",
  "count.manage": "Plan counts, investigate variances and request adjustments",
  "exception.manage": "Assign, investigate and resolve operational exceptions",
  "equipment.report": "Report equipment status and faults",
  "equipment.manage": "Assign equipment and control the simulated devices",
  "maintenance.manage": "Plan and record maintenance work",
  "substitute.authorise": "Authorise a product substitution",
  "workforce.view": "View workforce status and labour analysis",
  "employee.view": "View individual employee performance",
  "workforce.schedule": "Change the shift plan and assign tasks",
  "cost.view": "View cost analytics and labour rates",
  "cost.manage": "Enter cost assumptions",
  "scenario.manage": "Run, save and compare what-if scenarios",
  "recommendation.review": "Review, assign and dismiss recommendations",
  "admin.users": "Manage users",
  "demo.reset": "Reset the demonstration environment",
} as const;

export type Permission = keyof typeof PERMISSIONS;

const all = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<RoleCode, readonly Permission[]> = {
  WAREHOUSE_MANAGER: all.filter((p) => p !== "admin.users" && p !== "demo.reset"),
  SHIFT_SUPERVISOR: all.filter((p) => !["admin.users", "demo.reset", "master.manage", "cost.view", "cost.manage", "recommendation.review"].includes(p)),
  GATE_OFFICER: ["yard.manage"],
  RECEIVING_OPERATOR: ["inventory.receive", "inventory.putaway", "inventory.return", "inventory.move", "count.perform", "equipment.report"],
  QC_INSPECTOR: ["inventory.hold", "inventory.return", "inventory.move", "quarantine.decide", "equipment.report"],
  FORKLIFT_OPERATOR: ["inventory.putaway", "inventory.move", "inventory.replenish", "count.perform", "equipment.report"],
  PICKER: ["inventory.pick", "count.perform", "equipment.report"],
  PACKING_VAS_OPERATOR: ["inventory.pack", "inventory.stage", "equipment.report"],
  DISPATCH_OFFICER: ["inventory.stage", "inventory.ship", "yard.manage", "outbound.manage", "returns.manage", "equipment.report"],
  BUSINESS_ANALYST: ["analytics.view", "workforce.view", "scenario.manage"],
  SYSTEM_ADMINISTRATOR: ["master.manage", "location.block", "admin.users", "demo.reset", "analytics.view"],
  INVENTORY_CONTROLLER: ["count.manage", "count.perform", "exception.manage", "analytics.view", "inventory.move"],
  MAINTENANCE_TECHNICIAN: ["maintenance.manage", "equipment.report", "equipment.manage"],
};

export function can(role: RoleCode, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

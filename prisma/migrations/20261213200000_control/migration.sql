-- AlterTable
ALTER TABLE "DockAppointment" ADD COLUMN "returnId" INTEGER;

-- AlterTable
ALTER TABLE "VehicleVisit" ADD COLUMN "returnId" INTEGER;

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN "label" TEXT;

-- CreateTable
CREATE TABLE "ReturnLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "returnId" INTEGER NOT NULL,
    "orderLineId" INTEGER,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER,
    "unitCode" TEXT,
    "rejected" BOOLEAN NOT NULL DEFAULT false,
    "requestedQty" INTEGER NOT NULL,
    "approvedQty" INTEGER NOT NULL DEFAULT 0,
    "receivedQty" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "ReturnOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RtvItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "holdId" INTEGER,
    "supplierId" INTEGER NOT NULL,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "lpnCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_TRANSFER',
    "reason" TEXT NOT NULL,
    "defectSource" TEXT NOT NULL,
    "sourceRef" TEXT,
    "claimId" INTEGER,
    "collectionId" INTEGER,
    "unitCostVnd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "transferredAt" DATETIME,
    "shippedAt" DATETIME
);

-- CreateTable
CREATE TABLE "SupplierClaim" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "supplierRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" DATETIME,
    "respondedAt" DATETIME,
    "response" TEXT,
    "collectedAt" DATETIME,
    "closedAt" DATETIME
);

-- CreateTable
CREATE TABLE "SupplierClaimLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "claimId" INTEGER NOT NULL,
    "rtvItemId" INTEGER NOT NULL,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "approvedQty" INTEGER NOT NULL DEFAULT 0,
    "unitCostVnd" INTEGER NOT NULL,
    CONSTRAINT "SupplierClaimLine_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "SupplierClaim" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ClaimSettlement" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "claimId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "amountVnd" INTEGER NOT NULL DEFAULT 0,
    "asnNo" TEXT,
    "at" DATETIME NOT NULL,
    "userId" INTEGER NOT NULL,
    CONSTRAINT "ClaimSettlement_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "SupplierClaim" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RtvCollection" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "plannedAt" DATETIME NOT NULL,
    "confirmedAt" DATETIME,
    "stagedAt" DATETIME,
    "loadedAt" DATETIME,
    "dispatchedAt" DATETIME,
    "vehiclePlate" TEXT,
    "sealNo" TEXT,
    "documentRef" TEXT,
    "scanned" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "InventoryAdjustment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "countLineId" INTEGER,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "locationCode" TEXT NOT NULL,
    "lpnCode" TEXT,
    "toLocationCode" TEXT,
    "stockStatus" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "previousQty" INTEGER NOT NULL,
    "newQty" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requestedById" INTEGER NOT NULL,
    "counterId" INTEGER,
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" INTEGER,
    "approvedAt" DATETIME,
    "postedAt" DATETIME,
    "reversedAt" DATETIME,
    "rejectedReason" TEXT,
    "snapshotTxId" INTEGER NOT NULL DEFAULT 0,
    "transactionIds" TEXT
);

-- CreateTable
CREATE TABLE "EquipmentDowntime" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "equipmentId" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "endedAt" DATETIME,
    "reason" TEXT NOT NULL,
    "workOrderId" INTEGER
);

-- CreateTable
CREATE TABLE "MaintenanceOrder" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "equipmentId" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "condition" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "technician" TEXT,
    "plannedStart" DATETIME NOT NULL,
    "actualStart" DATETIME,
    "completedAt" DATETIME,
    "estCostVnd" INTEGER,
    "resolution" TEXT,
    "approvedById" INTEGER,
    "approvedAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "WcsCommand" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "deviceCode" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "taskRef" TEXT,
    "correlationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "createdAt" DATETIME NOT NULL,
    "acknowledgedAt" DATETIME,
    "completedAt" DATETIME,
    "responseMs" INTEGER,
    "retries" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "resolution" TEXT,
    "simulated" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "SkuSubstitute" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "skuId" INTEGER NOT NULL,
    "substituteId" INTEGER NOT NULL,
    "numerator" INTEGER NOT NULL DEFAULT 1,
    "denominator" INTEGER NOT NULL DEFAULT 1,
    "customerApproval" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "OrderSubstitution" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orderNo" TEXT NOT NULL,
    "originalLineId" INTEGER NOT NULL,
    "substituteLineId" INTEGER NOT NULL,
    "originalSkuId" INTEGER NOT NULL,
    "substituteSkuId" INTEGER NOT NULL,
    "originalQty" INTEGER NOT NULL,
    "substituteQty" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "customerApprovalRef" TEXT,
    "authorisedById" INTEGER NOT NULL,
    "at" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_User" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "onBreak" BOOLEAN NOT NULL DEFAULT false,
    "directLabour" BOOLEAN NOT NULL DEFAULT false,
    "onShift" BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO "new_User" ("active", "code", "id", "name", "onBreak", "role") SELECT "active", "code", "id", "name", "onBreak", "role" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_code_key" ON "User"("code");
CREATE TABLE "new_Location" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "zoneId" INTEGER,
    "rackRow" TEXT,
    "bay" INTEGER,
    "level" INTEGER,
    "position" INTEGER,
    "maxWeightKg" REAL,
    "caged" BOOLEAN NOT NULL DEFAULT false,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "blockReason" TEXT,
    "maintenance" BOOLEAN NOT NULL DEFAULT false,
    "assignedSkuId" INTEGER,
    "minCartons" INTEGER,
    "maxCartons" INTEGER,
    "securedPick" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Location_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "Zone" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Location_assignedSkuId_fkey" FOREIGN KEY ("assignedSkuId") REFERENCES "Sku" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Location" ("assignedSkuId", "bay", "blockReason", "blocked", "caged", "code", "id", "level", "maintenance", "maxCartons", "maxWeightKg", "minCartons", "position", "rackRow", "type", "zoneId") SELECT "assignedSkuId", "bay", "blockReason", "blocked", "caged", "code", "id", "level", "maintenance", "maxCartons", "maxWeightKg", "minCartons", "position", "rackRow", "type", "zoneId" FROM "Location";
DROP TABLE "Location";
ALTER TABLE "new_Location" RENAME TO "Location";
CREATE UNIQUE INDEX "Location_code_key" ON "Location"("code");
CREATE INDEX "Location_type_idx" ON "Location"("type");
CREATE INDEX "Location_rackRow_level_idx" ON "Location"("rackRow", "level");
CREATE TABLE "new_OpsException" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'warning',
    "entity" TEXT NOT NULL,
    "href" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    "resolution" TEXT,
    "userId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "sourceModule" TEXT,
    "category" TEXT,
    "ownerId" INTEGER,
    "department" TEXT,
    "dueAt" DATETIME,
    "skuCode" TEXT,
    "locationCode" TEXT,
    "reference" TEXT,
    "impact" TEXT,
    "action" TEXT,
    "notes" TEXT,
    "rootCause" TEXT,
    "evidence" TEXT,
    "parentId" INTEGER,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "verifiedAt" DATETIME,
    "closedAt" DATETIME
);
INSERT INTO "new_OpsException" ("detail", "entity", "href", "id", "kind", "openedAt", "resolution", "resolvedAt", "severity", "userId") SELECT "detail", "entity", "href", "id", "kind", "openedAt", "resolution", "resolvedAt", "severity", "userId" FROM "OpsException";
DROP TABLE "OpsException";
ALTER TABLE "new_OpsException" RENAME TO "OpsException";
CREATE TABLE "new_QualityHold" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "lpnCode" TEXT,
    "skuCode" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "condition" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "disposition" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "defectCategory" TEXT,
    "inspectorId" INTEGER,
    "palletCode" TEXT,
    "supplierId" INTEGER,
    "origin" TEXT NOT NULL DEFAULT 'INBOUND_QC',
    "defectSource" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "skuId" INTEGER,
    "lotId" INTEGER,
    "returnLineId" INTEGER,
    "parentId" INTEGER,
    "responsibleId" INTEGER,
    "investigation" TEXT,
    "expectedDisposition" TEXT,
    "checklist" TEXT,
    "escalatedAt" DATETIME
);
INSERT INTO "new_QualityHold" ("closedAt", "condition", "defectCategory", "disposition", "id", "inspectorId", "lpnCode", "openedAt", "palletCode", "quantity", "reason", "skuCode", "status", "supplierId") SELECT "closedAt", "condition", "defectCategory", "disposition", "id", "inspectorId", "lpnCode", "openedAt", "palletCode", "quantity", "reason", "skuCode", "status", "supplierId" FROM "QualityHold";
DROP TABLE "QualityHold";
ALTER TABLE "new_QualityHold" RENAME TO "QualityHold";
CREATE TABLE "new_ReturnOrder" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "rmaNo" TEXT NOT NULL,
    "customerId" INTEGER,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "origin" TEXT NOT NULL,
    "orderNo" TEXT,
    "shipmentNo" TEXT,
    "detail" TEXT,
    "returnType" TEXT NOT NULL DEFAULT 'REJECTION',
    "stage" TEXT NOT NULL DEFAULT 'REQUESTED',
    "carrierName" TEXT,
    "requestedById" INTEGER,
    "approvedById" INTEGER,
    "approvedAt" DATETIME,
    "rejectedReason" TEXT,
    "expectedAt" DATETIME,
    "collectedAt" DATETIME,
    "arrivedAt" DATETIME,
    "receivedAt" DATETIME,
    "closedAt" DATETIME,
    "resolution" TEXT,
    "resolutionNote" TEXT,
    "resolvedAt" DATETIME,
    CONSTRAINT "ReturnOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ReturnOrder" ("createdAt", "customerId", "detail", "id", "orderNo", "origin", "reason", "rmaNo", "shipmentNo", "status") SELECT "createdAt", "customerId", "detail", "id", "orderNo", "origin", "reason", "rmaNo", "shipmentNo", "status" FROM "ReturnOrder";
DROP TABLE "ReturnOrder";
ALTER TABLE "new_ReturnOrder" RENAME TO "ReturnOrder";
CREATE UNIQUE INDEX "ReturnOrder_rmaNo_key" ON "ReturnOrder"("rmaNo");
CREATE TABLE "new_CycleCount" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "countNo" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" DATETIME,
    "approvedBy" TEXT,
    "type" TEXT NOT NULL DEFAULT 'LOCATION',
    "stage" TEXT NOT NULL DEFAULT 'PLANNED',
    "priority" INTEGER NOT NULL DEFAULT 50,
    "plannedFor" DATETIME,
    "assigneeId" INTEGER,
    "recountOfId" INTEGER,
    "recountPct" REAL NOT NULL DEFAULT 2,
    "reference" TEXT,
    "releasedAt" DATETIME,
    "startedAt" DATETIME,
    "submittedAt" DATETIME,
    "closedAt" DATETIME,
    "snapshotTxId" INTEGER,
    "note" TEXT
);
INSERT INTO "new_CycleCount" ("approvedAt", "approvedBy", "countNo", "createdAt", "id", "status") SELECT "approvedAt", "approvedBy", "countNo", "createdAt", "id", "status" FROM "CycleCount";
DROP TABLE "CycleCount";
ALTER TABLE "new_CycleCount" RENAME TO "CycleCount";
CREATE UNIQUE INDEX "CycleCount_countNo_key" ON "CycleCount"("countNo");
CREATE TABLE "new_CycleCountLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "cycleCountId" INTEGER NOT NULL,
    "skuId" INTEGER NOT NULL,
    "locationCode" TEXT NOT NULL,
    "systemQty" INTEGER NOT NULL,
    "countedQty" INTEGER,
    "lotId" INTEGER,
    "lpnCode" TEXT,
    "movedQty" INTEGER NOT NULL DEFAULT 0,
    "unexpected" BOOLEAN NOT NULL DEFAULT false,
    "result" TEXT,
    "note" TEXT,
    CONSTRAINT "CycleCountLine_cycleCountId_fkey" FOREIGN KEY ("cycleCountId") REFERENCES "CycleCount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CycleCountLine_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_CycleCountLine" ("countedQty", "cycleCountId", "id", "locationCode", "skuId", "systemQty") SELECT "countedQty", "cycleCountId", "id", "locationCode", "skuId", "systemQty" FROM "CycleCountLine";
DROP TABLE "CycleCountLine";
ALTER TABLE "new_CycleCountLine" RENAME TO "CycleCountLine";
CREATE TABLE "new_Equipment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT,
    "zone" TEXT,
    "batteryPct" INTEGER,
    "assignedUserId" INTEGER,
    "statusSince" DATETIME,
    "nextMaintenanceAt" DATETIME,
    "spec" TEXT,
    "demoOnly" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "new_Equipment" ("code", "id", "simulated", "status", "type") SELECT "code", "id", "simulated", "status", "type" FROM "Equipment";
DROP TABLE "Equipment";
ALTER TABLE "new_Equipment" RENAME TO "Equipment";
CREATE UNIQUE INDEX "Equipment_code_key" ON "Equipment"("code");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "ReturnLine_returnId_idx" ON "ReturnLine"("returnId");

-- CreateIndex
CREATE INDEX "ReturnLine_orderLineId_idx" ON "ReturnLine"("orderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "RtvItem_code_key" ON "RtvItem"("code");

-- CreateIndex
CREATE UNIQUE INDEX "RtvItem_holdId_key" ON "RtvItem"("holdId");

-- CreateIndex
CREATE INDEX "RtvItem_supplierId_status_idx" ON "RtvItem"("supplierId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierClaim_code_key" ON "SupplierClaim"("code");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierClaimLine_rtvItemId_key" ON "SupplierClaimLine"("rtvItemId");

-- CreateIndex
CREATE INDEX "SupplierClaimLine_claimId_idx" ON "SupplierClaimLine"("claimId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimSettlement_claimId_reference_key" ON "ClaimSettlement"("claimId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "RtvCollection_code_key" ON "RtvCollection"("code");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryAdjustment_code_key" ON "InventoryAdjustment"("code");

-- CreateIndex
CREATE INDEX "EquipmentDowntime_equipmentId_idx" ON "EquipmentDowntime"("equipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "MaintenanceOrder_code_key" ON "MaintenanceOrder"("code");

-- CreateIndex
CREATE UNIQUE INDEX "WcsCommand_code_key" ON "WcsCommand"("code");

-- CreateIndex
CREATE UNIQUE INDEX "WcsCommand_correlationId_key" ON "WcsCommand"("correlationId");

-- CreateIndex
CREATE INDEX "WcsCommand_deviceCode_status_idx" ON "WcsCommand"("deviceCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SkuSubstitute_skuId_substituteId_key" ON "SkuSubstitute"("skuId", "substituteId");

-- CreateIndex
CREATE INDEX "OrderSubstitution_orderNo_idx" ON "OrderSubstitution"("orderNo");


-- Carry the meaning of existing rows into the new columns. No stock or ledger row changes.
UPDATE "OpsException" SET "status" = 'CLOSED', "closedAt" = "resolvedAt" WHERE "resolvedAt" IS NOT NULL;
UPDATE "ReturnOrder" SET "stage" = 'APPROVED' WHERE "status" = 'EXPECTED';
UPDATE "QualityHold" SET "skuId" = (SELECT "id" FROM "Sku" WHERE "Sku"."code" = "QualityHold"."skuCode");
UPDATE "QualityHold" SET "lotId" = (SELECT b."lotId" FROM "InventoryBalance" b JOIN "Lpn" p ON p."id" = b."lpnId" WHERE p."code" = "QualityHold"."lpnCode" LIMIT 1);

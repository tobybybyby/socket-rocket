/*
  Warnings:

  - You are about to drop the column `receivedQty` on the `InboundLine` table. All the data in the column will be lost.
  - Added the required column `expectedCartons` to the `InboundLine` table without a default value. This is not possible if the table is not empty.
  - Added the required column `expectedPallets` to the `InboundLine` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN "fromState" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "quantity" INTEGER;
ALTER TABLE "AuditLog" ADD COLUMN "reason" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "role" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "toState" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "transactionId" INTEGER;

-- CreateTable
CREATE TABLE "InboundPallet" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "lineId" INTEGER NOT NULL,
    "visitId" INTEGER,
    "parentId" INTEGER,
    "stagingCode" TEXT,
    "plannedQty" INTEGER NOT NULL,
    "receivedQty" INTEGER,
    "acceptedQty" INTEGER NOT NULL DEFAULT 0,
    "heldQty" INTEGER NOT NULL DEFAULT 0,
    "cartons" INTEGER,
    "weightKg" REAL,
    "lotId" INTEGER,
    "lpnCode" TEXT,
    "unloadedAt" DATETIME NOT NULL,
    "receivedAt" DATETIME,
    "qcStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "qcStartedAt" DATETIME,
    "qcCompletedAt" DATETIME,
    "inspectorId" INTEGER,
    "sampleRequired" BOOLEAN NOT NULL DEFAULT false,
    "sampled" BOOLEAN NOT NULL DEFAULT false,
    "inspectedQty" INTEGER,
    "checklist" TEXT,
    "defectCategory" TEXT,
    "reasonCode" TEXT,
    "comments" TEXT,
    "availableAt" DATETIME,
    CONSTRAINT "InboundPallet_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "InboundLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InboundPallet_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "VehicleVisit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LocationReservation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "locationCode" TEXT NOT NULL,
    "taskId" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "OpsException" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'warning',
    "entity" TEXT NOT NULL,
    "href" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    "resolution" TEXT,
    "userId" INTEGER
);

-- CreateTable
CREATE TABLE "Attachment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BLOB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" INTEGER NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_DockAppointment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "dockCode" TEXT NOT NULL,
    "startsAt" DATETIME NOT NULL,
    "endsAt" DATETIME NOT NULL,
    "inboundOrderId" INTEGER,
    "shipmentId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "expectedPallets" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    CONSTRAINT "DockAppointment_inboundOrderId_fkey" FOREIGN KEY ("inboundOrderId") REFERENCES "InboundOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DockAppointment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_DockAppointment" ("dockCode", "endsAt", "id", "inboundOrderId", "shipmentId", "startsAt") SELECT "dockCode", "endsAt", "id", "inboundOrderId", "shipmentId", "startsAt" FROM "DockAppointment";
DROP TABLE "DockAppointment";
ALTER TABLE "new_DockAppointment" RENAME TO "DockAppointment";
CREATE TABLE "new_InboundLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "inboundOrderId" INTEGER NOT NULL,
    "skuId" INTEGER NOT NULL,
    "lotNo" TEXT,
    "expectedQty" INTEGER NOT NULL,
    "expectedCartons" INTEGER NOT NULL,
    "expectedPallets" INTEGER NOT NULL,
    "discrepancyReason" TEXT,
    CONSTRAINT "InboundLine_inboundOrderId_fkey" FOREIGN KEY ("inboundOrderId") REFERENCES "InboundOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InboundLine_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_InboundLine" ("expectedQty", "id", "inboundOrderId", "skuId") SELECT "expectedQty", "id", "inboundOrderId", "skuId" FROM "InboundLine";
DROP TABLE "InboundLine";
ALTER TABLE "new_InboundLine" RENAME TO "InboundLine";
CREATE TABLE "new_InboundOrder" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "asnNo" TEXT NOT NULL,
    "poNo" TEXT NOT NULL DEFAULT '',
    "supplierId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "expectedAt" DATETIME NOT NULL,
    "vehiclePlate" TEXT,
    "unloadMethod" TEXT NOT NULL DEFAULT 'PALLETISED',
    "packaging" TEXT NOT NULL DEFAULT 'Palletised cartons',
    "shipmentKg" REAL,
    "origin" TEXT NOT NULL,
    CONSTRAINT "InboundOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_InboundOrder" ("asnNo", "expectedAt", "id", "origin", "status", "supplierId") SELECT "asnNo", "expectedAt", "id", "origin", "status", "supplierId" FROM "InboundOrder";
DROP TABLE "InboundOrder";
ALTER TABLE "new_InboundOrder" RENAME TO "InboundOrder";
CREATE UNIQUE INDEX "InboundOrder_asnNo_key" ON "InboundOrder"("asnNo");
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
    "supplierId" INTEGER
);
INSERT INTO "new_QualityHold" ("closedAt", "condition", "disposition", "id", "lpnCode", "openedAt", "quantity", "reason", "skuCode") SELECT "closedAt", "condition", "disposition", "id", "lpnCode", "openedAt", "quantity", "reason", "skuCode" FROM "QualityHold";
DROP TABLE "QualityHold";
ALTER TABLE "new_QualityHold" RENAME TO "QualityHold";
CREATE TABLE "new_Task" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 50,
    "assigneeId" INTEGER,
    "skuCode" TEXT,
    "quantity" INTEGER,
    "fromCode" TEXT,
    "toCode" TEXT,
    "lpnCode" TEXT,
    "equipmentCode" TEXT,
    "referenceType" TEXT,
    "referenceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "acceptedAt" DATETIME,
    "pickedUpAt" DATETIME,
    "pausedAt" DATETIME,
    "pausedMinutes" INTEGER NOT NULL DEFAULT 0,
    "overrideReason" TEXT,
    "exceptionNote" TEXT,
    CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Task" ("assigneeId", "completedAt", "createdAt", "exceptionNote", "fromCode", "id", "lpnCode", "priority", "quantity", "referenceId", "referenceType", "skuCode", "startedAt", "status", "toCode", "type") SELECT "assigneeId", "completedAt", "createdAt", "exceptionNote", "fromCode", "id", "lpnCode", "priority", "quantity", "referenceId", "referenceType", "skuCode", "startedAt", "status", "toCode", "type" FROM "Task";
DROP TABLE "Task";
ALTER TABLE "new_Task" RENAME TO "Task";
CREATE INDEX "Task_status_type_idx" ON "Task"("status", "type");
CREATE TABLE "new_User" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "onBreak" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "new_User" ("active", "code", "id", "name", "role") SELECT "active", "code", "id", "name", "role" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_code_key" ON "User"("code");
CREATE TABLE "new_VehicleVisit" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "plateNo" TEXT NOT NULL,
    "carrierId" INTEGER,
    "appointmentId" INTEGER,
    "inboundOrderId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ARRIVED',
    "gateCode" TEXT NOT NULL,
    "driverRef" TEXT,
    "sealNo" TEXT,
    "notes" TEXT,
    "gateInAt" DATETIME,
    "checkedInAt" DATETIME,
    "dockCode" TEXT,
    "dockAssignedAt" DATETIME,
    "dockedAt" DATETIME,
    "unloadStartedAt" DATETIME,
    "unloadEndedAt" DATETIME,
    "documentedAt" DATETIME,
    "dockReleasedAt" DATETIME,
    "departedAt" DATETIME,
    "pausedAt" DATETIME,
    "pausedMinutes" INTEGER NOT NULL DEFAULT 0,
    "priority" INTEGER NOT NULL DEFAULT 50,
    "priorityReason" TEXT,
    "delayReason" TEXT,
    "crew" TEXT,
    "equipmentCode" TEXT,
    "origin" TEXT NOT NULL,
    CONSTRAINT "VehicleVisit_carrierId_fkey" FOREIGN KEY ("carrierId") REFERENCES "Carrier" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "VehicleVisit_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "DockAppointment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "VehicleVisit_inboundOrderId_fkey" FOREIGN KEY ("inboundOrderId") REFERENCES "InboundOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_VehicleVisit" ("appointmentId", "carrierId", "departedAt", "dockedAt", "gateCode", "gateInAt", "id", "origin", "plateNo", "sealNo") SELECT "appointmentId", "carrierId", "departedAt", "dockedAt", "gateCode", "gateInAt", "id", "origin", "plateNo", "sealNo" FROM "VehicleVisit";
DROP TABLE "VehicleVisit";
ALTER TABLE "new_VehicleVisit" RENAME TO "VehicleVisit";
CREATE INDEX "VehicleVisit_status_idx" ON "VehicleVisit"("status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "InboundPallet_code_key" ON "InboundPallet"("code");

-- CreateIndex
CREATE INDEX "InboundPallet_lineId_idx" ON "InboundPallet"("lineId");

-- CreateIndex
CREATE INDEX "InboundPallet_visitId_idx" ON "InboundPallet"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "LocationReservation_locationCode_key" ON "LocationReservation"("locationCode");

-- CreateIndex
CREATE UNIQUE INDEX "LocationReservation_taskId_key" ON "LocationReservation"("taskId");

-- CreateIndex
CREATE INDEX "Attachment_entityType_entityId_idx" ON "Attachment"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

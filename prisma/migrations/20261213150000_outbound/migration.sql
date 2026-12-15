-- AlterTable
ALTER TABLE "Location" ADD COLUMN "maxCartons" INTEGER;
ALTER TABLE "Location" ADD COLUMN "minCartons" INTEGER;

-- AlterTable
ALTER TABLE "ReturnOrder" ADD COLUMN "detail" TEXT;
ALTER TABLE "ReturnOrder" ADD COLUMN "orderNo" TEXT;
ALTER TABLE "ReturnOrder" ADD COLUMN "shipmentNo" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "detail" TEXT;
ALTER TABLE "Task" ADD COLUMN "subtype" TEXT;

-- CreateTable
CREATE TABLE "DeliveryRoute" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "distanceKm" REAL NOT NULL,
    "driveMinutes" INTEGER NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "Allocation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "lineId" INTEGER,
    "workOrderId" INTEGER,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "lpnId" INTEGER,
    "quantity" INTEGER NOT NULL,
    "pickedQty" INTEGER NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assigneeId" INTEGER,
    "huCode" TEXT,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    CONSTRAINT "Allocation_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "OutboundLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Allocation_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "KitWorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Allocation_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Allocation_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Allocation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Allocation_lpnId_fkey" FOREIGN KEY ("lpnId") REFERENCES "Lpn" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "HandlingUnit" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" INTEGER,
    "shipmentId" INTEGER,
    "parentId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PICKING',
    "tareKg" REAL NOT NULL DEFAULT 0.4,
    "expectedKg" REAL,
    "measuredKg" REAL,
    "deviationPct" REAL,
    "firstPass" BOOLEAN,
    "qcOutcome" TEXT,
    "sealNo" TEXT,
    "labelAt" DATETIME,
    "cartonNo" INTEGER,
    "cartonCount" INTEGER,
    "positionCode" TEXT,
    "loadPosition" INTEGER,
    "packedById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pickedAt" DATETIME,
    "packStartedAt" DATETIME,
    "packedAt" DATETIME,
    "qcAt" DATETIME,
    "stagedAt" DATETIME,
    "loadedAt" DATETIME,
    CONSTRAINT "HandlingUnit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OutboundOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "HandlingUnit_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "HandlingUnit_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "HandlingUnit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "HandlingUnitItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "unitId" INTEGER NOT NULL,
    "lineId" INTEGER,
    "skuId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "confirmedQty" INTEGER,
    CONSTRAINT "HandlingUnitItem_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "HandlingUnit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KitSpec" (
    "skuId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "labels" TEXT NOT NULL,
    "packaging" TEXT NOT NULL,
    "expectedWeightKg" REAL NOT NULL,
    "assemblyMinutes" REAL NOT NULL,
    CONSTRAINT "KitSpec_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KitWorkOrder" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "kitSkuId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "orderNo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assigneeId" INTEGER,
    "station" TEXT,
    "lotNo" TEXT,
    "weightKg" REAL,
    "scanned" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "plannedAt" DATETIME NOT NULL,
    "startedAt" DATETIME,
    "completedAt" DATETIME
);

-- CreateTable
CREATE TABLE "ProofOfDelivery" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orderNo" TEXT NOT NULL,
    "shipmentNo" TEXT NOT NULL,
    "confirmedAt" DATETIME NOT NULL,
    "deliveredQty" INTEGER NOT NULL,
    "acceptedQty" INTEGER NOT NULL,
    "rejectedQty" INTEGER NOT NULL,
    "recipientRef" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "remarks" TEXT,
    "userId" INTEGER NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Customer" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "route" TEXT,
    "dropSequence" INTEGER,
    "deliveryArea" TEXT,
    "address" TEXT,
    "latitude" REAL,
    "longitude" REAL,
    "timeWindow" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "contactRef" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "synthetic" BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO "new_Customer" ("code", "dropSequence", "id", "name", "route") SELECT "code", "dropSequence", "id", "name", "route" FROM "Customer";
DROP TABLE "Customer";
ALTER TABLE "new_Customer" RENAME TO "Customer";
CREATE UNIQUE INDEX "Customer_code_key" ON "Customer"("code");
CREATE TABLE "new_OutboundLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "outboundOrderId" INTEGER NOT NULL,
    "skuId" INTEGER NOT NULL,
    "orderedQty" INTEGER NOT NULL,
    "pickedQty" INTEGER NOT NULL DEFAULT 0,
    "shippedQty" INTEGER NOT NULL DEFAULT 0,
    "allocatedQty" INTEGER NOT NULL DEFAULT 0,
    "packedQty" INTEGER NOT NULL DEFAULT 0,
    "deliveredQty" INTEGER NOT NULL DEFAULT 0,
    "rejectedQty" INTEGER NOT NULL DEFAULT 0,
    "shortQty" INTEGER NOT NULL DEFAULT 0,
    "shortReason" TEXT,
    CONSTRAINT "OutboundLine_outboundOrderId_fkey" FOREIGN KEY ("outboundOrderId") REFERENCES "OutboundOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "OutboundLine_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_OutboundLine" ("id", "orderedQty", "outboundOrderId", "pickedQty", "shippedQty", "skuId") SELECT "id", "orderedQty", "outboundOrderId", "pickedQty", "shippedQty", "skuId" FROM "OutboundLine";
DROP TABLE "OutboundLine";
ALTER TABLE "new_OutboundLine" RENAME TO "OutboundLine";
CREATE TABLE "new_OutboundOrder" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orderNo" TEXT NOT NULL,
    "customerId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "orderedAt" DATETIME NOT NULL,
    "dueAt" DATETIME NOT NULL,
    "waveId" INTEGER,
    "shipmentId" INTEGER,
    "origin" TEXT NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'DRAFT',
    "priority" INTEGER NOT NULL DEFAULT 3,
    "routeCode" TEXT,
    "timeWindow" TEXT,
    "specialHandling" TEXT,
    "holdReason" TEXT,
    "confirmedAt" DATETIME,
    "allocatedAt" DATETIME,
    "releasedAt" DATETIME,
    "pickStartedAt" DATETIME,
    "pickedAt" DATETIME,
    "packedAt" DATETIME,
    "stagedAt" DATETIME,
    "loadedAt" DATETIME,
    "dispatchedAt" DATETIME,
    "deliveredAt" DATETIME,
    "closedAt" DATETIME,
    CONSTRAINT "OutboundOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "OutboundOrder_waveId_fkey" FOREIGN KEY ("waveId") REFERENCES "Wave" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OutboundOrder_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_OutboundOrder" ("customerId", "dueAt", "id", "orderNo", "orderedAt", "origin", "shipmentId", "status", "waveId") SELECT "customerId", "dueAt", "id", "orderNo", "orderedAt", "origin", "shipmentId", "status", "waveId" FROM "OutboundOrder";
DROP TABLE "OutboundOrder";
ALTER TABLE "new_OutboundOrder" RENAME TO "OutboundOrder";
CREATE UNIQUE INDEX "OutboundOrder_orderNo_key" ON "OutboundOrder"("orderNo");
CREATE TABLE "new_Shipment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipmentNo" TEXT NOT NULL,
    "carrierId" INTEGER,
    "status" TEXT NOT NULL,
    "plannedDepartureAt" DATETIME NOT NULL,
    "departedAt" DATETIME,
    "loadWeightKg" REAL,
    "stage" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "waveCode" TEXT,
    "routeCode" TEXT,
    "plateNo" TEXT,
    "driverRef" TEXT,
    "maxWeightKg" REAL NOT NULL DEFAULT 2500,
    "maxPallets" INTEGER NOT NULL DEFAULT 4,
    "maxVolumeM3" REAL NOT NULL DEFAULT 14,
    "dockCode" TEXT,
    "lane" INTEGER,
    "sealNo" TEXT,
    "gateInAt" DATETIME,
    "dockedAt" DATETIME,
    "loadStartedAt" DATETIME,
    "loadedAt" DATETIME,
    "verifiedAt" DATETIME,
    "documentedAt" DATETIME,
    "arrivedAt" DATETIME,
    "deliveredAt" DATETIME,
    CONSTRAINT "Shipment_carrierId_fkey" FOREIGN KEY ("carrierId") REFERENCES "Carrier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Shipment" ("carrierId", "departedAt", "id", "loadWeightKg", "plannedDepartureAt", "shipmentNo", "status") SELECT "carrierId", "departedAt", "id", "loadWeightKg", "plannedDepartureAt", "shipmentNo", "status" FROM "Shipment";
DROP TABLE "Shipment";
ALTER TABLE "new_Shipment" RENAME TO "Shipment";
CREATE UNIQUE INDEX "Shipment_shipmentNo_key" ON "Shipment"("shipmentNo");
CREATE TABLE "new_Wave" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "releasedAt" DATETIME,
    "status" TEXT NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'PLANNING',
    "seq" INTEGER NOT NULL DEFAULT 1,
    "day" TEXT NOT NULL DEFAULT '',
    "pickStartAt" DATETIME,
    "loadStartAt" DATETIME,
    "departBy" DATETIME,
    "closedAt" DATETIME
);
INSERT INTO "new_Wave" ("code", "id", "releasedAt", "status") SELECT "code", "id", "releasedAt", "status" FROM "Wave";
DROP TABLE "Wave";
ALTER TABLE "new_Wave" RENAME TO "Wave";
CREATE UNIQUE INDEX "Wave_code_key" ON "Wave"("code");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Allocation_status_skuId_idx" ON "Allocation"("status", "skuId");

-- CreateIndex
CREATE INDEX "Allocation_lineId_idx" ON "Allocation"("lineId");

-- CreateIndex
CREATE INDEX "Allocation_locationId_idx" ON "Allocation"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "HandlingUnit_code_key" ON "HandlingUnit"("code");

-- CreateIndex
CREATE INDEX "HandlingUnit_orderId_idx" ON "HandlingUnit"("orderId");

-- CreateIndex
CREATE INDEX "HandlingUnit_status_idx" ON "HandlingUnit"("status");

-- CreateIndex
CREATE INDEX "HandlingUnitItem_unitId_idx" ON "HandlingUnitItem"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "KitWorkOrder_code_key" ON "KitWorkOrder"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProofOfDelivery_orderNo_key" ON "ProofOfDelivery"("orderNo");


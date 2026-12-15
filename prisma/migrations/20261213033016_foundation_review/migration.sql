-- Existing products take their description as their name.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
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
    CONSTRAINT "Location_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "Zone" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Location_assignedSkuId_fkey" FOREIGN KEY ("assignedSkuId") REFERENCES "Sku" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Location" ("assignedSkuId", "bay", "blockReason", "blocked", "caged", "code", "id", "level", "maxWeightKg", "position", "rackRow", "type", "zoneId") SELECT "assignedSkuId", "bay", "blockReason", "blocked", "caged", "code", "id", "level", "maxWeightKg", "position", "rackRow", "type", "zoneId" FROM "Location";
DROP TABLE "Location";
ALTER TABLE "new_Location" RENAME TO "Location";
CREATE UNIQUE INDEX "Location_code_key" ON "Location"("code");
CREATE INDEX "Location_type_idx" ON "Location"("type");
CREATE INDEX "Location_rackRow_level_idx" ON "Location"("rackRow", "level");
CREATE TABLE "new_QualityHold" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "lpnCode" TEXT,
    "skuCode" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "condition" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "disposition" TEXT
);
INSERT INTO "new_QualityHold" ("closedAt", "disposition", "id", "lpnCode", "openedAt", "quantity", "reason", "skuCode") SELECT "closedAt", "disposition", "id", "lpnCode", "openedAt", "quantity", "reason", "skuCode" FROM "QualityHold";
DROP TABLE "QualityHold";
ALTER TABLE "new_QualityHold" RENAME TO "QualityHold";
CREATE TABLE "new_Sku" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "brand" TEXT NOT NULL DEFAULT '',
    "subcategory" TEXT NOT NULL DEFAULT '',
    "barcode" TEXT,
    "family" TEXT NOT NULL,
    "baseUom" TEXT NOT NULL,
    "unitsPerCarton" INTEGER NOT NULL,
    "unitsPerPallet" INTEGER NOT NULL,
    "unitWeightKg" REAL NOT NULL,
    "valueClass" TEXT NOT NULL,
    "velocityClass" TEXT NOT NULL,
    "pickType" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "unitCostVnd" INTEGER,
    "sellingPriceVnd" INTEGER,
    "lengthMm" INTEGER,
    "widthMm" INTEGER,
    "heightMm" INTEGER,
    "minQty" INTEGER,
    "maxQty" INTEGER,
    "safetyStockQty" INTEGER,
    "reorderPointQty" INTEGER,
    "preferredZone" TEXT,
    "fragile" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "synthetic" BOOLEAN NOT NULL DEFAULT true,
    "supplierId" INTEGER,
    CONSTRAINT "Sku_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Sku" ("name", "baseUom", "code", "description", "family", "id", "pickType", "supplierId", "unitCostVnd", "unitWeightKg", "unitsPerCarton", "unitsPerPallet", "valueClass", "velocityClass", "verified") SELECT "description", "baseUom", "code", "description", "family", "id", "pickType", "supplierId", "unitCostVnd", "unitWeightKg", "unitsPerCarton", "unitsPerPallet", "valueClass", "velocityClass", "verified" FROM "Sku";
DROP TABLE "Sku";
ALTER TABLE "new_Sku" RENAME TO "Sku";
CREATE UNIQUE INDEX "Sku_code_key" ON "Sku"("code");
CREATE UNIQUE INDEX "Sku_barcode_key" ON "Sku"("barcode");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

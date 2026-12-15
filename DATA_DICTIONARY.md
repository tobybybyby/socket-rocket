# Data dictionary

Generated from [prisma/schema.prisma](prisma/schema.prisma). Quantities are whole base units, weights kg, distances m, money whole VND, timestamps UTC.

`?` = optional. Relation fields are omitted; foreign keys end in `Id`.

## Data classes

| Class | How it is known |
|---|---|
| Recorded | `origin = RECORDED` |
| Simulated | `origin = SEED_SIMULATED` or `SIMULATOR`, or `simulated = true` |
| Design benchmark | row in `DesignParameter` |
| Calculated | computed when read; never stored as a fact |

## Code lists

| List | Values |
|---|---|
| Role | WAREHOUSE_MANAGER, SHIFT_SUPERVISOR, GATE_OFFICER, RECEIVING_OPERATOR, QC_INSPECTOR, FORKLIFT_OPERATOR, PICKER, PACKING_VAS_OPERATOR, DISPATCH_OFFICER, BUSINESS_ANALYST, SYSTEM_ADMINISTRATOR, INVENTORY_CONTROLLER, MAINTENANCE_TECHNICIAN |
| DataOrigin | SEED_SIMULATED, SIMULATOR, RECORDED |
| EvidenceStatus | CONFIRMED, CALCULATED, ASSUMPTION |
| ProductFamily | WIRE, WIRING_DEVICE, PROTECTION |
| AbcClass | A, B, C |
| PickType | PALLET_FACE, CARTON_FLOW, WIRE_CAGE, KIT |
| LocationType | RESERVE, PICK_FACE, CARTON_LANE, INBOUND_STAGING, QUARANTINE, OUTBOUND_STAGING, DOCK, PACKING, KITTING, KIT_BUFFER, RTV, WING_STORAGE, VIRTUAL, MOBILE |
| StockStatus | AWAITING_PUTAWAY, IN_TRANSIT, AVAILABLE, ALLOCATED, PICKED, PACKING, AWAITING_STAGING, STAGED, LOADED, AWAITING_INSPECTION, HOLD, RTV |
| MovementType | KIT_CONSUME, KIT_PRODUCE, RECEIPT, PUTAWAY, TRANSFER, REPLENISHMENT, PICK, PACK, STAGE, LOAD, SHIP, CUSTOMER_RETURN, SUPPLIER_RETURN, STATUS_CHANGE, ADJUSTMENT, REVERSAL |
| LpnType | PALLET, CARTON, PARCEL, REEL_PALLET |
| DocStatus | DRAFT, EXPECTED, RELEASED, IN_PROGRESS, COMPLETED, CANCELLED |
| TaskType | PUTAWAY, REPLENISHMENT, PICK, PACK, KIT, STAGE, LOAD, CYCLE_COUNT, MOVE, INSPECTION |
| TaskStatus | OPEN, ASSIGNED, ACCEPTED, IN_PROGRESS, TRAVELLING, AWAITING_CONFIRMATION, DONE, CANCELLED, EXCEPTION |

## Tables

### User

A person or demo persona who posts transactions.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |
| role | Role |  |
| active | Boolean |  |
| onBreak | Boolean |  |
| directLabour | Boolean | Counts towards direct operational headcount; managers, analysts and administrators do not. |
| onShift | Boolean | Rostered for the current staffing profile. A registered account is not necessarily on shift. |

### AuditLog

Who did what to non-stock records.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| occurredAt | DateTime |  |
| userId | Int |  |
| action | String |  |
| entityType | String |  |
| entityId | String |  |
| detail | String? |  |
| role | String? |  |
| fromState | String? |  |
| toState | String? |  |
| quantity | Int? |  |
| reason | String? |  |
| transactionId | Int? |  |

### Zone

A rectangle of the floor plan.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |
| x | Float | Rectangle in site-plan metres, origin at the warehouse front-left corner. |
| y | Float |  |
| width | Float |  |
| depth | Float |  |
| source | String |  |

### Location

Any place stock can be, including virtual ones.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | e.g. R08-S03-L02-P01, CF05-L2-N4, IN-S1-1; unique |
| type | LocationType |  |
| zoneId | Int? |  |
| rackRow | String? | R01–R18 |
| bay | Int? |  |
| level | Int? |  |
| position | Int? | slot, lane or spot number |
| maxWeightKg | Float? |  |
| caged | Boolean | inside the locked wire cage |
| blocked | Boolean |  |
| blockReason | String? |  |
| maintenance | Boolean | A blocked location that is out of service for repair. |
| assignedSkuId | Int? | dedicated pick location |
| minCartons | Int? |  |
| maxCartons | Int? |  |
| securedPick | Boolean | A level-1 wire-cage position used as a secured coil picking position. |

### Sku

Product master.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |
| description | String |  |
| brand | String |  |
| subcategory | String |  |
| barcode | String? | unique |
| family | ProductFamily |  |
| baseUom | String | pc or coil (100 m) |
| unitsPerCarton | Int |  |
| unitsPerPallet | Int |  |
| unitWeightKg | Float | used for load checks; unverified |
| valueClass | AbcClass | ABC by value: count frequency |
| velocityClass | AbcClass | ABC by velocity: slotting |
| pickType | PickType |  |
| verified | Boolean | false until checked against real goods |
| unitCostVnd | Int? |  |
| sellingPriceVnd | Int? |  |
| lengthMm | Int? |  |
| widthMm | Int? |  |
| heightMm | Int? |  |
| minQty | Int? |  |
| maxQty | Int? |  |
| safetyStockQty | Int? |  |
| reorderPointQty | Int? |  |
| preferredZone | String? |  |
| fragile | Boolean |  |
| active | Boolean |  |
| synthetic | Boolean | True while specifications and commercial values are generated demonstration data. |
| supplierId | Int? |  |

### KitComponent

Bill of materials of a kit.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| kitSkuId | Int |  |
| componentId | Int |  |
| quantity | Int |  |

### Supplier

Supplier with lead time and order cycle.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |
| imported | Boolean |  |
| leadTimeDays | Int? |  |
| orderCycleDays | Int? |  |

### Carrier

Logistics partner.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |

### Customer

Retail store or business customer.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name | String |  |
| route | String? |  |
| dropSequence | Int? |  |
| deliveryArea | String? |  |
| address | String? |  |
| latitude | Float? |  |
| longitude | Float? |  |
| timeWindow | String? |  |
| priority | Int |  |
| contactRef | String? |  |
| active | Boolean |  |
| synthetic | Boolean |  |

### Lot

A received batch of one SKU; its receipt date drives FIFO.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| skuId | Int |  |
| lotNo | String |  |
| receivedAt | DateTime | FIFO date |

### Lpn

Licence plate on a pallet, carton, parcel or reel pallet.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| type | LpnType |  |
| createdAt | DateTime |  |

### InventoryBalance

Current stock. A projection of the ledger.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| key | String | sku, lot, location, LPN and status; unique |
| skuId | Int |  |
| lotId | Int |  |
| locationId | Int |  |
| lpnId | Int? |  |
| status | StockStatus |  |
| quantity | Int | base units, never negative |

### InventoryTransaction

The append-only movement ledger.

| Field | Type | Meaning |
|---|---|---|
| id | Int | shown as TX-000001; primary key |
| type | MovementType |  |
| occurredAt | DateTime | server time, UTC |
| operatorId | Int | who posted it |
| skuId | Int |  |
| lotId | Int |  |
| quantity | Int |  |
| uom | String | copied from the SKU |
| lpnId | Int? | Handled LPN at the source. |
| toLpnId | Int? | LPN holding the stock at the destination (null for loose cartons in a lane). |
| fromLocationId | Int |  |
| toLocationId | Int |  |
| fromStatus | StockStatus? |  |
| toStatus | StockStatus? |  |
| reason | String? | mandatory for corrections, holds and returns |
| referenceType | String? | source document type |
| referenceId | String? | source document number |
| origin | DataOrigin | simulated or recorded |
| reversesId | Int? | the transaction this one compensates (unique); unique |
| idempotencyKey | String? | blocks double posting; unique |

### InboundOrder

Advance shipping notice (ASN).

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| asnNo | String | unique |
| poNo | String |  |
| supplierId | Int |  |
| status | DocStatus |  |
| expectedAt | DateTime |  |
| vehiclePlate | String? |  |
| unloadMethod | String | PALLETISED or FLOOR_LOADED. |
| packaging | String |  |
| shipmentKg | Float? |  |
| origin | DataOrigin |  |

### InboundLine

ASN line.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| inboundOrderId | Int |  |
| skuId | Int |  |
| lotNo | String? |  |
| expectedQty | Int |  |
| expectedCartons | Int |  |
| expectedPallets | Int |  |
| discrepancyReason | String? |  |

### InboundPallet

One pallet from unloading to storage: receiving, inspection and label record.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | Temporary receiving identifier, also the licence plate until inspection passes.; unique |
| lineId | Int |  |
| visitId | Int? |  |
| parentId | Int? |  |
| stagingCode | String? | Staging spot taken. Cleared when the pallet leaves staging. |
| plannedQty | Int |  |
| receivedQty | Int? |  |
| acceptedQty | Int |  |
| heldQty | Int |  |
| cartons | Int? |  |
| weightKg | Float? |  |
| lotId | Int? |  |
| lpnCode | String? |  |
| unloadedAt | DateTime |  |
| receivedAt | DateTime? |  |
| qcStatus | String | PENDING, IN_PROGRESS or an inspection outcome. |
| qcStartedAt | DateTime? |  |
| qcCompletedAt | DateTime? |  |
| inspectorId | Int? |  |
| sampleRequired | Boolean |  |
| sampled | Boolean |  |
| inspectedQty | Int? |  |
| checklist | String? |  |
| defectCategory | String? |  |
| reasonCode | String? |  |
| comments | String? |  |
| availableAt | DateTime? | When the accepted quantity was confirmed in its storage location. |

### DockAppointment

A dock time slot.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| dockCode | String |  |
| startsAt | DateTime |  |
| endsAt | DateTime |  |
| inboundOrderId | Int? |  |
| shipmentId | Int? |  |
| status | String | BOOKED, COMPLETED or CANCELLED. |
| expectedPallets | Int |  |
| note | String? |  |
| returnId | Int? |  |

### VehicleVisit

Gate, dock and departure times of a truck.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| plateNo | String |  |
| carrierId | Int? |  |
| appointmentId | Int? |  |
| inboundOrderId | Int? |  |
| status | String | UNVERIFIED, ARRIVED, WAITING, DOCK_ASSIGNED, DOCKED, UNLOADING, DOCUMENTATION, DOCUMENTED, GATE_OUT, REJECTED. |
| gateCode | String |  |
| driverRef | String? |  |
| sealNo | String? |  |
| notes | String? |  |
| gateInAt | DateTime? |  |
| checkedInAt | DateTime? |  |
| dockCode | String? |  |
| dockAssignedAt | DateTime? |  |
| dockedAt | DateTime? |  |
| unloadStartedAt | DateTime? |  |
| unloadEndedAt | DateTime? |  |
| documentedAt | DateTime? |  |
| dockReleasedAt | DateTime? |  |
| departedAt | DateTime? |  |
| pausedAt | DateTime? |  |
| pausedMinutes | Int |  |
| priority | Int |  |
| priorityReason | String? |  |
| delayReason | String? |  |
| crew | String? | Codes of the unloading crew and pallet truck, comma separated. |
| equipmentCode | String? |  |
| origin | DataOrigin |  |
| returnId | Int? |  |

### LocationReservation

A reserve position held for one put-away task.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| locationCode | String | unique |
| taskId | Int | unique |
| createdAt | DateTime |  |

### OpsException

A recorded operational exception (late truck, wrong scan, full staging …).

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| kind | String |  |
| severity | String |  |
| entity | String |  |
| href | String |  |
| detail | String |  |
| openedAt | DateTime |  |
| resolvedAt | DateTime? |  |
| resolution | String? |  |
| userId | Int? |  |
| status | String |  |
| sourceModule | String? |  |
| category | String? |  |
| ownerId | Int? |  |
| department | String? |  |
| dueAt | DateTime? |  |
| skuCode | String? |  |
| locationCode | String? |  |
| reference | String? |  |
| impact | String? |  |
| action | String? |  |
| notes | String? |  |
| rootCause | String? |  |
| evidence | String? |  |
| parentId | Int? |  |
| occurrences | Int |  |
| verifiedAt | DateTime? |  |
| closedAt | DateTime? |  |

### Attachment

Photo evidence from an inspection.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| entityType | String |  |
| entityId | String |  |
| name | String |  |
| mime | String |  |
| data | Bytes |  |
| createdAt | DateTime |  |
| userId | Int |  |
| label | String? |  |

### Wave

Group of orders released together.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| releasedAt | DateTime? |  |
| status | DocStatus |  |
| stage | String |  |
| seq | Int |  |
| day | String |  |
| pickStartAt | DateTime? |  |
| loadStartAt | DateTime? |  |
| departBy | DateTime? |  |
| closedAt | DateTime? |  |

### OutboundOrder

Store or customer order.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| orderNo | String | unique |
| customerId | Int |  |
| status | DocStatus |  |
| orderedAt | DateTime |  |
| dueAt | DateTime |  |
| waveId | Int? |  |
| shipmentId | Int? |  |
| origin | DataOrigin |  |
| stage | String |  |
| priority | Int |  |
| routeCode | String? |  |
| timeWindow | String? |  |
| specialHandling | String? |  |
| holdReason | String? |  |
| confirmedAt | DateTime? |  |
| allocatedAt | DateTime? |  |
| releasedAt | DateTime? |  |
| pickStartedAt | DateTime? |  |
| pickedAt | DateTime? |  |
| packedAt | DateTime? |  |
| stagedAt | DateTime? |  |
| loadedAt | DateTime? |  |
| dispatchedAt | DateTime? |  |
| deliveredAt | DateTime? |  |
| closedAt | DateTime? |  |

### OutboundLine

Order line.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| outboundOrderId | Int |  |
| skuId | Int |  |
| orderedQty | Int |  |
| pickedQty | Int |  |
| shippedQty | Int |  |
| allocatedQty | Int |  |
| packedQty | Int |  |
| deliveredQty | Int |  |
| rejectedQty | Int |  |
| shortQty | Int |  |
| shortReason | String? |  |

### Shipment

Truck load.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| shipmentNo | String | unique |
| carrierId | Int? |  |
| status | DocStatus |  |
| plannedDepartureAt | DateTime |  |
| departedAt | DateTime? |  |
| loadWeightKg | Float? |  |
| stage | String |  |
| waveCode | String? |  |
| routeCode | String? |  |
| plateNo | String? |  |
| driverRef | String? |  |
| maxWeightKg | Float |  |
| maxPallets | Int |  |
| maxVolumeM3 | Float |  |
| dockCode | String? |  |
| lane | Int? |  |
| sealNo | String? |  |
| gateInAt | DateTime? |  |
| dockedAt | DateTime? |  |
| loadStartedAt | DateTime? |  |
| loadedAt | DateTime? |  |
| verifiedAt | DateTime? |  |
| documentedAt | DateTime? |  |
| arrivedAt | DateTime? |  |
| deliveredAt | DateTime? |  |

### Task

A unit of warehouse work.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| type | TaskType |  |
| status | TaskStatus |  |
| priority | Int |  |
| assigneeId | Int? |  |
| skuCode | String? |  |
| quantity | Int? |  |
| fromCode | String? |  |
| toCode | String? |  |
| lpnCode | String? |  |
| equipmentCode | String? |  |
| referenceType | String? |  |
| referenceId | String? |  |
| createdAt | DateTime |  |
| startedAt | DateTime? |  |
| completedAt | DateTime? |  |
| acceptedAt | DateTime? |  |
| pickedUpAt | DateTime? |  |
| pausedAt | DateTime? |  |
| pausedMinutes | Int |  |
| overrideReason | String? |  |
| exceptionNote | String? |  |
| subtype | String? |  |
| detail | String? |  |

### QualityHold

Stock held for quality.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| lpnCode | String? |  |
| skuCode | String |  |
| quantity | Int |  |
| reason | String |  |
| condition | String | DAMAGED or UNVERIFIED. |
| openedAt | DateTime |  |
| closedAt | DateTime? |  |
| disposition | String? |  |
| status | String | OPEN, INVESTIGATING, ESCALATED, REPACK, DEFECTIVE, RELEASED or RTV_PENDING. |
| defectCategory | String? |  |
| inspectorId | Int? |  |
| palletCode | String? |  |
| supplierId | Int? |  |
| origin | String | Where the hold started: RECEIVING, INBOUND_QC, STORAGE, PICKING, PACKING, FINAL_QC, CUSTOMER_RETURN, CYCLE_COUNT, OTHER. |
| defectSource | String | Who or what caused the defect; UNKNOWN until established. |
| skuId | Int? |  |
| lotId | Int? |  |
| returnLineId | Int? |  |
| parentId | Int? |  |
| responsibleId | Int? |  |
| investigation | String? |  |
| expectedDisposition | String? |  |
| checklist | String? |  |
| escalatedAt | DateTime? |  |

### ReturnOrder

Return (RMA).

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| rmaNo | String | unique |
| customerId | Int? |  |
| status | DocStatus |  |
| reason | String |  |
| createdAt | DateTime |  |
| origin | DataOrigin |  |
| orderNo | String? |  |
| shipmentNo | String? |  |
| detail | String? |  |
| returnType | String |  |
| stage | String |  |
| carrierName | String? |  |
| requestedById | Int? |  |
| approvedById | Int? |  |
| approvedAt | DateTime? |  |
| rejectedReason | String? |  |
| expectedAt | DateTime? |  |
| collectedAt | DateTime? |  |
| arrivedAt | DateTime? |  |
| receivedAt | DateTime? |  |
| closedAt | DateTime? |  |
| resolution | String? |  |
| resolutionNote | String? |  |
| resolvedAt | DateTime? |  |

### CycleCount

Count header.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| countNo | String | unique |
| status | DocStatus |  |
| createdAt | DateTime |  |
| approvedAt | DateTime? |  |
| approvedBy | String? |  |
| type | String |  |
| stage | String |  |
| priority | Int |  |
| plannedFor | DateTime? |  |
| assigneeId | Int? |  |
| recountOfId | Int? |  |
| recountPct | Float |  |
| reference | String? |  |
| releasedAt | DateTime? |  |
| startedAt | DateTime? |  |
| submittedAt | DateTime? |  |
| closedAt | DateTime? |  |
| snapshotTxId | Int? | Last ledger transaction when counting started; later movements are reconciled, not counted as loss. |
| note | String? |  |

### CycleCountLine

Counted location.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| cycleCountId | Int |  |
| skuId | Int |  |
| locationCode | String |  |
| systemQty | Int |  |
| countedQty | Int? |  |
| lotId | Int? |  |
| lpnCode | String? |  |
| movedQty | Int |  |
| unexpected | Boolean |  |
| result | String? |  |
| note | String? |  |

### Equipment

Truck or device.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| type | String |  |
| status | String |  |
| simulated | Boolean |  |
| name | String? |  |
| zone | String? |  |
| batteryPct | Int? |  |
| assignedUserId | Int? |  |
| statusSince | DateTime? |  |
| nextMaintenanceAt | DateTime? |  |
| spec | String? |  |
| demoOnly | Boolean | Added for the demonstration; not in the reference documents. |

### DeviceEvent

Event from a (simulated) device.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| equipmentId | Int |  |
| occurredAt | DateTime |  |
| type | String |  |
| payload | String |  |
| origin | DataOrigin |  |

### IntegrationMessage

Message to or from ERP, OMS or WCS.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| system | String | ERP | OMS | WCS |
| direction | String | IN | OUT |
| type | String |  |
| payload | String |  |
| status | String |  |
| createdAt | DateTime |  |
| simulated | Boolean |  |

### ScheduleBlock

Working-day time block.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| label | String |  |
| startTime | String | HH:mm, Asia/Ho_Chi_Minh |
| endTime | String |  |
| kind | String | REFILL | PICK | PACK | LOAD |

### LabourActivity

Time spent by a person.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| userId | Int |  |
| activity | String |  |
| startedAt | DateTime |  |
| endedAt | DateTime? |  |
| units | Int? |  |
| origin | DataOrigin |  |

### DemandHistory

Daily demand per SKU.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| skuId | Int |  |
| date | DateTime |  |
| quantity | Int |  |
| origin | DataOrigin |  |

### Forecast

Forecast quantity per SKU and period.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| skuId | Int |  |
| periodStart | DateTime |  |
| quantity | Float |  |
| method | String |  |
| createdAt | DateTime |  |

### DesignParameter

Design benchmark or setting with its evidence.

| Field | Type | Meaning |
|---|---|---|
| key | String | primary key |
| label | String |  |
| value | String |  |
| unit | String |  |
| status | EvidenceStatus | confirmed, calculated or assumption |
| source | String |  |

### SystemMeta

Seed version and date.

| Field | Type | Meaning |
|---|---|---|
| key | String | primary key |
| value | String |  |

### DeliveryRoute

Route group of stores with distance and drive time.

| Field | Type | Meaning |
|---|---|---|
| code | String | primary key |
| name | String |  |
| area | String |  |
| distanceKm | Float |  |
| driveMinutes | Int |  |
| simulated | Boolean |  |

### Allocation

Stock reserved for an order line or kit; also the pick task record of what to take from where.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| lineId | Int? |  |
| workOrderId | Int? |  |
| skuId | Int |  |
| lotId | Int |  |
| locationId | Int |  |
| lpnId | Int? |  |
| quantity | Int | Quantity still reserved and not yet picked. |
| pickedQty | Int |  |
| method | String | PALLET, CARTON, UNIT, COIL, KIT or COMPONENT. |
| status | String | OPEN, PICKED or RELEASED. |
| assigneeId | Int? |  |
| huCode | String? |  |
| paused | Boolean |  |
| createdAt | DateTime |  |
| startedAt | DateTime? |  |
| completedAt | DateTime? |  |

### HandlingUnit

Carton, coil, pallet or kit that is packed, checked, staged and loaded.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| kind | String | CARTON, FULL_CARTON, PALLET, COIL, KIT or LOAD. |
| orderId | Int? |  |
| shipmentId | Int? |  |
| parentId | Int? |  |
| status | String | PICKING, PICKED, PACKED, CHECKED, STAGED, LOADED, SHIPPED, DELIVERED, REJECTED or HELD. |
| tareKg | Float |  |
| expectedKg | Float? |  |
| measuredKg | Float? |  |
| deviationPct | Float? |  |
| firstPass | Boolean? |  |
| qcOutcome | String? |  |
| sealNo | String? |  |
| labelAt | DateTime? |  |
| cartonNo | Int? |  |
| cartonCount | Int? |  |
| positionCode | String? |  |
| loadPosition | Int? |  |
| packedById | Int? |  |
| createdAt | DateTime |  |
| pickedAt | DateTime? |  |
| packStartedAt | DateTime? |  |
| packedAt | DateTime? |  |
| qcAt | DateTime? |  |
| stagedAt | DateTime? |  |
| loadedAt | DateTime? |  |

### HandlingUnitItem

Contents of a handling unit.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| unitId | Int |  |
| lineId | Int? |  |
| skuId | Int |  |
| lotId | Int |  |
| quantity | Int |  |
| confirmedQty | Int? |  |

### KitSpec

Labels, packaging, weight and assembly time of a kit.

| Field | Type | Meaning |
|---|---|---|
| skuId | Int | primary key |
| version | Int |  |
| labels | String |  |
| packaging | String |  |
| expectedWeightKg | Float |  |
| assemblyMinutes | Float |  |

### KitWorkOrder

Order to assemble kits.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| kitSkuId | Int |  |
| quantity | Int |  |
| orderNo | String? |  |
| status | String | OPEN, RELEASED, PICKED, VERIFIED, DONE, REJECTED, DISASSEMBLED or CANCELLED. |
| assigneeId | Int? |  |
| station | String? |  |
| lotNo | String? |  |
| weightKg | Float? |  |
| scanned | String |  |
| createdAt | DateTime |  |
| plannedAt | DateTime |  |
| startedAt | DateTime? |  |
| completedAt | DateTime? |  |

### ProofOfDelivery

Recipient and accepted and rejected quantities of a delivered order.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| orderNo | String | unique |
| shipmentNo | String |  |
| confirmedAt | DateTime |  |
| deliveredQty | Int |  |
| acceptedQty | Int |  |
| rejectedQty | Int |  |
| recipientRef | String |  |
| signature | String |  |
| remarks | String? |  |
| userId | Int |  |

### ReturnLine

One product on a return: requested, approved and received quantities.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| returnId | Int |  |
| orderLineId | Int? |  |
| skuId | Int |  |
| lotId | Int? |  |
| unitCode | String? |  |
| rejected | Boolean | True when refused at the door; false when returned after acceptance. |
| requestedQty | Int |  |
| approvedQty | Int |  |
| receivedQty | Int |  |

### RtvItem

A handling unit of goods waiting to go back to a supplier.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| holdId | Int? | unique |
| supplierId | Int |  |
| skuId | Int |  |
| lotId | Int |  |
| quantity | Int |  |
| lpnCode | String |  |
| status | String | AWAITING_TRANSFER, IN_RTV, CONSOLIDATED, STAGED, SHIPPED. |
| reason | String |  |
| defectSource | String |  |
| sourceRef | String? |  |
| claimId | Int? |  |
| collectionId | Int? |  |
| unitCostVnd | Int |  |
| createdAt | DateTime |  |
| transferredAt | DateTime? |  |
| shippedAt | DateTime? |  |

### SupplierClaim

Claim against a supplier.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| supplierId | Int |  |
| supplierRef | String? |  |
| status | String |  |
| createdAt | DateTime |  |
| submittedAt | DateTime? |  |
| respondedAt | DateTime? |  |
| response | String? |  |
| collectedAt | DateTime? |  |
| closedAt | DateTime? |  |

### SupplierClaimLine

Claimed and approved quantity of one vendor-return item.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| claimId | Int |  |
| rtvItemId | Int | unique |
| skuId | Int |  |
| lotId | Int |  |
| quantity | Int |  |
| approvedQty | Int |  |
| unitCostVnd | Int |  |

### ClaimSettlement

Credit note or replacement recorded against a claim.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| claimId | Int |  |
| type | String |  |
| reference | String |  |
| quantity | Int |  |
| amountVnd | Int |  |
| asnNo | String? |  |
| at | DateTime |  |
| userId | Int |  |

### RtvCollection

A supplier pickup: confirmation, staging, loading and dispatch.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| supplierId | Int |  |
| trigger | String | DUE, FULL_PALLET, CAPACITY or SUPERVISOR. |
| status | String | REQUESTED, CONFIRMED, STAGED, LOADING, DOCUMENTED, DISPATCHED, CANCELLED. |
| plannedAt | DateTime |  |
| confirmedAt | DateTime? |  |
| stagedAt | DateTime? |  |
| loadedAt | DateTime? |  |
| dispatchedAt | DateTime? |  |
| vehiclePlate | String? |  |
| sealNo | String? |  |
| documentRef | String? |  |
| scanned | String |  |
| createdAt | DateTime |  |

### InventoryAdjustment

A requested stock change and its approval.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| type | String |  |
| reference | String |  |
| countLineId | Int? |  |
| skuId | Int |  |
| lotId | Int |  |
| locationCode | String |  |
| lpnCode | String? |  |
| toLocationCode | String? |  |
| stockStatus | String |  |
| previousQty | Int |  |
| newQty | Int |  |
| reason | String |  |
| evidence | String? |  |
| status | String |  |
| requestedById | Int |  |
| counterId | Int? |  |
| requestedAt | DateTime |  |
| approvedById | Int? |  |
| approvedAt | DateTime? |  |
| postedAt | DateTime? |  |
| reversedAt | DateTime? |  |
| rejectedReason | String? |  |
| snapshotTxId | Int |  |
| transactionIds | String? |  |

### EquipmentDowntime

Period a unit of equipment was unavailable.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| equipmentId | Int |  |
| category | String | FAILURE, PLANNED or CHARGING. |
| startedAt | DateTime |  |
| endedAt | DateTime? |  |
| reason | String |  |
| workOrderId | Int? |  |

### MaintenanceOrder

Work order for equipment.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| equipmentId | Int |  |
| category | String | PREVENTIVE, CORRECTIVE or INSPECTION. |
| condition | String |  |
| priority | String |  |
| technician | String? |  |
| plannedStart | DateTime |  |
| actualStart | DateTime? |  |
| completedAt | DateTime? |  |
| estCostVnd | Int? |  |
| resolution | String? |  |
| approvedById | Int? |  |
| approvedAt | DateTime? |  |
| status | String | PLANNED, IN_PROGRESS, AWAITING_APPROVAL, CLOSED or CANCELLED. |
| createdById | Int |  |
| createdAt | DateTime |  |

### WcsCommand

Command to a simulated device and its outcome.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| deviceCode | String |  |
| command | String |  |
| taskRef | String? |  |
| correlationId | String | unique |
| status | String |  |
| createdAt | DateTime |  |
| acknowledgedAt | DateTime? |  |
| completedAt | DateTime? |  |
| responseMs | Int? |  |
| retries | Int |  |
| error | String? |  |
| resolution | String? |  |
| simulated | Boolean |  |

### SkuSubstitute

A configured product compatibility.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| skuId | Int |  |
| substituteId | Int |  |
| numerator | Int | substitute units = original units × numerator ÷ denominator |
| denominator | Int |  |
| customerApproval | Boolean |  |
| note | String |  |
| active | Boolean |  |

### OrderSubstitution

A substitution made on an order line.

| Field | Type | Meaning |
|---|---|---|
| id | Int | primary key |
| orderNo | String |  |
| originalLineId | Int |  |
| substituteLineId | Int |  |
| originalSkuId | Int |  |
| substituteSkuId | Int |  |
| originalQty | Int |  |
| substituteQty | Int |  |
| reason | String |  |
| customerApprovalRef | String? |  |
| authorisedById | Int |  |
| at | DateTime |  |

## Phase 6

The digital twin added no tables or columns. It reads the records above; positions come from `src/domain/spatial.ts`, not from the database.

## Phase 7

Migration `20261214000000_analytics` adds four tables and an index on `Task.completedAt`. No existing column changed. Analytics figures are calculated, not stored.

| Table | Columns | Holds |
|---|---|---|
| ScheduleAssignment | day, userCode, stage, startMin, endMin, equipmentCode | a day's plan once it differs from the standard plan; minutes after midnight |
| CostParameter | key, value, status, updatedById | one entered rate and whether it is verified, assumed or synthetic |
| SavedScenario | name, inputs (JSON), createdById | what-if inputs |
| RecommendationState | key, status, reason, assigneeCode, updatedById | what was decided about a recommendation |


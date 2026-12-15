import { describe, expect, it } from "vitest";
import { RACK_ROWS } from "@/config/layout";
import { formatDateTime } from "@/domain/format";
import { validateShape } from "@/domain/movements";
import { checkPutaway, maxLevelFor } from "@/domain/putaway";
import { can, ROLE_PERMISSIONS, ROLES } from "@/domain/rbac";

const profile = (skuCode: string, family: "WIRE" | "WIRING_DEVICE" | "PROTECTION", weightKg: number) => ({ skuCode, family, weightKg });

describe("put-away rules", () => {
  it("limits level by weight and product", () => {
    expect(maxLevelFor(profile("WR-CV40-RD", "WIRE", 933))).toBe(2);
    expect(maxLevelFor(profile("WR-CV15-RD", "WIRE", 736))).toBe(4);
    expect(maxLevelFor(profile("CB-MCB-1P16", "PROTECTION", 539))).toBe(5);
    expect(maxLevelFor(profile("CB-ENC-12", "PROTECTION", 122))).toBe(4);
    expect(maxLevelFor(profile("WD-SW1-WH", "WIRING_DEVICE", 268))).toBe(4);
  });

  it("keeps wire inside the cage and everything else outside it", () => {
    const open = { code: "R08-S01-L01-P01", level: 1, caged: false };
    expect(() => checkPutaway(profile("WR-CV15-RD", "WIRE", 736), open)).toThrow(/cage/);
    expect(() => checkPutaway(profile("WD-SW1-WH", "WIRING_DEVICE", 268), { ...open, caged: true })).toThrow(/cage/);
  });

  it("refuses more than 1,000 kg per position", () => {
    expect(() => checkPutaway(profile("CB-MCB-1P16", "PROTECTION", 1001), { code: "x", level: 1, caged: false })).toThrow(/1000 kg/);
  });
});

describe("movement shape", () => {
  const move = { type: "TRANSFER" as const, quantity: 1, fromCode: "A", toCode: "B", fromStatus: "AVAILABLE", toStatus: "AVAILABLE" };

  it("rejects fractions, zero and identical endpoints", () => {
    expect(() => validateShape({ ...move, quantity: 0 })).toThrow();
    expect(() => validateShape({ ...move, quantity: 1.5 })).toThrow();
    expect(() => validateShape({ ...move, toCode: "A" })).toThrow(/identical/);
  });

  it("requires a reason for adjustments and forbids picking held stock", () => {
    expect(() =>
      validateShape({ ...move, type: "ADJUSTMENT", fromCode: "V-ADJUSTMENT", fromStatus: null }),
    ).toThrow(/reason/);
    expect(() => validateShape({ ...move, type: "PICK", fromStatus: "HOLD" })).toThrow(/HOLD/);
  });
});

describe("access control", () => {
  it("defines every one of the thirteen roles", () => {
    expect(Object.keys(ROLES)).toHaveLength(13); // Phase 5 added inventory controller and maintenance
    expect(Object.keys(ROLE_PERMISSIONS)).toEqual(Object.keys(ROLES));
  });

  it("separates administration from stock movements", () => {
    expect(can("SYSTEM_ADMINISTRATOR", "inventory.adjust")).toBe(false);
    expect(can("PICKER", "inventory.reverse")).toBe(false);
    expect(can("SHIFT_SUPERVISOR", "inventory.reverse")).toBe(true);
  });
});

describe("layout and locale", () => {
  it("places 18 rack faces inside the 65 m warehouse", () => {
    expect(RACK_ROWS).toHaveLength(18);
    expect(RACK_ROWS.at(-1)!.x).toBeCloseTo(59.2, 1);
    expect(RACK_ROWS.filter((r) => r.allocation === "WIRE")).toHaveLength(6);
  });

  it("shows times in Vietnam time", () => {
    expect(formatDateTime(new Date("2026-12-12T17:30:00Z"))).toMatch(/13 Dec 2026.*00:30/);
  });
});

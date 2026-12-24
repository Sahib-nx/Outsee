import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createChecklistItemSchema,
  createChecklistSchema,
  createEquipmentSchema,
  createFoodItemSchema,
  createTaskSchema,
} from "@/features/planning/schemas";
import { CHECKLIST_TEMPLATES } from "@/features/planning/templates";

const OUTING_ID = "550e8400-e29b-41d4-a716-446655440010";
const LIST_ID = "550e8400-e29b-41d4-a716-446655440011";
const USER_ID = "550e8400-e29b-41d4-a716-446655440012";

const phase3Sql = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "supabase/migrations/20261224000001_phase3_planning_and_expenses.sql",
  ),
  "utf8",
);
const receiptsSql = fs.readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/20261224000002_storage_receipts.sql"),
  "utf8",
);

describe("Phase 3 planning schemas, templates & RLS migration audit", () => {
  it("provides suggested checklist templates for every activity type", () => {
    for (const type of [
      "trekking",
      "camping",
      "picnic",
      "road_trip",
      "cycling",
      "other",
    ] as const) {
      expect(CHECKLIST_TEMPLATES[type].items.length).toBeGreaterThanOrEqual(6);
    }
  });

  it("validates checklist, equipment, food, and task schemas strictly", () => {
    expect(
      createChecklistSchema.safeParse({
        outingId: OUTING_ID,
        title: "Ridge Pack",
        description: "",
        useTemplate: "trekking",
      }).success,
    ).toBe(true);

    expect(
      createChecklistItemSchema.safeParse({
        checklistId: LIST_ID,
        outingId: OUTING_ID,
        label: "Headlamp",
        category: "safety",
      }).success,
    ).toBe(true);

    expect(
      createEquipmentSchema.safeParse({
        outingId: OUTING_ID,
        name: "Tent",
        quantity: 2,
        unit: "pcs",
        scope: "shared",
        isEssential: true,
        assignedTo: USER_ID,
        notes: "",
      }).success,
    ).toBe(true);

    expect(
      createFoodItemSchema.safeParse({
        outingId: OUTING_ID,
        name: "Trail Mix",
        category: "snacks",
        quantityLabel: "3 packs",
        dietaryNotes: "Nut-free",
        assignedTo: "",
      }).success,
    ).toBe(true);

    expect(
      createTaskSchema.safeParse({
        outingId: OUTING_ID,
        title: "Book permits",
        description: "",
        priority: "high",
        dueDate: "2027-01-10",
        assigneeIds: [USER_ID],
      }).success,
    ).toBe(true);
  });

  it("enables RLS on every Phase 3 table and revokes anon RPC execution", () => {
    const tables = [
      "outing_checklists",
      "outing_checklist_items",
      "outing_equipment_items",
      "outing_food_items",
      "outing_tasks",
      "outing_task_assignees",
      "outing_expenses",
      "outing_expense_payers",
      "outing_expense_shares",
      "outing_settlements",
    ];
    for (const table of tables) {
      expect(phase3Sql).toContain(`alter table public.${table} enable row level security;`);
    }
    expect(phase3Sql).toContain("from public, anon;");
    expect(phase3Sql).toContain("v_payer_sum <> p_amount_minor");
    expect(phase3Sql).toContain("v_share_sum <> p_amount_minor");
    expect(phase3Sql).toContain("idempotency_key text not null unique");
    expect(phase3Sql).toContain(
      "constraint outing_settlements_distinct_users check (from_user_id <> to_user_id)",
    );
  });

  it("keeps expense receipts bucket private and scoped to outing members", () => {
    expect(receiptsSql).toContain("false");
    expect(receiptsSql).toContain("public.is_outing_member");
    expect(receiptsSql).toContain("5242880");
  });
});

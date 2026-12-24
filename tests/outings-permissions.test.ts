import { describe, expect, it } from "vitest";
import { canEditOuting, canTransitionOutingStatus } from "@/features/outings/permissions";
import {
  changeOutingStatusSchema,
  createOutingSchema,
  updateOutingSchema,
} from "@/features/outings/schemas";

const GROUP_ID = "550e8400-e29b-41d4-a716-446655440000";
const OUTING_ID = "550e8400-e29b-41d4-a716-446655440002";

describe("Outing schemas & permissions", () => {
  it("supports all initial activity types", () => {
    const types = ["trekking", "picnic", "camping", "road_trip", "cycling", "other"] as const;
    for (const activityType of types) {
      const res = createOutingSchema.safeParse({
        groupId: GROUP_ID,
        title: `Weekend ${activityType}`,
        description: "",
        activityType,
        proposedDate: "2027-01-15",
        endDate: "",
        destinationName: "Pine Valley",
      });
      expect(res.success).toBe(true);
    }
  });

  it("rejects end dates earlier than proposed start dates", () => {
    const res = createOutingSchema.safeParse({
      groupId: GROUP_ID,
      title: "Bad Date Trip",
      description: "",
      activityType: "camping",
      proposedDate: "2027-02-10",
      endDate: "2027-02-08",
      destinationName: "",
    });
    expect(res.success).toBe(false);
  });

  it("validates outing updates and status changes", () => {
    expect(
      updateOutingSchema.safeParse({
        outingId: OUTING_ID,
        title: "Updated Summit Trek",
        description: "Meet at 5 AM",
        activityType: "trekking",
        proposedDate: "2027-03-01",
        endDate: "2027-03-02",
        destinationName: "Summit Camp",
      }).success,
    ).toBe(true);

    expect(
      changeOutingStatusSchema.safeParse({ outingId: OUTING_ID, status: "cancelled" }).success,
    ).toBe(true);
    expect(
      changeOutingStatusSchema.safeParse({ outingId: OUTING_ID, status: "deleted" }).success,
    ).toBe(false);
  });

  it("allows editing only by creator or group owner/admin", () => {
    expect(canEditOuting("user-1", "user-1", "member")).toBe(true);
    expect(canEditOuting("user-2", "user-1", "member")).toBe(false);
    expect(canEditOuting("user-2", "user-1", "admin")).toBe(true);
    expect(canEditOuting("user-2", "user-1", "owner")).toBe(true);
    expect(canEditOuting("user-1", "user-1", null)).toBe(false);
  });

  it("controls valid outing status transitions", () => {
    expect(canTransitionOutingStatus("planned", "planned")).toBe(false);
    expect(canTransitionOutingStatus("planned", "confirmed")).toBe(true);
    expect(canTransitionOutingStatus("archived", "completed")).toBe(false);
    expect(canTransitionOutingStatus("archived", "planned")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { signInSchema, signUpSchema } from "@/features/auth/schemas";
import { updateProfileSchema } from "@/features/profile/schemas";
import { toSafeErrorMessage } from "@/lib/errors";
import { isValidUuid, sanitizeNextPath } from "@/lib/utils";

describe("Authentication & profile validation", () => {
  it("accepts valid sign-in credentials", () => {
    const res = signInSchema.safeParse({
      email: "  hiker@outsee.app  ",
      password: "secure-password-123",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.email).toBe("hiker@outsee.app");
    }
  });

  it("rejects invalid email or empty password on sign-in", () => {
    expect(signInSchema.safeParse({ email: "not-an-email", password: "abc" }).success).toBe(false);
    expect(signInSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
  });

  it("enforces strong display name and 8+ character password on sign-up", () => {
    expect(
      signUpSchema.safeParse({ displayName: "A", email: "a@b.com", password: "password123" })
        .success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({ displayName: "Alex", email: "a@b.com", password: "short" }).success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({
        displayName: "Alex Rivera",
        email: "alex@outsee.app",
        password: "strong-password-9",
      }).success,
    ).toBe(true);
  });

  it("validates profile URLs and rejects javascript: URLs", () => {
    expect(
      updateProfileSchema.safeParse({
        displayName: "Maya",
        bio: "Trail runner",
        avatarUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);

    const empty = updateProfileSchema.safeParse({
      displayName: "Maya",
      bio: "",
      avatarUrl: "",
    });
    expect(empty.success).toBe(true);
    if (empty.success) {
      expect(empty.data.bio).toBeNull();
      expect(empty.data.avatarUrl).toBeNull();
    }
  });

  it("sanitizes redirect paths to prevent open redirects", () => {
    expect(sanitizeNextPath("/groups/123")).toBe("/groups/123");
    expect(sanitizeNextPath("https://evil.example")).toBe("/dashboard");
    expect(sanitizeNextPath("//evil.example")).toBe("/dashboard");
    expect(sanitizeNextPath("/\\evil")).toBe("/dashboard");
    expect(sanitizeNextPath(null)).toBe("/dashboard");
  });

  it("never leaks internal SQL or stack messages through toSafeErrorMessage", () => {
    const internal = {
      code: "XX000",
      message: "FATAL: password authentication failed for postgres",
    };
    expect(toSafeErrorMessage(internal, "Fallback error")).toBe("Fallback error");
    expect(toSafeErrorMessage({ code: "42501" })).toBe(
      "You do not have permission to perform this action.",
    );
    expect(
      toSafeErrorMessage({
        message: "ERROR: Transfer ownership to another member before leaving this group",
      }),
    ).toBe("Transfer ownership to another member before leaving this group");
  });

  it("validates UUID strings accurately", () => {
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
  });
});

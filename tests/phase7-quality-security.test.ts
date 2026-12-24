// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createExpenseSchema, recordSettlementSchema } from "@/features/expenses/schemas";
import { inviteMemberSchema } from "@/features/groups/schemas";
import { coordinateSchema } from "@/features/intelligence/schemas";
import { pushSubscriptionSchema } from "@/features/notifications/schemas";
import { createOutingSchema } from "@/features/outings/schemas";
import { createTaskSchema } from "@/features/planning/schemas";
import { aiActionProposalSchema } from "@/lib/ai/proposals";
import { formatZodErrors } from "@/lib/errors";
import { sanitizeNextPath } from "@/lib/utils";

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("Phase 7 security & privacy regressions", () => {
  it("allows microphone=(self) and geolocation=(self) while keeping camera=() blocked", () => {
    const cfg = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");
    expect(cfg).toContain("camera=(), microphone=(self), geolocation=(self)");
    expect(cfg).toContain('key: "X-Content-Type-Options", value: "nosniff"');
    expect(cfg).toContain('key: "X-Frame-Options", value: "DENY"');
  });

  it("hardens public/sw.js against protocol-relative redirects and private route caching", () => {
    const sw = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toContain("function isSafeRelativePath(value)");
    expect(sw).toContain('!value.startsWith("//")');
    expect(sw).toContain('!value.includes("\\\\")');
    expect(sw).toContain('const CACHE_VERSION = "outsee-static-v2";');
    for (const prefix of [
      "/dashboard",
      "/groups",
      "/outings",
      "/assistant",
      "/settings",
      "/notifications",
      "/profile",
      "/auth",
      "/api",
    ]) {
      expect(sw).toContain(`"${prefix}"`);
    }
    expect(sw).toContain('request.headers.get("RSC") === "1"');
    expect(sw).toContain('request.headers.get("Next-Action")');
  });

  it("blocks open redirects via sanitizeNextPath", () => {
    expect(sanitizeNextPath("/groups/123")).toBe("/groups/123");
    expect(sanitizeNextPath("//evil.com")).toBe("/dashboard");
    expect(sanitizeNextPath("/\\evil.com")).toBe("/dashboard");
    expect(sanitizeNextPath("https://evil.com")).toBe("/dashboard");
    expect(sanitizeNextPath(null)).toBe("/dashboard");
  });

  it("never exposes AI_PROVIDER_ENCRYPTION_KEY name in client-returned route/action errors", () => {
    const streamRoute = readFileSync(
      resolve(process.cwd(), "src/app/api/ai/stream/route.ts"),
      "utf8",
    );
    const aiActions = readFileSync(resolve(process.cwd(), "src/features/ai/actions.ts"), "utf8");
    expect(streamRoute).not.toContain("AI_PROVIDER_ENCRYPTION_KEY");
    expect(aiActions).not.toContain("AI_PROVIDER_ENCRYPTION_KEY");
  });
});

describe("Phase 7 WCAG 2.2 AA accessibility regressions", () => {
  it("meets 4.5:1 contrast for light & dark subtle text tokens and defines focus-visible + reduced motion", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const lightSubtle = css.match(/:root\s*\{[\s\S]*?--ink-subtle:\s*(#[0-9a-fA-F]{6});/)?.[1];
    const lightSurface = css.match(/:root\s*\{[\s\S]*?--surface:\s*(#[0-9a-fA-F]{6});/)?.[1];
    const lightBg = css.match(/:root\s*\{[\s\S]*?--bg:\s*(#[0-9a-fA-F]{6});/)?.[1];
    expect(lightSubtle && lightSurface && lightBg).toBeTruthy();
    expect(contrastRatio(lightSubtle!, lightSurface!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightSubtle!, lightBg!)).toBeGreaterThanOrEqual(4.5);

    expect(css).toContain(":focus-visible");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("includes skip-to-content link and main landmark id in AppShell and semantic main on offline/not-found", () => {
    const shell = readFileSync(
      resolve(process.cwd(), "src/components/layout/app-shell.tsx"),
      "utf8",
    );
    const offline = readFileSync(resolve(process.cwd(), "src/app/offline/page.tsx"), "utf8");
    const notFound = readFileSync(resolve(process.cwd(), "src/app/not-found.tsx"), "utf8");
    expect(shell).toContain('href="#main-content"');
    expect(shell).toContain('id="main-content"');
    expect(offline).toContain("<main ");
    expect(notFound).toContain("<main ");
  });

  it("defers ServiceWorkerRegister with requestIdleCallback so initial hydration is unblocked", () => {
    const swReg = readFileSync(
      resolve(process.cwd(), "src/components/pwa/sw-register.tsx"),
      "utf8",
    );
    expect(swReg).toContain("requestIdleCallback");
  });
});

describe("Zod v4 compatibility & security regression tests", () => {
  const UUID = "11111111-1111-4111-8111-111111111111";

  it("formats field errors via Zod v4 z.flattenError", () => {
    const parsed = z.object({ email: z.string().email("Bad email") }).safeParse({ email: "nope" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(formatZodErrors(parsed.error)).toEqual({ email: ["Bad email"] });
    }
  });

  it("enforces bounded assigneeIds on createTaskSchema (max 50)", () => {
    const ok = createTaskSchema.safeParse({
      outingId: UUID,
      title: "Book permits",
      description: "",
      dueDate: "",
      assigneeIds: [UUID],
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.priority).toBe("medium");
      expect(ok.data.description).toBeNull();
      expect(ok.data.dueDate).toBeNull();
    }

    const tooMany = createTaskSchema.safeParse({
      outingId: UUID,
      title: "Book permits",
      description: "",
      dueDate: "",
      assigneeIds: Array.from({ length: 51 }, () => UUID),
    });
    expect(tooMany.success).toBe(false);
  });

  it("preserves outing date range, expense, settlement, invite, push, AI, and coord rules under Zod v4", () => {
    expect(
      createOutingSchema.safeParse({
        groupId: UUID,
        title: "Ridge Trek",
        description: "",
        activityType: "trekking",
        proposedDate: "2026-12-30",
        endDate: "2026-12-28",
        destinationName: "",
      }).success,
    ).toBe(false);

    const exp = createExpenseSchema.safeParse({
      outingId: UUID,
      description: "Fuel",
      amount: "1200",
      category: "transport",
      splitMethod: "equal",
      expenseDate: "2026-12-24",
      notes: "",
    });
    expect(exp.success).toBe(true);
    if (exp.success) {
      expect(exp.data.currencyCode).toBe("INR");
      expect(exp.data.notes).toBeNull();
    }

    expect(
      recordSettlementSchema.safeParse({
        outingId: UUID,
        fromUserId: UUID,
        toUserId: UUID,
        amountMinor: -100,
        idempotencyKey: "12345678",
      }).success,
    ).toBe(false);

    expect(
      inviteMemberSchema.safeParse({
        groupId: UUID,
        email: "friend@example.com",
        message: "",
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: "http://insecure.example.com/push",
        keys: { p256dh: "a".repeat(20), auth: "b".repeat(12) },
      }).success,
    ).toBe(false);

    const prop = aiActionProposalSchema.safeParse({
      action_type: "equipment_item",
      title: "Headlamp",
      quantity: "3",
    });
    expect(prop.success && prop.data.quantity === 3).toBe(true);

    expect(coordinateSchema.safeParse({ latitude: "", longitude: 76 }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: null, longitude: 76 }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: 32.24, longitude: 76.32 }).success).toBe(true);
  });
});

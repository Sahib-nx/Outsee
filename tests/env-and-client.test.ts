import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getPublicEnv, isSupabaseConfigured } from "@/lib/env";

const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalPublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

afterEach(() => {
  if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;

  if (originalPublishableKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalPublishableKey;
});

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("Environment configuration & secret isolation", () => {
  it("reports unconfigured when publishable key or URL is missing", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    expect(isSupabaseConfigured()).toBe(false);
    expect(() => getPublicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("accepts valid URL and publishable key without referencing secret key", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key_placeholder_12345";
    expect(isSupabaseConfigured()).toBe(true);

    const env = getPublicEnv();
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe("https://example.supabase.co");
    expect(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).toBe(
      "sb_publishable_test_key_placeholder_12345",
    );
    expect("SUPABASE_SECRET_KEY" in env).toBe(false);
  });

  it("contains zero legacy ANON_KEY or SERVICE_ROLE_KEY references and isolates SUPABASE_SECRET_KEY strictly to server-only admin.ts", () => {
    const srcFiles = walkFiles(path.resolve(process.cwd(), "src"));
    const adminPath = path.resolve(process.cwd(), "src", "lib", "supabase", "admin.ts");
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, file).not.toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
      expect(content, file).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(content, file).not.toContain("sb_secret_");
      expect(content, file).not.toContain("sb_publishable_");
      if (path.resolve(file) !== adminPath) {
        expect(content, file).not.toContain("SUPABASE_SECRET_KEY");
      }
      if (/^["']use client["']/m.test(content)) {
        expect(content, file).not.toContain("supabase/admin");
        expect(content, file).not.toContain("notifications/web-push");
        expect(content, file).not.toContain("notifications/server-dispatch");
        expect(content, file).not.toContain("lib/ai/crypto");
        expect(content, file).not.toContain("lib/ai/providers");
        expect(content, file).not.toContain("VAPID_PRIVATE_KEY");
        expect(content, file).not.toContain("AI_PROVIDER_ENCRYPTION_KEY");
      }
    }
  });
});

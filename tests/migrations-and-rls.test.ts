import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = path.resolve(process.cwd(), "supabase", "migrations");
const schemaSql = fs.readFileSync(
  path.join(migrationsDir, "20261223000001_initial_schema.sql"),
  "utf8",
);
const rlsSql = fs.readFileSync(
  path.join(migrationsDir, "20261223000002_rls_and_functions.sql"),
  "utf8",
);
const storageSql = fs.readFileSync(
  path.join(migrationsDir, "20261223000003_storage_avatars.sql"),
  "utf8",
);

describe("Database migrations & RLS structural verification", () => {
  it("enables RLS on every Phase 1 table", () => {
    const requiredTables = [
      "profiles",
      "groups",
      "group_members",
      "group_invitations",
      "outings",
      "outing_members",
    ];
    for (const table of requiredTables) {
      expect(rlsSql).toContain(`alter table public.${table} enable row level security;`);
    }
  });

  it("keeps auth emails out of public.profiles and omits single-payer outing assumptions", () => {
    const profilesBlock = schemaSql.match(/create table public\.profiles\s*\(([\s\S]*?)\);/i)?.[1];
    expect(profilesBlock).toBeDefined();
    expect(profilesBlock).not.toMatch(/\bemail\b/i);

    const outingsBlock = schemaSql.match(/create table public\.outings\s*\(([\s\S]*?)\);/i)?.[1];
    expect(outingsBlock).toBeDefined();
    expect(outingsBlock).not.toMatch(/\bpayer_id\b/i);
    expect(outingsBlock).not.toMatch(/\btotal_cost\b/i);
  });

  it("stores only hashed invitation tokens and restricts invitation roles", () => {
    expect(schemaSql).toContain(
      "token_hash text not null unique check (char_length(token_hash) = 64)",
    );
    expect(schemaSql).toContain("check (role in ('admin', 'member'))");
    expect(rlsSql).toContain("extensions.digest(v_raw_token, 'sha256')");
  });

  it("uses initPlan-cached (select auth.uid()) inside RLS policies and safe search_path on RPCs", () => {
    expect(schemaSql).toContain("set search_path = public");
    expect(rlsSql).toContain("(select auth.uid())");
    expect(rlsSql).toContain("set search_path = public");
    expect(rlsSql).toContain("v_caller_role is distinct from 'owner'");
    expect(rlsSql).toContain("from public, anon;");
    expect(rlsSql).not.toMatch(/function public\.is_group_member\([^)]*p_user_id/i);
    expect(rlsSql).toContain("revoke all on function public.create_group_with_owner");
    expect(rlsSql).toContain("revoke all on function public.invite_user_by_email");
  });

  it("protects against direct client membership privilege escalation", () => {
    expect(rlsSql).not.toMatch(/on public\.group_members for insert/i);
    expect(rlsSql).not.toMatch(/on public\.group_members for update/i);
    expect(rlsSql).not.toMatch(/on public\.group_members for delete/i);
  });

  it("configures avatars storage bucket with size/mime restrictions and owner folder isolation", () => {
    expect(storageSql).toContain("2097152");
    expect(storageSql).toContain("image/webp");
    expect(storageSql).toContain("(storage.foldername(name))[1] = (select auth.uid())::text");
  });
});

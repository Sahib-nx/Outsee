/**
 * Safe Supabase connectivity and schema probe.
 * Reads .env.local in memory without printing or logging any credential values.
 */
import fs from "node:fs";
import path from "node:path";

function loadEnvLocal() {
  const filePath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) {
      result[key] = val;
    }
  }
  return result;
}

const fileEnv = loadEnvLocal();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  fileEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  "";
const secretKey = process.env.SUPABASE_SECRET_KEY ?? fileEnv.SUPABASE_SECRET_KEY ?? "";

console.log("=== Configuration Check ===");
console.log("URL valid:", /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url));
console.log(
  "Publishable key present:",
  publishableKey.length >= 20,
  "(prefix sb_publishable_:",
  publishableKey.startsWith("sb_publishable_") + ")",
);
console.log(
  "Secret key present:",
  secretKey.length >= 20,
  "(prefix sb_secret_:",
  secretKey.startsWith("sb_secret_") + ")",
);

if (!url || !publishableKey) {
  console.error("Missing required public Supabase env variables.");
  process.exit(1);
}

async function timedFetch(label, endpoint, headers = {}) {
  const start = performance.now();
  const res = await fetch(`${url}${endpoint}`, {
    headers,
    signal: AbortSignal.timeout(10000),
  });
  const ms = Math.round(performance.now() - start);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON
  }
  console.log(`${label} -> HTTP ${res.status} (${ms} ms)`);
  return { status: res.status, ms, json, text };
}

async function main() {
  console.log("\n=== Endpoint Connectivity ===");
  const authHealth = await timedFetch("GET /auth/v1/health", "/auth/v1/health", {
    apikey: publishableKey,
  });
  if (authHealth.json) {
    console.log("  Auth health:", JSON.stringify(authHealth.json));
  }

  const authSettings = await timedFetch("GET /auth/v1/settings", "/auth/v1/settings", {
    apikey: publishableKey,
  });
  if (authSettings.json) {
    console.log(
      "  Auth settings summary:",
      JSON.stringify({
        disable_signup: authSettings.json.disable_signup,
        mailer_autoconfirm: authSettings.json.mailer_autoconfirm,
        external_email: authSettings.json.external?.email,
      }),
    );
  }

  console.log("\n=== Schema / Migration Presence Check (Publishable Key) ===");
  const tables = [
    "profiles",
    "groups",
    "group_members",
    "group_invitations",
    "outings",
    "outing_members",
  ];
  let missingCount = 0;
  for (const table of tables) {
    const r = await timedFetch(
      `GET /rest/v1/${table}?select=id&limit=1`,
      `/rest/v1/${table}?select=id&limit=1`,
      {
        apikey: publishableKey,
      },
    );
    if (r.status === 404 || r.json?.code === "PGRST205") {
      missingCount += 1;
      console.log(`  Table '${table}': MISSING (code=${r.json?.code ?? r.status})`);
    } else if (r.status === 200) {
      console.log(
        `  Table '${table}': EXISTS (rows returned to anon=${Array.isArray(r.json) ? r.json.length : "?"})`,
      );
    } else {
      console.log(`  Table '${table}': status=${r.status}, code=${r.json?.code ?? "none"}`);
    }
  }

  if (secretKey) {
    console.log("\n=== Storage Bucket Check (Secret Key, server-only) ===");
    const buckets = await timedFetch("GET /storage/v1/bucket", "/storage/v1/bucket", {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
    });
    if (Array.isArray(buckets.json)) {
      console.log(
        "  Buckets:",
        buckets.json.map((b) => ({
          id: b.id,
          public: b.public,
          file_size_limit: b.file_size_limit,
        })),
      );
    }
  }

  console.log("\n=== Summary ===");
  if (missingCount === tables.length) {
    console.log("Database migrations have NOT been applied yet (0/6 Phase 1 tables exist).");
  } else if (missingCount > 0) {
    console.log(`Partial schema detected (${tables.length - missingCount}/6 tables exist).`);
  } else {
    console.log("All 6 Phase 1 tables exist.");
  }
}

main().catch((err) => {
  console.error("Connectivity check error:", err.message);
  process.exit(1);
});

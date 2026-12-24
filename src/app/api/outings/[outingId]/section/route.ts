import { NextResponse } from "next/server";
import { getOutingDetail } from "@/features/outings/queries";
import {
  loadOutingSectionData,
  type OutingSectionRequest,
} from "@/features/outings/section-loader";
import { OUTING_TAB_IDS } from "@/features/outings/tabs";
import { getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";

export const dynamic = "force-dynamic";

const ALLOWED_SECTIONS = new Set<string>([...OUTING_TAB_IDS, "bundle"]);

export async function GET(request: Request, context: { params: Promise<{ outingId: string }> }) {
  const tStart = performance.now();
  const { outingId } = await context.params;

  if (!isValidUuid(outingId)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const rawTab = new URL(request.url).searchParams.get("tab") ?? "bundle";
  if (!ALLOWED_SECTIONS.has(rawTab)) {
    return NextResponse.json({ error: "Invalid section" }, { status: 400 });
  }

  const [user, outing] = await Promise.all([getCurrentUser(), getOutingDetail(outingId)]);
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }
  if (!outing) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }

  const tAuth = performance.now();
  const data = await loadOutingSectionData(outing, rawTab as OutingSectionRequest);
  const tDone = performance.now();

  return NextResponse.json(
    { tab: rawTab, data, loadedAt: Date.now() },
    {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "Server-Timing": `auth;dur=${Math.round(tAuth - tStart)}, section;dur=${Math.round(tDone - tAuth)}, total;dur=${Math.round(tDone - tStart)}`,
      },
    },
  );
}

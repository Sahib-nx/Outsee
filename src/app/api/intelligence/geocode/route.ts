import { searchLocations } from "@/features/intelligence/geocoding";
import { geocodeQuerySchema } from "@/features/intelligence/schemas";
import { getCurrentUser } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const parsed = geocodeQuerySchema.safeParse({ q: searchParams.get("q") ?? "" });
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid query." },
      { status: 400 },
    );
  }

  const { results, error } = await searchLocations(parsed.data.q);
  if (error) {
    return Response.json({ results: [], error }, { status: 502 });
  }
  return Response.json({ results }, { headers: { "Cache-Control": "private, max-age=300" } });
}

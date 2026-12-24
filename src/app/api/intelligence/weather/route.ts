import { coordinateSchema } from "@/features/intelligence/schemas";
import { fetchOutingWeather } from "@/features/intelligence/weather";
import { getCurrentUser } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const parsed = coordinateSchema.safeParse({
    latitude: searchParams.get("lat"),
    longitude: searchParams.get("lng"),
  });
  if (!parsed.success) {
    return Response.json(
      { error: "Valid lat and lng query parameters are required." },
      { status: 400 },
    );
  }

  const proposedDate = searchParams.get("date");
  const result = await fetchOutingWeather({
    latitude: parsed.data.latitude,
    longitude: parsed.data.longitude,
    proposedDate: proposedDate && /^\d{4}-\d{2}-\d{2}$/.test(proposedDate) ? proposedDate : null,
  });

  return Response.json(result, {
    status: result.status === "error" ? 502 : 200,
    headers: { "Cache-Control": "private, max-age=300" },
  });
}

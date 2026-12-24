import { fetchRoute } from "@/features/intelligence/routing";
import { routeQuerySchema } from "@/features/intelligence/schemas";
import { getCurrentUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = routeQuerySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid route request." },
      { status: 400 },
    );
  }

  const result = await fetchRoute(parsed.data);
  return Response.json(result, {
    status: result.status === "error" ? 502 : 200,
    headers: { "Cache-Control": "private, max-age=600" },
  });
}

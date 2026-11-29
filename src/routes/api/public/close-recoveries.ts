import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";

const SYNC_KEY = "lm-sync-2f9a7c3e8b14";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function serverClient() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(url, key, { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", ...CORS },
});

export const Route = createFileRoute("/api/public/close-recoveries")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => {
        const client = serverClient();
        if (!client) return json({ error: "Unavailable" }, 503);
        const url = new URL(request.url);
        if (url.searchParams.get("key") !== SYNC_KEY) return json({ error: "Unauthorized" }, 401);
        const since = url.searchParams.get("since");
        if (since && !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(since)) return json({ error: "Bad since" }, 400);

        let query = (client as any)
          .from("shift_close_review_items")
          .select("id,business_day,order_id,bill_id,resolution,resolved_at,expected_amount,recorded_amount")
          .eq("status", "reviewed")
          .in("resolution", ["empty_order", "staff_credit", "customer_paid"])
          .not("resolved_at", "is", null)
          .order("resolved_at", { ascending: true })
          .limit(500);
        if (since) query = query.gte("resolved_at", since);
        const { data, error } = await query;
        if (error) return json({ error: error.message }, 500);
        return json({ recoveries: data ?? [] });
      },
    },
  },
});

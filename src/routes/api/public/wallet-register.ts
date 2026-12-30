import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { normalizePhone } from "@/lib/phone";

// Member signup from the table LINE screen. The caller is identified only by a
// LINE ID token verified here, never by anything else the browser claims.
// A phone number alone does not unlock an existing membership: the name typed
// must also match the record, otherwise staff link it at the counter.
const LINE_CHANNEL_ID = "2011108366";
const STAFF = "กรุณาให้พนักงานช่วยเชื่อมสมาชิก / Please ask our staff to link your membership";

function client() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(url, key, { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } });
}

const Body = z.object({
  id_token: z.string().min(20).max(4000),
  full_name: z.string().trim().min(2).max(80),
  phone: z.string().min(9).max(30),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const cleanName = (v: unknown) =>
  String(v ?? "").trim().toLowerCase().replace(/^(คุณ|khun)\s*/, "").replace(/[\s.]/g, "");

export const Route = createFileRoute("/api/public/wallet-register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const supabase = client();
        if (!supabase) return new Response("Wallet is temporarily unavailable", { status: 503 });
        const parsed = Body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: "กรุณากรอกชื่อและเบอร์ให้ครบ / Please enter your name and phone" }, { status: 400 });
        const { id_token, full_name, birthday } = parsed.data;
        const phone = normalizePhone(parsed.data.phone);
        if (phone.length < 9 || phone.length > 10) return Response.json({ error: "เบอร์โทรไม่ถูกต้อง / Invalid phone number" }, { status: 400 });

        const verify = await fetch("https://api.line.me/oauth2/v2.1/verify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ id_token, client_id: LINE_CHANNEL_ID }),
        });
        const claims: any = await verify.json().catch(() => null);
        if (!verify.ok || !claims?.sub) return Response.json({ error: "LINE verification failed" }, { status: 401 });

        const sb = supabase as any;
        const cols = "id,full_name,nickname,first_name,last_name,phone,birthday,current_points,line_user_id,guest_token,imported_from,status";
        const { data: current } = await sb.from("members").select(cols).eq("line_user_id", claims.sub).maybeSingle();
        if (!current) return Response.json({ error: STAFF }, { status: 409 });
        if (current.phone) return Response.json({ ok: true });

        const matches: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data: page, error } = await sb.from("members").select(cols)
            .not("phone", "is", null).order("id", { ascending: true }).range(from, from + 999);
          if (error) return Response.json({ error: STAFF }, { status: 500 });
          matches.push(...(page ?? []).filter((m: any) => normalizePhone(m.phone) === phone));
          if ((page ?? []).length < 1000) break;
        }

        const now = new Date().toISOString();
        if (matches.length === 0) {
          // Drop the temporary guest labels so staff see a normal member.
          const patch: Record<string, string | null> = { full_name, phone, nickname: null, member_group_en: null, member_group_th: null, imported_from: "table_qr", updated_at: now };
          if (birthday) patch.birthday = birthday;
          const { error } = await sb.from("members").update(patch).eq("id", current.id);
          if (error) return Response.json({ error: STAFF }, { status: 500 });
          return Response.json({ ok: true });
        }

        const target = matches[0];
        const names = [target.full_name, target.nickname, target.first_name, `${target.first_name ?? ""}${target.last_name ?? ""}`].map(cleanName).filter((n) => n.length >= 2 && n !== "guest" && n !== "guestmember");
        if (
          matches.length !== 1 ||
          target.status !== "active" ||
          (target.line_user_id && target.line_user_id !== claims.sub) ||
          !names.includes(cleanName(full_name))
        ) {
          return Response.json({ error: STAFF }, { status: 409 });
        }

        // Only an empty wallet created by this login may be folded into the old record.
        const { count, error: ledgerError } = await sb.from("member_point_ledger")
          .select("id", { count: "exact", head: true }).eq("member_id", current.id);
        if (ledgerError || current.imported_from !== "guest_wallet" || Number(current.current_points ?? 0) !== 0 || Number(count ?? 0) !== 0) {
          return Response.json({ error: STAFF }, { status: 409 });
        }
        const { error: deleteError } = await sb.from("members").delete().eq("id", current.id);
        if (deleteError) return Response.json({ error: STAFF }, { status: 500 });
        const patch: Record<string, string | null> = { line_user_id: claims.sub, guest_token: current.guest_token, updated_at: now };
        if (birthday && !target.birthday) patch.birthday = birthday;
        const { error: linkError } = await sb.from("members").update(patch).eq("id", target.id);
        if (linkError) return Response.json({ error: STAFF }, { status: 500 });
        return Response.json({ ok: true, linked: true });
      },
    },
  },
});

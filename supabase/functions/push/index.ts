// Event Kitchen: Mitteilung an Stand-Geräte bzw. den Chef senden (aus der App heraus).
// Chef darf an alle senden, ein Stand/Event nur an den Chef und an die eigenen Geräte. Mitarbeiter-Zugänge senden nichts.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const isRole = (s: unknown) => typeof s === "string" && /^(chef|lev|man|lin|ev\d{4})$/.test(s);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: ud, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !ud?.user) return json({ error: "auth" }, 401);
    const me = ud.user.app_metadata?.stand as string;
    if (!isRole(me)) return json({ error: "forbidden" }, 403);

    const b = await req.json();
    let to: string[] = Array.isArray(b.to) ? b.to.filter((x: string) => isRole(x)) : [];
    if (me !== "chef") to = to.filter((x) => x === "chef" || x === me);
    if (!to.length) return json({ sent: 0 });

    const payload = JSON.stringify({
      title: String(b.title || "Event Kitchen").slice(0, 80),
      body: String(b.body || "").slice(0, 240),
      url: typeof b.url === "string" && b.url.startsWith("./") ? b.url : "./",
      tag: String(b.tag || "").slice(0, 40),
    });

    const { data: sec } = await admin.from("app_secret").select("k,v").in("k", ["vapid_public", "vapid_private"]);
    const S = Object.fromEntries((sec || []).map((x: { k: string; v: string }) => [x.k, x.v]));
    webpush.setVapidDetails("mailto:info@eventkitchen.net", S.vapid_public, S.vapid_private);

    const { data: subs } = await admin.from("push_subs").select("endpoint,st,sub").in("st", to);
    let sent = 0;
    for (const s of subs || []) {
      if (b.except && s.endpoint === b.except) continue;
      try {
        await webpush.sendNotification(s.sub, payload, { TTL: 6 * 3600 });
        sent++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
        } else console.error("push", e?.statusCode, e?.body || String(e));
      }
    }
    return json({ sent });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});

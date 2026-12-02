// Event Kitchen: Zugänge verwalten.
// setup  – einmalig das Chef-Passwort festlegen (nur mit Einrichtungscode, nur solange kein Chef existiert)
// status – welche Stände schon einen Code haben (nur Chef)
// setpin – 4-stelligen Code für einen Stand setzen (nur Chef)
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const DOMAIN = "stand.eventkitchen.net";
const STANDS = ["lev", "man", "lin"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function users() {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw error;
  return data.users;
}
async function secret(k: string) {
  const { data } = await admin.from("app_secret").select("v").eq("k", k).maybeSingle();
  return data?.v as string | undefined;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "bad" }, 400); }

  try {
    if (b.action === "setup") {
      const tok = await secret("setup_token");
      if (!tok || typeof b.token !== "string" || b.token.trim().toUpperCase() !== tok) return json({ error: "code" }, 403);
      if (typeof b.password !== "string" || b.password.length < 8) return json({ error: "kurz" }, 400);
      const email = "chef@" + DOMAIN;
      if ((await users()).some((u) => u.email === email)) return json({ error: "exists" }, 409);
      const { error } = await admin.auth.admin.createUser({
        email, password: b.password, email_confirm: true, app_metadata: { stand: "chef" },
      });
      if (error) return json({ error: error.message }, 500);
      await admin.from("app_secret").delete().eq("k", "setup_token");
      return json({ ok: true });
    }

    // Ab hier nur mit Chef-Login
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: ud, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !ud?.user) return json({ error: "auth" }, 401);
    if (ud.user.app_metadata?.stand !== "chef") return json({ error: "forbidden" }, 403);

    if (b.action === "status") {
      const all = await users();
      return json({ set: Object.fromEntries(STANDS.map((st) => [st, all.some((u) => u.email === `${st}@${DOMAIN}`)])) });
    }
    if (b.action === "setpin") {
      const st = b.stand;
      if (!STANDS.includes(st)) return json({ error: "stand" }, 400);
      if (typeof b.pin !== "string" || !/^\d{4}$/.test(b.pin)) return json({ error: "pin" }, 400);
      const email = `${st}@${DOMAIN}`, password = `ek-${st}-${b.pin}`;
      const u = (await users()).find((x) => x.email === email);
      const r = u
        ? await admin.auth.admin.updateUserById(u.id, { password, app_metadata: { stand: st } })
        : await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { stand: st } });
      if (r.error) return json({ error: r.error.message }, 500);
      return json({ ok: true });
    }
    return json({ error: "action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});

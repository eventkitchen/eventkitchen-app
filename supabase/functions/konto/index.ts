// Event Kitchen: Zugänge verwalten.
// list   – öffentliche Liste der aktuellen Märkte/Events für die Startseite (nur Name, Farbe)
// setup  – einmalig das Chef-Passwort festlegen (nur mit Einrichtungscode, nur solange kein Chef existiert)
// status – welche Stände/Events und Mitarbeiter schon einen Zugang haben (nur Chef)
// setpin – 4-stelligen Code für einen Markt oder ein Event setzen (nur Chef)
// empset – Mitarbeiter-Zugang anlegen oder neuen Code erzeugen (nur Chef); Mitarbeiter darf nur eigene Stunden schreiben
// empdel – Mitarbeiter-Zugang sperren (nur Chef)
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const DOMAIN = "stand.eventkitchen.net";
const BASE = [
  { id: "lev", n: "Leverkusen", slot: 1 },
  { id: "man", n: "Mannheim", slot: 2 },
  { id: "lin", n: "Lindau", slot: 3 },
];
const isStandId = (s: unknown) => typeof s === "string" && /^(lev|man|lin|ev\d{4})$/.test(s);
const isMaId = (s: unknown) => typeof s === "string" && /^ma\d{2}$/.test(s);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function users() {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
  if (error) throw error;
  return data.users;
}
async function secret(k: string) {
  const { data } = await admin.from("app_secret").select("v").eq("k", k).maybeSingle();
  return data?.v as string | undefined;
}
async function events(): Promise<any[]> {
  const { data } = await admin.from("kv").select("v").eq("k", "events").maybeSingle();
  const l = data?.v?.list;
  return Array.isArray(l) ? l : [];
}
const berlinToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
const addDays = (k: string, n: number) => {
  const [y, m, d] = k.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
};
function pin4() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(1000 + (a[0] % 9000));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "bad" }, 400); }

  try {
    if (b.action === "list") {
      const L = await events(), today = berlinToday();
      const active = (e: any) => !e?.from || (addDays(e.from, -14) <= today && today <= addDays(e.to || e.from, 2));
      const out: { id: string; n: string; slot: number }[] = [];
      for (const s of BASE) {
        const e = L.find((x) => x?.id === s.id);
        if (!e || active(e)) out.push(s);
      }
      for (const e of L) {
        if (!e || !/^ev\d{4}$/.test(e.id || "") || !active(e)) continue;
        out.push({ id: e.id, n: String(e.n || "Event").slice(0, 60), slot: [1, 2, 3].includes(+e.slot) ? +e.slot : 1 });
      }
      return json({ stands: out });
    }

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
      const all = await users(), set: Record<string, boolean> = {}, ma: Record<string, boolean> = {};
      for (const u of all) {
        const id = (u.email || "").split("@")[0];
        const banned = !!(u as any).banned_until && new Date((u as any).banned_until) > new Date();
        if (isStandId(id)) set[id] = true;
        if (isMaId(id) && !banned) ma[id] = true;
      }
      return json({ set, ma });
    }
    if (b.action === "setpin") {
      const st = b.stand;
      if (!isStandId(st)) return json({ error: "stand" }, 400);
      if (/^ev/.test(st) && !(await events()).some((e) => e?.id === st)) return json({ error: "stand" }, 400);
      if (typeof b.pin !== "string" || !/^\d{4}$/.test(b.pin)) return json({ error: "pin" }, 400);
      const email = `${st}@${DOMAIN}`, password = `ek-${st}-${b.pin}`;
      const u = (await users()).find((x) => x.email === email);
      const r = u
        ? await admin.auth.admin.updateUserById(u.id, { password, app_metadata: { stand: st } })
        : await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { stand: st } });
      if (r.error) return json({ error: r.error.message }, 500);
      return json({ ok: true });
    }
    if (b.action === "empset") {
      const id = b.id, name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
      if (!isMaId(id) || !name) return json({ error: "bad" }, 400);
      const pin = pin4(), email = `${id}@${DOMAIN}`, password = `ek-${id}-${pin}`;
      const u = (await users()).find((x) => x.email === email);
      const r = u
        ? await admin.auth.admin.updateUserById(u.id, { password, app_metadata: { stand: id, name }, ban_duration: "none" } as any)
        : await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { stand: id, name } });
      if (r.error) return json({ error: r.error.message }, 500);
      return json({ ok: true, pin });
    }
    if (b.action === "empdel") {
      const id = b.id;
      if (!isMaId(id)) return json({ error: "bad" }, 400);
      const u = (await users()).find((x) => x.email === `${id}@${DOMAIN}`);
      if (u) {
        const r = await admin.auth.admin.updateUserById(u.id, { ban_duration: "876000h", password: `ek-${id}-x${pin4()}${pin4()}` } as any);
        if (r.error) return json({ error: r.error.message }, 500);
      }
      return json({ ok: true });
    }
    return json({ error: "action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});

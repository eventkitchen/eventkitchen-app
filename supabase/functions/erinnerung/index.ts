// Event Kitchen: 23-Uhr-Erinnerung, falls ein Stand den Abendabschluss noch nicht eingetragen hat.
// Wird per pg_cron aufgerufen (Header x-cron). Schlüssel liegen in public.app_secret.
import webpush from "npm:web-push@3.6.7";

const BASE = Deno.env.get("SUPABASE_URL")!;
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: SRK, Authorization: `Bearer ${SRK}`, "Content-Type": "application/json" };
const NAMES: Record<string, string> = { lev: "Leverkusen", man: "Mannheim", lin: "Lindau" };

async function q(path: string, init: RequestInit = {}) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

Deno.serve(async (req) => {
  const sec: Record<string, string> = Object.fromEntries(
    ((await q("app_secret?select=k,v")) as { k: string; v: string }[]).map((x) => [x.k, x.v]),
  );
  if (!sec.cron_token || req.headers.get("x-cron") !== sec.cron_token) {
    return new Response("forbidden", { status: 403 });
  }
  webpush.setVapidDetails("mailto:info@eventkitchen.net", sec.vapid_public, sec.vapid_private);

  // Heutiges Datum in Deutschland
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();

  const rows = (await q("kv?select=k,v&k=in.(cfg,days:lev,days:man,days:lin)")) as { k: string; v: any }[];
  const doc = (k: string) => rows.find((x) => x.k === k)?.v;
  const plan = (doc("cfg") || {}).plan || {};

  // Welche Stände haben heute geöffnet und noch keinen Abschluss?
  const missing: string[] = [];
  for (const st of Object.keys(NAMES)) {
    const p = plan[st];
    if (!p || today < p.from || today > p.to) continue;
    if ((p.closed || []).includes(weekday) || (p.off || []).includes(today)) continue;
    const days = doc("days:" + st) || {};
    if (!days[today]) missing.push(st);
  }

  const subs = (await q("push_subs?select=endpoint,st,sub")) as { endpoint: string; st: string; sub: any }[];
  let sent = 0;
  const gone: string[] = [];
  const send = async (s: { endpoint: string; sub: any }, payload: Record<string, string>) => {
    try {
      await webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 3 * 3600 });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      else console.error("push", e?.statusCode, e?.body || String(e));
    }
  };

  for (const s of subs) {
    if (missing.includes(s.st)) {
      await send(s, {
        title: "Abendabschluss fehlt",
        body: `${NAMES[s.st]}: Bitte Umsatz und Stunden von heute eintragen.`,
        url: "./?tab=abend",
        tag: "abend-" + today,
      });
    } else if (s.st === "chef" && missing.length) {
      await send(s, {
        title: "Abendabschluss offen",
        body: "Noch nichts eingetragen: " + missing.map((x) => NAMES[x]).join(", "),
        url: "./",
        tag: "chef-" + today,
      });
    }
  }
  for (const ep of gone) await q("push_subs?endpoint=eq." + encodeURIComponent(ep), { method: "DELETE" });

  return Response.json({ today, missing, sent, removed: gone.length });
});

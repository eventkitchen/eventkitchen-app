// Event Kitchen: geplante Erinnerungen per Push (Aufruf per pg_cron mit Header x-cron).
// mode "abend"   (23 Uhr):        Abendabschluss fehlt → Stand-Geräte, Liste an Chef
// mode "einkauf" (9 und 16 Uhr):  Freigabe nötig / Einkauf offen / Ware knapp → Chef; Einkauf offen / Zählen → Stand
// mode "woche"   (So 17 Uhr):     Wochenaufgaben offen → Stand-Geräte
// mode "test"    (von Hand):      Testmeldung nur an die Chef-Geräte
import webpush from "npm:web-push@3.6.7";

const BASE = Deno.env.get("SUPABASE_URL")!;
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: SRK, Authorization: `Bearer ${SRK}`, "Content-Type": "application/json" };
const MARKETS: Record<string, string> = { lev: "Leverkusen", man: "Mannheim", lin: "Lindau" };
const WOCHE = ["Kühlschränke putzen", "Teigmaschine putzen", "Regale ordnen"];

async function q(path: string, init: RequestInit = {}) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const berlin = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", ...o }).format(d);
const when = (ts: number) => {
  const d = new Date(ts);
  return berlin(d, { weekday: "short" }).replace(".", "") + " " + berlin(d, { hour: "2-digit", minute: "2-digit" });
};
function isoWeek(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yy = t.getUTCFullYear();
  return yy + "-W" + String(Math.ceil(((t.getTime() - Date.UTC(yy, 0, 1)) / 864e5 + 1) / 7)).padStart(2, "0");
}

Deno.serve(async (req) => {
  const sec: Record<string, string> = Object.fromEntries(
    ((await q("app_secret?select=k,v")) as { k: string; v: string }[]).map((x) => [x.k, x.v]),
  );
  if (!sec.cron_token || req.headers.get("x-cron") !== sec.cron_token) return new Response("forbidden", { status: 403 });
  webpush.setVapidDetails("mailto:info@eventkitchen.net", sec.vapid_public, sec.vapid_private);
  let mode = "abend";
  try { mode = (await req.json()).mode || "abend"; } catch { /* Standard */ }

  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  // Märkte und Events: Grundliste + Einträge aus dem Dokument "events" (Daten dort haben Vorrang vor cfg.plan)
  const head = (await q(`kv?select=k,v&k=in.(cfg,events)`)) as { k: string; v: any }[];
  const cfgDoc = head.find((x) => x.k === "cfg")?.v || {};
  const evList: any[] = Array.isArray(head.find((x) => x.k === "events")?.v?.list) ? head.find((x) => x.k === "events")!.v.list : [];
  const NAMES: Record<string, string> = { ...MARKETS };
  const plan: Record<string, any> = { ...(cfgDoc.plan || {}) };
  for (const e of evList) {
    if (!e || !/^(lev|man|lin|ev\d{4})$/.test(e.id || "")) continue;
    if (!MARKETS[e.id]) NAMES[e.id] = String(e.n || "Event");
    if (e.from) plan[e.id] = { from: e.from, to: e.to || e.from, closed: e.closed || [], off: e.off || [] };
  }
  const keys = Object.keys(NAMES).flatMap((s) => [`days:${s}`, `counts:${s}`, `lists:${s}`, `check:${s}`]);
  const rows = (await q(`kv?select=k,v&k=in.(${keys.join(",")})`)) as { k: string; v: any }[];
  const doc = (k: string) => rows.find((x) => x.k === k)?.v;
  const isOpenPeriod = (st: string) => { const p = plan[st]; return p && today >= p.from && today <= p.to; };
  const isOpenToday = (st: string) => {
    const p = plan[st];
    return isOpenPeriod(st) && !(p.closed || []).includes(weekday) && !(p.off || []).includes(today);
  };

  const toStand: Record<string, { title: string; body: string; url: string; tag: string }> = {};
  const chef: string[] = [];
  const now = Date.now();

  if (mode === "abend") {
    for (const st of Object.keys(NAMES)) {
      if (!isOpenToday(st)) continue;
      if (!(doc("days:" + st) || {})[today]) {
        toStand[st] = { title: "Abendabschluss fehlt", body: `${NAMES[st]}: Bitte Umsatz und Stunden von heute eintragen.`, url: "./?tab=abend", tag: "abend-" + today };
        chef.push(NAMES[st]);
      }
    }
  } else if (mode === "einkauf") {
    for (const st of Object.keys(NAMES)) {
      if (!isOpenPeriod(st)) continue;
      const c = doc("counts:" + st), l = doc("lists:" + st);
      // nur Bestandslisten, die am Markt in der App gemacht wurden (src "app"), nicht importierte Altbestände
      const fromMarket = !!c && (c.src === "app" || "note" in c);
      if (fromMarket && (!l || c.ts > l.ts) && now - c.ts > 36e5) chef.push(`${NAMES[st]}: Einkaufsliste freigeben (gezählt ${when(c.ts)})`);
      if (l && l.status === "freigegeben" && now - l.ts > 18 * 36e5) {
        chef.push(`${NAMES[st]}: Einkauf seit ${when(l.ts)} offen`);
        toStand[st] = { title: "Einkauf noch offen", body: "Die freigegebene Einkaufsliste ist noch nicht erledigt.", url: "./?tab=einkauf", tag: "einkauf-" + today };
      }
      if (c && c.reach && !(l && l.ts > c.ts && l.status === "erledigt")) {
        const rest = c.reach.d - (now - c.ts) / 864e5;
        if (rest < 1.5) chef.push(`${NAMES[st]}: ${c.reach.n} reicht nur noch ca. ${Math.max(0, Math.round(rest * 10) / 10).toString().replace(".", ",")} Tage`);
      }
      if (isOpenToday(st) && (!fromMarket || now - c.ts > 4 * 864e5) && !toStand[st]) {
        toStand[st] = { title: "Bitte Bestand zählen", body: "Der letzte Bestand ist älter als 4 Tage. Danach kommt die Einkaufsliste.", url: "./?tab=zaehlen", tag: "zaehlen-" + today };
      }
    }
  } else if (mode === "woche") {
    const wk = "w:" + isoWeek(today);
    for (const st of Object.keys(NAMES)) {
      if (!isOpenPeriod(st)) continue;
      const done = (doc("check:" + st) || {})[wk] || {};
      const open = WOCHE.filter((_, i) => !done["woche" + i]);
      if (open.length) toStand[st] = { title: "Wochenaufgaben offen", body: open.join(", "), url: "./", tag: "woche-" + wk };
    }
  }

  const subs = (await q("push_subs?select=endpoint,st,sub")) as { endpoint: string; st: string; sub: any }[];
  let sent = 0;
  const gone: string[] = [];
  const send = async (s: { endpoint: string; sub: any }, payload: Record<string, string>) => {
    try { await webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 3 * 3600 }); sent++; }
    catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      else console.error("push", e?.statusCode, e?.body || String(e));
    }
  };
  if (mode === "test") {
    const hm = berlin(new Date(), { hour: "2-digit", minute: "2-digit" });
    for (const s of subs) if (s.st === "chef") await send(s, { title: "Test für die Chefs", body: `Benachrichtigungen kommen an (${hm} Uhr). Oben in der Leiste sollte das Logo stehen.`, url: "./", tag: "test-" + Date.now() });
    for (const ep of gone) await q("push_subs?endpoint=eq." + encodeURIComponent(ep), { method: "DELETE" });
    return Response.json({ mode, sent, removed: gone.length });
  }
  for (const s of subs) {
    if (toStand[s.st]) await send(s, toStand[s.st]);
    else if (s.st === "chef" && chef.length) {
      await send(s, mode === "abend"
        ? { title: "Abendabschluss offen", body: "Noch nichts eingetragen: " + chef.join(", "), url: "./", tag: "chef-abend-" + today }
        : { title: "Einkauf steht an", body: chef.join(" · "), url: "./", tag: "chef-einkauf-" + today });
    }
  }
  for (const ep of gone) await q("push_subs?endpoint=eq." + encodeURIComponent(ep), { method: "DELETE" });
  return Response.json({ mode, today, stand: Object.keys(toStand), chef, sent, removed: gone.length });
});

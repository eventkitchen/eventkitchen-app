-- Event Kitchen App: Datenbank-Schema (Supabase / Postgres)
-- Enthält keine Daten und keine Geheimnisse. Benutzer, Startdaten und Schlüssel
-- werden separat angelegt (nicht im Repository).

-- Ein Dokument je Bereich und Stand, z. B. 'counts:lev', 'days:man', 'notes', 'cfg'.
create table if not exists public.kv (
  k          text primary key,
  st         text not null,            -- Stand/Event-Kennung | 'maNN' | 'all' | 'shared' | 'zert' | 'chef'
  v          jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists kv_updated_at_idx on public.kv (updated_at);

create or replace function public.kv_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists kv_touch on public.kv;
create trigger kv_touch before insert or update on public.kv
for each row execute function public.kv_touch();

-- Login-Kennung des Geräts: 'chef', Markt/Event ('lev','man','lin','ev1234') oder Mitarbeiter ('ma01')
create or replace function public.ek_stand() returns text
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'stand', '')
$$;

-- Rolle: chef | stand | ma (Mitarbeiter, nur eigene Stunden)
create or replace function public.ek_role() returns text
language sql stable set search_path = '' as $$
  select case
    when public.ek_stand() = 'chef' then 'chef'
    when public.ek_stand() ~ '^ma[0-9]{2}$' then 'ma'
    when public.ek_stand() ~ '^(lev|man|lin|ev[0-9]{4})$' then 'stand'
    else '' end
$$;

-- Darf das angemeldete Gerät dieses Dokument schreiben?
-- Chef: alles außer cfg. Stand: eigene Dokumente, Namensliste 'emp', Hygiene-Nachweise 'zert:*'.
-- Mitarbeiter: nur das eigene Stunden-Dokument 'zeit:<id>'. Events und Team schreibt nur der Chef.
create or replace function public.ek_can_write(p_k text, p_st text) returns boolean
language sql stable set search_path = '' as $$
  select case public.ek_role()
    when 'chef' then p_k <> 'cfg'
    when 'stand' then (p_st = public.ek_stand() and split_part(p_k, ':', 2) = p_st)
                   or (p_st = 'shared' and p_k = 'emp')
                   or (p_st = 'zert' and p_k like 'zert:%')
    when 'ma' then p_st = public.ek_stand() and p_k = 'zeit:' || p_st
    else false end
$$;

alter table public.kv enable row level security;
drop policy if exists kv_read on public.kv;
drop policy if exists kv_insert on public.kv;
drop policy if exists kv_update on public.kv;
create policy kv_read on public.kv for select to authenticated using (
  public.ek_role() = 'chef'
  or (public.ek_role() = 'stand' and st in (public.ek_stand(), 'all', 'shared', 'zert'))
  or (public.ek_role() = 'ma' and (st = public.ek_stand() or k = 'events'))
);
create policy kv_insert on public.kv for insert to authenticated
  with check (public.ek_can_write(k, st));
create policy kv_update on public.kv for update to authenticated
  using (public.ek_can_write(k, st)) with check (public.ek_can_write(k, st));
-- Löschen nur über das Supabase-Dashboard
revoke all on public.kv from anon;
grant select, insert, update on public.kv to authenticated;

-- Push-Abos für die 23-Uhr-Erinnerung
create table if not exists public.push_subs (
  endpoint   text primary key,
  st         text not null,
  sub        jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists ps_read on public.push_subs;
drop policy if exists ps_insert on public.push_subs;
drop policy if exists ps_update on public.push_subs;
drop policy if exists ps_delete on public.push_subs;
create policy ps_read   on public.push_subs for select to authenticated using (st = public.ek_stand() and public.ek_role() in ('chef','stand'));
create policy ps_insert on public.push_subs for insert to authenticated with check (st = public.ek_stand() and public.ek_role() in ('chef','stand'));
create policy ps_update on public.push_subs for update to authenticated using (st = public.ek_stand() and public.ek_role() in ('chef','stand')) with check (st = public.ek_stand() and public.ek_role() in ('chef','stand'));
create policy ps_delete on public.push_subs for delete to authenticated using (st = public.ek_stand() and public.ek_role() in ('chef','stand'));
revoke all on public.push_subs from anon;
grant select, insert, update, delete on public.push_subs to authenticated;

-- Geheimnisse für die Erinnerungs-Funktion (VAPID-Schlüssel, Cron-Token).
-- RLS ohne Policies: nur der Server (Service Role) kann lesen.
create table if not exists public.app_secret (
  k text primary key,
  v text not null
);
alter table public.app_secret enable row level security;
revoke all on public.app_secret from anon, authenticated;

-- 23-Uhr-Erinnerung (Winterzeit: 22:00 UTC = 23:00 in Deutschland).
-- Wird nach dem Deployment der Funktion 'erinnerung' mit der echten Projekt-URL eingerichtet:
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule('ek-erinnerung-23uhr', '0 22 * * *', $$
--   select net.http_post(
--     url     := 'https://<PROJEKT>.supabase.co/functions/v1/erinnerung',
--     headers := jsonb_build_object('Content-Type','application/json',
--                'x-cron', (select v from public.app_secret where k = 'cron_token')),
--     body    := '{}'::jsonb)
-- $$);

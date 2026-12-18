-- Planning familial : tables, droits d'accès et temps réel.
-- À exécuter une seule fois, dans Supabase > SQL Editor (bouton Run).
-- Sans danger pour tes autres applications : toutes les tables commencent par fam_.

-- ---------------------------------------------------------------- foyers
create table if not exists public.fam_households (
  id             uuid primary key default gen_random_uuid(),
  name           text not null default 'Notre famille',
  invite_code    text unique,
  invite_expires timestamptz,
  created_at     timestamptz not null default now()
);

create table if not exists public.fam_accounts (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  household uuid not null references public.fam_households(id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index if not exists fam_accounts_household_idx on public.fam_accounts(household);

-- ---------------------------------------------------------------- données
-- Une ligne par élément (tâche, jour coché, article de courses...).
-- owner = 0000... : partagé par tout le foyer. Sinon : privé à cette personne.
create table if not exists public.fam_docs (
  household  uuid not null references public.fam_households(id) on delete cascade,
  path       text not null,
  id         text not null,
  owner      uuid not null default '00000000-0000-0000-0000-000000000000',
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (household, path, id, owner)
);

create or replace function public.fam_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists fam_docs_touch on public.fam_docs;
create trigger fam_docs_touch before update on public.fam_docs
  for each row execute function public.fam_touch();

-- ---------------------------------------------------------------- notifications
create table if not exists public.fam_push_subs (
  endpoint   text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  household  uuid not null references public.fam_households(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  tz         text not null default 'Europe/Paris',
  updated_at timestamptz not null default now()
);
create index if not exists fam_push_subs_user_idx on public.fam_push_subs(user_id);

create table if not exists public.fam_push_log (
  user_id uuid not null,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- ---------------------------------------------------------------- fonctions
-- Foyer de la personne connectée (SECURITY DEFINER : évite la récursion des règles).
create or replace function public.fam_my_household() returns uuid
language sql stable security definer set search_path = public as $$
  select household from public.fam_accounts where user_id = auth.uid()
$$;

create or replace function public.fam_create_household(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if exists (select 1 from fam_accounts where user_id = auth.uid()) then
    raise exception 'Ton compte fait déjà partie d’un foyer.';
  end if;
  insert into fam_households(name) values (left(coalesce(nullif(trim(p_name), ''), 'Notre famille'), 60))
    returning id into hid;
  insert into fam_accounts(user_id, household) values (auth.uid(), hid);
  return hid;
end $$;

-- Génère un code d'invitation (48 h, usage unique) et le renvoie au format XXXX-XXXX-XXXX.
create or replace function public.fam_new_invite() returns text
language plpgsql security definer set search_path = public as $$
declare hid uuid; c text;
begin
  hid := fam_my_household();
  if hid is null then raise exception 'Aucun foyer.'; end if;
  c := upper(substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 12));
  update fam_households set invite_code = c, invite_expires = now() + interval '48 hours' where id = hid;
  return substr(c,1,4) || '-' || substr(c,5,4) || '-' || substr(c,9,4);
end $$;

create or replace function public.fam_join(p_code text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare hid uuid; c text;
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if exists (select 1 from fam_accounts where user_id = auth.uid()) then
    raise exception 'Ton compte fait déjà partie d’un foyer.';
  end if;
  c := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  select id into hid from fam_households where invite_code = c and invite_expires > now();
  if hid is null then
    perform pg_sleep(1);   -- ralentit les essais au hasard
    raise exception 'Code invalide ou expiré.';
  end if;
  insert into fam_accounts(user_id, household) values (auth.uid(), hid);
  update fam_households set invite_code = null, invite_expires = null where id = hid;   -- usage unique
  return hid;
end $$;

revoke all on function public.fam_my_household() from public, anon;
revoke all on function public.fam_create_household(text) from public, anon;
revoke all on function public.fam_new_invite() from public, anon;
revoke all on function public.fam_join(text) from public, anon;
grant execute on function public.fam_my_household() to authenticated;
grant execute on function public.fam_create_household(text) to authenticated;
grant execute on function public.fam_new_invite() to authenticated;
grant execute on function public.fam_join(text) to authenticated;

-- ---------------------------------------------------------------- droits d'accès (RLS)
alter table public.fam_households enable row level security;
alter table public.fam_accounts   enable row level security;
alter table public.fam_docs       enable row level security;
alter table public.fam_push_subs  enable row level security;
alter table public.fam_push_log   enable row level security;

revoke all on public.fam_households, public.fam_accounts, public.fam_docs, public.fam_push_subs, public.fam_push_log from anon;
revoke all on public.fam_households, public.fam_accounts, public.fam_push_log from authenticated;
grant select on public.fam_accounts to authenticated;
grant select (id, name, created_at) on public.fam_households to authenticated;
grant select, insert, update, delete on public.fam_docs, public.fam_push_subs to authenticated;

drop policy if exists fam_households_select on public.fam_households;
create policy fam_households_select on public.fam_households for select to authenticated
  using (id = (select public.fam_my_household()));

drop policy if exists fam_accounts_select on public.fam_accounts;
create policy fam_accounts_select on public.fam_accounts for select to authenticated
  using (household = (select public.fam_my_household()));

-- Données : tout le foyer voit le partagé ; chacun est seul à voir son privé.
drop policy if exists fam_docs_select on public.fam_docs;
create policy fam_docs_select on public.fam_docs for select to authenticated
  using (household = (select public.fam_my_household())
         and (owner = '00000000-0000-0000-0000-000000000000' or owner = (select auth.uid())));

drop policy if exists fam_docs_insert on public.fam_docs;
create policy fam_docs_insert on public.fam_docs for insert to authenticated
  with check (household = (select public.fam_my_household())
              and (owner = '00000000-0000-0000-0000-000000000000' or owner = (select auth.uid())));

drop policy if exists fam_docs_update on public.fam_docs;
create policy fam_docs_update on public.fam_docs for update to authenticated
  using (household = (select public.fam_my_household())
         and (owner = '00000000-0000-0000-0000-000000000000' or owner = (select auth.uid())))
  with check (household = (select public.fam_my_household())
              and (owner = '00000000-0000-0000-0000-000000000000' or owner = (select auth.uid())));

drop policy if exists fam_docs_delete on public.fam_docs;
create policy fam_docs_delete on public.fam_docs for delete to authenticated
  using (household = (select public.fam_my_household())
         and (owner = '00000000-0000-0000-0000-000000000000' or owner = (select auth.uid())));

-- Abonnements aux notifications : chacun gère les siens.
drop policy if exists fam_push_subs_all on public.fam_push_subs;
create policy fam_push_subs_all on public.fam_push_subs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and household = (select public.fam_my_household()));

-- fam_push_log : aucune règle, donc inaccessible depuis l'appli (seule la fonction serveur y écrit).

-- ---------------------------------------------------------------- temps réel
do $$ begin
  alter publication supabase_realtime add table public.fam_docs;
exception when duplicate_object then null;
end $$;

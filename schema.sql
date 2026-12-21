create table settings(key text primary key, value text not null);
insert into settings values('waiting_hours','72');

create table admins(user_id uuid primary key references auth.users on delete cascade);

create table entries(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  discord text not null check(char_length(discord) between 2 and 40),
  ign text not null check(char_length(ign) between 3 and 40),
  skin text not null check(char_length(skin) between 2 and 80),
  weapon text not null,
  skin_icon text,
  discord_id text,
  status text not null default 'ACTIVE'
    check(status in ('ACTIVE','REPLACED','CLAIM_SUBMITTED','WINNER','REJECTED')),
  submitted_at timestamptz not null default now(),
  eligible_at timestamptz not null,
  replaced_at timestamptz,
  won_at timestamptz
);
create table claims(
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references entries on delete cascade,
  proof_path text not null,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  admin_id uuid references auth.users,
  decision text check(decision in ('APPROVED','REJECTED')),
  admin_notes text
);
create table audit_logs(
  id bigint generated always as identity primary key,
  admin_id uuid, action text, affected_record text, at timestamptz default now()
);

create function is_admin() returns boolean language sql stable security definer
set search_path=public as $$ select exists(select 1 from admins where user_id=auth.uid()) $$;

create function server_now() returns timestamptz language sql stable as $$ select now() $$;

-- RLS: users can only READ their own rows. All writes go through the functions below.
alter table settings enable row level security;
alter table admins enable row level security;
alter table entries enable row level security;
alter table claims enable row level security;
alter table audit_logs enable row level security;
create policy "read settings" on settings for select using(true);
create policy "own or admin entries" on entries for select using(user_id=auth.uid() or is_admin());
create policy "own or admin claims" on claims for select using(
  is_admin() or exists(select 1 from entries e where e.id=entry_id and e.user_id=auth.uid()));
create policy "admin audit" on audit_logs for select using(is_admin());

-- Newer Supabase projects do not grant table access by default. RLS still limits each row.
grant select on settings, entries, claims, admins, audit_logs to authenticated;

create function submit_request(p_discord text,p_ign text,p_skin text,p_weapon text,p_icon text default null)
returns entries language plpgsql security definer set search_path=public as $$
declare h int; e entries;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce(auth.jwt()->>'is_anonymous','false') = 'true' then raise exception 'Sign in with Discord'; end if;
  if p_icon is not null and p_icon not like 'https://media.valorant-api.com/%' then raise exception 'Invalid skin image'; end if;
  if p_weapon <> all(array['Vandal','Phantom','Operator','Sheriff','Ghost','Spectre','Bulldog',
    'Guardian','Marshal','Classic','Frenzy','Shorty','Judge','Bucky','Ares','Odin','Other'])
    then raise exception 'Invalid weapon'; end if;
  if exists(select 1 from entries where user_id=auth.uid() and status='CLAIM_SUBMITTED')
    then raise exception 'Your claim is still being reviewed'; end if;
  select value::int into h from settings where key='waiting_hours';
  update entries set status='REPLACED', replaced_at=now()
    where user_id=auth.uid() and status='ACTIVE';
  insert into entries(discord,ign,skin,weapon,skin_icon,discord_id,eligible_at)
    values(trim(p_discord),trim(p_ign),trim(p_skin),p_weapon,p_icon,
      auth.jwt()->'user_metadata'->>'provider_id', now()+make_interval(hours=>coalesce(h,72)))
    returning * into e;
  return e;
end $$;

create function submit_claim(p_entry uuid, p_path text)
returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce(auth.jwt()->>'is_anonymous','false') = 'true' then raise exception 'Sign in with Discord'; end if;
  if split_part(p_path,'/',1) <> auth.uid()::text then raise exception 'Bad file path'; end if;
  update entries set status='CLAIM_SUBMITTED'
    where id=p_entry and user_id=auth.uid() and status='ACTIVE' and now()>=eligible_at;
  if not found then raise exception 'Not eligible to claim yet'; end if;
  insert into claims(entry_id,proof_path) values(p_entry,p_path);
end $$;

create function admin_review(p_entry uuid,p_approve boolean,p_notes text)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if not p_approve and coalesce(trim(p_notes),'')='' then raise exception 'A reason is required'; end if;
  update entries set status=case when p_approve then 'WINNER' else 'REJECTED' end,
    won_at=case when p_approve then now() else won_at end
    where id=p_entry and status='CLAIM_SUBMITTED';
  update claims set reviewed_at=now(), admin_id=auth.uid(),
    decision=case when p_approve then 'APPROVED' else 'REJECTED' end, admin_notes=p_notes
    where entry_id=p_entry and decision is null;
  insert into audit_logs(admin_id,action,affected_record)
    values(auth.uid(), case when p_approve then 'APPROVE' else 'REJECT' end, p_entry::text);
end $$;

create function admin_pick_winner(p_entry uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update entries set status='WINNER', won_at=now()
    where id=p_entry and status='ACTIVE';
  if not found then raise exception 'That entry cannot be picked'; end if;
  insert into audit_logs(admin_id,action,affected_record)
    values(auth.uid(),'PICK_WINNER',p_entry::text);
end $$;
grant execute on function admin_pick_winner(uuid) to authenticated;

-- Every entry, including replaced ones from earlier players. Bypasses row limits on the table.
create function admin_list_entries()
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  return coalesce((
    select jsonb_agg(
      to_jsonb(e) || jsonb_build_object('claims', coalesce((
        select jsonb_agg(to_jsonb(c) order by c.submitted_at)
        from claims c where c.entry_id=e.id
      ), '[]'::jsonb))
      order by e.submitted_at desc)
    from entries e
  ), '[]'::jsonb);
end $$;
grant execute on function admin_list_entries() to authenticated;

create function admin_set_eligible(p_entry uuid,p_ts timestamptz)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update entries set eligible_at=p_ts where id=p_entry;
  insert into audit_logs(admin_id,action,affected_record)
    values(auth.uid(),'SET_ELIGIBLE '||p_ts,p_entry::text);
end $$;

-- Public winners (no Discord names exposed). Works for approved claims and admin picks.
create view public_winners as
  select e.ign, e.skin, e.weapon, e.skin_icon,
    coalesce(e.won_at, (
      select max(c.reviewed_at) from claims c
      where c.entry_id=e.id and c.decision='APPROVED'
    )) as announced_at
  from entries e where e.status='WINNER';
alter view public_winners set (security_invoker=false);
grant select on public_winners to anon, authenticated;

-- Every ticket, visible to players. No proof files or account ids.
create view public_tickets as
  select id, discord, ign, skin, weapon, skin_icon, status, submitted_at, eligible_at, won_at
  from entries;
alter view public_tickets set (security_invoker=false);
grant select on public_tickets to anon, authenticated;

-- Private bucket for proof screenshots
insert into storage.buckets(id,name,public) values('proofs','proofs',false);
create policy "upload own proof" on storage.objects for insert to authenticated
  with check(bucket_id='proofs' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "read own or admin proof" on storage.objects for select to authenticated
  using(bucket_id='proofs' and ((storage.foldername(name))[1]=auth.uid()::text or public.is_admin()));

-- AFTER creating your admin account (Authentication > Users > Add user), run:
-- insert into admins select id from auth.users where email='you@example.com';

-- Run this block on the existing database. It does not drop tables or loosen policies.
-- alter table entries add column if not exists skin_icon text;
-- alter table entries add column if not exists discord_id text;
-- drop function if exists submit_request(text, text, text, text);
-- Then re-run submit_request, submit_claim, and the two views from this file.

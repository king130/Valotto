-- Run this in the Supabase SQL editor after the main VALOTTO schema.
-- It lets the Discord bot check one player's ticket by Discord account ID.
-- It does not loosen table policies.

alter table entries add column if not exists discord_id text;

create or replace function bot_check(p_discord_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare e entries;
begin
  if p_discord_id is null or p_discord_id !~ '^[0-9]{5,30}$' then
    raise exception 'Invalid Discord id';
  end if;

  select * into e
  from entries
  where discord_id = p_discord_id
  order by submitted_at desc
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'can_submit', true, 'can_claim', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'discord', e.discord,
    'ign', e.ign,
    'skin', e.skin,
    'weapon', e.weapon,
    'status', e.status,
    'submitted_at', e.submitted_at,
    'eligible_at', e.eligible_at,
    'can_submit', e.status <> 'CLAIM_SUBMITTED',
    'can_claim', e.status = 'ACTIVE' and now() >= e.eligible_at
  );
end $$;

revoke all on function bot_check(text) from public;
grant execute on function bot_check(text) to anon, authenticated;

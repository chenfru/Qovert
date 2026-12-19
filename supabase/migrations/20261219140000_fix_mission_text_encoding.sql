-- 1.0.12: stop fill_room_missions from double-encoding mission_text.
--
-- 1.0.11 clients send mission_text as a JSON string. The RPC inserted
-- offer->'mission_text' (jsonb) into a text column, so Postgres stored a
-- quoted JSON string. The client parser then dropped every active row and
-- the game sat on "המשימה הבאה בדרך…".
--
-- This migration is idempotent. It:
--   1. unwraps object / string / double-encoded payloads
--   2. stores canonical object JSON
--   3. rewrites qovert_mission_he and qovert_difficulty to read both forms
--   4. backfills already-written double-encoded rows
--
-- Apply after 20261218192140_unique_room_missions.sql.
-- Do not apply to production until this change has been reviewed.

create or replace function public.qovert_mission_payload(raw text)
returns jsonb
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  body jsonb;
  inner text;
begin
  if raw is null or btrim(raw) = '' then
    return null;
  end if;
  begin
    body := raw::jsonb;
  exception when others then
    return null;
  end;
  if jsonb_typeof(body) = 'string' then
    inner := body #>> '{}';
    begin
      body := inner::jsonb;
    exception when others then
      return null;
    end;
  end if;
  if jsonb_typeof(body) = 'string' then
    inner := body #>> '{}';
    begin
      body := inner::jsonb;
    exception when others then
      return null;
    end;
  end if;
  if jsonb_typeof(body) is distinct from 'object' then
    return null;
  end if;
  return body;
end;
$$;

create or replace function public.qovert_canonical_mission_text(raw text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(public.qovert_mission_payload(raw)::text, raw);
$$;

create or replace function public.qovert_mission_he(raw text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(
    btrim(
      regexp_replace(
        replace(
          lower(
            case
              when raw is null or btrim(raw) = '' then ''
              else coalesce(public.qovert_mission_payload(raw)->>'he', raw)
            end
          ),
          '{target}',
          ' '
        ),
        '[^א-תa-z0-9]+',
        ' ',
        'g'
      )
    ),
    ' +',
    ' ',
    'g'
  );
$$;

create or replace function public.qovert_difficulty(raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  body jsonb;
begin
  body := public.qovert_mission_payload(raw);
  if body->>'difficulty' in ('easy', 'medium', 'hard') then
    return body->>'difficulty';
  end if;
  return 'easy';
end;
$$;

create or replace function public.qovert_canonicalize_mission_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.mission_text := public.qovert_canonical_mission_text(new.mission_text);
  return new;
end;
$$;

drop trigger if exists room_missions_canonicalize_text on public.room_missions;
create trigger room_missions_canonicalize_text
before insert or update of mission_text
on public.room_missions
for each row
execute function public.qovert_canonicalize_mission_text();

update public.room_missions
set mission_text = public.qovert_canonical_mission_text(mission_text)
where public.qovert_mission_payload(mission_text) is not null
  and mission_text is distinct from public.qovert_canonical_mission_text(mission_text);

create or replace function public.fill_room_missions(p_room_id uuid, p_offers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid;
  offer jsonb;
  pid uuid;
  template text;
  family text;
  he_text text;
  payload_text text;
  inserted jsonb := '[]'::jsonb;
  busy jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  select p.id into me
  from public.room_players p
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text;
  if me is null then
    raise exception 'not in room';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(hashtext('qovert-missions'), hashtext(p_room_id::text));

  for offer in
    select value from jsonb_array_elements(coalesce(p_offers, '[]'::jsonb))
  loop
    template := offer->>'mission_id';
    family := nullif(offer->>'mission_family', '');
    payload_text := public.qovert_canonical_mission_text(
      case
        when offer->'mission_text' is null then '{}'
        when jsonb_typeof(offer->'mission_text') = 'string' then offer->>'mission_text'
        else (offer->'mission_text')::text
      end
    );
    he_text := public.qovert_mission_he(payload_text);
    if template is null or template = '' then
      continue;
    end if;
    if coalesce(offer->>'player_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      continue;
    end if;
    pid := (offer->>'player_id')::uuid;
    if not exists (
      select 1 from public.room_players
      where id = pid and room_id = p_room_id
    ) then
      continue;
    end if;
    if exists (
      select 1 from public.room_missions
      where room_id = p_room_id and player_id = pid and status = 'active'
    ) then
      busy := busy || jsonb_build_array(pid::text);
      continue;
    end if;
    if exists (
      select 1 from public.room_missions
      where room_id = p_room_id and mission_id = template
    ) then
      continue;
    end if;
    if he_text <> '' and exists (
      select 1 from public.room_missions
      where room_id = p_room_id
        and public.qovert_mission_he(mission_text::text) = he_text
    ) then
      continue;
    end if;
    if family is not null and exists (
      select 1 from public.room_missions
      where room_id = p_room_id
        and mission_family = family
        and status = 'active'
    ) then
      continue;
    end if;

    begin
      insert into public.room_missions (room_id, player_id, mission_id, mission_family, mission_text, status)
      values (
        p_room_id,
        pid,
        template,
        family,
        payload_text,
        'active'
      );
      inserted := inserted || jsonb_build_array(template);
    exception
      when unique_violation then
        null;
    end;
  end loop;

  return jsonb_build_object('inserted', inserted, 'busy', busy);
end;
$$;

revoke all on function public.qovert_mission_payload(text) from public, anon, authenticated;
revoke all on function public.qovert_canonical_mission_text(text) from public, anon, authenticated;
revoke all on function public.qovert_canonicalize_mission_text() from public, anon, authenticated;
revoke all on function public.fill_room_missions(uuid, jsonb) from public, anon;
grant execute on function public.fill_room_missions(uuid, jsonb) to authenticated;

-- couple_challenge reads mission_text::jsonb and then body->>'he'. After this
-- change the stored value is always an object, and the helper still unwraps
-- any leftover double-encoded row.
create or replace function public.couple_challenge(p_room_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid;
  partner uuid;
  mission public.room_missions%rowtype;
  existing uuid;
  body jsonb;
  payload text;
  accuser text;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;

  select p.id, p.display_name into me, accuser
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text
    and r.game_mode = 'couple';
  if me is null then
    raise exception 'not a couple player';
  end if;

  select v.id into existing
  from public.room_catch_votes v
  where v.room_id = p_room_id
    and v.status = 'voting'
    and v.guess_text like '%"kind":"couple-catch"%'
  limit 1;
  if existing is not null then
    return existing;
  end if;

  select p.id into partner
  from public.room_players p
  where p.room_id = p_room_id
    and p.id <> me
  limit 1;
  if partner is null then
    raise exception 'partner missing';
  end if;

  select m.* into mission
  from public.room_missions m
  where m.room_id = p_room_id
    and m.player_id = partner
    and m.status = 'active'
  order by m.assigned_at desc
  limit 1;
  if mission.id is null then
    raise exception 'no active mission';
  end if;

  body := coalesce(
    public.qovert_mission_payload(mission.mission_text),
    jsonb_build_object('he', mission.mission_text, 'en', mission.mission_text)
  );
  payload := jsonb_build_object(
    'kind', 'couple-catch',
    'he', coalesce(body->>'he', mission.mission_text),
    'en', coalesce(body->>'en', mission.mission_text),
    'templateId', mission.mission_id,
    'accuserName', coalesce(accuser, '')
  )::text;

  insert into public.room_catch_votes (
    room_id, target_mission_id, accuser_player_id, suspect_player_id, guess_text, status, votes
  ) values (
    p_room_id, mission.id, me, partner, payload, 'voting', '{}'::jsonb
  )
  returning id into existing;
  return existing;
end;
$$;

-- Qovert 1.0.14 (v16): Enforce minimum players & readiness on server for group (3) and couple (2) modes

alter table public.room_players
  add column if not exists ready boolean not null default false;

-- Backfill existing hosts, couple rooms, and already-started rooms so live sessions are unaffected
update public.room_players p
set ready = true
from public.rooms r
where p.room_id = r.id
  and (p.is_host = true or r.status <> 'lobby' or coalesce(r.game_mode, 'group') = 'couple');

-- Ensure host and couple-mode players are automatically ready on join; group guests start unready
create or replace function private.bind_player_session()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_host text;
  v_mode text;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required';
  end if;
  new.session_id := (select auth.uid())::text;
  select r.host_session_id, coalesce(r.game_mode, 'group')
    into v_host, v_mode
  from public.rooms r
  where r.id = new.room_id;
  new.is_host := (v_host = new.session_id);
  if new.is_host or v_mode = 'couple' then
    new.ready := true;
  else
    new.ready := coalesce(new.ready, false);
  end if;
  return new;
end
$function$;

-- Shared server-side start gate: group >= 3 all ready, couple >= 2 all ready
create or replace function private.assert_room_can_start(p_room_id uuid, p_game_mode text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_mode text := coalesce(p_game_mode, 'group');
  v_min integer := case when v_mode = 'couple' then 2 else 3 end;
  v_total integer := 0;
  v_ready integer := 0;
begin
  select count(*), count(*) filter (where coalesce(ready, false))
    into v_total, v_ready
  from public.room_players
  where room_id = p_room_id;

  if v_total < v_min then
    raise exception 'minimum_players_not_met: % mode requires at least % players (currently %)', v_mode, v_min, v_total
      using errcode = 'P0001';
  end if;

  if v_ready < v_total then
    raise exception 'players_not_ready: all players must be ready before starting (% of % ready)', v_ready, v_total
      using errcode = 'P0001';
  end if;
end
$function$;

create or replace function private.enforce_room_start_requirements()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'playing' and old.status is distinct from 'playing' then
    perform private.assert_room_can_start(new.id, new.game_mode);
  end if;
  return new;
end
$function$;

drop trigger if exists rooms_enforce_min_players on public.rooms;
create trigger rooms_enforce_min_players
  before update of status on public.rooms
  for each row
  execute function private.enforce_room_start_requirements();

create or replace function private.enforce_mission_start_requirements()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_status text;
  v_mode text;
begin
  select r.status, coalesce(r.game_mode, 'group')
    into v_status, v_mode
  from public.rooms r
  where r.id = new.room_id;

  if v_status = 'lobby' then
    perform private.assert_room_can_start(new.room_id, v_mode);
  end if;
  return new;
end
$function$;

drop trigger if exists room_missions_enforce_min_players on public.room_missions;
create trigger room_missions_enforce_min_players
  before insert on public.room_missions
  for each row
  execute function private.enforce_mission_start_requirements();

-- Also guard fill_room_missions when called while room is still in lobby
create or replace function public.fill_room_missions(p_room_id uuid, p_offers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid;
  am_host boolean := false;
  v_room_status text;
  v_game_mode text;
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
  select p.id, coalesce(p.is_host, false) into me, am_host
  from public.room_players p
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text;
  if me is null then
    raise exception 'not in room';
  end if;

  select r.status, coalesce(r.game_mode, 'group')
    into v_room_status, v_game_mode
  from public.rooms r
  where r.id = p_room_id;

  if v_room_status = 'lobby' then
    perform private.assert_room_can_start(p_room_id, v_game_mode);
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
    if not am_host and pid <> me then
      continue;
    end if;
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
$function$;

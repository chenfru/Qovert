-- Qovert 1.0.15 (v17): Fix QA findings 1-4
-- 1. Never auto-mark guests as ready (both group and couple); enforce exact 2 for couple and >=3 for group + all ready.
-- 2. Atomic start_room_game RPC so room status + initial missions publish together.
-- 3. Reliable completion alert metadata on rooms (last_completed_mission_id, last_completed_by, last_completed_seq) + submit_group_guess RPC.
-- 4. Couple finish server sync trigger + couple_verdict/settle_couple_impossible room touch.

-- === 1. Lobby readiness & strict player count gate ===
create or replace function private.bind_player_session()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_host text;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required';
  end if;
  new.session_id := (select auth.uid())::text;
  select r.host_session_id
    into v_host
  from public.rooms r
  where r.id = new.room_id;
  new.is_host := (v_host = new.session_id);
  -- Host starts ready; EVERY guest (group AND couple) starts unready and must confirm themselves.
  if new.is_host then
    new.ready := true;
  else
    new.ready := false;
  end if;
  return new;
end
$function$;

create or replace function private.assert_room_can_start(p_room_id uuid, p_game_mode text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_mode text := coalesce(p_game_mode, 'group');
  v_total integer := 0;
  v_ready integer := 0;
begin
  select count(*), count(*) filter (where coalesce(ready, false))
    into v_total, v_ready
  from public.room_players
  where room_id = p_room_id;

  if v_mode = 'couple' then
    if v_total <> 2 then
      raise exception 'couple_requires_exact_two: couple mode requires exactly 2 players (currently %)', v_total
        using errcode = 'P0001';
    end if;
  else
    if v_total < 3 then
      raise exception 'minimum_players_not_met: group mode requires at least 3 players (currently %)', v_total
        using errcode = 'P0001';
    end if;
  end if;

  if v_ready < v_total then
    raise exception 'players_not_ready: all players must be ready before starting (% of % ready)', v_ready, v_total
      using errcode = 'P0001';
  end if;
end
$function$;

-- === 2. Completion alert metadata on rooms (zero mission text leaked) ===
alter table public.rooms
  add column if not exists last_completed_mission_id uuid,
  add column if not exists last_completed_by uuid,
  add column if not exists last_completed_seq integer not null default 0;

-- === 3. Atomic start_room_game RPC ===
create or replace function public.start_room_game(p_room_id uuid, p_offers jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid text;
  v_room public.rooms%rowtype;
  v_fill jsonb;
  v_missions jsonb;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  select * into v_room
  from public.rooms
  where id = p_room_id
  for update;

  if v_room.id is null then
    raise exception 'room not found';
  end if;

  if v_room.host_session_id <> v_uid then
    raise exception 'only host can start the game';
  end if;

  if v_room.status = 'lobby' then
    perform private.assert_room_can_start(p_room_id, v_room.game_mode);
    v_fill := public.fill_room_missions(p_room_id, coalesce(p_offers, '[]'::jsonb));
    update public.rooms
    set status = 'playing',
        updated_at = now()
    where id = p_room_id;
  end if;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.assigned_at asc), '[]'::jsonb)
    into v_missions
  from public.room_missions m
  where m.room_id = p_room_id;

  return jsonb_build_object(
    'ok', true,
    'status', 'playing',
    'missions', v_missions
  );
end;
$function$;

-- === 4. Update resolve_mission_atomic to stamp rooms.last_completed_* ===
create or replace function private.resolve_mission_atomic(
  p_room_id uuid,
  p_mission_id uuid,
  p_client_action_id text,
  p_target_status text,
  p_offers jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid text;
  v_me uuid;
  v_mode text;
  v_cached jsonb;
  v_mission public.room_missions%rowtype;
  v_next public.room_missions%rowtype;
  v_player public.room_players%rowtype;
  v_scores jsonb;
  v_resp jsonb;
  v_action_key text;
  v_just_completed boolean := false;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  if p_target_status not in ('completed', 'skipped', 'impossible') then
    raise exception 'invalid mission status';
  end if;

  select p.id, r.game_mode into v_me, v_mode
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = v_uid;

  if v_me is null then
    raise exception 'not in room';
  end if;

  v_action_key := nullif(btrim(coalesce(p_client_action_id, '')), '');

  perform pg_catalog.pg_advisory_xact_lock(hashtext('qovert-missions'), hashtext(p_room_id::text));

  if v_action_key is not null then
    select l.response_payload into v_cached
    from public.game_action_log l
    where l.room_id = p_room_id
      and l.player_id = v_me
      and l.client_action_id = v_action_key;

    if v_cached is not null then
      return v_cached || jsonb_build_object('idempotent', true);
    end if;
  end if;

  if p_mission_id is not null then
    select m.* into v_mission
    from public.room_missions m
    where m.id = p_mission_id
      and m.room_id = p_room_id
      and m.player_id = v_me
    for update;
  else
    select m.* into v_mission
    from public.room_missions m
    where m.room_id = p_room_id
      and m.player_id = v_me
      and m.status = 'active'
    order by m.assigned_at desc
    limit 1
    for update;
  end if;

  if v_mission.id is null then
    raise exception 'mission not found';
  end if;

  if v_mission.status = 'active' then
    update public.room_missions
    set status = p_target_status,
        resolved_at = now(),
        awarded = case when p_target_status = 'completed' and v_mode = 'couple' then true else awarded end
    where id = v_mission.id;
    v_just_completed := (p_target_status = 'completed');
  end if;

  v_next := private.pick_and_insert_offer(p_room_id, v_me, p_offers);

  perform public.apply_room_scores(p_room_id);

  if v_just_completed then
    update public.rooms
    set last_completed_mission_id = v_mission.id,
        last_completed_by = v_me,
        last_completed_seq = coalesce(last_completed_seq, 0) + 1,
        updated_at = now()
    where id = p_room_id;
  end if;

  select * into v_player
  from public.room_players
  where id = v_me;

  select coalesce(jsonb_agg(jsonb_build_object(
    'player_id', p.id,
    'score', p.score,
    'done_count', p.done_count,
    'skips_used', p.skips_used
  ) order by p.joined_at asc), '[]'::jsonb)
  into v_scores
  from public.room_players p
  where p.room_id = p_room_id;

  v_resp := jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'action', p_target_status,
    'mission_id', v_mission.id,
    'next_mission', case when v_next.id is not null then to_jsonb(v_next) else null end,
    'player_score', v_player.score,
    'done_count', v_player.done_count,
    'skips_used', v_player.skips_used,
    'scores', v_scores
  );

  if v_action_key is not null then
    insert into public.game_action_log (room_id, player_id, client_action_id, action_type, response_payload)
    values (p_room_id, v_me, v_action_key, p_target_status, v_resp)
    on conflict (room_id, player_id, client_action_id) do nothing;
  end if;

  return v_resp;
end;
$function$;

-- === 5. Group guess RPC that works for non-host players even without direct room_missions visibility ===
create or replace function public.submit_group_guess(
  p_room_id uuid,
  p_suspect_id uuid,
  p_who text,
  p_what text,
  p_mission_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid text;
  v_me uuid;
  v_target_mission uuid;
  v_vote_id uuid;
  v_payload text;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  select p.id into v_me
  from public.room_players p
  where p.room_id = p_room_id
    and p.session_id = v_uid;
  if v_me is null then
    raise exception 'not in room';
  end if;

  if p_mission_id is not null then
    select m.id into v_target_mission
    from public.room_missions m
    where m.id = p_mission_id
      and m.room_id = p_room_id
      and m.status = 'completed';
  end if;

  if v_target_mission is null and p_suspect_id is not null then
    select m.id into v_target_mission
    from public.room_missions m
    where m.room_id = p_room_id
      and m.player_id = p_suspect_id
      and m.status = 'completed'
    order by m.resolved_at desc nulls last, m.assigned_at desc
    limit 1;
  end if;

  if v_target_mission is null then
    select r.last_completed_mission_id into v_target_mission
    from public.rooms r
    where r.id = p_room_id;
  end if;

  if v_target_mission is null then
    select m.id into v_target_mission
    from public.room_missions m
    where m.room_id = p_room_id
      and m.player_id <> v_me
      and m.status = 'completed'
    order by m.resolved_at desc nulls last, m.assigned_at desc
    limit 1;
  end if;

  if v_target_mission is null then
    raise exception 'no completed mission found';
  end if;

  v_payload := jsonb_build_object(
    'who', left(coalesce(btrim(p_who), ''), 40),
    'what', left(coalesce(btrim(p_what), ''), 500)
  )::text;

  insert into public.room_catch_votes (
    room_id, target_mission_id, accuser_player_id, suspect_player_id, guess_text, status, votes
  ) values (
    p_room_id, v_target_mission, v_me, p_suspect_id, v_payload, 'voting', '{}'::jsonb
  )
  returning id into v_vote_id;

  return v_vote_id;
end;
$function$;

-- === 6. Couple verdict & finish sync ===
create or replace function public.couple_verdict(p_vote_id uuid, p_caught boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  vote public.room_catch_votes%rowtype;
  me uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;

  select v.* into vote
  from public.room_catch_votes v
  where v.id = p_vote_id
    and v.guess_text like '%couple-catch%'
  for update;
  if vote.id is null then
    return;
  end if;
  if vote.status <> 'voting' then
    return;
  end if;

  select p.id into me
  from public.room_players p
  where p.id = vote.suspect_player_id
    and p.session_id = (select auth.uid())::text;
  if me is null then
    raise exception 'only the challenged player can answer';
  end if;

  update public.room_catch_votes
  set status = case when p_caught then 'confirmed' else 'rejected' end
  where id = vote.id;

  if p_caught then
    update public.room_missions
    set status = 'completed',
        vote_result = 'caught',
        resolved_at = coalesce(resolved_at, now())
    where id = vote.target_mission_id
      and status = 'active';
  end if;

  perform public.apply_room_scores(vote.room_id);

  update public.rooms
  set updated_at = now()
  where id = vote.room_id;
end;
$function$;

create or replace function public.settle_couple_impossible(p_room_id uuid, p_mission_id uuid, p_confirm boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid;
  mission public.room_missions%rowtype;
  v_total integer := 0;
  v_fin integer := 0;
  v_pending integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;

  select p.id into me
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text
    and r.game_mode = 'couple';
  if me is null then
    raise exception 'not a couple player';
  end if;

  select m.* into mission
  from public.room_missions m
  where m.id = p_mission_id
    and m.room_id = p_room_id
    and m.status = 'impossible'
    and m.vote_result is null;
  if mission.id is null then
    return;
  end if;
  if mission.player_id = me then
    raise exception 'the player who reported it does not vote';
  end if;

  update public.room_missions
  set vote_result = case when p_confirm then 'voided' else 'rejected' end
  where id = mission.id;

  perform public.apply_room_scores(p_room_id);

  select count(*), count(*) filter (where coalesce(wants_finish, false))
    into v_total, v_fin
  from public.room_players
  where room_id = p_room_id;

  select count(*) into v_pending
  from public.room_missions
  where room_id = p_room_id
    and status = 'impossible'
    and vote_result is null;

  if v_total = 2 and v_fin = 2 and v_pending = 0 then
    update public.rooms
    set status = 'finished',
        voting_phase = 'podium',
        updated_at = now()
    where id = p_room_id;
  else
    update public.rooms
    set updated_at = now()
    where id = p_room_id;
  end if;
end;
$function$;

create or replace function private.sync_couple_finish()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_mode text;
  v_status text;
  v_total integer := 0;
  v_fin integer := 0;
  v_pending integer := 0;
begin
  if new.wants_finish is not true or old.wants_finish is true then
    return new;
  end if;

  select coalesce(r.game_mode, 'group'), r.status
    into v_mode, v_status
  from public.rooms r
  where r.id = new.room_id;

  if v_mode <> 'couple' or v_status <> 'playing' then
    return new;
  end if;

  select count(*), count(*) filter (where coalesce(wants_finish, false))
    into v_total, v_fin
  from public.room_players
  where room_id = new.room_id;

  if v_total = 2 and v_fin = 2 then
    select count(*) into v_pending
    from public.room_missions
    where room_id = new.room_id
      and status = 'impossible'
      and vote_result is null;

    if v_pending = 0 then
      update public.rooms
      set status = 'finished',
          voting_phase = 'podium',
          updated_at = now()
      where id = new.room_id;
    else
      update public.rooms
      set updated_at = now()
      where id = new.room_id;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists room_players_sync_couple_finish on public.room_players;
create trigger room_players_sync_couple_finish
  after update of wants_finish on public.room_players
  for each row
  execute function private.sync_couple_finish();

-- Prevent premature finish in couple mode if both players have not confirmed wants_finish
create or replace function private.guard_couple_finish()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_total integer := 0;
  v_fin integer := 0;
begin
  if coalesce(new.game_mode, 'group') = 'couple'
     and new.status = 'finished'
     and old.status is distinct from 'finished' then
    select count(*), count(*) filter (where coalesce(wants_finish, false))
      into v_total, v_fin
    from public.room_players
    where room_id = new.id;

    if v_total >= 2 and v_fin < v_total then
      raise exception 'couple_finish_requires_both: both players must confirm finish (% of % ready)', v_fin, v_total
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists rooms_guard_couple_finish on public.rooms;
create trigger rooms_guard_couple_finish
  before update of status on public.rooms
  for each row
  execute function private.guard_couple_finish();

grant execute on function public.start_room_game(uuid, jsonb) to anon, authenticated;
grant execute on function public.submit_group_guess(uuid, uuid, text, text, uuid) to anon, authenticated;

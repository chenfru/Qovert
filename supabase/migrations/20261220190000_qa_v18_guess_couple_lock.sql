-- Qovert 1.0.16 (v18): Fix QA regression findings 1-5
-- 1. Idempotent submit_group_guess with room status guard and nullable suspect_id.
-- 2. couple_challenge targets the completed mission from the alert (NOT the newly dealt active mission), with finish-lock & playing-status guards.
-- 3. couple_verdict marks the completed mission as caught (awarded=false, vote_result='caught') without touching active mission or last_completed_seq.
-- 4. resolve_mission_atomic enforces room.status='playing' and blocks couple gameplay actions while wants_finish=true.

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
  v_room_status text;
  v_wants_finish boolean;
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

  select p.id, coalesce(r.game_mode, 'group'), r.status, coalesce(p.wants_finish, false)
    into v_me, v_mode, v_room_status, v_wants_finish
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = v_uid;

  if v_me is null then
    raise exception 'not in room';
  end if;

  if v_room_status <> 'playing' then
    raise exception 'game_not_playing: room is not in playing state'
      using errcode = 'P0001';
  end if;

  if v_mode = 'couple' and v_wants_finish then
    raise exception 'player_finished_locked: cancel finish before taking game actions'
      using errcode = 'P0001';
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
  v_room_status text;
  v_target_mission uuid;
  v_vote_id uuid;
  v_payload text;
  v_who text := left(coalesce(btrim(p_who), ''), 40);
  v_what text := left(coalesce(btrim(p_what), ''), 500);
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  if v_who = '' or v_what = '' then
    raise exception 'guess_fields_required: who and what are required'
      using errcode = 'P0001';
  end if;

  select p.id, r.status into v_me, v_room_status
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = v_uid;
  if v_me is null then
    raise exception 'not in room';
  end if;

  if v_room_status <> 'playing' then
    raise exception 'game_not_playing: guesses can only be submitted during gameplay'
      using errcode = 'P0001';
  end if;

  if p_mission_id is not null then
    select m.id into v_target_mission
    from public.room_missions m
    where m.id = p_mission_id
      and m.room_id = p_room_id
      and m.status = 'completed';
  end if;

  if v_target_mission is null then
    select r.last_completed_mission_id into v_target_mission
    from public.rooms r
    where r.id = p_room_id
      and exists (
        select 1 from public.room_missions m
        where m.id = r.last_completed_mission_id
          and m.room_id = p_room_id
          and m.status = 'completed'
      );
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
    'who', v_who,
    'what', v_what
  )::text;

  -- Idempotency: return existing vote if same accuser already submitted identical guess for this mission
  select v.id into v_vote_id
  from public.room_catch_votes v
  where v.room_id = p_room_id
    and v.target_mission_id = v_target_mission
    and v.accuser_player_id = v_me
    and v.guess_text = v_payload
  order by v.created_at desc
  limit 1;

  if v_vote_id is not null then
    return v_vote_id;
  end if;

  insert into public.room_catch_votes (
    room_id, target_mission_id, accuser_player_id, suspect_player_id, guess_text, status, votes
  ) values (
    p_room_id, v_target_mission, v_me, p_suspect_id, v_payload, 'voting', '{}'::jsonb
  )
  returning id into v_vote_id;

  update public.rooms
  set updated_at = now()
  where id = p_room_id;

  return v_vote_id;
end;
$function$;

drop function if exists public.couple_challenge(uuid);

create or replace function public.couple_challenge(
  p_room_id uuid,
  p_mission_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid;
  partner uuid;
  v_room_status text;
  v_wants_finish boolean;
  v_last_completed uuid;
  mission public.room_missions%rowtype;
  existing uuid;
  body jsonb;
  payload text;
  accuser text;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;

  select p.id, p.display_name, r.status, coalesce(p.wants_finish, false), r.last_completed_mission_id
    into me, accuser, v_room_status, v_wants_finish, v_last_completed
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text
    and r.game_mode = 'couple';
  if me is null then
    raise exception 'not a couple player';
  end if;

  if v_room_status <> 'playing' then
    raise exception 'game_not_playing: room is not in playing state'
      using errcode = 'P0001';
  end if;

  if v_wants_finish then
    raise exception 'player_finished_locked: cancel finish before taking game actions'
      using errcode = 'P0001';
  end if;

  select v.id into existing
  from public.room_catch_votes v
  where v.room_id = p_room_id
    and v.status = 'voting'
    and v.guess_text like '%couple-catch%'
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

  -- Attach strictly to the partner's COMPLETED mission (never their newly dealt active mission).
  if p_mission_id is not null then
    select m.* into mission
    from public.room_missions m
    where m.id = p_mission_id
      and m.room_id = p_room_id
      and m.player_id = partner
      and m.status = 'completed'
      and coalesce(m.vote_result, '') <> 'caught';
  end if;

  if mission.id is null and v_last_completed is not null then
    select m.* into mission
    from public.room_missions m
    where m.id = v_last_completed
      and m.room_id = p_room_id
      and m.player_id = partner
      and m.status = 'completed'
      and coalesce(m.vote_result, '') <> 'caught';
  end if;

  if mission.id is null then
    select m.* into mission
    from public.room_missions m
    where m.room_id = p_room_id
      and m.player_id = partner
      and m.status = 'completed'
      and coalesce(m.vote_result, '') <> 'caught'
    order by m.resolved_at desc nulls last, m.assigned_at desc
    limit 1;
  end if;

  if mission.id is null then
    raise exception 'no_completed_mission_to_catch: partner has no uncaught completed mission'
      using errcode = 'P0001';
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

  update public.rooms
  set updated_at = now()
  where id = p_room_id;

  return existing;
end;
$function$;

create or replace function public.couple_verdict(p_vote_id uuid, p_caught boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  vote public.room_catch_votes%rowtype;
  v_room_status text;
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

  select r.status into v_room_status
  from public.rooms r
  where r.id = vote.room_id;

  if v_room_status <> 'playing' then
    raise exception 'game_not_playing: room is not in playing state'
      using errcode = 'P0001';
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

  -- Mark the completed mission as caught without touching any active mission or bumping last_completed_seq.
  if p_caught then
    update public.room_missions
    set vote_result = 'caught',
        awarded = false,
        status = case when status = 'active' then 'completed' else status end,
        resolved_at = coalesce(resolved_at, now())
    where id = vote.target_mission_id
      and status in ('completed', 'active');
  end if;

  perform public.apply_room_scores(vote.room_id);

  update public.rooms
  set updated_at = now()
  where id = vote.room_id;
end;
$function$;

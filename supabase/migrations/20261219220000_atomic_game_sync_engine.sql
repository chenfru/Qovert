-- Qovert 1.0.13 (v15) — Atomic server-authoritative game sync engine
-- Fixes:
-- 1) Restore EXECUTE grants on immutable mission text helper functions (fixes 403 / 42501 on room_missions_room_he_uidx)
-- 2) Fix room_mission_gaps & fill_room_missions to track usedFamilies across all statuses (matching UNIQUE constraint)
-- 3) Add game_action_log idempotency table
-- 4) Add atomic SECURITY DEFINER RPCs: complete_mission, skip_mission, report_impossible_mission, get_room_podium
-- 5) Keep room_players.score, done_count, skips_used strictly server-authoritative

-- 1. Restore EXECUTE grants on immutable helper functions needed by room_missions indexes/triggers
grant execute on function public.qovert_mission_payload(text) to authenticated;
grant execute on function public.qovert_difficulty(text) to authenticated;
grant execute on function public.qovert_canonical_mission_text(text) to authenticated;
grant execute on function public.qovert_canonicalize_mission_text() to authenticated;
grant execute on function public.qovert_mission_he(text) to authenticated;

-- 2. Idempotency log table
create table if not exists public.game_action_log (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references public.room_players(id) on delete cascade,
  client_action_id text not null,
  action_type text not null,
  response_payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (room_id, player_id, client_action_id)
);

alter table public.game_action_log enable row level security;

create index if not exists game_action_log_created_at_idx
  on public.game_action_log (created_at);

-- 3. Update apply_player_score so score, done_count, and skips_used are all server-authoritative
create or replace function public.apply_player_score(p_room_id uuid, p_player_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  total integer;
  v_done integer;
  v_skips integer;
begin
  select
    coalesce(sum(
      case
        when m.status = 'skipped' then -1
        when m.status = 'impossible' and m.vote_result = 'rejected' then -1
        when m.status = 'impossible' then 0
        when m.status = 'caught' or m.vote_result = 'caught' then -1
        when m.status = 'completed' and m.vote_result = 'rejected' then 0
        when m.status = 'completed' then
          case public.qovert_difficulty(m.mission_text)
            when 'hard' then 3
            when 'medium' then 2
            else 1
          end
        else 0
      end
    ), 0)::integer,
    coalesce(count(*) filter (where m.status in ('completed', 'caught')), 0)::integer,
    coalesce(count(*) filter (where m.status = 'skipped' or (m.status = 'impossible' and m.vote_result = 'rejected')), 0)::integer
  into total, v_done, v_skips
  from public.room_missions m
  where m.room_id = p_room_id
    and m.player_id = p_player_id;

  total := total + coalesce((
    select sum(
      case
        when v.status = 'confirmed' then 1
        when v.status = 'rejected' then -1
        else 0
      end
    )::integer
    from public.room_catch_votes v
    where v.room_id = p_room_id
      and v.accuser_player_id = p_player_id
  ), 0);

  update public.room_players
  set score = total,
      done_count = v_done,
      skips_used = v_skips
  where id = p_player_id
    and room_id = p_room_id
    and (
      score is distinct from total
      or done_count is distinct from v_done
      or skips_used is distinct from v_skips
    );
end;
$function$;

-- 4. Fix room_mission_gaps to report usedFamilies across ALL statuses (matching UNIQUE constraint)
create or replace function public.room_mission_gaps(p_room_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  me uuid;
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

  return jsonb_build_object(
    'needs', coalesce((
      select jsonb_agg(p.id)
      from public.room_players p
      where p.room_id = p_room_id
        and not exists (
          select 1
          from public.room_missions m
          where m.room_id = p.room_id
            and m.player_id = p.id
            and m.status = 'active'
        )
    ), '[]'::jsonb),
    'usedTemplates', coalesce((
      select jsonb_agg(distinct m.mission_id)
      from public.room_missions m
      where m.room_id = p_room_id
    ), '[]'::jsonb),
    'usedFamilies', coalesce((
      select jsonb_agg(distinct m.mission_family)
      from public.room_missions m
      where m.room_id = p_room_id
        and m.mission_family is not null
    ), '[]'::jsonb)
  );
end;
$function$;

-- 5. Fix fill_room_missions to check family uniqueness across ALL statuses (matching UNIQUE constraint)
create or replace function public.fill_room_missions(p_room_id uuid, p_offers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid;
  am_host boolean := false;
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

-- 6. Internal helper to pick and insert the first valid offer for a player (caller holds advisory lock)
create or replace function private.pick_and_insert_offer(
  p_room_id uuid,
  p_player_id uuid,
  p_offers jsonb
)
returns public.room_missions
language plpgsql
security definer
set search_path to ''
as $function$
declare
  existing_active public.room_missions%rowtype;
  inserted_row public.room_missions%rowtype;
  offer jsonb;
  template text;
  family text;
  payload_text text;
  he_text text;
begin
  select m.* into existing_active
  from public.room_missions m
  where m.room_id = p_room_id
    and m.player_id = p_player_id
    and m.status = 'active'
  order by m.assigned_at desc
  limit 1;

  if existing_active.id is not null then
    return existing_active;
  end if;

  for offer in
    select value from jsonb_array_elements(coalesce(p_offers, '[]'::jsonb))
  loop
    template := offer->>'mission_id';
    family := nullif(offer->>'mission_family', '');
    if template is null or template = '' then
      continue;
    end if;
    payload_text := public.qovert_canonical_mission_text(
      case
        when offer->'mission_text' is null then '{}'
        when jsonb_typeof(offer->'mission_text') = 'string' then offer->>'mission_text'
        else (offer->'mission_text')::text
      end
    );
    he_text := public.qovert_mission_he(payload_text);

    if exists (
      select 1 from public.room_missions
      where room_id = p_room_id and mission_id = template
    ) then
      continue;
    end if;
    if family is not null and exists (
      select 1 from public.room_missions
      where room_id = p_room_id and mission_family = family
    ) then
      continue;
    end if;
    if he_text <> '' and exists (
      select 1 from public.room_missions
      where room_id = p_room_id and public.qovert_mission_he(mission_text::text) = he_text
    ) then
      continue;
    end if;

    begin
      insert into public.room_missions (room_id, player_id, mission_id, mission_family, mission_text, status)
      values (p_room_id, p_player_id, template, family, payload_text, 'active')
      returning * into inserted_row;
      return inserted_row;
    exception
      when unique_violation then
        null;
    end;
  end loop;

  return null;
end;
$function$;

-- 7. Internal helper for atomic mission resolution (complete / skip / impossible)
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
  end if;

  v_next := private.pick_and_insert_offer(p_room_id, v_me, p_offers);

  perform public.apply_room_scores(p_room_id);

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

-- 8. Public atomic RPCs: complete_mission, skip_mission, report_impossible_mission
create or replace function public.complete_mission(
  p_room_id uuid,
  p_mission_id uuid,
  p_client_action_id text,
  p_offers jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  return private.resolve_mission_atomic(p_room_id, p_mission_id, p_client_action_id, 'completed', p_offers);
end;
$function$;

create or replace function public.skip_mission(
  p_room_id uuid,
  p_mission_id uuid,
  p_client_action_id text,
  p_offers jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  return private.resolve_mission_atomic(p_room_id, p_mission_id, p_client_action_id, 'skipped', p_offers);
end;
$function$;

create or replace function public.report_impossible_mission(
  p_room_id uuid,
  p_mission_id uuid,
  p_client_action_id text,
  p_offers jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  return private.resolve_mission_atomic(p_room_id, p_mission_id, p_client_action_id, 'impossible', p_offers);
end;
$function$;

-- 9. Authoritative server-side podium RPC (identical across every device)
create or replace function public.get_room_podium(p_room_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_uid text;
  v_room public.rooms%rowtype;
  v_board jsonb;
  v_winners jsonb;
  v_top_score integer;
  v_is_tie boolean;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  if not exists (
    select 1 from public.room_players p
    where p.room_id = p_room_id and p.session_id = v_uid
  ) and not exists (
    select 1 from public.rooms r
    where r.id = p_room_id and r.host_session_id = v_uid
  ) then
    raise exception 'not in room';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if v_room.id is null then
    raise exception 'room not found';
  end if;

  with caught_ids as (
    select distinct v.target_mission_id as mission_id
    from public.room_catch_votes v
    where v.room_id = p_room_id
      and v.status = 'confirmed'
      and v.target_mission_id is not null
  ),
  mission_stats as (
    select
      p.id as player_id,
      p.display_name as name,
      p.avatar,
      p.is_host,
      coalesce(count(m.id) filter (
        where m.status = 'completed'
          and coalesce(m.vote_result, '') not in ('caught', 'rejected')
          and not exists (select 1 from caught_ids c where c.mission_id = m.id)
      ), 0)::integer as approved,
      coalesce(count(m.id) filter (
        where m.status = 'skipped'
           or (m.status = 'impossible' and m.vote_result = 'rejected')
      ), 0)::integer as skips,
      coalesce(count(m.id) filter (
        where m.status = 'caught'
           or (m.status = 'completed' and (m.vote_result = 'caught' or exists (select 1 from caught_ids c where c.mission_id = m.id)))
      ), 0)::integer as caught,
      coalesce(count(m.id) filter (
        where m.status = 'completed'
          and coalesce(m.vote_result, '') not in ('caught', 'rejected')
          and not exists (select 1 from caught_ids c where c.mission_id = m.id)
          and public.qovert_difficulty(m.mission_text) = 'easy'
      ), 0)::integer as diff_easy,
      coalesce(count(m.id) filter (
        where m.status = 'completed'
          and coalesce(m.vote_result, '') not in ('caught', 'rejected')
          and not exists (select 1 from caught_ids c where c.mission_id = m.id)
          and public.qovert_difficulty(m.mission_text) = 'medium'
      ), 0)::integer as diff_medium,
      coalesce(count(m.id) filter (
        where m.status = 'completed'
          and coalesce(m.vote_result, '') not in ('caught', 'rejected')
          and not exists (select 1 from caught_ids c where c.mission_id = m.id)
          and public.qovert_difficulty(m.mission_text) = 'hard'
      ), 0)::integer as diff_hard,
      coalesce(sum(
        case
          when m.status = 'skipped' then -1
          when m.status = 'impossible' and m.vote_result = 'rejected' then -1
          when m.status = 'impossible' then 0
          when m.status = 'caught' or (m.status = 'completed' and (m.vote_result = 'caught' or exists (select 1 from caught_ids c where c.mission_id = m.id))) then -1
          when m.status = 'completed' and m.vote_result = 'rejected' then 0
          when m.status = 'completed' then
            case public.qovert_difficulty(m.mission_text)
              when 'hard' then 3
              when 'medium' then 2
              else 1
            end
          else 0
        end
      ), 0)::integer as mission_score
    from public.room_players p
    left join public.room_missions m
      on m.room_id = p.room_id and m.player_id = p.id
    where p.room_id = p_room_id
    group by p.id, p.display_name, p.avatar, p.is_host
  ),
  vote_stats as (
    select
      v.accuser_player_id as player_id,
      coalesce(count(*) filter (where v.status = 'confirmed'), 0)::integer as catches,
      coalesce(count(*) filter (where v.status = 'rejected'), 0)::integer as misses
    from public.room_catch_votes v
    where v.room_id = p_room_id
    group by v.accuser_player_id
  ),
  combined as (
    select
      ms.player_id,
      ms.name,
      ms.avatar,
      ms.is_host,
      ms.approved,
      ms.skips,
      ms.caught,
      coalesce(vs.catches, 0)::integer as catches,
      coalesce(vs.misses, 0)::integer as misses,
      (ms.mission_score + coalesce(vs.catches, 0) - coalesce(vs.misses, 0))::integer as score,
      jsonb_build_object('easy', ms.diff_easy, 'medium', ms.diff_medium, 'hard', ms.diff_hard) as difficulties
    from mission_stats ms
    left join vote_stats vs on vs.player_id = ms.player_id
  ),
  ranked as (
    select
      c.*,
      rank() over (order by c.score desc) as rank
    from combined c
    order by c.score desc, c.approved desc, c.skips asc, c.player_id asc
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'player_id', r.player_id,
      'name', r.name,
      'avatar', r.avatar,
      'is_host', r.is_host,
      'approved', r.approved,
      'skips', r.skips,
      'caught', r.caught,
      'catches', r.catches,
      'misses', r.misses,
      'score', r.score,
      'difficulties', r.difficulties,
      'rank', r.rank
    ) order by r.score desc, r.approved desc, r.skips asc, r.player_id asc), '[]'::jsonb),
    max(r.score)
  into v_board, v_top_score
  from ranked r;

  select coalesce(jsonb_agg(elem->>'player_id'), '[]'::jsonb)
  into v_winners
  from jsonb_array_elements(v_board) elem
  where (elem->>'score')::integer = v_top_score;

  v_is_tie := jsonb_array_length(v_winners) > 1;

  return jsonb_build_object(
    'room_id', v_room.id,
    'room_status', v_room.status,
    'voting_phase', v_room.voting_phase,
    'game_mode', v_room.game_mode,
    'standings', v_board,
    'winner_ids', v_winners,
    'is_tie', v_is_tie
  );
end;
$function$;

revoke all on function public.complete_mission(uuid, uuid, text, jsonb) from public, anon;
revoke all on function public.skip_mission(uuid, uuid, text, jsonb) from public, anon;
revoke all on function public.report_impossible_mission(uuid, uuid, text, jsonb) from public, anon;
revoke all on function public.get_room_podium(uuid) from public, anon;

grant execute on function public.complete_mission(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.skip_mission(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.report_impossible_mission(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.get_room_podium(uuid) to authenticated;

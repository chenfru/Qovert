-- Qovert 1.0.17 (v19): Fix group voting blank screen & couple live score revert
-- 1. Align public.apply_player_score with public.get_room_podium so any completed mission
--    with a confirmed catch in room_catch_votes awards -1 (zero mission points), keeping
--    live room_players.score identical to podium standings in both couple and group modes.
-- 2. Make public.couple_verdict idempotently ensure target mission is marked caught and
--    room scores are recomputed even if room_catch_votes.status was already 'confirmed'.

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
        when m.status = 'caught'
          or (m.status = 'completed' and (
            m.vote_result = 'caught'
            or exists (
              select 1 from public.room_catch_votes v
              where v.room_id = p_room_id
                and v.status = 'confirmed'
                and v.target_mission_id = m.id
            )
          )) then -1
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

  if vote.status <> 'voting' then
    -- Idempotent repair: if already confirmed as caught, ensure mission + scores are aligned
    if vote.status = 'confirmed' and p_caught then
      update public.room_missions
      set vote_result = 'caught',
          awarded = false,
          status = case when status = 'active' then 'completed' else status end,
          resolved_at = coalesce(resolved_at, now())
      where id = vote.target_mission_id
        and status in ('completed', 'active');
      perform public.apply_room_scores(vote.room_id);
      update public.rooms set updated_at = now() where id = vote.room_id;
    end if;
    return;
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

grant execute on function public.apply_player_score(uuid, uuid) to authenticated;
grant execute on function public.apply_room_scores(uuid) to authenticated;
grant execute on function public.couple_verdict(uuid, boolean) to authenticated;

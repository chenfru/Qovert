-- v22 (1.0.20): Block cast_ballot on caught missions, add idempotent judge_group_guess RPC,
-- and auto-advance qovert_try_advance on caught items (including last item -> podium) without requiring ballots.

create or replace function public.qovert_try_advance(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  idx integer;
  phase text;
  players integer;
  votes integer;
  mission uuid;
  mstatus text;
  owner uuid;
  mvote text;
  v_caught boolean;
  approves integer;
  rejects integer;
  total integer;
  item_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('qovert_vote:' || p_room_id::text));

  select r.voting_index, r.voting_phase into idx, phase
  from public.rooms r
  where r.id = p_room_id
  for no key update;
  if phase is distinct from 'voting' then
    return;
  end if;

  select m.id, m.status, m.player_id, m.vote_result
  into mission, mstatus, owner, mvote
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible')
  order by m.resolved_at asc nulls last, m.id asc
  offset idx
  limit 1;

  v_caught := mission is not null and (
    coalesce(mvote, '') = 'caught'
    or exists (
      select 1 from public.room_catch_votes v
      where v.room_id = p_room_id
        and v.target_mission_id = mission
        and v.status = 'confirmed'
    )
  );

  if v_caught then
    update public.room_missions
    set vote_result = 'caught'
    where id = mission
      and vote_result is distinct from 'caught';

    delete from public.room_ballots
    where room_id = p_room_id
      and item_index = idx;
  else
    if mstatus = 'impossible' then
      select count(*) into players
      from public.room_players
      where room_id = p_room_id and id is distinct from owner;
      select count(*) into votes
      from public.room_ballots b
      where b.room_id = p_room_id
        and b.item_index = idx
        and b.voter_id is distinct from owner;
    else
      select count(*) into players from public.room_players where room_id = p_room_id;
      select count(*) into votes
      from public.room_ballots
      where room_id = p_room_id and item_index = idx;
    end if;

    if coalesce(mstatus, '') <> 'impossible' and (players = 0 or votes < players) then
      return;
    end if;
    if mstatus = 'impossible' and players > 0 and votes < players then
      return;
    end if;

    if mission is not null and mstatus = 'impossible' then
      select count(*) filter (where b.choice = 'rejected')
      into rejects
      from public.room_ballots b
      where b.room_id = p_room_id
        and b.item_index = idx
        and b.voter_id is distinct from owner;
      update public.room_missions
      set vote_result = case when coalesce(rejects, 0) > 0 then 'rejected' else 'voided' end
      where id = mission;
    elsif mission is not null then
      select count(*) filter (where b.choice = 'approved'), count(*)
      into approves, total
      from public.room_ballots b
      where b.room_id = p_room_id and b.item_index = idx;
      update public.room_missions
      set vote_result = case when approves > total - approves then 'approved' else 'rejected' end
      where id = mission;
    end if;
  end if;

  select count(*) into item_count
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible');

  if mission is null or idx + 1 >= item_count then
    update public.rooms
    set voting_phase = 'podium', status = 'finished'
    where id = p_room_id;
    perform public.apply_room_scores(p_room_id);
  else
    update public.rooms
    set voting_index = idx + 1
    where id = p_room_id;
  end if;
end;
$$;

create or replace function public.cast_ballot(p_room_id uuid, p_index integer, p_choice text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid;
  v_mission uuid;
  v_vote_result text;
  v_caught boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  if p_choice not in ('approved', 'rejected') or p_index < 0 then
    raise exception 'bad ballot';
  end if;

  perform pg_advisory_xact_lock(hashtext('qovert_vote:' || p_room_id::text));

  select p.id into me
  from public.room_players p
  join public.rooms r on r.id = p.room_id
  where p.room_id = p_room_id
    and p.session_id = (select auth.uid())::text
    and r.game_mode is distinct from 'couple'
    and r.voting_phase = 'voting'
    and r.voting_index = p_index;
  if me is null then
    raise exception 'cannot vote on this item';
  end if;

  select m.id, m.vote_result
  into v_mission, v_vote_result
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible')
  order by m.resolved_at asc nulls last, m.id asc
  offset p_index
  limit 1;

  v_caught := v_mission is not null and (
    coalesce(v_vote_result, '') = 'caught'
    or exists (
      select 1 from public.room_catch_votes v
      where v.room_id = p_room_id
        and v.target_mission_id = v_mission
        and v.status = 'confirmed'
    )
  );

  if v_caught then
    raise exception 'mission_caught: cannot vote on a caught mission'
      using errcode = 'P0001';
  end if;

  insert into public.room_ballots (room_id, voter_id, item_index, choice)
  values (p_room_id, me, p_index, p_choice)
  on conflict (room_id, voter_id, item_index) do update set choice = excluded.choice;

  perform public.qovert_try_advance(p_room_id);
end;
$$;

create or replace function public.judge_group_guess(p_vote_id uuid, p_caught boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text;
  v_room_id uuid;
  v_mission_id uuid;
  v_phase text;
  v_idx integer;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  select v.room_id, v.target_mission_id
  into v_room_id, v_mission_id
  from public.room_catch_votes v
  where v.id = p_vote_id;

  if v_room_id is null then
    raise exception 'guess not found';
  end if;

  if not exists (
    select 1 from public.room_players p
    where p.room_id = v_room_id
      and p.session_id = v_uid
  ) then
    raise exception 'not in room';
  end if;

  perform pg_advisory_xact_lock(hashtext('qovert_vote:' || v_room_id::text));

  update public.room_catch_votes
  set status = case when p_caught then 'confirmed' else 'rejected' end
  where id = p_vote_id;

  if p_caught then
    update public.room_missions
    set vote_result = 'caught'
    where id = v_mission_id
      and room_id = v_room_id;

    perform public.apply_room_scores(v_room_id);
    perform public.qovert_try_advance(v_room_id);
  else
    if not exists (
      select 1 from public.room_catch_votes v
      where v.room_id = v_room_id
        and v.target_mission_id = v_mission_id
        and v.status = 'confirmed'
    ) then
      update public.room_missions
      set vote_result = null
      where id = v_mission_id
        and room_id = v_room_id
        and vote_result = 'caught';
    end if;
    perform public.apply_room_scores(v_room_id);
  end if;

  select r.voting_phase, r.voting_index
  into v_phase, v_idx
  from public.rooms r
  where r.id = v_room_id;

  return jsonb_build_object(
    'ok', true,
    'vote_id', p_vote_id,
    'mission_id', v_mission_id,
    'caught', p_caught,
    'voting_phase', v_phase,
    'voting_index', v_idx
  );
end;
$$;

revoke all on function public.qovert_try_advance(uuid) from public;
grant execute on function public.qovert_try_advance(uuid) to authenticated;

revoke all on function public.cast_ballot(uuid, integer, text) from public;
grant execute on function public.cast_ballot(uuid, integer, text) to authenticated;

revoke all on function public.judge_group_guess(uuid, boolean) from public;
grant execute on function public.judge_group_guess(uuid, boolean) to authenticated;

revoke execute on function public.judge_group_guess(uuid, boolean) from anon;

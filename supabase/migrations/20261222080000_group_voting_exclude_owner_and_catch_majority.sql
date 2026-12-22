-- v23 (1.0.21): Enforce N-1 eligible voters (exclude mission owner) for both catch votes
-- and mission approval ballots in group mode, require all N-1 eligible votes before resolving
-- catch votes, and prevent premature advancement or double-scoring.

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
  v_pending_catch boolean;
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
    -- Do not advance while any group catch vote on this mission is still open.
    v_pending_catch := mission is not null and exists (
      select 1 from public.room_catch_votes v
      where v.room_id = p_room_id
        and v.target_mission_id = mission
        and v.status = 'voting'
        and coalesce(v.guess_text, '') not like '%couple-catch%'
    );
    if v_pending_catch then
      return;
    end if;

    -- All active players EXCEPT the mission owner are eligible to vote (N - 1).
    select count(*) into players
    from public.room_players
    where room_id = p_room_id
      and id is distinct from owner;

    select count(*) into votes
    from public.room_ballots b
    where b.room_id = p_room_id
      and b.item_index = idx
      and b.voter_id is distinct from owner;

    if players > 0 and votes < players then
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
      if players = 0 then
        update public.room_missions
        set vote_result = 'approved'
        where id = mission;
      else
        select count(*) filter (where b.choice = 'approved'), count(*)
        into approves, total
        from public.room_ballots b
        where b.room_id = p_room_id
          and b.item_index = idx
          and b.voter_id is distinct from owner;
        update public.room_missions
        set vote_result = case when approves > total - approves then 'approved' else 'rejected' end
        where id = mission;
      end if;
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
  v_owner uuid;
  v_vote_result text;
  v_caught boolean;
  v_pending_catch boolean;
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

  select m.id, m.player_id, m.vote_result
  into v_mission, v_owner, v_vote_result
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible')
  order by m.resolved_at asc nulls last, m.id asc
  offset p_index
  limit 1;

  if v_mission is not null and me = v_owner then
    raise exception 'owner_cannot_vote: mission owner cannot vote on their own mission'
      using errcode = 'P0001';
  end if;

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

  v_pending_catch := v_mission is not null and exists (
    select 1 from public.room_catch_votes v
    where v.room_id = p_room_id
      and v.target_mission_id = v_mission
      and v.status = 'voting'
      and coalesce(v.guess_text, '') not like '%couple-catch%'
  );

  if v_pending_catch then
    raise exception 'catch_vote_pending: resolve catch votes before mission approval'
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
  v_game_mode text;
  v_mission_id uuid;
  v_suspect_id uuid;
  v_owner uuid;
  v_status text;
  v_votes jsonb;
  me uuid;
  v_eligible integer;
  v_cast_count integer;
  v_caught_votes integer;
  v_clear_votes integer;
  v_resolved_caught boolean;
  v_phase text;
  v_idx integer;
begin
  v_uid := (select auth.uid())::text;
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  select v.room_id
  into v_room_id
  from public.room_catch_votes v
  where v.id = p_vote_id;

  if v_room_id is null then
    raise exception 'guess not found';
  end if;

  perform pg_advisory_xact_lock(hashtext('qovert_vote:' || v_room_id::text));

  select r.game_mode, r.voting_phase, r.voting_index
  into v_game_mode, v_phase, v_idx
  from public.rooms r
  where r.id = v_room_id
  for no key update;

  if v_game_mode = 'couple' then
    raise exception 'couple mode uses couple_verdict';
  end if;

  select v.target_mission_id, v.suspect_player_id, v.status, coalesce(v.votes, '{}'::jsonb)
  into v_mission_id, v_suspect_id, v_status, v_votes
  from public.room_catch_votes v
  where v.id = p_vote_id
  for update;

  select p.id into me
  from public.room_players p
  where p.room_id = v_room_id
    and p.session_id = v_uid;

  if me is null then
    raise exception 'not in room';
  end if;

  if v_mission_id is not null then
    select m.player_id into v_owner
    from public.room_missions m
    where m.id = v_mission_id;
  end if;
  if v_owner is null then
    v_owner := v_suspect_id;
  end if;

  if v_owner is not null and me = v_owner then
    raise exception 'owner_cannot_vote: mission owner cannot vote on their own mission'
      using errcode = 'P0001';
  end if;

  -- Already settled: return idempotently without double-scoring or re-advancing.
  if v_status <> 'voting' then
    select
      count(*),
      count(*) filter (where v_votes ->> p.id::text in ('caught', 'clear')),
      count(*) filter (where v_votes ->> p.id::text = 'caught'),
      count(*) filter (where v_votes ->> p.id::text = 'clear')
    into v_eligible, v_cast_count, v_caught_votes, v_clear_votes
    from public.room_players p
    where p.room_id = v_room_id
      and p.id is distinct from v_owner;

    return jsonb_build_object(
      'ok', true,
      'resolved', true,
      'status', v_status,
      'caught', (v_status = 'confirmed'),
      'vote_id', p_vote_id,
      'mission_id', v_mission_id,
      'cast_count', v_cast_count,
      'eligible_count', v_eligible,
      'caught_votes', v_caught_votes,
      'clear_votes', v_clear_votes,
      'voting_phase', v_phase,
      'voting_index', v_idx
    );
  end if;

  -- Record this eligible participant's vote.
  v_votes := v_votes || jsonb_build_object(me::text, case when p_caught then 'caught' else 'clear' end);

  update public.room_catch_votes
  set votes = v_votes
  where id = p_vote_id;

  -- Count eligible voters (all room players except the mission owner).
  select
    count(*),
    count(*) filter (where v_votes ->> p.id::text in ('caught', 'clear')),
    count(*) filter (where v_votes ->> p.id::text = 'caught'),
    count(*) filter (where v_votes ->> p.id::text = 'clear')
  into v_eligible, v_cast_count, v_caught_votes, v_clear_votes
  from public.room_players p
  where p.room_id = v_room_id
    and p.id is distinct from v_owner;

  -- Wait until all N - 1 eligible participants have voted.
  if v_eligible > 0 and v_cast_count < v_eligible then
    return jsonb_build_object(
      'ok', true,
      'resolved', false,
      'status', 'voting',
      'caught', null,
      'vote_id', p_vote_id,
      'mission_id', v_mission_id,
      'cast_count', v_cast_count,
      'eligible_count', v_eligible,
      'caught_votes', v_caught_votes,
      'clear_votes', v_clear_votes,
      'voting_phase', v_phase,
      'voting_index', v_idx
    );
  end if;

  -- All eligible votes are in: resolve by strict majority.
  v_resolved_caught := (v_caught_votes > v_clear_votes);

  update public.room_catch_votes
  set status = case when v_resolved_caught then 'confirmed' else 'rejected' end
  where id = p_vote_id;

  if v_resolved_caught then
    update public.room_missions
    set vote_result = 'caught'
    where id = v_mission_id
      and room_id = v_room_id;

    perform public.apply_room_scores(v_room_id);
    perform public.qovert_try_advance(v_room_id);
  else
    perform public.apply_room_scores(v_room_id);
  end if;

  select r.voting_phase, r.voting_index
  into v_phase, v_idx
  from public.rooms r
  where r.id = v_room_id;

  return jsonb_build_object(
    'ok', true,
    'resolved', true,
    'status', case when v_resolved_caught then 'confirmed' else 'rejected' end,
    'caught', v_resolved_caught,
    'vote_id', p_vote_id,
    'mission_id', v_mission_id,
    'cast_count', v_cast_count,
    'eligible_count', v_eligible,
    'caught_votes', v_caught_votes,
    'clear_votes', v_clear_votes,
    'voting_phase', v_phase,
    'voting_index', v_idx
  );
end;
$$;

create or replace function public.cast_catch_vote(p_vote_id uuid, p_caught boolean)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.judge_group_guess(p_vote_id, p_caught);
$$;

revoke all on function public.qovert_try_advance(uuid) from public;
revoke execute on function public.qovert_try_advance(uuid) from anon;
grant execute on function public.qovert_try_advance(uuid) to authenticated;

revoke all on function public.cast_ballot(uuid, integer, text) from public;
revoke execute on function public.cast_ballot(uuid, integer, text) from anon;
grant execute on function public.cast_ballot(uuid, integer, text) to authenticated;

revoke all on function public.judge_group_guess(uuid, boolean) from public;
revoke execute on function public.judge_group_guess(uuid, boolean) from anon;
grant execute on function public.judge_group_guess(uuid, boolean) to authenticated;

revoke all on function public.cast_catch_vote(uuid, boolean) from public;
revoke execute on function public.cast_catch_vote(uuid, boolean) from anon;
grant execute on function public.cast_catch_vote(uuid, boolean) to authenticated;

-- Fix 40P01 lock-upgrade deadlock in cast_ballot / qovert_try_advance under 20+ concurrent voters.
-- Previously, INSERT INTO room_ballots acquired FOR KEY SHARE on rooms(id), and then qovert_try_advance
-- attempted SELECT ... FROM rooms FOR UPDATE, causing a classic lock-upgrade deadlock when multiple players voted at once.
-- Fix: serialize per-room voting with pg_advisory_xact_lock before touching room_ballots/rooms, and use FOR NO KEY UPDATE.

CREATE OR REPLACE FUNCTION public.qovert_try_advance(p_room_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  idx integer;
  phase text;
  players integer;
  votes integer;
  mission uuid;
  mstatus text;
  owner uuid;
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

  select m.id, m.status, m.player_id
  into mission, mstatus, owner
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible')
    and coalesce(m.vote_result, '') <> 'caught'
  order by m.resolved_at asc nulls last, m.id asc
  offset idx
  limit 1;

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

  select count(*) into item_count
  from public.room_missions m
  where m.room_id = p_room_id
    and m.status in ('completed', 'impossible')
    and coalesce(m.vote_result, '') <> 'caught';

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
$function$;

CREATE OR REPLACE FUNCTION public.cast_ballot(p_room_id uuid, p_index integer, p_choice text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid;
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

  insert into public.room_ballots (room_id, voter_id, item_index, choice)
  values (p_room_id, me, p_index, p_choice)
  on conflict (room_id, voter_id, item_index) do update set choice = excluded.choice;

  perform public.qovert_try_advance(p_room_id);
end;
$function$;

GRANT EXECUTE ON FUNCTION public.cast_ballot(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qovert_try_advance(uuid) TO authenticated;

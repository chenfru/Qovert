-- Reveal couple room missions once both players confirm finish (so partner can vote on impossible missions)
create or replace function private.room_revealed(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1 from public.rooms r
    where r.id = p_room
      and (
        r.status in ('summary', 'finished')
        or r.voting_phase = 'voting'
        or (
          r.game_mode = 'couple'
          and (select count(*) from public.room_players p where p.room_id = r.id) = 2
          and not exists (select 1 from public.room_players p where p.room_id = r.id and not coalesce(p.wants_finish, false))
        )
      )
  );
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
      set voting_phase = 'voting',
          updated_at = now()
      where id = new.room_id;
    end if;
  end if;
  return new;
end;
$function$;

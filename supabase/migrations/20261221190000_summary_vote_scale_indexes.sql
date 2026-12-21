-- Scale indexes for fast summary/voting sync with 20+ players and 50-100+ missions
CREATE INDEX IF NOT EXISTS room_missions_room_resolved_id_idx
  ON public.room_missions (room_id, resolved_at ASC NULLS LAST, id ASC);

CREATE INDEX IF NOT EXISTS room_ballots_room_item_voter_idx
  ON public.room_ballots (room_id, item_index ASC, voter_id ASC);

CREATE INDEX IF NOT EXISTS room_catch_votes_room_created_id_idx
  ON public.room_catch_votes (room_id, created_at ASC NULLS LAST, id ASC);

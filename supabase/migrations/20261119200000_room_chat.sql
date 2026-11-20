-- In-game chat for multiplayer Wordle / Connections rooms.
-- Same posture as rooms/room_players (anonymous players, the unguessable room id is the capability),
-- but tighter: the table itself is NOT readable or writable by anon. Clients can only
--   * chat_history(room)  -> last 50 messages of ONE room they already know the id of
--   * chat_send(room, player, text) -> validated insert (length, room exists, rate limits)
-- New rows are pushed to listeners of the broadcast topic "chat-<room>" by a trigger.

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  player text not null check (char_length(player) between 1 and 40),
  body text not null check (char_length(body) between 1 and 280),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_room_idx on public.chat_messages (room_id, created_at desc);
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from anon, authenticated;

create or replace function public.chat_send(p_room text, p_player text, p_text text)
returns public.chat_messages
language plpgsql security definer set search_path = public as $$
declare
  v_player text := btrim(regexp_replace(coalesce(p_player, ''), '[[:cntrl:]]', '', 'g'));
  v_text text := btrim(regexp_replace(coalesce(p_text, ''), '[[:cntrl:]]', ' ', 'g'));
  v_row public.chat_messages;
begin
  if v_player = '' or char_length(v_player) > 40 then raise exception 'bad player'; end if;
  if v_text = '' then raise exception 'empty message'; end if;
  if char_length(v_text) > 280 then v_text := left(v_text, 280); end if;
  if not exists (select 1 from public.rooms where id = p_room) then raise exception 'no such room'; end if;
  -- rate limits: 5 messages / 10 s per player per room, 60 / minute per room
  if (select count(*) from public.chat_messages where room_id = p_room and player = v_player and created_at > now() - interval '10 seconds') >= 5
     then raise exception 'slow down'; end if;
  if (select count(*) from public.chat_messages where room_id = p_room and created_at > now() - interval '1 minute') >= 60
     then raise exception 'slow down'; end if;
  insert into public.chat_messages (room_id, player, body) values (p_room, v_player, v_text) returning * into v_row;
  -- housekeeping: chat is ephemeral, keep 14 days
  delete from public.chat_messages where room_id = p_room and created_at < now() - interval '14 days';
  return v_row;
end $$;

create or replace function public.chat_history(p_room text)
returns setof public.chat_messages
language sql stable security definer set search_path = public as $$
  select * from (select * from public.chat_messages where room_id = p_room order by created_at desc, id desc limit 50) t
  order by created_at, id;
$$;

revoke all on function public.chat_send(text, text, text) from public;
revoke all on function public.chat_history(text) from public;
grant execute on function public.chat_send(text, text, text) to anon, authenticated;
grant execute on function public.chat_history(text) to anon, authenticated;

create or replace function public.chat_broadcast() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(
    jsonb_build_object('id', new.id, 'room_id', new.room_id, 'player', new.player, 'body', new.body, 'created_at', new.created_at),
    'msg', 'chat-' || new.room_id, false);
  return null;
end $$;
drop trigger if exists chat_broadcast on public.chat_messages;
create trigger chat_broadcast after insert on public.chat_messages for each row execute function public.chat_broadcast();

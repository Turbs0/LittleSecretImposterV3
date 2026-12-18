-- Imposter online multiplayer schema
-- Run the whole file in Supabase Dashboard → SQL Editor.
-- Uses Supabase anonymous sign-in. Never expose a service_role key in the website.

create extension if not exists pgcrypto;

create table if not exists public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null,
  status text not null default 'lobby' check (status in ('lobby','clues','voting','results','finished')),
  round_no integer not null default 1,
  topic text,
  difficulty text,
  secret_word text,
  undercover_word text,
  show_topic boolean not null default true,
  imposter_not_first boolean not null default true,
  winner text,
  last_eliminated_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 18),
  role text check (role in ('villager','undercover','imposter')),
  is_out boolean not null default false,
  joined_at timestamptz not null default now(),
  unique(room_id,user_id),
  unique(room_id,display_name)
);

create table if not exists public.game_clues (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  round_no integer not null,
  player_id uuid not null references public.game_players(id) on delete cascade,
  clue text not null check (char_length(clue) between 1 and 40),
  created_at timestamptz not null default now(),
  unique(room_id,round_no,player_id)
);

create table if not exists public.game_votes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  round_no integer not null,
  voter_id uuid not null references public.game_players(id) on delete cascade,
  target_player_id uuid not null references public.game_players(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(room_id,round_no,voter_id),
  check(voter_id <> target_player_id)
);

alter table public.game_rooms enable row level security;
alter table public.game_players enable row level security;
alter table public.game_clues enable row level security;
alter table public.game_votes enable row level security;

-- No direct table access from browser clients. All reads/writes go through
-- SECURITY DEFINER RPC functions which return only player-safe information.
revoke all on public.game_rooms, public.game_players, public.game_clues, public.game_votes from anon, authenticated;

create or replace function public.create_game_room(p_name text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_code text; v_room uuid; v_name text:=btrim(p_name);
begin
 if v_uid is null then raise exception 'Please sign in first'; end if;
 if v_name is null or char_length(v_name) not between 1 and 18 then raise exception 'Name must be 1–18 characters'; end if;
 loop
   v_code:=upper(substr(encode(gen_random_bytes(4),'hex'),1,4));
   exit when not exists(select 1 from game_rooms where code=v_code);
 end loop;
 insert into game_rooms(code,host_id) values(v_code,v_uid) returning id into v_room;
 insert into game_players(room_id,user_id,display_name) values(v_room,v_uid,v_name);
 return jsonb_build_object('code',v_code);
end $$;

create or replace function public.join_game_room(p_code text,p_name text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_room game_rooms%rowtype; v_name text:=btrim(p_name);
begin
 if v_uid is null then raise exception 'Please sign in first'; end if;
 if v_name is null or char_length(v_name) not between 1 and 18 then raise exception 'Name must be 1–18 characters'; end if;
 select * into v_room from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if v_room.status<>'lobby' then raise exception 'This game has already started'; end if;
 if exists(select 1 from game_players where room_id=v_room.id and user_id=v_uid) then
   return jsonb_build_object('code',v_room.code);
 end if;
 if (select count(*) from game_players where room_id=v_room.id)>=16 then raise exception 'Room is full'; end if;
 if exists(select 1 from game_players where room_id=v_room.id and lower(display_name)=lower(v_name)) then raise exception 'That name is already taken in this room'; end if;
 insert into game_players(room_id,user_id,display_name) values(v_room.id,v_uid,v_name);
 return jsonb_build_object('code',v_room.code);
end $$;

create or replace function public.get_game_state(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); r game_rooms%rowtype; me game_players%rowtype; v_players jsonb; v_clues jsonb; v_last jsonb; v_word text;
begin
 select * into r from game_rooms where code=upper(btrim(p_code));
 if not found then raise exception 'Room not found'; end if;
 select * into me from game_players where room_id=r.id and user_id=v_uid;
 if not found then raise exception 'You are not a member of this room'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',p.id,'name',p.display_name,'is_host',(p.user_id=r.host_id),'is_out',p.is_out,
   'revealed_role',case when p.is_out then p.role else null end
 ) order by p.joined_at),'[]'::jsonb) into v_players from game_players p where p.room_id=r.id;
 select coalesce(jsonb_agg(jsonb_build_object('player_id',c.player_id,'player_name',p.display_name,'clue',c.clue)
   order by c.created_at),'[]'::jsonb) into v_clues
 from game_clues c join game_players p on p.id=c.player_id
 where c.room_id=r.id and c.round_no=r.round_no;
 select jsonb_build_object('id',p.id,'name',p.display_name,'role',p.role,
   'word',case when p.role='villager' then r.secret_word when p.role='undercover' then r.undercover_word
               when p.role='imposter' and r.show_topic then r.topic else 'NO WORD' end)
 into v_last from game_players p where p.id=r.last_eliminated_id;
 v_word:=case when me.role='villager' then r.secret_word when me.role='undercover' then r.undercover_word
              when me.role='imposter' and r.show_topic then upper(r.topic) else 'NO WORD' end;
 return jsonb_build_object(
  'code',r.code,'status',r.status,'round_no',r.round_no,'topic',r.topic,
  'players',v_players,'clues',v_clues,
  'me',jsonb_build_object('player_id',me.id,'name',me.display_name,'is_host',(me.user_id=r.host_id),
      'is_out',me.is_out,'role',case when r.status<>'lobby' then me.role else null end,
      'word',case when r.status<>'lobby' then v_word else null end,
      'has_voted',exists(select 1 from game_votes where room_id=r.id and round_no=r.round_no and voter_id=me.id)),
  'last_eliminated',v_last,'winner',r.winner,
  'secret_word',case when r.status='finished' then r.secret_word else null end
 );
end $$;

create or replace function public.start_game_round(
 p_code text,p_imposters integer,p_undercovers integer,p_secret_word text,
 p_undercover_word text,p_topic text,p_show_topic boolean default true
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype; v_count integer; v_ids uuid[]; i integer;
begin
 select * into r from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.host_id<>auth.uid() then raise exception 'Only the host can start the game'; end if;
 if r.status<>'lobby' then raise exception 'Game has already started'; end if;
 select count(*) into v_count from game_players where room_id=r.id;
 if v_count<3 then raise exception 'At least three players are required'; end if;
 if p_imposters<1 or p_imposters>3 or p_undercovers<0 or p_undercovers>1 or p_imposters+p_undercovers>=v_count then
   raise exception 'Invalid role counts for this room size';
 end if;
 if length(trim(p_secret_word))=0 or length(trim(p_undercover_word))=0 then raise exception 'Missing words'; end if;
 update game_players set role='villager',is_out=false where room_id=r.id;
 select array_agg(id order by random()) into v_ids from game_players where room_id=r.id;
 for i in 1..p_imposters loop update game_players set role='imposter' where id=v_ids[i]; end loop;
 for i in 1..p_undercovers loop update game_players set role='undercover' where id=v_ids[p_imposters+i]; end loop;
 update game_rooms set status='clues',round_no=1,topic=left(p_topic,30),difficulty=null,
   secret_word=left(p_secret_word,60),undercover_word=left(p_undercover_word,60),
   show_topic=coalesce(p_show_topic,true),winner=null,last_eliminated_id=null where id=r.id;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.submit_game_clue(p_code text,p_clue text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype; me game_players%rowtype; v_clue text:=btrim(p_clue);
begin
 select * into r from game_rooms where code=upper(btrim(p_code));
 if not found then raise exception 'Room not found'; end if;
 select * into me from game_players where room_id=r.id and user_id=auth.uid();
 if not found then raise exception 'Not a room member'; end if;
 if r.status<>'clues' then raise exception 'Clues are not being collected'; end if;
 if me.is_out then raise exception 'Eliminated players cannot submit clues'; end if;
 if v_clue is null or char_length(v_clue) not between 1 and 40 then raise exception 'Clue must be 1–40 characters'; end if;
 insert into game_clues(room_id,round_no,player_id,clue) values(r.id,r.round_no,me.id,v_clue);
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.start_game_voting(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype;
begin
 select * into r from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.host_id<>auth.uid() then raise exception 'Only the host can start voting'; end if;
 if r.status<>'clues' then raise exception 'Not in the clue phase'; end if;
 update game_rooms set status='voting' where id=r.id;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.cast_game_vote(p_code text,p_target uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype; me game_players%rowtype; target game_players%rowtype;
begin
 select * into r from game_rooms where code=upper(btrim(p_code));
 if not found then raise exception 'Room not found'; end if;
 if r.status<>'voting' then raise exception 'Voting is not open'; end if;
 select * into me from game_players where room_id=r.id and user_id=auth.uid();
 if not found or me.is_out then raise exception 'You cannot vote'; end if;
 select * into target from game_players where id=p_target and room_id=r.id and not is_out;
 if not found then raise exception 'That player is not eligible'; end if;
 insert into game_votes(room_id,round_no,voter_id,target_player_id) values(r.id,r.round_no,me.id,target.id);
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.resolve_game_vote(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype; v_alive integer; v_votes integer; v_top integer; v_target uuid; v_role text;
 v_imposters integer; v_villagers integer; v_under integer;
begin
 select * into r from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.host_id<>auth.uid() then raise exception 'Only the host can resolve voting'; end if;
 if r.status<>'voting' then raise exception 'Not in voting phase'; end if;
 select count(*) into v_alive from game_players where room_id=r.id and not is_out;
 select count(*) into v_votes from game_votes where room_id=r.id and round_no=r.round_no;
 if v_votes<v_alive then raise exception 'Wait for every active player to vote'; end if;
 select max(n) into v_top from (select count(*) n from game_votes where room_id=r.id and round_no=r.round_no group by target_player_id) s;
 select target_player_id into v_target from game_votes where room_id=r.id and round_no=r.round_no
 group by target_player_id having count(*)=v_top limit 1;
 if (select count(*) from (select target_player_id from game_votes where room_id=r.id and round_no=r.round_no group by target_player_id having count(*)=v_top) ties)>1 then
   delete from game_votes where room_id=r.id and round_no=r.round_no;
   return jsonb_build_object('tie',true);
 end if;
 update game_players set is_out=true where id=v_target returning role into v_role;
 select count(*) filter(where role='imposter' and not is_out),
        count(*) filter(where role='villager' and not is_out),
        count(*) filter(where role='undercover' and not is_out)
 into v_imposters,v_villagers,v_under from game_players where room_id=r.id;
 update game_rooms set status=case
   when v_imposters=0 then 'finished'
   when v_imposters>=v_villagers+v_under then 'finished'
   else 'results' end,
   winner=case when v_imposters=0 then 'Villagers win!'
               when v_imposters>=v_villagers+v_under then 'Imposters win!'
               else null end,
   last_eliminated_id=v_target where id=r.id;
 return jsonb_build_object('tie',false,'eliminated',v_target,'role',v_role);
end $$;

create or replace function public.continue_game_round(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype;
begin
 select * into r from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.host_id<>auth.uid() then raise exception 'Only the host can continue'; end if;
 if r.status<>'results' then raise exception 'There is no round result to continue'; end if;
 update game_rooms set status='clues',round_no=round_no+1 where id=r.id;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.reset_game_room(p_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r game_rooms%rowtype;
begin
 select * into r from game_rooms where code=upper(btrim(p_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.host_id<>auth.uid() then raise exception 'Only the host can reset the room'; end if;
 if r.status<>'finished' then raise exception 'The game is not finished'; end if;
 delete from game_clues where room_id=r.id; delete from game_votes where room_id=r.id;
 update game_players set role=null,is_out=false where room_id=r.id;
 update game_rooms set status='lobby',round_no=1,topic=null,secret_word=null,undercover_word=null,winner=null,last_eliminated_id=null where id=r.id;
 return jsonb_build_object('ok',true);
end $$;

-- Only authenticated users (including anonymous-auth users) can call these RPCs.
grant execute on function public.create_game_room(text) to authenticated;
grant execute on function public.join_game_room(text,text) to authenticated;
grant execute on function public.get_game_state(text) to authenticated;
grant execute on function public.start_game_round(text,integer,integer,text,text,text,boolean) to authenticated;
grant execute on function public.submit_game_clue(text,text) to authenticated;
grant execute on function public.start_game_voting(text) to authenticated;
grant execute on function public.cast_game_vote(text,uuid) to authenticated;
grant execute on function public.resolve_game_vote(text) to authenticated;
grant execute on function public.continue_game_round(text) to authenticated;
grant execute on function public.reset_game_room(text) to authenticated;

-- Prevent PUBLIC/anon execution; authenticated grants above are explicit.
revoke all on function public.create_game_room(text) from public, anon;
revoke all on function public.join_game_room(text,text) from public, anon;
revoke all on function public.get_game_state(text) from public, anon;
revoke all on function public.start_game_round(text,integer,integer,text,text,text,boolean) from public, anon;
revoke all on function public.submit_game_clue(text,text) from public, anon;
revoke all on function public.start_game_voting(text) from public, anon;
revoke all on function public.cast_game_vote(text,uuid) from public, anon;
revoke all on function public.resolve_game_vote(text) from public, anon;
revoke all on function public.continue_game_round(text) from public, anon;
revoke all on function public.reset_game_room(text) from public, anon;

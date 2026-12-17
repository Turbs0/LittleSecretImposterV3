
-- Run this entire file in Supabase Dashboard -> SQL Editor.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-zA-Z0-9_]{3,20}$'),
  display_name text,
  name_gradient text,
  coins integer not null default 0 check (coins >= 0),
  owned_cosmetics text[] not null default '{}',
  equipped_cosmetic text,
  is_owner boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles readable by owner" on public.profiles;
create policy "profiles readable by owner" on public.profiles for select to authenticated using (auth.uid() = id);

create or replace function public.create_profile_for_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare requested_username text;
begin
  requested_username := lower(coalesce(new.raw_user_meta_data->>'username',''));
  if requested_username !~ '^[a-zA-Z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 letters, numbers or underscores';
  end if;
  insert into public.profiles(id, username, display_name)
  values(new.id, requested_username, requested_username);
  return new;
end; $$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert on auth.users
for each row execute procedure public.create_profile_for_user();

create or replace function public.buy_cosmetic(cosmetic_id text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare price integer;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  price := case cosmetic_id when 'aurora' then 250 when 'sunset' then 250 when 'royal' then 400 when 'gold' then 600 else null end;
  if price is null then raise exception 'Unknown cosmetic'; end if;
  update profiles set coins=coins-price, owned_cosmetics=array_append(owned_cosmetics,cosmetic_id)
  where id=auth.uid() and coins >= price and not (cosmetic_id = any(owned_cosmetics));
  if not found then raise exception 'Not enough coins or already owned'; end if;
  return jsonb_build_object('ok',true);
end; $$;

create or replace function public.equip_cosmetic(cosmetic_id text)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  update profiles set equipped_cosmetic=cosmetic_id
  where id=auth.uid() and cosmetic_id = any(owned_cosmetics);
  if not found then raise exception 'You do not own that cosmetic'; end if;
  return jsonb_build_object('ok',true);
end; $$;

create table if not exists public.match_rewards (
  match_code text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null,
  created_at timestamptz not null default now(),
  primary key(match_code,user_id)
);
alter table public.match_rewards enable row level security;
revoke all on public.match_rewards from anon, authenticated;
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from anon, authenticated;
revoke all on function public.buy_cosmetic(text) from public;
revoke all on function public.equip_cosmetic(text) from public;
grant execute on function public.buy_cosmetic(text) to authenticated;
grant execute on function public.equip_cosmetic(text) to authenticated;

create or replace function public.award_game_coins(p_target_user_id uuid, p_reward_amount integer, p_match_code text)
returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required'; end if;
  if p_reward_amount not in (50,100) then raise exception 'Invalid reward'; end if;
  insert into match_rewards(match_code,user_id,amount)
  values(p_match_code,p_target_user_id,p_reward_amount)
  on conflict do nothing;
  if found then
    update profiles set coins=coins+p_reward_amount where id=p_target_user_id;
  end if;
end; $$;
revoke all on function public.award_game_coins(uuid,integer,text) from public, anon, authenticated;
grant execute on function public.award_game_coins(uuid,integer,text) to service_role;

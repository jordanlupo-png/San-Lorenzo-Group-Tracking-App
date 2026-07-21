-- ============================================================
-- San Lorenzo International Group — Sign-up & Strikes tracker
-- Run this entire file once in Supabase: Project > SQL Editor > New query
-- ============================================================

create extension if not exists "uuid-ossp";

-- ---------- PLAYERS ----------
create table if not exists players (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  phone text not null unique,
  status text not null default 'active',          -- active | suspended | expelled
  suspension_until date,
  suspension_count int not null default 0,
  no_show_count int not null default 0,
  late_count int not null default 0,
  no_pay_count int not null default 0,
  late_dropout_count int not null default 0,
  problem_count int not null default 0,
  expulsion_reason text,
  created_at timestamptz not null default now()
);

-- ---------- ADMINS (one row per Supabase Auth user who is an admin) ----------
create table if not exists admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

-- ---------- GAMES ----------
create table if not exists games (
  id uuid primary key default uuid_generate_v4(),
  game_date date not null,
  day_label text not null,                          -- 'Tuesday' | 'Thursday'
  max_players int not null default 14,
  friend_add_at timestamptz,                         -- when +1s become allowed (default: 8pm night before)
  status text not null default 'open',               -- open | locked | completed
  created_at timestamptz not null default now()
);

-- ---------- SIGNUPS ----------
create table if not exists signups (
  id uuid primary key default uuid_generate_v4(),
  game_id uuid not null references games(id) on delete cascade,
  player_id uuid references players(id),
  added_by_player_id uuid references players(id),     -- set if this is a friend/+1 added by a member
  is_plus_one boolean not null default false,
  signed_up_at timestamptz not null default now(),
  paid_self_reported boolean not null default false,
  payment_issue boolean not null default false,        -- admin-flagged: didn't actually pay / lied
  attendance_status text not null default 'pending',   -- pending | attended | late | no_show | dropped_out_late | dropped_out_ok | problem
  attendance_note text,
  marked_by uuid references admins(user_id),
  marked_at timestamptz,
  unique (game_id, player_id)
);

-- ---------- RULES CONFIG (single row, editable by admins) ----------
create table if not exists rules_config (
  id int primary key default 1,
  no_show_limit int not null default 2,
  late_limit int not null default 3,
  mixed_offense_limit int not null default 3,          -- combined no_pay + late_dropout strikes
  lateness_minutes int not null default 10,
  friend_add_hour int not null default 20,              -- 8pm night before, 24h clock
  dropout_cutoff_hour int not null default 14,           -- 2pm on game day
  expulsion_suspension_count int not null default 3,
  check (id = 1)
);
insert into rules_config (id) values (1) on conflict (id) do nothing;

-- ============================================================
-- TRIGGER: automatically apply strikes / suspension / expulsion
-- whenever an admin sets attendance_status away from 'pending'
-- or flips payment_issue to true, for the first time.
-- ============================================================
create or replace function apply_attendance_consequences()
returns trigger as $$
declare
  cfg rules_config%rowtype;
  new_no_show int; new_late int; new_pay int; new_dropout int; new_problem int;
  cur_status text; cur_susp_count int;
begin
  select * into cfg from rules_config where id = 1;

  if NEW.player_id is null then
    return NEW; -- guests without a linked profile aren't tracked
  end if;

  -- Only act the first time each field transitions (avoid double counting on edits)
  if NEW.attendance_status is distinct from OLD.attendance_status and OLD.attendance_status = 'pending' then
    if NEW.attendance_status = 'no_show' then
      update players set no_show_count = no_show_count + 1 where id = NEW.player_id;
    elsif NEW.attendance_status = 'late' then
      update players set late_count = late_count + 1 where id = NEW.player_id;
    elsif NEW.attendance_status = 'dropped_out_late' then
      update players set late_dropout_count = late_dropout_count + 1 where id = NEW.player_id;
    elsif NEW.attendance_status = 'problem' then
      update players set problem_count = problem_count + 1 where id = NEW.player_id;
    end if;
  end if;

  if NEW.payment_issue = true and OLD.payment_issue = false then
    update players set no_pay_count = no_pay_count + 1 where id = NEW.player_id;
  end if;

  -- Re-evaluate suspension / expulsion
  select status, suspension_count, no_show_count, late_count, no_pay_count, late_dropout_count
    into cur_status, cur_susp_count, new_no_show, new_late, new_pay, new_dropout
    from players where id = NEW.player_id;

  if cur_status = 'active' and (
       new_no_show >= cfg.no_show_limit
    or new_late >= cfg.late_limit
    or (new_pay + new_dropout) >= cfg.mixed_offense_limit
  ) then
    update players
      set status = 'suspended',
          suspension_until = current_date + interval '14 days',
          suspension_count = suspension_count + 1,
          -- reset offense counters so the next 2 weeks start clean
          no_show_count = 0, late_count = 0, no_pay_count = 0, late_dropout_count = 0
      where id = NEW.player_id;
  end if;

  select suspension_count into cur_susp_count from players where id = NEW.player_id;
  if cur_susp_count >= cfg.expulsion_suspension_count then
    update players set status = 'expelled', expulsion_reason = 'Third suspension' where id = NEW.player_id and status <> 'expelled';
  end if;

  return NEW;
end;
$$ language plpgsql security definer;

drop trigger if exists trg_attendance_consequences on signups;
create trigger trg_attendance_consequences
  after update of attendance_status, payment_issue on signups
  for each row execute function apply_attendance_consequences();

-- ============================================================
-- RPC FUNCTIONS (called by the public/player app with the anon key)
-- These are the ONLY ways the anon key can write data that matters,
-- keeping business rules enforced server-side.
-- ============================================================

-- Register or fetch a player by phone
create or replace function register_or_login(p_name text, p_phone text)
returns players as $$
declare
  result players;
begin
  select * into result from players where phone = p_phone;
  if not found then
    insert into players (name, phone) values (trim(p_name), trim(p_phone))
    returning * into result;
  end if;
  return result;
end;
$$ language plpgsql security definer;

-- Sign a player (or a friend/+1 credited to a member) up for a game
create or replace function sign_up_for_game(p_game_id uuid, p_player_id uuid, p_is_plus_one boolean, p_added_by uuid)
returns signups as $$
declare
  result signups;
  g games%rowtype;
  p players%rowtype;
begin
  select * into g from games where id = p_game_id;
  if g.status <> 'open' then
    raise exception 'Sign-ups are closed for this game';
  end if;

  select * into p from players where id = p_player_id;
  if p.status = 'expelled' then
    raise exception 'This player has been removed from the group';
  end if;
  if p.status = 'suspended' and p.suspension_until >= current_date then
    raise exception 'Suspended until %', p.suspension_until;
  end if;

  if p_is_plus_one and now() < g.friend_add_at then
    raise exception 'Friends can only be added after 8pm the night before';
  end if;

  insert into signups (game_id, player_id, is_plus_one, added_by_player_id)
  values (p_game_id, p_player_id, p_is_plus_one, p_added_by)
  returning * into result;

  return result;
end;
$$ language plpgsql security definer;

-- Player cancels their own signup
create or replace function cancel_signup(p_signup_id uuid, p_player_id uuid)
returns void as $$
declare
  s signups%rowtype;
  g games%rowtype;
  cfg rules_config%rowtype;
begin
  select * into s from signups where id = p_signup_id;
  if s.player_id <> p_player_id then
    raise exception 'Not your signup';
  end if;
  select * into g from games where id = s.game_id;
  select * into cfg from rules_config where id = 1;

  -- Late drop-out (after cutoff hour on game day) is flagged for admin review
  if current_date = g.game_date and extract(hour from now()) >= cfg.dropout_cutoff_hour then
    update signups set attendance_status = 'dropped_out_late' where id = p_signup_id;
  else
    delete from signups where id = p_signup_id;
  end if;
end;
$$ language plpgsql security definer;

-- Player self-reports they've paid
create or replace function mark_paid(p_signup_id uuid, p_player_id uuid)
returns void as $$
begin
  update signups set paid_self_reported = true
  where id = p_signup_id and player_id = p_player_id;
end;
$$ language plpgsql security definer;

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================
alter table players enable row level security;
alter table games enable row level security;
alter table signups enable row level security;
alter table admins enable row level security;
alter table rules_config enable row level security;

-- Everyone (anon) can read players/games/signups/rules — needed for the public sign-up app.
create policy "public read players" on players for select using (true);
create policy "public read games" on games for select using (true);
create policy "public read signups" on signups for select using (true);
create policy "public read rules" on rules_config for select using (true);

-- Direct table writes are restricted to logged-in admins. Players write only
-- through the RPC functions above (which run as security definer).
create policy "admin write players" on players for update using (auth.role() = 'authenticated');
create policy "admin insert games" on games for insert with check (auth.role() = 'authenticated');
create policy "admin update games" on games for update using (auth.role() = 'authenticated');
create policy "admin update signups" on signups for update using (auth.role() = 'authenticated');
create policy "admin delete signups" on signups for delete using (auth.role() = 'authenticated');
create policy "admin update rules" on rules_config for update using (auth.role() = 'authenticated');
create policy "admin read admins" on admins for select using (auth.role() = 'authenticated');
create policy "admin manage admins" on admins for insert with check (auth.role() = 'authenticated');

-- ============================================================
-- Convenience view: games with live spot counts
-- ============================================================
create or replace view game_spots as
select
  g.*,
  count(s.id) filter (where s.attendance_status not in ('dropped_out_late')) as taken_spots,
  greatest(g.max_players - count(s.id) filter (where s.attendance_status not in ('dropped_out_late')), 0) as spots_left
from games g
left join signups s on s.game_id = g.id
group by g.id;

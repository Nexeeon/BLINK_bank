-- =============================================================================
-- BLINK Digital Bank — Supabase PostgreSQL Schema (Additive Migration Safe)
-- Jalankan script ini di Supabase SQL Editor (https://supabase.com/dashboard)
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Tabel profiles (Users / Nasabah & Admin, terhubung ke auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null,
  account_number text unique,
  role text not null default 'nasabah' check (role in ('nasabah', 'admin', 'analis1', 'analis2')),
  balance bigint not null default 1000000,
  created_at timestamptz not null default now()
);

-- Additive migration safe untuk tabel public.profiles yang sudah ada
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists account_number text;
alter table public.profiles add column if not exists role text not null default 'nasabah';
alter table public.profiles add column if not exists balance bigint not null default 1000000;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles alter column balance set default 1000000;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('nasabah', 'admin', 'analis1', 'analis2'));

create unique index if not exists profiles_email_unique_idx
  on public.profiles (lower(email))
  where email is not null;

create unique index if not exists profiles_account_number_unique_idx
  on public.profiles (account_number)
  where account_number is not null;

-- 2. Tabel credit_applications (Pengajuan Kredit Nasabah)
create table if not exists public.credit_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  applicant_name text not null,
  occupation text not null,
  monthly_income numeric not null,
  dependents integer not null default 0,
  loan_amount numeric not null,
  tenor_months integer not null,
  purpose text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Additive: Tambah kolom due_day pada credit_applications tanpa mengubah kolom lama
alter table public.credit_applications
  add column if not exists due_day smallint not null default 10
  check (due_day in (1, 5, 10, 15, 20, 25));

-- 3. Tabel transactions (Sinkronisasi Transaksi Perbankan)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  amount numeric not null,
  created_at timestamptz not null default now()
);

-- 4. Tabel Additive Baru: credit_accounts (Fasilitas Kredit Aktif & Status Blokir)
create table if not exists public.credit_accounts (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references public.credit_applications(id) on delete set null,
  user_id uuid references public.profiles(id) on delete cascade,
  borrower_name text not null,
  loan_amount numeric not null,
  tenor_months integer not null,
  monthly_installment numeric not null,
  due_day smallint not null default 10 check (due_day in (1, 5, 10, 15, 20, 25)),
  due_day_locked boolean not null default true,
  is_monitored boolean not null default true,
  account_status varchar(20) not null default 'ACTIVE' check (account_status in ('ACTIVE', 'BLOCKED')),
  blocked_at timestamptz,
  blocked_by text,
  block_reason text,
  created_at timestamptz not null default now()
);

-- 5. Tabel Additive Baru: credit_bills (Siklus Tagihan Bulanan Bertenggat)
create table if not exists public.credit_bills (
  id uuid primary key default gen_random_uuid(),
  credit_account_id uuid not null references public.credit_accounts(id) on delete cascade,
  billing_month char(7) not null,
  due_date date not null,
  amount numeric not null,
  status varchar(20) not null default 'OPEN' check (status in ('OPEN', 'PAID', 'MISSED')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (credit_account_id, billing_month)
);

-- 6. Tabel Additive Baru: audit_logs (Catatan Aksi Admin & Pembayaran)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  actor_id text not null,
  target_id text not null,
  reason text not null,
  created_at timestamptz not null default now()
);

-- Trigger otomatis untuk memperbarui updated_at pada credit_applications
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_credit_applications_updated_at on public.credit_applications;
create trigger trg_credit_applications_updated_at
  before update on public.credit_applications
  for each row
  execute function public.handle_updated_at();

-- 7. Sumber Waktu Tunggal Server (Asia/Jakarta) & Fungsi Validasi Server
create or replace function public.get_app_server_date()
returns date
language sql
stable
as $$
  select (now() at time zone 'Asia/Jakarta')::date;
$$;

create or replace function public.pay_credit_bill(
  p_bill_id uuid,
  p_actor_id text default 'nasabah'
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_bill public.credit_bills%rowtype;
  v_acc public.credit_accounts%rowtype;
begin
  select * into v_bill from public.credit_bills where id = p_bill_id;
  if not found then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Tagihan tidak ditemukan.');
  end if;

  select * into v_acc from public.credit_accounts where id = v_bill.credit_account_id;
  if not found then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Akun kredit tidak ditemukan.');
  end if;

  if v_acc.account_status = 'BLOCKED' then
    return jsonb_build_object('status', 403, 'ok', false, 'message', 'Akun fasilitas kredit sedang diblokir.');
  end if;

  if v_bill.status <> 'OPEN' then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Tagihan tidak dalam status OPEN.');
  end if;

  if v_today > v_bill.due_date then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Pembayaran mandiri ditutup karena melewati tanggal tenggat.');
  end if;

  update public.credit_bills
     set status = 'PAID', paid_at = now()
   where id = p_bill_id;

  insert into public.audit_logs (action, actor_id, target_id, reason)
  values ('PAY_BILL', p_actor_id, p_bill_id::text, 'Pembayaran tagihan siklus ' || v_bill.billing_month);

  return jsonb_build_object('status', 200, 'ok', true, 'message', 'Tagihan berhasil dibayar.');
end;
$$;

create or replace function public.admin_toggle_credit_monitoring(
  p_account_id uuid,
  p_is_monitored boolean,
  p_actor_id text,
  p_actor_role text default 'nasabah',
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
as $$
begin
  if p_actor_role <> 'admin' then
    return jsonb_build_object('status', 403, 'ok', false, 'message', 'Hanya admin yang diizinkan.');
  end if;

  update public.credit_accounts
     set is_monitored = p_is_monitored
   where id = p_account_id;

  if not found then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Akun kredit tidak ditemukan.');
  end if;

  insert into public.audit_logs (action, actor_id, target_id, reason)
  values (
    'TOGGLE_MONITORING',
    p_actor_id,
    p_account_id::text,
    coalesce(nullif(trim(p_reason), ''), case when p_is_monitored then 'Aktifkan pantauan rutin' else 'Nonaktifkan pantauan rutin' end)
  );

  return jsonb_build_object('status', 200, 'ok', true, 'message', 'Status pantauan diperbarui.');
end;
$$;

create or replace function public.admin_block_credit_account(
  p_account_id uuid,
  p_actor_id text,
  p_actor_role text default 'nasabah',
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_oldest_due date;
  v_threshold date;
begin
  if p_actor_role <> 'admin' then
    return jsonb_build_object('status', 403, 'ok', false, 'message', 'Hanya admin yang diizinkan.');
  end if;

  if length(trim(coalesce(p_reason, ''))) = 0 then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Alasan pemblokiran wajib diisi.');
  end if;

  select min(due_date)
    into v_oldest_due
    from public.credit_bills
   where credit_account_id = p_account_id
     and status <> 'PAID'
     and due_date < v_today;

  if v_oldest_due is null then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Tidak ada tunggakan aktif.');
  end if;

  v_threshold := (v_oldest_due + interval '3 months')::date;
  if v_today <= v_threshold then
    return jsonb_build_object('status', 422, 'ok', false, 'message', 'Belum melewati batas tunggakan 3 bulan.');
  end if;

  update public.credit_accounts
     set account_status = 'BLOCKED',
         blocked_at = now(),
         blocked_by = p_actor_id,
         block_reason = trim(p_reason)
   where id = p_account_id;

  insert into public.audit_logs (action, actor_id, target_id, reason)
  values ('BLOCK_ACCOUNT', p_actor_id, p_account_id::text, trim(p_reason));

  return jsonb_build_object('status', 200, 'ok', true, 'message', 'Akun berhasil diblokir secara manual.');
end;
$$;

-- 8. Row Level Security (RLS) Policy
alter table public.profiles enable row level security;
alter table public.credit_applications enable row level security;
alter table public.transactions enable row level security;
alter table public.credit_accounts enable row level security;
alter table public.credit_bills enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "Allow all access on profiles" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;

create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Allow all access on credit_applications" on public.credit_applications;
create policy "Allow all access on credit_applications"
  on public.credit_applications for all using (true) with check (true);

drop policy if exists "Allow all access on transactions" on public.transactions;
create policy "Allow all access on transactions"
  on public.transactions for all using (true) with check (true);

drop policy if exists "Allow all access on credit_accounts" on public.credit_accounts;
create policy "Allow all access on credit_accounts"
  on public.credit_accounts for all using (true) with check (true);

drop policy if exists "Allow all access on credit_bills" on public.credit_bills;
create policy "Allow all access on credit_bills"
  on public.credit_bills for all using (true) with check (true);

drop policy if exists "Allow all access on audit_logs" on public.audit_logs;
create policy "Allow all access on audit_logs"
  on public.audit_logs for all using (true) with check (true);

-- 9. Akun Simulasi Lintas Perangkat (Supabase RPC)
create extension if not exists pgcrypto;

create table if not exists public.sim_accounts (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  full_name text not null,
  nik text,
  phone text,
  role text not null default 'nasabah',
  balance bigint not null default 50000,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists sim_accounts_identifier_uidx
  on public.sim_accounts (lower(identifier));

alter table public.sim_accounts enable row level security;

create or replace function public.sim_register(
  p_identifier text,
  p_password text,
  p_full_name text,
  p_nik text default null,
  p_phone text default null,
  p_balance bigint default 50000
)
returns table (
  id uuid,
  identifier text,
  full_name text,
  role text,
  balance bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := lower(trim(p_identifier));
begin
  if length(v_id) < 3 then
    raise exception 'Identifier minimal 3 karakter';
  end if;
  if length(p_password) < 6 then
    raise exception 'Kata sandi minimal 6 karakter';
  end if;

  return query
  insert into public.sim_accounts (
    identifier,
    full_name,
    nik,
    phone,
    role,
    balance,
    password_hash
  )
  values (
    v_id,
    trim(p_full_name),
    p_nik,
    p_phone,
    'nasabah',
    greatest(coalesce(p_balance, 50000), 10000),
    crypt(p_password, gen_salt('bf'))
  )
  returning
    sim_accounts.id,
    sim_accounts.identifier,
    sim_accounts.full_name,
    sim_accounts.role,
    sim_accounts.balance;
end;
$$;

create or replace function public.sim_login(
  p_identifier text,
  p_password text
)
returns table (
  id uuid,
  identifier text,
  full_name text,
  role text,
  balance bigint
)
language sql
security definer
set search_path = public
as $$
  select
    a.id,
    a.identifier,
    a.full_name,
    a.role,
    a.balance
  from public.sim_accounts a
  where lower(a.identifier) = lower(trim(p_identifier))
    and a.password_hash = crypt(p_password, a.password_hash)
  limit 1;
$$;

create or replace function public.sim_get_account(p_id uuid)
returns table (
  id uuid,
  identifier text,
  full_name text,
  role text,
  balance bigint
)
language sql
security definer
set search_path = public
as $$
  select
    a.id,
    a.identifier,
    a.full_name,
    a.role,
    a.balance
  from public.sim_accounts a
  where a.id = p_id
  limit 1;
$$;

create or replace function public.sim_update_balance(
  p_id uuid,
  p_balance bigint
)
returns table (
  id uuid,
  balance bigint
)
language sql
security definer
set search_path = public
as $$
  update public.sim_accounts
     set balance = greatest(p_balance, 0)
   where id = p_id
  returning sim_accounts.id, sim_accounts.balance;
$$;

create or replace function public.sim_update_profile(
  p_id uuid,
  p_full_name text,
  p_new_password text default null
)
returns table (
  id uuid,
  identifier text,
  full_name text,
  role text,
  balance bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_new_password is not null and length(p_new_password) > 0 and length(p_new_password) < 6 then
    raise exception 'Kata sandi minimal 6 karakter';
  end if;

  return query
  update public.sim_accounts
     set full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
         password_hash = case
           when p_new_password is not null and length(p_new_password) >= 6
             then crypt(p_new_password, gen_salt('bf'))
           else password_hash
         end
   where id = p_id
  returning
    sim_accounts.id,
    sim_accounts.identifier,
    sim_accounts.full_name,
    sim_accounts.role,
    sim_accounts.balance;
end;
$$;

grant execute on function public.sim_register(text, text, text, text, text, bigint) to anon, authenticated;
grant execute on function public.sim_login(text, text) to anon, authenticated;
grant execute on function public.sim_get_account(uuid) to anon, authenticated;
grant execute on function public.sim_update_balance(uuid, bigint) to anon, authenticated;
grant execute on function public.sim_update_profile(uuid, text, text) to anon, authenticated;

insert into public.sim_accounts (identifier, full_name, role, balance, password_hash)
values
  ('analis1', 'Analis Kredit 1', 'admin', 1000000, crypt('analis123', gen_salt('bf'))),
  ('analis2', 'Analis Kredit 2', 'admin', 1000000, crypt('analis123', gen_salt('bf')))
on conflict (lower(identifier)) do nothing;

-- =============================================================================
-- BLINK Digital Bank — Supabase PostgreSQL Schema
-- Jalankan script ini di Supabase SQL Editor (https://supabase.com/dashboard)
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Tabel profiles (Users / Nasabah & Admin)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  account_number text unique,
  role text not null default 'nasabah' check (role in ('nasabah', 'admin')),
  balance numeric not null default 0,
  created_at timestamptz not null default now()
);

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

-- 3. Tabel transactions (Sinkronisasi Transaksi Perbankan)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  amount numeric not null,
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

-- 4. Row Level Security (RLS) Policy (Permissive untuk simulasi/development)
alter table public.profiles enable row level security;
alter table public.credit_applications enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "Allow all access on profiles" on public.profiles;
create policy "Allow all access on profiles"
  on public.profiles
  for all
  using (true)
  with check (true);

drop policy if exists "Allow all access on credit_applications" on public.credit_applications;
create policy "Allow all access on credit_applications"
  on public.credit_applications
  for all
  using (true)
  with check (true);

drop policy if exists "Allow all access on transactions" on public.transactions;
create policy "Allow all access on transactions"
  on public.transactions
  for all
  using (true)
  with check (true);

-- 5. Seed Data Default (1 Akun Nasabah & 2 Akun Admin Analis)
insert into public.profiles (id, full_name, account_number, role, balance)
values
  ('11111111-1111-4111-8111-111111111111', 'Budi Santoso', '8800123456', 'nasabah', 2500000),
  ('22222222-2222-4222-8222-222222222222', 'Analis Kredit 1', 'analis1', 'admin', 0),
  ('33333333-3333-4333-8333-333333333333', 'Analis Kredit 2', 'analis2', 'admin', 0)
on conflict (account_number) do nothing;


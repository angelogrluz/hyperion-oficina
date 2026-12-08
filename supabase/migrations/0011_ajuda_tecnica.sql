-- Ajuda técnica (diagnostic assistant): conversations per obra, the workshop's own fault/fix cases and a daily
-- message counter. These tables are NOT part of save_company_state, so the whole-company save never touches them.
-- Rows are written only by the edge function «ajuda-tecnica» (service role); members can read their own company.
-- No foreign key to orders on purpose: the whole-company save deletes and re-inserts orders.

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  order_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  technician text not null default '',
  images int not null default 0,
  sources jsonb not null default '[]'::jsonb,
  model text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ai_messages_order on public.ai_messages (company_id, order_id, created_at);

create table if not exists public.ai_cases (
  company_id uuid not null references public.companies (id) on delete cascade,
  order_id text not null,
  order_number text not null default '',
  brand text not null default '',
  model text not null default '',
  engine text not null default '',
  engine_code text not null default '',
  fuel text not null default '',
  year int,
  codes text not null default '',
  fault text not null default '',
  fix text not null default '',
  technician text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, order_id)
);
create index if not exists ai_cases_vehicle on public.ai_cases (company_id, lower(brand), lower(model));

create table if not exists public.ai_usage (
  company_id uuid not null references public.companies (id) on delete cascade,
  day date not null,
  messages int not null default 0,
  primary key (company_id, day)
);

alter table public.ai_messages enable row level security;
alter table public.ai_cases enable row level security;
alter table public.ai_usage enable row level security;

drop policy if exists ai_messages_read on public.ai_messages;
create policy ai_messages_read on public.ai_messages for select to authenticated
  using (company_id in (select public.current_company_ids()));
drop policy if exists ai_cases_read on public.ai_cases;
create policy ai_cases_read on public.ai_cases for select to authenticated
  using (company_id in (select public.current_company_ids()));
drop policy if exists ai_usage_read on public.ai_usage;
create policy ai_usage_read on public.ai_usage for select to authenticated
  using (company_id in (select public.current_company_ids()));

revoke insert, update, delete on public.ai_messages, public.ai_cases, public.ai_usage from anon, authenticated;

-- One more message for the company today (Lisbon day). Called by the edge function only.
create or replace function public.ai_bump_usage(p_company uuid)
returns int
language sql
security definer
set search_path = public
as $$
  insert into public.ai_usage (company_id, day, messages)
  values (p_company, (now() at time zone 'Europe/Lisbon')::date, 1)
  on conflict (company_id, day) do update set messages = public.ai_usage.messages + 1
  returning messages;
$$;
revoke all on function public.ai_bump_usage(uuid) from public, anon, authenticated;
grant execute on function public.ai_bump_usage(uuid) to service_role;

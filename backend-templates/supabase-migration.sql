-- ============================================================================
-- Atoll BYOB Sync — Supabase PostgreSQL Migration (Idempotent)
-- Cole e execute este script inteiro no SQL Editor do seu projeto Supabase.
-- ============================================================================

-- 1. Sequence monotônica para paginação incremental (server_seq)
create sequence if not exists public.vault_records_seq;

-- 2. Tabela única de registros sincronizados (inclui entidades e metadados E2EE)
create table if not exists public.vault_records (
  user_id uuid not null default auth.uid(),
  id text not null,
  entity_type text not null check (entity_type in ('island', 'island_tab', 'bookmark', 'e2ee_meta')),
  updated_at bigint not null,
  deleted_at bigint,
  encrypted boolean not null default false,
  payload text not null,
  server_seq bigint not null default nextval('public.vault_records_seq'),
  primary key (user_id, id)
);

-- 3. Índice composto para pull incremental rápido por usuário
create index if not exists idx_vault_records_user_seq
  on public.vault_records (user_id, server_seq asc);

-- 4. Trigger LWW (Last-Write-Wins + Tombstone precedence) e atualização de server_seq
create or replace function public.atoll_vault_records_lww()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.server_seq := nextval('public.vault_records_seq');
    return new;
  end if;

  -- Em UPDATE, nunca permite regredir para um updated_at mais antigo.
  -- Em caso de empate de timestamp, tombstones (deleted_at IS NOT NULL) prevalecem.
  if (
    new.updated_at < old.updated_at
    or (
      new.updated_at = old.updated_at
      and old.deleted_at is not null
      and new.deleted_at is null
    )
  ) then
    new.entity_type := old.entity_type;
    new.updated_at := old.updated_at;
    new.deleted_at := old.deleted_at;
    new.encrypted := old.encrypted;
    new.payload := old.payload;
    new.server_seq := old.server_seq;
    return new;
  end if;

  new.server_seq := nextval('public.vault_records_seq');
  return new;
end;
$$;

drop trigger if exists trg_vault_records_lww on public.vault_records;

create trigger trg_vault_records_lww
  before insert or update on public.vault_records
  for each row
  execute function public.atoll_vault_records_lww();

-- 5. Row Level Security (RLS) estrito por usuário autenticado
alter table public.vault_records enable row level security;

drop policy if exists "atoll_vault_select_own" on public.vault_records;
create policy "atoll_vault_select_own"
  on public.vault_records
  for select
  using (auth.uid() = user_id);

drop policy if exists "atoll_vault_insert_own" on public.vault_records;
create policy "atoll_vault_insert_own"
  on public.vault_records
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "atoll_vault_update_own" on public.vault_records;
create policy "atoll_vault_update_own"
  on public.vault_records
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "atoll_vault_delete_own" on public.vault_records;
create policy "atoll_vault_delete_own"
  on public.vault_records
  for delete
  using (auth.uid() = user_id);

-- 6. Publicação no Supabase Realtime (idempotente)
do $$
begin
  if exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'vault_records'
  ) then
    alter publication supabase_realtime add table public.vault_records;
  end if;
end
$$;

create extension if not exists pgcrypto;

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  file_hash text unique,
  mime_type text,
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  page_count integer not null default 0 check (page_count >= 0),
  parser_name text,
  parser_version text,
  parse_error text,
  parsed_at timestamptz,
  status text not null default 'processing'
    check (status in ('processing', 'pending_review', 'published', 'failed')),
  uploaded_by text,
  course_id text,
  lesson_order integer check (lesson_order is null or lesson_order > 0),
  lesson_title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration an toàn cho bảng documents đã tồn tại.
alter table public.documents add column if not exists mime_type text;
alter table public.documents add column if not exists parser_name text;
alter table public.documents add column if not exists parser_version text;
alter table public.documents add column if not exists parse_error text;
alter table public.documents add column if not exists parsed_at timestamptz;
alter table public.documents add column if not exists storage_bucket text;
alter table public.documents add column if not exists storage_path text;
alter table public.documents add column if not exists original_file_available boolean
  not null default false;
alter table public.documents add column if not exists course_id text;
alter table public.documents add column if not exists lesson_order integer;
alter table public.documents add column if not exists lesson_title text;

create table if not exists public.raw_document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  page_number integer not null check (page_number > 0),
  chunk_index integer not null default 0 check (chunk_index >= 0),
  markdown text not null,
  char_count integer not null default 0 check (char_count >= 0),
  metadata jsonb not null default '{}'::jsonb,
  parser_name text not null default 'pymupdf4llm',
  created_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    to_tsvector('simple', coalesce(markdown, ''))
  ) stored,
  unique (document_id, page_number, chunk_index)
);

create table if not exists public.content_drafts (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  title text not null,
  summary text not null,
  citations jsonb not null default '[]'::jsonb,
  source_page_start integer,
  source_page_end integer,
  confidence numeric(5, 4) check (confidence between 0 and 1),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'rejected')),
  teacher_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (document_id, version)
);

-- Migration an toàn cho database đã tạo bằng phiên bản cũ.
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'content_drafts'
      and column_name = 'topic_title'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'content_drafts'
      and column_name = 'title'
  ) then
    alter table public.content_drafts rename column topic_title to title;
  end if;
end
$$;

update public.documents d
set
  course_id = coalesce(d.course_id, 'default-course'),
  lesson_order = coalesce(
    d.lesson_order,
    nullif(
      substring(d.file_name from '[Dd][Aa][Yy][ _-]*([0-9]+)'),
      ''
    )::integer
  ),
  lesson_title = coalesce(
    d.lesson_title,
    (
      select cd.title
      from public.content_drafts cd
      where cd.document_id = d.id
      order by
        case when cd.status = 'approved' then 0 else 1 end,
        cd.version desc
      limit 1
    ),
    regexp_replace(d.file_name, '\.pdf$', '', 'i')
  )
where
  d.course_id is null
  or d.lesson_order is null
  or d.lesson_title is null;

create table if not exists public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  draft_id uuid not null references public.content_drafts(id) on delete cascade,
  chunk_index integer not null default 0,
  title text not null,
  content text not null,
  citation jsonb not null default '{}'::jsonb,
  approved_by text,
  created_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(content, ''))
  ) stored,
  unique (draft_id, chunk_index)
);

create index if not exists idx_documents_status
  on public.documents(status);

alter table public.documents add column if not exists file_hash text;
create unique index if not exists idx_documents_file_hash_unique
  on public.documents(file_hash) where file_hash is not null;

create index if not exists idx_documents_storage_path
  on public.documents(storage_path)
  where storage_path is not null;

create index if not exists idx_documents_course_lesson
  on public.documents(course_id, lesson_order)
  where lesson_order is not null;

create index if not exists idx_content_drafts_document
  on public.content_drafts(document_id, version desc);

create index if not exists idx_raw_document_chunks_document
  on public.raw_document_chunks(document_id, page_number, chunk_index);

create index if not exists idx_raw_document_chunks_search
  on public.raw_document_chunks using gin(search_vector);

create index if not exists idx_knowledge_chunks_document
  on public.knowledge_chunks(document_id);

create index if not exists idx_knowledge_chunks_search
  on public.knowledge_chunks using gin(search_vector);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists documents_touch_updated_at on public.documents;
create trigger documents_touch_updated_at
before update on public.documents
for each row execute function public.touch_updated_at();

drop trigger if exists content_drafts_touch_updated_at on public.content_drafts;
create trigger content_drafts_touch_updated_at
before update on public.content_drafts
for each row execute function public.touch_updated_at();

-- API kết nối bằng PostgreSQL connection string ở server và không dùng bảng
-- trực tiếp từ browser. Nếu sau này dùng Supabase client ở frontend, hãy bật
-- RLS và tạo policy phù hợp trước khi cấp anon key.

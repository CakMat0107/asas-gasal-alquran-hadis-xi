create table if not exists public.exam_sessions (
  id uuid primary key,
  participant_name text not null,
  class_name text not null check (class_name in ('XI.1', 'XI.2')),
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  current_question smallint not null default 1 check (current_question between 1 and 45),
  answered_count smallint not null default 0 check (answered_count between 0 and 45),
  doubtful_count smallint not null default 0 check (doubtful_count between 0 and 45)
);

create index if not exists exam_sessions_last_seen_idx
  on public.exam_sessions (last_seen_at desc);

alter table public.exam_sessions enable row level security;
revoke all on public.exam_sessions from anon, authenticated;
grant all on public.exam_sessions to service_role;

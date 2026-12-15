-- =============================================================
-- 문법 문제 생성(Grammar Question Generation) 신규 기능 스키마.
-- 대·중·소분류 카테고리, 유형별/개념별/조합별 출제 규칙 3단계 분리,
-- 학습수준·난이도 프로필, 핵심 문법 태그, CON 차감을 원자적으로
-- 처리하는 생성 Job 테이블과 RPC까지 포함한다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

-- 대·중·소분류 (parent_id 기반 단일 계층 테이블)
create table if not exists grammar_categories (
  id bigint generated always as identity primary key,
  parent_id bigint references grammar_categories(id),
  code text not null unique,
  name text not null,
  name_en text,
  depth smallint not null check (depth in (1,2,3)),
  description text,
  is_generatable boolean not null default false,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_grammar_categories_parent on grammar_categories(parent_id);

-- Layer 1: 문제 유형별 공통 규칙(10종 고정) + 배치/재시도 설정
create table if not exists grammar_question_types (
  code text primary key,
  name text not null,
  category text not null check (category in ('choice','short','essay')),
  output_schema jsonb not null,
  common_generation_rules jsonb not null default '[]',
  common_validation_rules jsonb not null default '[]',
  batch_size integer not null default 5,
  max_retries integer not null default 4,
  max_output_tokens integer not null default 2000,
  sort_order integer not null default 0
);

-- 문법 개념별 문제 유형 호환성 매트릭스
create table if not exists grammar_category_question_types (
  category_id bigint not null references grammar_categories(id),
  question_type text not null references grammar_question_types(code),
  is_supported boolean not null default true,
  is_recommended boolean not null default false,
  primary key (category_id, question_type)
);

-- Layer 2: 개념별 공통 규칙 (leaf 1건당 1행)
create table if not exists grammar_concept_rules (
  category_id bigint primary key references grammar_categories(id),
  definition text,
  target_forms jsonb not null default '[]',
  generation_conditions jsonb not null default '[]',
  allowed_patterns jsonb not null default '[]',
  forbidden_patterns jsonb not null default '[]',
  common_errors jsonb not null default '[]',
  confusing_concepts jsonb not null default '[]',
  validation_conditions jsonb not null default '[]',
  examples jsonb not null default '[]',
  version integer not null default 1,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Layer 3: 개념×유형별 "추가" 규칙 — 필요한 조합에만 등록
create table if not exists grammar_generation_rules (
  id bigint generated always as identity primary key,
  category_id bigint not null references grammar_categories(id),
  question_type text not null references grammar_question_types(code),
  extra_generation_rules jsonb not null default '[]',
  extra_distractor_rules jsonb not null default '[]',
  extra_validation_rules jsonb not null default '[]',
  model_answer_rules jsonb not null default '[]',
  version integer not null default 1,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique(category_id, question_type, version)
);

-- 학습 수준 / 난이도 기준 프로필
create table if not exists grammar_grade_profiles (
  code text primary key,
  name text not null,
  vocab_level text,
  sentence_criteria text,
  sort_order integer not null default 0
);

create table if not exists grammar_difficulty_profiles (
  code text primary key,
  name text not null,
  judgment_criteria text,
  clue_criteria text,
  distractor_criteria text,
  structure_criteria text,
  concept_scope text,
  sort_order integer not null default 0
);

-- 핵심 문법 태그 (내신/수능 빠른 선택용)
create table if not exists grammar_tags (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  sort_order integer not null default 0
);
create table if not exists grammar_category_tags (
  category_id bigint not null references grammar_categories(id),
  tag_id bigint not null references grammar_tags(id),
  primary key (category_id, tag_id)
);

-- 생성 Job: 상태 세분화 + heartbeat + 가격 스냅샷
create table if not exists grammar_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  request_id text not null,
  request_hash text not null,
  academy_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending','charged','generating','validating','completed','partial_completed','failed','refunded')),
  requested_count integer not null,
  generated_count integer not null default 0,
  failed_count integer not null default 0,
  con_charged integer not null default 0,
  con_refunded integer not null default 0,
  pricing_snapshot jsonb not null default '{}',
  plan jsonb not null,
  result_summary jsonb,
  heartbeat_at timestamptz,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(academy_id, request_id)
);
create index if not exists idx_grammar_jobs_academy on grammar_generation_jobs(academy_id, status);
create index if not exists idx_grammar_jobs_heartbeat on grammar_generation_jobs(status, heartbeat_at);

create table if not exists grammar_question_history (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  job_id uuid references grammar_generation_jobs(id),
  title text,
  category_ids bigint[] not null,
  grade text,
  difficulty text,
  question_types text[],
  question_pdf_path text not null,
  answer_pdf_path text,
  created_at timestamptz not null default now()
);
create index if not exists idx_grammar_question_history_academy on grammar_question_history(academy_id, created_at);
create unique index if not exists uq_grammar_history_job on grammar_question_history(job_id) where job_id is not null;

create table if not exists generated_grammar_drafts (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  job_id uuid references grammar_generation_jobs(id),
  title text,
  category_ids bigint[] not null,
  grade text,
  difficulty text,
  questions jsonb not null,
  rule_versions jsonb,
  question_types text[],
  status text not null default 'pending' check (status in ('pending','saved')),
  created_at timestamptz not null default now()
);
create index if not exists idx_generated_grammar_drafts_academy on generated_grammar_drafts(academy_id, status, created_at);

alter table grammar_generation_jobs enable row level security;
alter table grammar_question_history enable row level security;
alter table generated_grammar_drafts enable row level security;

-- 모든 API 라우트는 서비스 롤 키(service role)로 동작해 RLS를 우회하므로, 아래 정책은
-- 혹시 모를 직접 클라이언트 접근에 대비한 방어선이다 — academy_id = auth.uid()로만 제한.
create policy grammar_jobs_select_own on grammar_generation_jobs
  for select using (academy_id = auth.uid());
create policy grammar_history_select_own on grammar_question_history
  for select using (academy_id = auth.uid());
create policy grammar_drafts_select_own on generated_grammar_drafts
  for select using (academy_id = auth.uid());

-- =============================================================
-- RPC: Job 생성 + CON 차감을 하나의 트랜잭션으로 원자 처리.
-- (academy_id, request_id) 조합이 이미 있으면 request_hash를 비교해
-- 같은 요청의 재시도면 기존 Job을 그대로 반환(멱등), 다르면 에러.
-- =============================================================
-- p_job_id는 클라이언트가 생성해 넘긴다(request_id와 동일한 값) — 생성 요청(POST)이
-- 끝날 때까지 블로킹되므로, 응답을 기다리지 않고도 클라이언트가 즉시 이 id로
-- Job 상태를 폴링해 "실제 완료 문항 수 기준 진행률"을 보여줄 수 있게 하기 위함.
create or replace function create_and_charge_grammar_job(
  p_job_id uuid,
  p_academy_id uuid,
  p_request_id text,
  p_request_hash text,
  p_requested_count integer,
  p_total_cost integer,
  p_pricing_snapshot jsonb,
  p_plan jsonb
) returns grammar_generation_jobs as $$
declare
  existing_job grammar_generation_jobs;
  current_points integer;
  new_points integer;
  job grammar_generation_jobs;
begin
  select * into existing_job from grammar_generation_jobs
    where academy_id = p_academy_id and request_id = p_request_id;
  if found then
    if existing_job.request_hash <> p_request_hash then
      raise exception 'REQUEST_ID_CONFLICT';
    end if;
    return existing_job;
  end if;

  select points into current_points from academy_config where user_id = p_academy_id for update;
  if current_points is null then
    raise exception 'ACADEMY_NOT_FOUND';
  end if;
  if current_points < p_total_cost then
    raise exception 'INSUFFICIENT_CON';
  end if;

  new_points := current_points - p_total_cost;
  update academy_config set points = new_points where user_id = p_academy_id;

  insert into con_transactions (academy_id, type, amount, balance_after, feature_key, description, created_by)
  values (p_academy_id, 'deduct', p_total_cost, new_points, 'grammar_question_generation',
          '문법 문제 생성 (' || p_requested_count || '문항)', 'system');

  insert into grammar_generation_jobs (
    id, academy_id, request_id, request_hash, status, requested_count,
    con_charged, pricing_snapshot, plan, started_at, heartbeat_at
  ) values (
    p_job_id, p_academy_id, p_request_id, p_request_hash, 'charged', p_requested_count,
    p_total_cost, p_pricing_snapshot, p_plan, now(), now()
  ) returning * into job;

  return job;
end;
$$ language plpgsql security definer;

-- =============================================================
-- RPC: 배치 완료마다 호출해 생성/실패 카운트를 원자적으로 누적한다.
-- 동시에 여러 배치가 끝나도(MAX_CONCURRENT_BATCHES) 단순 read-modify-write가
-- 아니라 컬럼 자체에 +delta를 적용하므로 경쟁 상태로 카운트가 유실되지 않는다.
-- 프론트의 "실제 완료 문항 수 기반 진행률" 폴링이 이 값을 그대로 사용한다.
-- =============================================================
create or replace function increment_grammar_job_progress(
  p_job_id uuid,
  p_generated_delta integer,
  p_failed_delta integer
) returns void as $$
begin
  update grammar_generation_jobs
    set generated_count = generated_count + p_generated_delta,
        failed_count = failed_count + p_failed_delta,
        heartbeat_at = now()
    where id = p_job_id;
end;
$$ language plpgsql security definer;

-- =============================================================
-- RPC: Job 환불 — con_refunded가 이미 채워진 Job은 재환불하지 않고
-- 그대로 반환해 멱등성을 보장한다(장애복구 루틴이 중복 호출해도 안전).
-- =============================================================
create or replace function refund_grammar_job(
  p_job_id uuid,
  p_refund_amount integer,
  p_description text
) returns grammar_generation_jobs as $$
declare
  job grammar_generation_jobs;
  current_points integer;
  new_points integer;
begin
  select * into job from grammar_generation_jobs where id = p_job_id for update;
  if not found then
    raise exception 'JOB_NOT_FOUND';
  end if;
  if job.con_refunded > 0 then
    return job;
  end if;

  if p_refund_amount > 0 then
    select points into current_points from academy_config where user_id = job.academy_id for update;
    new_points := current_points + p_refund_amount;
    update academy_config set points = new_points where user_id = job.academy_id;
    insert into con_transactions (academy_id, type, amount, balance_after, feature_key, description, created_by, is_free)
    values (job.academy_id, 'charge', p_refund_amount, new_points, 'grammar_question_generation_refund',
            p_description, 'system', true);
  end if;

  update grammar_generation_jobs
    set con_refunded = p_refund_amount, updated_at = now()
    where id = p_job_id
    returning * into job;

  return job;
end;
$$ language plpgsql security definer;

-- =============================================================
-- OpenAI 호출별 실제 토큰 사용량(실측치) 로그.
-- 콘단가 원가 계산기가 손으로 추정한 평균 토큰 수 대신, 실제 API 응답의
-- usage 값을 쌓아 나중에 유형별/모델별/추론강도별 실측 평균 원가를 낼 수 있게 한다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

create table if not exists ai_usage_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  feature text not null,            -- 'exam_question'(실전변형), 'workbook' 등
  question_type text,               -- 유형 키 (어법, 어휘 등). 없으면 null.
  model text not null,              -- 호출에 쓰인 모델명
  reasoning_effort text,            -- 설정했다면 reasoning effort 값, 아니면 null
  step text,                        -- 'analysis'(1단계 분석) / 'generate'(최종 생성) 등 호출 구분
  input_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  output_tokens integer not null default 0,
  reasoning_tokens integer not null default 0,
  duration_ms integer,              -- 이 호출 1건이 걸린 시간
  finish_reason text,               -- OpenAI 응답의 finish_reason ('length'면 토큰 한도에 걸려 잘린 것 — 폭주 징후)
  academy_id uuid                   -- 어느 학원 요청이었는지 (선택적 참고용)
);

create index if not exists idx_ai_usage_log_feature_type on ai_usage_log(feature, question_type, model);
create index if not exists idx_ai_usage_log_created on ai_usage_log(created_at desc);

-- service role(백엔드 API 라우트)로만 쓰고 읽으므로, 공개 정책은 두지 않고 기본 차단한다.
alter table ai_usage_log enable row level security;

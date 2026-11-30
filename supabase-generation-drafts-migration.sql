-- =============================================================
-- 실전변형 문제 생성 결과 서버측 임시 백업.
-- 문제: AI 생성은 성공했는데, 그 다음 클라이언트에서 PDF를 만들어
--       이력에 저장하는 단계가 실패하면(네트워크 끊김, 탭 종료 등)
--       생성된 문제 내용이 어디에도 남지 않아 복구가 불가능했음.
-- 해결: 생성 직후 서버에 원본 문제 JSON을 임시 저장해두고, 이력 저장이
--       정상 완료되면 삭제한다. 저장이 끝내 실패한 채로 남아있으면
--       "복구 가능한 미저장 문제" 목록에서 재시도(= AI 재호출·CON
--       재차감 없이 PDF만 다시 생성)할 수 있다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

create table if not exists generated_question_drafts (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  source text not null check (source in ('input', 'mock')),
  title text,
  passages jsonb,          -- source='input': 지문 텍스트 배열
  mock_meta jsonb,         -- source='mock': { year, grade, institution, numbers }
  questions jsonb not null,
  question_types text[],
  difficulty text,
  status text not null default 'pending' check (status in ('pending', 'saved')),
  created_at timestamptz not null default now()
);

create index if not exists idx_generated_question_drafts_academy
  on generated_question_drafts(academy_id, status, created_at);

alter table generated_question_drafts enable row level security;

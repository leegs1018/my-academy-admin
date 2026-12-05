-- =============================================================
-- 워크북 생성 결과 서버측 임시 백업 (실전변형의 generated_question_drafts와 동일한 목적).
-- 문제: AI 생성(및 CON 차감)은 성공했는데, 그 다음 클라이언트에서 PDF를 만들어
--       지문별로 이력에 저장하는 단계가 실패하면(네트워크 끊김, 탭 종료, 응답 지연 등)
--       생성된 결과가 어디에도 남지 않아 복구가 불가능했음 — "직접 입력으로 생성하면
--       이력에 저장이 안 된다"는 피드백의 원인.
-- 해결: 유형별 생성 API 호출(= /api/generate-workbook 1회 호출) 직후 서버에 결과
--       JSON을 임시 저장해두고, 이력 저장이 정상 완료되면 삭제한다. 저장이 끝내
--       실패한 채로 남아있으면 "생성 이력" 탭의 "복구 가능한 미저장 문제" 목록에서
--       재시도(= AI 재호출·CON 재차감 없이 PDF만 다시 생성)할 수 있다.
--       batch_id는 한 번의 "생성" 클릭에서 유형별로 나가는 여러 호출을 하나의
--       세션으로 묶어 복구 목록에 한 건으로 보여주고 한 번에 정리하기 위한 값이다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

create table if not exists generated_workbook_drafts (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  batch_id text,
  source text not null check (source in ('input', 'mock')),
  type text not null,
  title text,
  passages jsonb not null,   -- 이 호출에 쓰인 지문 텍스트 배열
  mock_meta jsonb,           -- source='mock'일 때 지문 라벨 등 부가 정보
  results jsonb not null,    -- passages와 같은 순서의 생성 결과 배열
  difficulty text,
  status text not null default 'pending' check (status in ('pending', 'saved')),
  created_at timestamptz not null default now()
);

create index if not exists idx_generated_workbook_drafts_academy
  on generated_workbook_drafts(academy_id, status, created_at);

create index if not exists idx_generated_workbook_drafts_batch
  on generated_workbook_drafts(academy_id, batch_id);

alter table generated_workbook_drafts enable row level security;

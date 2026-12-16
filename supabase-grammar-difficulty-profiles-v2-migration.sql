-- =============================================================
-- 문법 문제 생성 — 난이도(grammar_difficulty_profiles) 상세화.
-- 기존 5개 필드는 한 단어짜리 라벨("복합적", "정교한 판단 필요" 등)이라
-- AI가 "중"과 "상"을 일관되게 구분하기 어려웠다. 기존 5개 필드는 그대로
-- 두고 내용만 실제 프롬프트 문구로 채우며, 문제 유형별 적용 방식과
-- 출제 제한 2개 필드를 추가한다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

alter table grammar_difficulty_profiles
  add column if not exists purpose text,
  add column if not exists type_application text,
  add column if not exists restrictions text,
  add column if not exists version integer not null default 1;

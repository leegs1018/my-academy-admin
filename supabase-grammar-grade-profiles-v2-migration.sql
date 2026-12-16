-- =============================================================
-- 문법 문제 생성 — 학습 수준(grammar_grade_profiles) 상세화.
-- 기존 vocab_level/sentence_criteria 2개 필드만으로는 AI가 학년 간
-- 수준 차이를 일관되게 구분하기 어려워, CEFR 참고 수준·권장 문장
-- 길이·문장 구조·소재·출제 제한을 별도 필드로 분리한다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

alter table grammar_grade_profiles
  add column if not exists cefr_reference text,
  add column if not exists recommended_min_words integer,
  add column if not exists recommended_max_words integer,
  add column if not exists vocabulary_rules text,
  add column if not exists sentence_structure_rules text,
  add column if not exists topic_rules text,
  add column if not exists restrictions text,
  add column if not exists version integer not null default 1;

-- vocab_level/sentence_criteria는 새 필드(vocabulary_rules/sentence_structure_rules 등)로
-- 대체되며, 더 이상 어디에서도 읽지 않으므로 제거한다.
alter table grammar_grade_profiles drop column if exists vocab_level;
alter table grammar_grade_profiles drop column if exists sentence_criteria;

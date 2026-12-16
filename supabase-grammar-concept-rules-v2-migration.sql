-- =============================================================
-- 문법 개념별 상세 출제 프롬프트 구축 — 스키마 확장.
--
-- grammar_concept_rules(소분류 Layer 2)에 GPT 피드백 기준 14개 항목 중
-- 기존 컬럼으로 커버되지 않는 7개 항목을 추가한다.
--   기존 재사용: definition, target_forms, generation_conditions(=생성규칙),
--                allowed_patterns, forbidden_patterns, common_errors,
--                confusing_concepts(=관련개념), validation_conditions(=검증규칙),
--                examples
--   신규 추가:   learning_objectives, concept_scope, judgment_rules,
--                distractor_rules, difficulty_guidelines, restrictions,
--                explanation_rules
--
-- grammar_categories에는 대분류(Layer1)/중분류(선택적) 공통 규칙을 저장할
-- common_rules 컬럼을 추가한다(leaf가 아닌 depth 1/2 행에만 채움).
--
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

alter table grammar_concept_rules
  add column if not exists learning_objectives jsonb not null default '[]',
  add column if not exists concept_scope jsonb not null default '[]',
  add column if not exists judgment_rules jsonb not null default '[]',
  add column if not exists distractor_rules jsonb not null default '[]',
  add column if not exists difficulty_guidelines jsonb not null default '{}',
  add column if not exists restrictions jsonb not null default '[]',
  add column if not exists explanation_rules jsonb not null default '[]';

alter table grammar_categories
  add column if not exists common_rules jsonb not null default '[]';

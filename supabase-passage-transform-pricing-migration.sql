-- =============================================================
-- 실전변형 "변형 지문으로" 선택 시 추가 CON 단가 등록.
-- 문제: con_pricing에 단가가 없으면 신규 항목이 실전변형 목록에서
--       숨겨지는 기존 버그(이미 수정됨)와 동일한 이유로 반드시 필요.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

insert into con_pricing (feature_key, feature_name, cost_per_use, unit_description, is_active)
values
  ('ai_type_passage_transform',      '지문 변형 (선택 시 추가)', 15, '1회당', true),
  ('mock_ai_type_passage_transform', '지문 변형 (선택 시 추가)', 15, '1회당', true)
on conflict (feature_key) do update set
  is_active = excluded.is_active;

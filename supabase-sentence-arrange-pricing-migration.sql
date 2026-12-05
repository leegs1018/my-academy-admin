-- =============================================================
-- 워크북 "문장 배열"(신규) 유형 단가 등록.
-- 문제: con_pricing에 단가가 없으면 신규 항목이 목록에서 숨겨지는
--       기존 버그(이미 수정됨)와 동일한 이유로 반드시 필요.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

insert into con_pricing (feature_key, feature_name, cost_per_use, unit_description, is_active)
values
  ('wb_direct_sentence_arrange', '문장 배열', 5, '1회당', true),
  ('wb_mock_sentence_arrange',   '문장 배열', 5, '1회당', true)
on conflict (feature_key) do update set
  is_active = excluded.is_active;

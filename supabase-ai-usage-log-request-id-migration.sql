-- =============================================================
-- ai_usage_log에 request_id 추가.
-- 문제: 어법처럼 분석(1단계)+생성(2단계) 2번 호출하고, 검증 실패 시 최대
--       5번까지 재시도하는 유형은 "1번 생성 클릭"이 실제로는 호출 로그
--       여러 행으로 남는다. request_id가 없으면 집계에서 이 행들을 전부
--       별개의 "건"으로 세어 평균 원가·건수가 왜곡된다(재시도 많은 유형일수록
--       평균이 실제보다 낮게, 건수는 실제보다 많게 보임).
-- 해결: 같은 "1번 생성" 안의 모든 호출(분석+생성, 재시도 포함)에 동일한
--       request_id를 부여해, 집계 시 request_id로 먼저 합산한 뒤 그 합계를
--       평균내도록 한다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

alter table ai_usage_log add column if not exists request_id uuid;

create index if not exists idx_ai_usage_log_request_id on ai_usage_log(request_id);

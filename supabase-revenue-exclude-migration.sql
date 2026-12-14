-- 매출 분석에서 특정 CON 거래를 집계/목록에서 제외(소프트 삭제)하기 위한 컬럼
ALTER TABLE con_transactions ADD COLUMN IF NOT EXISTS excluded_from_revenue boolean NOT NULL DEFAULT false;

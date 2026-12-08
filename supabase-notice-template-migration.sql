-- 성적 발송 탭의 "안내사항 발송" 기능용 알림톡 템플릿 코드 컬럼
ALTER TABLE academy_config ADD COLUMN IF NOT EXISTS kakao_template_notice text;

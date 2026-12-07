-- =============================================================
-- 문의 "추가 답변" 스레드.
-- inquiries.answer/answered_at/status는 최초 답변 그대로 유지하고,
-- 그 이후 추가로 남기는 답변들은 이 테이블에 여러 건 쌓인다.
-- 실행: Supabase Dashboard > SQL Editor
-- =============================================================

create table if not exists inquiry_replies (
  id uuid primary key default gen_random_uuid(),
  inquiry_id bigint not null references inquiries(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_inquiry_replies_inquiry_id on inquiry_replies(inquiry_id);

-- 학원 쪽 조회(app/api/admin/inquiries)는 anon key + RLS로 본인 문의만 보므로,
-- 추가 답변도 본인 문의에 달린 것만 읽을 수 있게 허용한다. 생성은 슈퍼어드민
-- API(서비스 롤)에서만 하므로 insert 정책은 두지 않는다.
alter table inquiry_replies enable row level security;

create policy "academy can view own inquiry replies" on inquiry_replies
  for select using (
    exists (
      select 1 from inquiries i
      where i.id = inquiry_replies.inquiry_id and i.academy_id = auth.uid()
    )
  );

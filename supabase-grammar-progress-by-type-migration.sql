-- 문법 문제 생성 진행률을 "문제 유형별" 실측 단계로 보여주기 위한 컬럼/RPC 확장.
-- 기존에는 generated_count/failed_count(전체 합계)만 추적했는데, 프론트에서
-- 유형별(예: 빈칸 선택형 12/12, 조건 영작 3/5 ...) 진행 상황을 보여주려면
-- 유형별 완료 개수를 별도로 누적해야 한다.

alter table grammar_generation_jobs
  add column if not exists progress_by_type jsonb not null default '{}';

-- 기존 increment_grammar_job_progress에 p_question_type 파라미터를 추가(기본값 null로
-- 하위 호환 유지). type이 주어지면 progress_by_type[type]에도 generated_delta를 누적한다.
create or replace function increment_grammar_job_progress(
  p_job_id uuid,
  p_generated_delta integer,
  p_failed_delta integer,
  p_question_type text default null
) returns void as $$
begin
  update grammar_generation_jobs
    set generated_count = generated_count + p_generated_delta,
        failed_count = failed_count + p_failed_delta,
        heartbeat_at = now(),
        progress_by_type = case
          when p_question_type is null then progress_by_type
          else jsonb_set(
            progress_by_type,
            array[p_question_type],
            to_jsonb(greatest(0, coalesce((progress_by_type->>p_question_type)::int, 0) + p_generated_delta)),
            true
          )
        end
    where id = p_job_id;
end;
$$ language plpgsql security definer;

// 문법 문제 유형별 "고정 발문". AI가 문항마다 자유롭게 발문을 새로 쓰면 문구가 장황해지거나
// 조건이 발문 안에 섞여 들어가 시험지 같은 느낌이 사라지는 문제가 있었다(GPT 피드백 기반).
// 그래서 발문은 서버가 이 고정 문구로 덮어쓰고, AI는 conditions/given_words 같은 구조화된
// 필드로만 세부 조건을 전달한다 — 프론트(미리보기)와 백엔드(/api/grammar/generate)가 이
// 한 곳만 공유해 문구가 어긋나지 않도록 한다.
export const BASE_INSTRUCTION_BY_TYPE: Record<string, string> = {
  fill_blank_choice: '다음 빈칸에 들어갈 말로 가장 적절한 것을 고르시오.',
  wrong_usage_choice: '다음 중 어법상 틀린 것을 고르시오.',
  correct_usage_choice: '다음 중 어법상 옳은 것을 고르시오.',
  count_correct_choice: '다음 중 어법상 옳은 문장의 개수를 고르시오.',
  underline_usage_choice: '다음 밑줄 친 부분의 쓰임이 나머지 넷과 다른 것을 고르시오.',
  wrong_part_choice: '다음 밑줄 친 부분 중 어법상 틀린 것을 고르시오.',
  error_correction_short: '다음 문장에서 어법상 틀린 부분을 찾아 바르게 고치시오.',
  form_change_short: '다음 문장에서 제시어를 어법에 맞게 바꾸어 쓰시오.',
  sentence_transform_essay: '다음 문장을 주어진 조건에 맞게 바꾸어 쓰시오.',
  conditional_writing_essay: '다음 우리말을 주어진 조건에 맞게 영작하시오.',
};

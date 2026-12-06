import { createAdminClient } from './supabase-admin';

// OpenAI 호출 1건의 실제 토큰 사용량을 로그로 남긴다.
// 콘단가 원가 계산기가 손으로 추정한 평균 대신, 실측 평균 원가를 낼 수 있게 하기 위함.
// 생성 자체를 막으면 안 되므로 실패해도 조용히 무시하고(fire-and-forget) await하지 않는다.
export function logAiUsage(params: {
  feature: string;
  questionType?: string | null;
  model: string;
  reasoningEffort?: string | null;
  step?: string | null;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number | null } | null;
    completion_tokens_details?: { reasoning_tokens?: number | null } | null;
  } | null;
  durationMs?: number;
  academyId?: string | null;
  // 'length'면 max_completion_tokens 한도에 걸려 응답이 잘린 것 — 모델이 끝없이 길게
  // 생성하려다 잘린 폭주 징후이므로 실측 비교表에서 따로 집계해 경고한다.
  finishReason?: string | null;
  // "1번 생성 클릭"에 속한 모든 호출(분석+생성, 재시도 포함)에 공통으로 부여하는 id.
  // 없으면 집계에서 호출 1건=1건으로 세어 재시도 많은 유형의 평균 원가가 왜곡된다.
  requestId?: string | null;
}): void {
  if (!params.usage) return;
  try {
    const supabase = createAdminClient();
    void supabase.from('ai_usage_log').insert({
      feature: params.feature,
      question_type: params.questionType ?? null,
      model: params.model,
      reasoning_effort: params.reasoningEffort ?? null,
      step: params.step ?? null,
      input_tokens: params.usage.prompt_tokens ?? 0,
      cached_tokens: params.usage.prompt_tokens_details?.cached_tokens ?? 0,
      output_tokens: params.usage.completion_tokens ?? 0,
      reasoning_tokens: params.usage.completion_tokens_details?.reasoning_tokens ?? 0,
      duration_ms: params.durationMs ?? null,
      finish_reason: params.finishReason ?? null,
      academy_id: params.academyId ?? null,
      request_id: params.requestId ?? null,
    }).then(({ error }) => {
      if (error) console.warn('[ai_usage_log] 기록 실패:', error.message);
    });
  } catch (e) {
    console.warn('[ai_usage_log] 기록 실패:', e);
  }
}

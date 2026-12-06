import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../_auth';
import { createAdminClient } from '@/lib/supabase-admin';

interface FeatureStat {
  feature: string; question_type: string | null; model: string;
  count: number; avgInput: number; avgCached: number; avgOutput: number; avgReasoning: number; truncatedCount: number;
}
interface EffortStat {
  model: string; reasoning_effort: string; question_type: string | null;
  count: number; avgInput: number; avgCached: number; avgOutput: number; avgReasoning: number; truncatedCount: number;
}

export async function GET(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const days = Math.min(90, Math.max(1, parseInt(searchParams.get('days') ?? '30') || 30));
  const since = new Date(Date.now() - days * 86400000).toISOString();

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('ai_usage_log')
    .select('id, request_id, feature, question_type, model, reasoning_effort, input_tokens, cached_tokens, output_tokens, reasoning_tokens, finish_reason, created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20000);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  type Row = {
    id: string; request_id: string | null;
    feature: string; question_type: string | null; model: string; reasoning_effort: string | null;
    input_tokens: number; cached_tokens: number; output_tokens: number; reasoning_tokens: number;
    finish_reason: string | null;
  };
  const rows = (data ?? []) as Row[];

  // "1번 생성"은 분석+생성, 재시도까지 포함해 여러 행으로 남는다 — request_id로 먼저
  // 합산해서 "건 1개 = 실제 생성 1번"이 되도록 만든 뒤, 그 합계들을 평균낸다.
  // (마이그레이션 이전의 request_id 없는 옛 행은 자기 자신의 id를 그룹 키로 써서 1건=1행 유지)
  const byRequest = new Map<string, { feature: string; question_type: string | null; model: string; reasoning_effort: string | null; in: number; cached: number; out: number; reasoning: number; truncated: boolean }>();
  for (const r of rows) {
    const key = r.request_id ?? r.id;
    const agg = byRequest.get(key) ?? { feature: r.feature, question_type: r.question_type, model: r.model, reasoning_effort: r.reasoning_effort, in: 0, cached: 0, out: 0, reasoning: 0, truncated: false };
    agg.in += r.input_tokens;
    agg.cached += r.cached_tokens;
    agg.out += r.output_tokens;
    agg.reasoning += r.reasoning_tokens;
    if (r.finish_reason === 'length') agg.truncated = true;
    // reasoning_effort는 분석 단계에서 비어있을 수 있으니, 그룹 내에서 하나라도 있으면 채택
    if (!agg.reasoning_effort && r.reasoning_effort) agg.reasoning_effort = r.reasoning_effort;
    byRequest.set(key, agg);
  }
  const perRequest = [...byRequest.values()];

  // 유형별(실제 원가 열용) 집계 — feature + question_type + model 기준
  const byFeature = new Map<string, { model: string; n: number; in: number; cached: number; out: number; reasoning: number; truncated: number }>();
  for (const req of perRequest) {
    const key = `${req.feature}:${req.question_type ?? ''}`;
    const agg = byFeature.get(key) ?? { model: req.model, n: 0, in: 0, cached: 0, out: 0, reasoning: 0, truncated: 0 };
    agg.n += 1;
    agg.in += req.in;
    agg.cached += req.cached;
    agg.out += req.out;
    agg.reasoning += req.reasoning;
    if (req.truncated) agg.truncated += 1;
    agg.model = req.model;
    byFeature.set(key, agg);
  }
  const featureStats: FeatureStat[] = [...byFeature.entries()].map(([key, agg]) => {
    const [feature, question_type] = key.split(':');
    return {
      feature, question_type: question_type || null, model: agg.model, count: agg.n,
      avgInput: Math.round(agg.in / agg.n), avgCached: Math.round(agg.cached / agg.n),
      avgOutput: Math.round(agg.out / agg.n), avgReasoning: Math.round(agg.reasoning / agg.n),
      truncatedCount: agg.truncated,
    };
  });

  // 추론 강도별(LOW~MAX) 집계 — reasoning_effort가 실제로 기록된 생성만 대상.
  // 유형별로 토큰 사용량 차이가 커서(지문 길이·프롬프트 분량 상이) 모델+추론강도+유형 단위로 나눠 집계한다.
  const byEffort = new Map<string, { model: string; reasoning_effort: string; question_type: string | null; n: number; in: number; cached: number; out: number; reasoning: number; truncated: number }>();
  for (const req of perRequest) {
    if (!req.reasoning_effort) continue;
    const key = `${req.model}:${req.reasoning_effort}:${req.question_type ?? ''}`;
    const agg = byEffort.get(key) ?? { model: req.model, reasoning_effort: req.reasoning_effort, question_type: req.question_type, n: 0, in: 0, cached: 0, out: 0, reasoning: 0, truncated: 0 };
    agg.n += 1;
    agg.in += req.in;
    agg.cached += req.cached;
    agg.out += req.out;
    agg.reasoning += req.reasoning;
    if (req.truncated) agg.truncated += 1;
    byEffort.set(key, agg);
  }
  const effortStats: EffortStat[] = [...byEffort.values()].map(agg => ({
    model: agg.model, reasoning_effort: agg.reasoning_effort, question_type: agg.question_type, count: agg.n,
    avgInput: Math.round(agg.in / agg.n), avgCached: Math.round(agg.cached / agg.n),
    avgOutput: Math.round(agg.out / agg.n), avgReasoning: Math.round(agg.reasoning / agg.n),
    truncatedCount: agg.truncated,
  }));

  return NextResponse.json({ days, totalLogged: rows.length, totalRequests: perRequest.length, featureStats, effortStats });
}

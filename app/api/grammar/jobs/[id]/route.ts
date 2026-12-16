import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

export const runtime = 'nodejs';

// 생성 중인 Job의 실제 완료 문항 수를 폴링하기 위한 조회 엔드포인트.
// 프론트는 /api/grammar/generate 요청이 진행되는 동안 이 라우트를 주기적으로 불러
// "실제 완료 문항 수 기준 진행률"을 표시한다(생성 자체는 POST 요청 하나로 끝까지 처리됨).
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(auth.slice(7));
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  if (!(await isGrammarFeatureAllowed(db, user.id, user.email))) {
    return NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 });
  }

  const { id } = await params;
  const { data: job, error } = await db
    .from('grammar_generation_jobs')
    .select('id, academy_id, status, requested_count, generated_count, failed_count, progress_by_type, result_summary, error_message')
    .eq('id', id)
    .single();

  if (error || !job) return NextResponse.json({ error: 'Job을 찾을 수 없습니다.' }, { status: 404 });
  if (job.academy_id !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  return NextResponse.json({
    status: job.status,
    requestedCount: job.requested_count,
    generatedCount: job.generated_count,
    failedCount: job.failed_count,
    progressByType: job.progress_by_type ?? {},
    resultSummary: job.result_summary,
    errorMessage: job.error_message,
  });
}

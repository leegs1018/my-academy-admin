import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';
import { requireSuperAdmin } from '../../../superadmin/_auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

// heartbeat가 이 시간(분) 이상 갱신되지 않은 charged/generating/validating job만 "멈춘 job"으로 간주한다.
// 단순 경과시간이 아니라 heartbeat 정지 여부로 판단해야 정상 진행 중인 job을 오환불하지 않는다.
const STALE_MINUTES = 10;

// 슈퍼어드민 쿠키 세션 또는 CRON_SECRET으로 보호(Vercel Cron은 쿠키가 없으므로 별도 허용).
// Vercel Cron은 GET으로 호출하며 CRON_SECRET 환경변수가 설정돼 있으면 자동으로
// "Authorization: Bearer <CRON_SECRET>" 헤더를 붙여 보낸다(Vercel 표준 방식).
// 기존 x-cron-secret 헤더도 수동 호출 등과의 호환을 위해 계속 허용한다.
async function isAuthorized(request: NextRequest): Promise<boolean> {
  if (!process.env.CRON_SECRET) return false;
  const authHeader = request.headers.get('authorization');
  if (authHeader === `Bearer ${process.env.CRON_SECRET}`) return true;
  if (request.headers.get('x-cron-secret') === process.env.CRON_SECRET) return true;
  return false;
}

async function runReconcile(): Promise<NextResponse> {
  const db = createAdminClient();
  const staleBefore = new Date(Date.now() - STALE_MINUTES * 60 * 1000).toISOString();

  const { data: staleJobs, error: fetchErr } = await db
    .from('grammar_generation_jobs')
    .select('id, con_charged, con_refunded, requested_count, generated_count')
    .in('status', ['charged', 'generating', 'validating'])
    .lt('heartbeat_at', staleBefore);

  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 });

  const results: { jobId: string; refunded: number }[] = [];
  for (const job of staleJobs ?? []) {
    const refundAmount = job.con_charged - job.con_refunded;
    if (refundAmount > 0) {
      const { error: refundErr } = await db.rpc('refund_grammar_job', {
        p_job_id: job.id,
        p_refund_amount: refundAmount,
        p_description: '생성이 중단된 작업에 대한 자동 환불(heartbeat 기준)',
      });
      if (refundErr) {
        console.error(`[grammar/jobs/reconcile] job ${job.id} 환불 실패:`, refundErr.message);
        continue;
      }
    }
    await db.from('grammar_generation_jobs').update({
      status: 'failed',
      error_message: `heartbeat가 ${STALE_MINUTES}분 이상 갱신되지 않아 중단 처리됨`,
      updated_at: new Date().toISOString(),
    }).eq('id', job.id);
    results.push({ jobId: job.id, refunded: refundAmount });
  }

  return NextResponse.json({ processed: results.length, results });
}

// Vercel Cron(vercel.json에 등록)이 주기적으로 호출하는 경로 — GET으로 온다.
export async function GET(request: NextRequest) {
  if (await isAuthorized(request)) return runReconcile();
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;
  return runReconcile();
}

// 슈퍼어드민이 수동으로 즉시 실행할 때를 대비해 POST도 계속 지원한다.
export async function POST(request: NextRequest) {
  if (await isAuthorized(request)) return runReconcile();
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;
  return runReconcile();
}

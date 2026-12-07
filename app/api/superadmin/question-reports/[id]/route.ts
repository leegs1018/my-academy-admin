import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../../_auth';
import { createAdminClient } from '@/lib/supabase-admin';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { sendAlimtalk } from '@/lib/ppurio';

const QUESTION_TYPE_LABELS: Record<string, string> = {
  topic_title: '주제/제목', fill_blank: '빈칸 추론', summary: '요약문 완성', phrase_meaning: '어구 의미',
  content_match: '내용 일치', content_mismatch: '내용 불일치', grammar: '어법',
  vocab_paraphrase: '어휘-낱말쓰임', vocab_blank: '어휘(a)(b)빈칸', flow: '흐름',
  sentence_order: '순서 배열', sentence_insertion: '문장 삽입',
};

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) { return request.cookies.get(name)?.value; },
        set(_name: string, _value: string, _options: CookieOptions) {},
        remove(_name: string, _options: CookieOptions) {},
      },
    }
  );
  const { data: { user } } = await supabase.auth.getUser();

  const { action } = await request.json() as { action: 'approve' | 'reject' };
  if (!action || !['approve', 'reject'].includes(action)) {
    return NextResponse.json({ error: '잘못된 action입니다.' }, { status: 400 });
  }

  const db = createAdminClient();

  // 신고 조회
  const { data: report, error: fetchErr } = await db
    .from('question_reports')
    .select('*')
    .eq('id', id)
    .single();

  if (fetchErr || !report) {
    return NextResponse.json({ error: '신고를 찾을 수 없습니다.' }, { status: 404 });
  }
  if (report.status !== 'pending') {
    return NextResponse.json({ error: '이미 처리된 신고입니다.' }, { status: 400 });
  }

  // 상태 업데이트
  const { error: updateErr } = await db
    .from('question_reports')
    .update({ status: action === 'approve' ? 'approved' : 'rejected' })
    .eq('id', id);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  const notifyReportResult = async () => {
    try {
      const { data: academy } = await db
        .from('academy_config')
        .select('academy_name, academy_phone, mobile')
        .eq('user_id', report.academy_id)
        .single();
      const to = academy?.academy_phone || academy?.mobile;
      if (to) {
        await sendAlimtalk({
          type: 'report_result',
          to,
          academyName: academy?.academy_name || '원장님',
          reportSummary: `${QUESTION_TYPE_LABELS[report.question_type] ?? report.question_type} 문제 신고`,
          result: action === 'approve' ? '승인' : '거절',
        });
      }
    } catch (e) {
      console.error('[question-reports PATCH] 알림톡 발송 실패:', e);
    }
  };

  // 승인 시 CON 환불 + 품질 저하 문제 DB 저장
  if (action === 'approve') {
    // CON 환불
    const { data: conData, error: conError } = await db.rpc('charge_con', {
      p_academy_id: report.academy_id,
      p_amount: report.con_amount,
      p_description: `문제 품질 신고 환불 (${report.question_type} 유형)`,
      p_created_by: user?.email ?? 'superadmin',
      p_feature_key: 'question_report_refund',
      p_is_free: true,
    });

    if (conError) {
      return NextResponse.json({ error: `CON 환불 실패: ${conError.message}` }, { status: 500 });
    }

    // 품질 저하 문제 저장 (AI 피드백 개선용)
    await db.from('bad_questions').insert({
      report_id: report.id,
      question_type: report.question_type,
      passage_text: report.passage_text ?? '',
      question_json: report.question_json,
      academy_id: report.academy_id,
      user_email: report.user_email ?? '',
    });

    await notifyReportResult();
    return NextResponse.json({ success: true, action: 'approved', new_balance: conData });
  }

  await notifyReportResult();
  return NextResponse.json({ success: true, action: 'rejected' });
}

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const authHeader = request.headers.get('Authorization');
    const token = authHeader?.replace('Bearer ', '');
    if (!token) {
      return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });
    }
    const { data: { user }, error: authErr } = await adminClient.auth.getUser(token);
    if (authErr || !user) {
      return NextResponse.json({ error: '인증에 실패했습니다.' }, { status: 401 });
    }
    if (!(await isGrammarFeatureAllowed(adminClient, user.id, user.email))) {
      return NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 });
    }

    const { jobId, questionPdfPath, answerPdfPath, title, categoryIds, grade, difficulty, questionTypes } =
      await request.json() as {
        jobId: string;
        questionPdfPath: string;
        answerPdfPath?: string | null;
        title?: string | null;
        categoryIds: number[];
        grade?: string;
        difficulty?: string;
        questionTypes: string[];
      };

    if (!jobId) return NextResponse.json({ error: 'jobId가 필요합니다.' }, { status: 400 });
    if (!questionPdfPath) return NextResponse.json({ error: 'PDF 경로가 없습니다.' }, { status: 400 });

    // job_id가 이 학원 소유의 생성 Job이 맞는지 확인(다른 학원의 job_id로 이력을 꽂는 것 방지)
    const { data: jobRow, error: jobErr } = await adminClient
      .from('grammar_generation_jobs')
      .select('id, academy_id')
      .eq('id', jobId)
      .single();
    if (jobErr || !jobRow || jobRow.academy_id !== user.id) {
      return NextResponse.json({ error: '잘못된 요청입니다.' }, { status: 403 });
    }

    const { data: insertData, error: insertErr } = await adminClient.from('grammar_question_history').insert({
      academy_id: user.id,
      job_id: jobId,
      title: title ?? null,
      category_ids: categoryIds,
      grade: grade ?? null,
      difficulty: difficulty ?? null,
      question_types: questionTypes,
      question_pdf_path: questionPdfPath,
      answer_pdf_path: answerPdfPath ?? null,
    }).select('id').single();

    if (insertErr) {
      // uq_grammar_history_job(job_id) 중복 — 같은 job으로 이미 저장된 적이 있으면 그 이력을 그대로 반환(멱등)
      if (insertErr.code === '23505') {
        const { data: existing } = await adminClient
          .from('grammar_question_history')
          .select('id, question_pdf_path')
          .eq('job_id', jobId)
          .single();
        if (existing) {
          return NextResponse.json({ success: true, id: existing.id, question_pdf_path: existing.question_pdf_path });
        }
      }
      console.error('[save-grammar-history] db insert error:', insertErr);
      return NextResponse.json({ error: `DB 저장 실패: ${insertErr.message}` }, { status: 500 });
    }

    // draft는 삭제하지 않고 상태만 'saved'로 바꾼다 — PDF 생성 실패 후 재생성 시 draft를 다시 쓸 수 있도록 보존.
    const { error: draftErr } = await adminClient
      .from('generated_grammar_drafts')
      .update({ status: 'saved' })
      .eq('job_id', jobId)
      .eq('academy_id', user.id);
    if (draftErr) console.error('[save-grammar-history] draft 상태 갱신 실패:', draftErr.message);

    return NextResponse.json({ success: true, id: insertData?.id, question_pdf_path: questionPdfPath });
  } catch (error) {
    console.error('[save-grammar-history] 오류:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '알 수 없는 오류' },
      { status: 500 }
    );
  }
}

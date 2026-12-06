import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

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

    const { questionPdfPath, answerPdfPath, title, passageExcerpt, passageFull, questionTypes, difficulty, draftIds } =
      await request.json() as {
        questionPdfPath: string;
        answerPdfPath?: string | null;
        title?: string | null;
        passageExcerpt: string;
        passageFull: string;
        questionTypes: string[];
        difficulty?: string;
        draftIds?: string[];
      };

    if (!questionPdfPath) {
      return NextResponse.json({ error: 'PDF 경로가 없습니다.' }, { status: 400 });
    }

    const { data: insertData, error: insertErr } = await adminClient.from('exam_question_history').insert({
      academy_id: user.id,
      title: title ?? null,
      passage_excerpt: passageExcerpt,
      passage_full: passageFull,
      question_types: questionTypes,
      question_pdf_path: questionPdfPath,
      answer_pdf_path: answerPdfPath ?? null,
      difficulty: difficulty ?? null,
    }).select('id').single();

    if (insertErr) {
      console.error('[save-exam-history] db insert error:', insertErr);
      return NextResponse.json({ error: `DB 저장 실패: ${insertErr.message}` }, { status: 500 });
    }

    // 이력 저장이 끝났으니 서버측 임시 백업은 더 이상 필요 없다.
    // await하지 않으면 서버리스 환경에서 응답을 보낸 직후 함수가 종료되면서 이 삭제가
    // 끝까지 실행되지 못해 임시 백업이 고아로 남을 수 있어 반드시 기다린다.
    if (draftIds && draftIds.length > 0) {
      const { error: delErr } = await adminClient.from('generated_question_drafts').delete().in('id', draftIds).eq('academy_id', user.id);
      if (delErr) console.error('[save-exam-history] 임시 백업 정리 실패:', delErr.message);
    }

    return NextResponse.json({ success: true, id: insertData?.id, question_pdf_path: questionPdfPath });
  } catch (error) {
    console.error('[save-exam-history] 오류:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '알 수 없는 오류' },
      { status: 500 }
    );
  }
}

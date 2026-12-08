import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../_auth';
import { createAdminClient } from '@/lib/supabase-admin';
import { renderHtmlToPdf } from '@/lib/pdfRender';
import { buildExamQuestionsHtml, type ExamQuestionLike } from '@/lib/examPdfHtml';

export const runtime = 'nodejs';
export const maxDuration = 60;

// "미저장(복구 대기)" 상태로 generated_question_drafts에만 남아있는 문제를, 선생님이
// 직접 "다시 저장"하지 않아도 슈퍼어드민이 즉석에서 PDF로 렌더링해 받아볼 수 있게 한다.
// 저장된 PDF 파일이 아예 없는 상태라 요청 시점에 매번 새로 렌더링해서 바로 내려준다.
export async function POST(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const { draftId, kind } = await request.json() as { draftId: string; kind: 'question' | 'answer' };
  if (!draftId || !kind) {
    return NextResponse.json({ error: 'draftId/kind가 필요합니다.' }, { status: 400 });
  }

  const db = createAdminClient();
  const { data: draft, error } = await db
    .from('generated_question_drafts')
    .select('*')
    .eq('id', draftId)
    .single();

  if (error || !draft) {
    return NextResponse.json({ error: '미저장 문제를 찾을 수 없습니다.' }, { status: 404 });
  }

  let title = draft.title || '실전변형 문제';
  let passageText: string | null = null;

  if (draft.source === 'mock' && draft.mock_meta) {
    const meta = draft.mock_meta as { year: string; grade: string; institution: string; numbers: string[] };
    const num = meta.numbers?.[0];
    title = `${meta.year}년 ${meta.grade} ${(meta.institution || '').split('/')[0]} ${num}번`;
    const { data: passageRow } = await db
      .from('mock_exam_passages')
      .select('passage_text')
      .eq('year', parseInt(meta.year)).eq('grade', meta.grade).eq('institution', meta.institution)
      .eq('question_number', parseInt(num))
      .single();
    passageText = passageRow?.passage_text ?? null;
  } else if (draft.source === 'input') {
    const passages = (draft.passages as string[] | null) ?? [];
    passageText = passages.join('\n\n') || null;
  }

  try {
    const html = buildExamQuestionsHtml({
      title,
      passageText,
      questions: (draft.questions as ExamQuestionLike[]) ?? [],
      showAnswers: kind === 'answer',
    });
    const pdfBuffer = await renderHtmlToPdf(html);

    return new Response(pdfBuffer as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(title)}_${kind === 'answer' ? '답안' : '문제'}.pdf"`,
      },
    });
  } catch (e) {
    console.error('[draft-pdf] PDF 생성 실패:', e);
    return NextResponse.json({ error: 'PDF 생성에 실패했습니다.' }, { status: 500 });
  }
}

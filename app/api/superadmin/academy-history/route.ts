import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../_auth';
import { createAdminClient } from '@/lib/supabase-admin';

// 선생님이 생성한 문제/워크북/PDF 변환 이력을 한 화면에서 조회·다운로드하기 위한 API.
// 팝업 차단이나 느린 PC 등으로 선생님 본인이 다운로드를 못 받았을 때, 운영자가
// 대신 받아서 메일 등으로 전달할 수 있게 하는 용도.
const QUESTION_TYPE_LABELS: Record<string, string> = {
  topic_title: '주제/제목', fill_blank: '빈칸 추론', summary: '요약문 완성', phrase_meaning: '어구 의미',
  content_match: '내용 일치', content_mismatch: '내용 불일치', grammar: '어법',
  vocab_paraphrase: '어휘-낱말쓰임', vocab_blank: '어휘(a)(b)빈칸', flow: '흐름',
  sentence_order: '순서 배열', sentence_insertion: '문장 삽입',
};

interface HistoryItem {
  id: string;
  category: 'exam' | 'mock_exam' | 'vocab_choice' | 'mock_workbook' | 'pdf' | 'draft';
  categoryLabel: string;
  created_at: string;
  title: string;
  subtitle: string;
  difficulty: string | null;
  questionPath: string | null;
  answerPath: string | null;
  isDraft?: boolean;
}

export async function GET(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const academyId = request.nextUrl.searchParams.get('academy_id');
  if (!academyId) return NextResponse.json({ error: 'academy_id가 필요합니다.' }, { status: 400 });

  const db = createAdminClient();

  const [examRes, mockExamRes, vocabRes, mockWbRes, pdfRes, draftRes] = await Promise.all([
    db.from('exam_question_history')
      .select('id, created_at, title, passage_excerpt, question_types, difficulty, question_pdf_path, answer_pdf_path')
      .eq('academy_id', academyId).order('created_at', { ascending: false }),
    db.from('mock_exam_question_history')
      .select('id, created_at, year, grade, institution, question_numbers, question_types, difficulty, question_pdf_path, answer_pdf_path')
      .eq('academy_id', academyId).order('created_at', { ascending: false }),
    db.from('vocab_choice_history')
      .select('id, created_at, title, passage_excerpt, source_type, year, grade, institution, question_number, difficulty, pdf_path, answer_pdf_path')
      .eq('academy_id', academyId).order('created_at', { ascending: false }),
    db.from('mock_workbook_history')
      .select('id, created_at, year, grade, institution, question_number, difficulty, pdf_path, answer_pdf_path')
      .eq('academy_id', academyId).order('created_at', { ascending: false }),
    db.from('pdf_history')
      .select('id, created_at, title, passage_excerpt, passage_type, difficulty, pdf_path, answer_pdf_path')
      .eq('academy_id', academyId).order('created_at', { ascending: false }),
    db.from('generated_question_drafts')
      .select('id, created_at, source, title, mock_meta, question_types, difficulty, status')
      .eq('academy_id', academyId).eq('status', 'pending').order('created_at', { ascending: false }),
  ]);

  const items: HistoryItem[] = [];

  for (const r of examRes.data ?? []) {
    const types = (r.question_types ?? []).map((t: string) => QUESTION_TYPE_LABELS[t] ?? t).join(', ');
    items.push({
      id: r.id, category: 'exam', categoryLabel: '실전변형(직접입력)', created_at: r.created_at,
      title: r.title || '(제목 없음)', subtitle: types || r.passage_excerpt?.slice(0, 60) || '',
      difficulty: r.difficulty, questionPath: r.question_pdf_path, answerPath: r.answer_pdf_path,
    });
  }
  for (const r of mockExamRes.data ?? []) {
    const types = (r.question_types ?? []).map((t: string) => QUESTION_TYPE_LABELS[t] ?? t).join(', ');
    items.push({
      id: r.id, category: 'mock_exam', categoryLabel: '실전변형(모의고사)', created_at: r.created_at,
      title: `${r.year}년 ${r.grade} ${r.institution} ${(r.question_numbers ?? []).join('·')}번`,
      subtitle: types, difficulty: r.difficulty, questionPath: r.question_pdf_path, answerPath: r.answer_pdf_path,
    });
  }
  for (const r of vocabRes.data ?? []) {
    items.push({
      id: r.id, category: 'vocab_choice', categoryLabel: '워크북(단어/문법 선택)', created_at: r.created_at,
      title: r.title || (r.source_type === 'mock' ? `${r.year ?? ''}년 ${r.grade ?? ''} ${r.institution ?? ''} ${r.question_number ?? ''}번` : '(제목 없음)'),
      subtitle: r.passage_excerpt?.slice(0, 60) || '', difficulty: r.difficulty, questionPath: r.pdf_path, answerPath: r.answer_pdf_path,
    });
  }
  for (const r of mockWbRes.data ?? []) {
    items.push({
      id: r.id, category: 'mock_workbook', categoryLabel: '워크북(모의고사)', created_at: r.created_at,
      title: `${r.year}년 ${r.grade} ${r.institution} ${r.question_number}번`,
      subtitle: '', difficulty: r.difficulty, questionPath: r.pdf_path, answerPath: r.answer_pdf_path,
    });
  }
  for (const r of pdfRes.data ?? []) {
    items.push({
      id: r.id, category: 'pdf', categoryLabel: '지문분석', created_at: r.created_at,
      title: r.title || '(제목 없음)', subtitle: [r.passage_type, r.passage_excerpt?.slice(0, 50)].filter(Boolean).join(' · '),
      difficulty: r.difficulty, questionPath: r.pdf_path, answerPath: r.answer_pdf_path,
    });
  }

  for (const r of draftRes.data ?? []) {
    const types = (r.question_types ?? []).map((t: string) => QUESTION_TYPE_LABELS[t] ?? t).join(', ');
    const meta = r.mock_meta as { year: string; grade: string; institution: string; numbers: string[] } | null;
    const title = r.source === 'mock' && meta
      ? `${meta.year}년 ${meta.grade} ${(meta.institution || '').split('/')[0]} ${(meta.numbers ?? []).join('·')}번`
      : (r.title || '(직접입력)');
    items.push({
      id: r.id, category: 'draft', categoryLabel: '미저장(복구대기)', created_at: r.created_at,
      title, subtitle: types, difficulty: r.difficulty, questionPath: null, answerPath: null, isDraft: true,
    });
  }

  items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return NextResponse.json({ items });
}

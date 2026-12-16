import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(auth.slice(7));
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  if (!(await isGrammarFeatureAllowed(db, user.id, user.email))) {
    return NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const date = searchParams.get('date');
  const q = searchParams.get('q');

  let query = db
    .from('grammar_question_history')
    .select('id, job_id, title, category_ids, grade, difficulty, question_types, question_pdf_path, answer_pdf_path, created_at')
    .eq('academy_id', user.id)
    .order('created_at', { ascending: false })
    .limit(100);

  if (date) query = query.gte('created_at', date).lte('created_at', `${date}T23:59:59`);

  // 키워드 검색은 문법 개념 이름을 기준으로 한다(이력에는 지문처럼 검색할 본문 텍스트가 없고,
  // title은 선택 입력이라 비어 있는 경우가 대부분). 개념 이름으로 category_ids를 먼저 찾고,
  // 그 id가 이력의 category_ids 배열과 겹치는지(overlap)로 필터링한다.
  if (q) {
    const { data: matchedCats } = await db.from('grammar_categories').select('id').ilike('name', `%${q}%`);
    const catIds = (matchedCats ?? []).map(c => c.id);
    if (catIds.length === 0) return NextResponse.json({ history: [] });
    query = query.overlaps('category_ids', catIds);
  }

  const { data, error } = await query;

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ history: data ?? [] });
}

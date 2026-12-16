import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

export const runtime = 'nodejs';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

async function authenticate(request: Request) {
  const adminClient = getAdminClient();
  const authHeader = request.headers.get('Authorization');
  const token = authHeader?.replace('Bearer ', '');
  if (!token) return { error: NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 }) };
  const { data: { user }, error: authErr } = await adminClient.auth.getUser(token);
  if (authErr || !user) return { error: NextResponse.json({ error: '인증에 실패했습니다.' }, { status: 401 }) };
  if (!(await isGrammarFeatureAllowed(adminClient, user.id, user.email))) {
    return { error: NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 }) };
  }
  return { adminClient, user };
}

// 생성은 성공했지만 자동 저장까지 끝내지 못하고 남아있는(=고아가 된) 임시 백업 목록.
// 방금 생성 중인 것까지 보이지 않도록, 1분 이상 지난 것만 노출한다.
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const cutoff = new Date(Date.now() - 60_000).toISOString();
    const { data, error } = await adminClient
      .from('generated_grammar_drafts')
      .select('id, job_id, category_ids, grade, difficulty, question_types, questions, created_at')
      .eq('academy_id', user.id)
      .eq('status', 'pending')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(20);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const drafts = (data ?? []).map(d => ({
      id: d.id,
      job_id: d.job_id,
      category_ids: d.category_ids,
      grade: d.grade,
      difficulty: d.difficulty,
      question_types: d.question_types,
      question_count: Array.isArray(d.questions) ? d.questions.length : 0,
      created_at: d.created_at,
    }));

    return NextResponse.json({ drafts });
  } catch (error) {
    console.error('[grammar/drafts] GET 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

// 특정 id의 원본 문제 전체(questions 배열 포함)를 조회한다 — 복구(재저장) 시 사용.
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const { id } = await request.json() as { id: string };
    if (!id) return NextResponse.json({ error: 'id가 필요합니다.' }, { status: 400 });

    const { data, error } = await adminClient
      .from('generated_grammar_drafts')
      .select('*')
      .eq('id', id)
      .eq('academy_id', user.id)
      .single();

    if (error || !data) return NextResponse.json({ error: '백업을 찾을 수 없습니다.' }, { status: 404 });
    return NextResponse.json({ draft: data });
  } catch (error) {
    console.error('[grammar/drafts] POST 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id가 필요합니다.' }, { status: 400 });

    const { error } = await adminClient
      .from('generated_grammar_drafts')
      .delete()
      .eq('id', id)
      .eq('academy_id', user.id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[grammar/drafts] DELETE 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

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
  return { adminClient, user };
}

// 생성은 성공했지만 이력 저장까지 끝내지 못하고 남아있는(=고아가 된) 임시 백업 목록.
// 한 번의 "생성" 클릭에서 유형별로 여러 건이 쌓이므로 batch_id로 묶어서 보여준다.
// 방금 생성 중인 것까지 보이지 않도록, 1분 이상 지난 것만 노출한다.
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const cutoff = new Date(Date.now() - 60_000).toISOString();
    const { data, error } = await adminClient
      .from('generated_workbook_drafts')
      .select('id, batch_id, source, mock_meta, type, passages, difficulty, created_at')
      .eq('academy_id', user.id)
      .eq('status', 'pending')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // batch_id 단위로 묶어서 "한 번의 생성"처럼 보여준다. batch_id가 없는(구) 백업은
    // id 자체를 묶음 키로 써서 개별 항목으로 표시한다.
    const groups = new Map<string, {
      batch_id: string; source: string; mock_meta: unknown; types: Set<string>;
      passage_count: number; difficulty: string | null; created_at: string; ids: string[];
    }>();
    for (const d of data ?? []) {
      const key = d.batch_id || d.id;
      let g = groups.get(key);
      if (!g) {
        g = { batch_id: key, source: d.source, mock_meta: d.mock_meta, types: new Set(), passage_count: Array.isArray(d.passages) ? d.passages.length : 0, difficulty: d.difficulty, created_at: d.created_at, ids: [] };
        groups.set(key, g);
      }
      g.types.add(d.type);
      g.ids.push(d.id);
      if (d.created_at < g.created_at) g.created_at = d.created_at;
    }
    const drafts = [...groups.values()]
      .map(g => ({
        batch_id: g.batch_id,
        source: g.source,
        mock_meta: g.mock_meta,
        question_types: [...g.types],
        passage_count: g.passage_count,
        difficulty: g.difficulty,
        created_at: g.created_at,
        ids: g.ids,
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return NextResponse.json({ drafts });
  } catch (error) {
    console.error('[workbook-drafts] GET 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

// 특정 batch_id(또는 단일 id)에 속한 백업 전체(유형별 results 포함)를 조회한다 — 복구(재저장) 시 사용.
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const { batchId, ids } = await request.json() as { batchId?: string; ids?: string[] };
    if (!batchId && (!ids || ids.length === 0)) {
      return NextResponse.json({ error: 'batchId 또는 ids가 필요합니다.' }, { status: 400 });
    }

    let query = adminClient
      .from('generated_workbook_drafts')
      .select('*')
      .eq('academy_id', user.id);
    query = ids && ids.length > 0 ? query.in('id', ids) : query.eq('batch_id', batchId!);
    const { data, error } = await query;

    if (error || !data || data.length === 0) {
      return NextResponse.json({ error: '백업을 찾을 수 없습니다.' }, { status: 404 });
    }
    return NextResponse.json({ drafts: data });
  } catch (error) {
    console.error('[workbook-drafts] POST 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authenticate(request);
    if ('error' in auth) return auth.error;
    const { adminClient, user } = auth;

    const { searchParams } = new URL(request.url);
    const batchId = searchParams.get('batchId');
    const idsParam = searchParams.get('ids');
    const ids = idsParam ? idsParam.split(',').filter(Boolean) : null;
    if (!batchId && (!ids || ids.length === 0)) {
      return NextResponse.json({ error: 'batchId 또는 ids가 필요합니다.' }, { status: 400 });
    }

    let query = adminClient.from('generated_workbook_drafts').delete().eq('academy_id', user.id);
    query = ids && ids.length > 0 ? query.in('id', ids) : query.eq('batch_id', batchId!);
    const { error } = await query;

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[workbook-drafts] DELETE 오류:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : '알 수 없는 오류' }, { status: 500 });
  }
}

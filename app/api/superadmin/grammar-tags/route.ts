import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../_auth';
import { createAdminClient } from '@/lib/supabase-admin';

interface CategoryRow { id: number; parent_id: number | null; name: string; depth: number; sort_order: number }
interface CategoryNode { id: number; name: string; depth: number; children: CategoryNode[] }

export async function GET(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const db = createAdminClient();
  const [catsRes, tagsRes, mapRes] = await Promise.all([
    db.from('grammar_categories').select('id, parent_id, name, depth, sort_order').eq('is_active', true).order('sort_order'),
    db.from('grammar_tags').select('id, code, name, sort_order').order('sort_order'),
    db.from('grammar_category_tags').select('category_id, tag_id'),
  ]);
  if (catsRes.error) return NextResponse.json({ error: catsRes.error.message }, { status: 500 });
  if (tagsRes.error) return NextResponse.json({ error: tagsRes.error.message }, { status: 500 });

  const rows = (catsRes.data ?? []) as CategoryRow[];
  const nodeById: Record<number, CategoryNode> = {};
  for (const r of rows) nodeById[r.id] = { id: r.id, name: r.name, depth: r.depth, children: [] };
  const roots: CategoryNode[] = [];
  for (const r of rows) {
    const node = nodeById[r.id];
    if (r.parent_id && nodeById[r.parent_id]) nodeById[r.parent_id].children.push(node);
    else if (!r.parent_id) roots.push(node);
  }

  const leafIdsByTag: Record<number, number[]> = {};
  for (const m of mapRes.data ?? []) (leafIdsByTag[m.tag_id] ??= []).push(m.category_id);

  return NextResponse.json({
    categories: roots,
    tags: (tagsRes.data ?? []).map(t => ({
      id: t.id, code: t.code, name: t.name, sortOrder: t.sort_order,
      leafIds: leafIdsByTag[t.id] ?? [],
    })),
  });
}

export async function POST(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const body = await request.json() as { code?: string; name?: string };
  const code = body.code?.trim();
  const name = body.name?.trim();
  if (!code || !name) return NextResponse.json({ error: 'code/name은 필수입니다.' }, { status: 400 });
  if (!/^[a-z0-9_]+$/.test(code)) {
    return NextResponse.json({ error: 'code는 영문 소문자·숫자·밑줄(_)만 사용할 수 있습니다.' }, { status: 400 });
  }

  const db = createAdminClient();
  const { count } = await db.from('grammar_tags').select('id', { count: 'exact', head: true });
  const { data, error } = await db.from('grammar_tags')
    .insert({ code, name, sort_order: count ?? 0 })
    .select('id, code, name, sort_order')
    .single();

  if (error) {
    const msg = error.code === '23505' ? '이미 존재하는 code입니다.' : error.message;
    return NextResponse.json({ error: msg }, { status: 500 });
  }
  return NextResponse.json({ tag: { id: data.id, code: data.code, name: data.name, sortOrder: data.sort_order, leafIds: [] } });
}

export async function PUT(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const body = await request.json() as { tagId?: number; name?: string; leafIds?: number[] };
  const { tagId, name, leafIds } = body;
  if (!tagId) return NextResponse.json({ error: 'tagId는 필수입니다.' }, { status: 400 });

  const db = createAdminClient();

  if (name !== undefined) {
    const trimmed = name.trim();
    if (!trimmed) return NextResponse.json({ error: '이름을 입력해주세요.' }, { status: 400 });
    const { error } = await db.from('grammar_tags').update({ name: trimmed }).eq('id', tagId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (leafIds !== undefined) {
    const { error: delError } = await db.from('grammar_category_tags').delete().eq('tag_id', tagId);
    if (delError) return NextResponse.json({ error: delError.message }, { status: 500 });
    if (leafIds.length > 0) {
      const { error: insError } = await db.from('grammar_category_tags')
        .insert(leafIds.map(id => ({ category_id: id, tag_id: tagId })));
      if (insError) return NextResponse.json({ error: insError.message }, { status: 500 });
    }
  }

  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const tagId = Number(request.nextUrl.searchParams.get('tagId'));
  if (!tagId) return NextResponse.json({ error: 'tagId는 필수입니다.' }, { status: 400 });

  const db = createAdminClient();
  await db.from('grammar_category_tags').delete().eq('tag_id', tagId);
  const { error } = await db.from('grammar_tags').delete().eq('id', tagId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

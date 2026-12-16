import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

interface CategoryRow {
  id: number;
  parent_id: number | null;
  code: string;
  name: string;
  name_en: string | null;
  depth: number;
  description: string | null;
  is_generatable: boolean;
  sort_order: number;
}

interface CategoryNode {
  id: number;
  code: string;
  name: string;
  nameEn: string | null;
  depth: number;
  description: string | null;
  isGeneratable: boolean;
  tags: string[];
  supportedTypes: string[];
  children: CategoryNode[];
}

export async function GET(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const token = auth.slice(7);

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  if (!(await isGrammarFeatureAllowed(db, user.id, user.email))) {
    return NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 });
  }

  const [catsRes, tagMapRes, tagsRes, compatRes, typeRowsRes, gradeRes, diffRes] = await Promise.all([
    db.from('grammar_categories').select('id, parent_id, code, name, name_en, depth, description, is_generatable, sort_order')
      .eq('is_active', true).order('sort_order'),
    db.from('grammar_category_tags').select('category_id, tag_id'),
    db.from('grammar_tags').select('id, code'),
    // 호환성 매트릭스는 "기본 지원 + 예외 목록" 방식이므로, 명시적으로 false인 행만 가져와
    // 전체 유형 목록에서 빼는 식으로 계산한다(행이 아예 없는 조합은 기본 지원으로 간주).
    db.from('grammar_category_question_types').select('category_id, question_type').eq('is_supported', false),
    db.from('grammar_question_types').select('code, name, category, sort_order').order('sort_order'),
    db.from('grammar_grade_profiles').select('code, name, cefr_reference, recommended_min_words, recommended_max_words, sort_order').order('sort_order'),
    db.from('grammar_difficulty_profiles').select('code, name, sort_order').order('sort_order'),
  ]);

  if (catsRes.error) return NextResponse.json({ error: catsRes.error.message }, { status: 500 });

  const tagCodeById: Record<number, string> = {};
  for (const t of tagsRes.data ?? []) tagCodeById[t.id] = t.code;

  const tagsByCategory: Record<number, string[]> = {};
  for (const m of tagMapRes.data ?? []) {
    const code = tagCodeById[m.tag_id];
    if (!code) continue;
    (tagsByCategory[m.category_id] ??= []).push(code);
  }

  const allTypeCodes = (typeRowsRes.data ?? []).map(t => t.code as string);
  const blockedTypesByCategory: Record<number, Set<string>> = {};
  for (const row of compatRes.data ?? []) {
    (blockedTypesByCategory[row.category_id] ??= new Set()).add(row.question_type);
  }

  const rows = (catsRes.data ?? []) as CategoryRow[];
  const supportedTypesByCategory: Record<number, string[]> = {};
  for (const r of rows) {
    const blocked = blockedTypesByCategory[r.id];
    supportedTypesByCategory[r.id] = blocked ? allTypeCodes.filter(t => !blocked.has(t)) : allTypeCodes;
  }

  const nodeById: Record<number, CategoryNode> = {};
  for (const r of rows) {
    nodeById[r.id] = {
      id: r.id,
      code: r.code,
      name: r.name,
      nameEn: r.name_en,
      depth: r.depth,
      description: r.description,
      isGeneratable: r.is_generatable,
      tags: tagsByCategory[r.id] ?? [],
      supportedTypes: supportedTypesByCategory[r.id] ?? [],
      children: [],
    };
  }

  const roots: CategoryNode[] = [];
  for (const r of rows) {
    const node = nodeById[r.id];
    if (r.parent_id && nodeById[r.parent_id]) {
      nodeById[r.parent_id].children.push(node);
    } else if (!r.parent_id) {
      roots.push(node);
    }
  }

  return NextResponse.json({
    categories: roots,
    questionTypes: (typeRowsRes.data ?? []).map(t => ({ code: t.code, name: t.name, category: t.category })),
    gradeProfiles: (gradeRes.data ?? []).map(g => ({
      code: g.code, name: g.name, cefrReference: g.cefr_reference,
      recommendedMinWords: g.recommended_min_words, recommendedMaxWords: g.recommended_max_words,
    })),
    difficultyProfiles: (diffRes.data ?? []).map(d => ({ code: d.code, name: d.name })),
  }, {
    headers: { 'Cache-Control': 'private, max-age=300' },
  });
}

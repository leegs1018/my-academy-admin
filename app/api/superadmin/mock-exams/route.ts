import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

export async function GET() {
  try {
    const db = adminClient();
    // 전체 지문이 Supabase 기본 응답 상한(1000행)을 넘어가면 뒤쪽(특히 연도가
    // 오래돼 정렬상 뒤로 밀리는) 지문이 통째로 누락되므로, range로 끝까지 받아온다.
    const all: Record<string, unknown>[] = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await db
        .from('mock_exam_passages')
        .select('*')
        .order('year', { ascending: false })
        .order('institution')
        .order('question_number')
        .range(from, from + pageSize - 1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      all.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
    return NextResponse.json({ passages: all });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '오류' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      year: number;
      institution: string;
      grade: string;
      exam_name: string;
      question_number: number;
      question_group?: string | null;
      passage_text: string;
    };

    const db = adminClient();

    // 같은 (연도/학년/시험명/문제번호) 조합이 실수로 중복 등록되는 걸 막는다 —
    // 한 번은 과거 실제로 중복 저장돼 조회가 실패하는 버그로 이어진 적이 있다.
    const { data: existing } = await db
      .from('mock_exam_passages')
      .select('id')
      .eq('year', body.year)
      .eq('grade', body.grade)
      .eq('institution', body.institution)
      .eq('question_number', body.question_number);
    if (existing && existing.length > 0) {
      return NextResponse.json({ error: '이미 등록된 문제 번호입니다. 수정하려면 목록에서 "수정" 버튼을 사용해주세요.' }, { status: 409 });
    }

    const { error } = await db
      .from('mock_exam_passages')
      .insert(body);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '오류' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json() as {
      id: string;
      year: number;
      institution: string;
      grade: string;
      exam_name: string;
      question_number: number;
      question_group?: string | null;
      passage_text: string;
    };

    const { id, ...fields } = body;
    if (!id) return NextResponse.json({ error: 'id 없음' }, { status: 400 });

    const { error } = await adminClient()
      .from('mock_exam_passages')
      .update(fields)
      .eq('id', id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '오류' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id 없음' }, { status: 400 });

    const { error } = await adminClient()
      .from('mock_exam_passages')
      .delete()
      .eq('id', id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '오류' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';

// 수퍼어드민 "마지막 접속" 기록. 클라이언트(anon key)에서 직접 academy_config를
// update하던 기존 방식은 원인 불명으로 한 번도 성공 기록이 없었다 — 서버(서비스
// 롤)에서 처리해 anon 세션/RLS 관련 변수를 전부 제거한다.
export async function POST(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const token = auth.slice(7);

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

  const { error } = await db
    .from('academy_config')
    .update({ last_active_at: new Date().toISOString() })
    .eq('user_id', user.id);

  if (error) {
    console.error('[track-active] 갱신 실패:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

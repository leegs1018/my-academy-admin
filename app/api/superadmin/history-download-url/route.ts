import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../_auth';
import { createAdminClient } from '@/lib/supabase-admin';

// 운영자가 선생님 계정의 생성 이력 PDF를 대신 다운로드하기 위한 signed url 발급.
// 서비스 롤로 발급하므로 academy-history에서 받은 경로라면 어떤 academy의 파일이든 접근 가능 —
// 선생님 전용 /api/get-signed-url(본인 파일만 허용)과 달리 운영자 전용이라 경로 제한을 두지 않는다.
export async function POST(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const { path } = await request.json() as { path?: string };
  if (!path) return NextResponse.json({ error: '파일 경로가 없습니다.' }, { status: 400 });

  const db = createAdminClient();
  const { data, error } = await db.storage.from('pdf-history').createSignedUrl(path, 3600);

  if (error || !data?.signedUrl) {
    console.error('[history-download-url] 오류:', error);
    return NextResponse.json({ error: '다운로드 링크 생성에 실패했습니다.' }, { status: 500 });
  }

  return NextResponse.json({ signedUrl: data.signedUrl });
}

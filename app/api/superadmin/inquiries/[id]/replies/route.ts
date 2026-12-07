import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../../../_auth';
import { createAdminClient } from '@/lib/supabase-admin';
import { sendAlimtalk } from '@/lib/ppurio';

// 추가 답변 — 최초 답변(inquiries.answer)과 달리 등록할 때마다 매번 알림톡을 보낸다.
// 수정 개념이 없는 "새 글 추가"라서, 매번 발송해도 최초 답변 PATCH의 "수정 시 재발송 방지"와 충돌하지 않는다.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const { id } = await params;
  const { content } = await request.json();
  if (!content?.trim()) {
    return NextResponse.json({ error: '답변 내용을 입력해주세요.' }, { status: 400 });
  }

  const db = createAdminClient();

  const { data: inquiry } = await db.from('inquiries').select('academy_id').eq('id', id).single();
  if (!inquiry) return NextResponse.json({ error: '문의를 찾을 수 없습니다.' }, { status: 404 });

  const { data: reply, error } = await db
    .from('inquiry_replies')
    .insert({ inquiry_id: id, content })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  try {
    const { data: academy } = await db
      .from('academy_config')
      .select('academy_name, academy_phone, mobile')
      .eq('user_id', inquiry.academy_id)
      .single();
    const to = academy?.academy_phone || academy?.mobile;
    if (to) {
      await sendAlimtalk({
        type: 'inquiry_answered',
        to,
        academyName: academy?.academy_name || '원장님',
        inquiryDate: new Date().toLocaleDateString('ko-KR'),
        answerExcerpt: content,
      });
    }
  } catch (e) {
    console.error('[inquiry replies POST] 알림톡 발송 실패:', e);
  }

  return NextResponse.json({ success: true, reply });
}

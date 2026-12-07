import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../../_auth';
import { createAdminClient } from '@/lib/supabase-admin';
import { sendAlimtalk } from '@/lib/ppurio';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  const { id } = await params;
  const { answer } = await request.json();
  if (!answer?.trim()) {
    return NextResponse.json({ error: '답변 내용을 입력해주세요.' }, { status: 400 });
  }

  const db = createAdminClient();

  // 수정(이미 답변완료 상태)인지 최초 답변인지에 따라 알림톡 발송 여부가 갈리므로 먼저 현재 상태를 본다.
  const { data: before } = await db.from('inquiries').select('status, academy_id').eq('id', id).single();
  const isFirstAnswer = before?.status !== 'answered';

  const { error } = await db
    .from('inquiries')
    .update({ answer, status: 'answered', answered_at: new Date().toISOString() })
    .eq('id', id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // 최초 답변일 때만 알림톡 발송 — 수정(문구 다듬기)으로 매번 재발송되는 것을 막는다.
  if (isFirstAnswer && before?.academy_id) {
    try {
      const { data: academy } = await db
        .from('academy_config')
        .select('academy_name, academy_phone, mobile')
        .eq('user_id', before.academy_id)
        .single();
      const to = academy?.academy_phone || academy?.mobile;
      if (to) {
        await sendAlimtalk({
          type: 'inquiry_answered',
          to,
          academyName: academy?.academy_name || '원장님',
          inquiryDate: new Date().toLocaleDateString('ko-KR'),
          answerExcerpt: answer,
        });
      }
    } catch (e) {
      console.error('[inquiries PATCH] 알림톡 발송 실패:', e);
    }
  }

  return NextResponse.json({ success: true });
}

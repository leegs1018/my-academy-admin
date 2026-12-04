import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';

// 이메일/비밀번호 회원가입 직후 academy_config 행을 생성한다.
// 소셜 로그인(auth/callback)과 동일하게 서비스 롤로 생성해, 가입 세션의
// RLS 타이밍에 의존하지 않고 항상 성공하도록 한다 — 클라이언트에서 직접
// anon 세션으로 insert하던 기존 방식은 RLS/세션 타이밍에 따라 조용히
// 실패해 "프로필 미완성" 학원이 생기는 원인이었다.
export async function POST(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const token = auth.slice(7);

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

  try {
    const {
      academyName, academyPhone, mobile, referralCode, points, smsMarketingAgreed,
    } = await request.json() as {
      academyName: string;
      academyPhone?: string | null;
      mobile?: string | null;
      referralCode?: string | null;
      points: number;
      smsMarketingAgreed: boolean;
    };

    // 이미 생성돼 있으면(재시도 등) 그대로 성공 처리 — 중복 생성 방지.
    const { data: existing } = await db
      .from('academy_config')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) return NextResponse.json({ success: true, skipped: true });

    const generateKioskCode = () => Math.floor(100000 + Math.random() * 900000).toString();
    const ownReferralCode = Math.random().toString(36).slice(2, 10).toUpperCase();

    let dbError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const kioskCode = generateKioskCode();
      const { error } = await db.from('academy_config').insert([{
        user_id: user.id,
        academy_name: academyName,
        academy_phone: academyPhone?.trim() || null,
        mobile: mobile?.trim() || null,
        referral_code: referralCode || null,
        points,
        kiosk_code: kioskCode,
        own_referral_code: ownReferralCode,
        sms_marketing_agreed: smsMarketingAgreed,
      }]);
      if (!error) { dbError = null; break; }
      if (error.code === '23505') { dbError = error; continue; }
      dbError = error;
      break;
    }

    if (dbError) {
      console.error('[create-academy-config] insert 실패:', dbError);
      return NextResponse.json({ error: dbError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

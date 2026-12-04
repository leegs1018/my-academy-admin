import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-admin';

const RANDOM_ACADEMY_NAMES = [
  '오리온', '페가수스', '시리우스', '카시오페이아', '안드로메다',
  '처녀자리', '사자자리', '전갈자리', '쌍둥이자리', '독수리자리',
  '백조자리', '큰곰자리', '작은곰자리', '에리다누스', '켄타우루스',
  '에메랄드', '사파이어', '루비', '오팔', '토파즈',
  '아폴로', '아테나', '헤르메스', '아르테미스', '포세이돈',
  '북극성', '은하수', '금성', '새벽별', '달빛',
];
function generateRandomAcademyName() {
  const base = RANDOM_ACADEMY_NAMES[Math.floor(Math.random() * RANDOM_ACADEMY_NAMES.length)];
  const num = Math.floor(Math.random() * 900) + 100;
  return `${base}_${num}`;
}

// academy_config 행을 생성한다 — 회원가입 직후(이메일/비밀번호) 및, 어떤 이유로든
// 행이 없는 계정을 다른 화면에서 발견했을 때의 자가복구 용도로 공용 사용한다.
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
    const body = await request.json() as {
      academyName?: string | null;
      academyPhone?: string | null;
      mobile?: string | null;
      referralCode?: string | null;
      points?: number;
      smsMarketingAgreed?: boolean;
    };
    const academyName = body.academyName?.trim() || generateRandomAcademyName();
    const { academyPhone, mobile, referralCode, smsMarketingAgreed } = body;
    const points = body.points ?? 0;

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
      // sms_marketing_agreed는 별도로 업데이트한다 — PostgREST 스키마 캐시가
      // 이 컬럼을 인식하지 못하는 경우가 있어(컬럼 자체는 존재), 메인 insert에
      // 포함하면 전체 행 생성 자체가 실패한다. 행 생성을 더 중요하게 보고 분리한다.
      const { error } = await db.from('academy_config').insert([{
        user_id: user.id,
        academy_name: academyName,
        academy_phone: academyPhone?.trim() || null,
        mobile: mobile?.trim() || null,
        referral_code: referralCode || null,
        points,
        kiosk_code: kioskCode,
        own_referral_code: ownReferralCode,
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

    if (smsMarketingAgreed !== undefined) {
      const { error: smsErr } = await db
        .from('academy_config')
        .update({ sms_marketing_agreed: smsMarketingAgreed })
        .eq('user_id', user.id);
      if (smsErr) console.warn('[create-academy-config] sms_marketing_agreed 반영 실패:', smsErr.message);
    }

    return NextResponse.json({ success: true, academyName });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

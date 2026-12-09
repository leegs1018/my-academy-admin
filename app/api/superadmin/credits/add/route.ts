import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '../../_auth';
import { createAdminClient } from '@/lib/supabase-admin';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { sendAlimtalk } from '@/lib/ppurio';

export async function POST(request: NextRequest) {
  const authError = await requireSuperAdmin(request);
  if (authError) return authError;

  // 슈퍼어드민 이메일 조회 (로그 기록용)
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) { return request.cookies.get(name)?.value; },
        set(_name: string, _value: string, _options: CookieOptions) {},
        remove(_name: string, _options: CookieOptions) {},
      },
    }
  );
  const { data: { user } } = await supabase.auth.getUser();

  const { academy_id, amount, description, is_free, amount_krw } = await request.json() as {
    academy_id: string;
    amount: number;
    description: string;
    is_free?: boolean;
    amount_krw?: number;
  };

  if (!academy_id || !amount || amount <= 0) {
    return NextResponse.json({ error: '잘못된 요청입니다.' }, { status: 400 });
  }
  // 무료 지급이 아니면 매출 집계를 위해 실제 입금액(원)이 필요하다.
  if (!is_free && (!amount_krw || amount_krw <= 0)) {
    return NextResponse.json({ error: '유료 충전은 실제 입금액(원)을 입력해주세요.' }, { status: 400 });
  }

  const chargeDesc = description
    ? description
    : is_free
      ? `슈퍼어드민 무료지급 (${amount} CON)`
      : `슈퍼어드민 유료충전 (${amount} CON)`;

  const db = createAdminClient();
  const { data, error } = await db.rpc('charge_con', {
    p_academy_id: academy_id,
    p_amount: amount,
    p_description: chargeDesc,
    p_created_by: user?.email ?? 'superadmin',
    p_feature_key: 'admin_charge',
    p_is_free: is_free ?? false,
    p_amount_krw: is_free ? null : amount_krw,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  try {
    const { data: academyData } = await db
      .from('academy_config')
      .select('academy_name, academy_phone, mobile')
      .eq('user_id', academy_id)
      .single();
    const to = academyData?.academy_phone || academyData?.mobile;
    if (to) {
      await sendAlimtalk({
        type: 'charge',
        to,
        academyName: academyData?.academy_name || '원장님',
        chargedAmount: amount,
        balanceAfter: data,
        chargedAt: new Date().toLocaleDateString('ko-KR'),
      });
    }
  } catch (e) {
    console.error('[credits/add] 충전 알림톡 발송 실패:', e);
  }

  return NextResponse.json({ success: true, new_balance: data });
}

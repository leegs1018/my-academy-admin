import type { SupabaseClient } from '@supabase/supabase-js';

// 문법 문제 생성 기능은 VIP 등급(academy_config.sms_enabled — 슈퍼어드민이 학원 관리에서
// 지정하는 "VIP" 플래그를 그대로 재사용)과 슈퍼어드민 계정만 사용할 수 있다.
export async function isGrammarFeatureAllowed(
  db: SupabaseClient,
  userId: string,
  userEmail: string | null | undefined
): Promise<boolean> {
  if (userEmail && userEmail === process.env.NEXT_PUBLIC_SUPER_ADMIN_EMAIL) return true;
  const { data } = await db.from('academy_config').select('sms_enabled').eq('user_id', userId).single();
  return data?.sms_enabled === true;
}

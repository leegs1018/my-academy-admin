import { createClient } from '@supabase/supabase-js';

export interface AttendancePayload {
  type: 'attendance';
  to: string;
  academyName: string;
  studentName: string;
  date: string;
  status: '등원' | '하원';
}

export interface GradePayload {
  type: 'grade';
  to: string;
  academyName: string;
  studentName: string;
  date: string;
  content: string;   // 1~3과목
  content2?: string; // 4~6과목
}

// 가입/충전/문의답변/신고처리 등 "플랫폼이 학원 원장님 본인에게" 보내는 알림 —
// 학원별 카카오 채널이 아니라 CON EDU 공식 채널(site_settings 전역 설정)만 쓴다.
export interface InquiryAnswerPayload {
  type: 'inquiry_answered';
  to: string;
  academyName: string;
  inquiryDate: string;
  answerExcerpt: string;
}

export interface SignupPayload {
  type: 'signup';
  to: string;
  academyName: string;
  signupDate: string;
  bonusCon: number;
}

export interface ChargePayload {
  type: 'charge';
  to: string;
  academyName: string;
  chargedAmount: number;
  balanceAfter: number;
  chargedAt: string;
}

export interface ReportResultPayload {
  type: 'report_result';
  to: string;
  academyName: string;
  reportSummary: string;
  result: '승인' | '거절';
  reason?: string;
}

export interface NoticePayload {
  type: 'notice';
  to: string;
  academyName: string;
  studentName: string;
  content: string;
}

export type AlimtalkPayload =
  | AttendancePayload | GradePayload | InquiryAnswerPayload
  | SignupPayload | ChargePayload | ReportResultPayload | NoticePayload;

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getPpurioConfig(academy_id?: string) {
  // 전역 설정 (site_settings)
  const { data: globalData } = await supabaseAdmin
    .from('site_settings')
    .select('key, value')
    .in('key', [
      'PPURIO_API_KEY', 'PPURIO_ACCOUNT', 'PPURIO_SENDER_NUMBER',
      'KAKAO_SENDER_KEY', 'KAKAO_TEMPLATE_ARRIVAL_ID',
      'KAKAO_TEMPLATE_DEPARTURE_ID', 'KAKAO_TEMPLATE_GRADE_ID', 'KAKAO_TEMPLATE_NOTICE_ID',
      'KAKAO_TEMPLATE_SIGNUP_ID', 'KAKAO_TEMPLATE_CHARGE_ID',
      'KAKAO_TEMPLATE_INQUIRY_ID', 'KAKAO_TEMPLATE_REPORT_ID',
    ]);
  const g: Record<string, string> = {};
  (globalData ?? []).forEach(row => { if (row.value) g[row.key] = row.value; });

  // 학원별 설정 (academy_config) — 전역보다 우선
  const a: Record<string, string> = {};
  if (academy_id) {
    const { data: ac } = await supabaseAdmin
      .from('academy_config')
      .select('ppurio_account, ppurio_api_key, ppurio_sender_number, kakao_sender_key, kakao_template_arrival, kakao_template_departure, kakao_template_grade, kakao_template_notice')
      .eq('user_id', academy_id)
      .single();
    if (ac) {
      if (ac.ppurio_account)         a['PPURIO_ACCOUNT']              = ac.ppurio_account;
      if (ac.ppurio_api_key)         a['PPURIO_API_KEY']              = ac.ppurio_api_key;
      if (ac.ppurio_sender_number)   a['PPURIO_SENDER_NUMBER']        = ac.ppurio_sender_number;
      if (ac.kakao_sender_key)       a['KAKAO_SENDER_KEY']            = ac.kakao_sender_key;
      if (ac.kakao_template_arrival) a['KAKAO_TEMPLATE_ARRIVAL_ID']   = ac.kakao_template_arrival;
      if (ac.kakao_template_departure) a['KAKAO_TEMPLATE_DEPARTURE_ID'] = ac.kakao_template_departure;
      if (ac.kakao_template_grade)   a['KAKAO_TEMPLATE_GRADE_ID']     = ac.kakao_template_grade;
      if (ac.kakao_template_notice)  a['KAKAO_TEMPLATE_NOTICE_ID']    = ac.kakao_template_notice;
    }
  }

  return {
    apiKey:           a['PPURIO_API_KEY']              || g['PPURIO_API_KEY']              || process.env.PPURIO_API_KEY,
    account:          a['PPURIO_ACCOUNT']              || g['PPURIO_ACCOUNT']              || process.env.PPURIO_ACCOUNT,
    senderNumber:     a['PPURIO_SENDER_NUMBER']        || g['PPURIO_SENDER_NUMBER']        || process.env.PPURIO_SENDER_NUMBER,
    senderProfile:    a['KAKAO_SENDER_KEY']            || g['KAKAO_SENDER_KEY']            || process.env.KAKAO_SENDER_KEY,
    arrivalTplCode:   a['KAKAO_TEMPLATE_ARRIVAL_ID']   || g['KAKAO_TEMPLATE_ARRIVAL_ID']   || process.env.KAKAO_TEMPLATE_ARRIVAL_ID,
    departureTplCode: a['KAKAO_TEMPLATE_DEPARTURE_ID'] || g['KAKAO_TEMPLATE_DEPARTURE_ID'] || process.env.KAKAO_TEMPLATE_DEPARTURE_ID,
    gradeTplCode:     a['KAKAO_TEMPLATE_GRADE_ID']     || g['KAKAO_TEMPLATE_GRADE_ID']     || process.env.KAKAO_TEMPLATE_GRADE_ID,
    noticeTplCode:    a['KAKAO_TEMPLATE_NOTICE_ID']    || g['KAKAO_TEMPLATE_NOTICE_ID']    || process.env.KAKAO_TEMPLATE_NOTICE_ID,
    // 아래 4개는 학원별 설정이 아니라 CON EDU 공식 채널(전역) 전용 — academy_id를 넘기지 않고 호출한다.
    signupTplCode:    g['KAKAO_TEMPLATE_SIGNUP_ID']    || process.env.KAKAO_TEMPLATE_SIGNUP_ID,
    chargeTplCode:    g['KAKAO_TEMPLATE_CHARGE_ID']    || process.env.KAKAO_TEMPLATE_CHARGE_ID,
    inquiryTplCode:   g['KAKAO_TEMPLATE_INQUIRY_ID']   || process.env.KAKAO_TEMPLATE_INQUIRY_ID,
    reportTplCode:    g['KAKAO_TEMPLATE_REPORT_ID']    || process.env.KAKAO_TEMPLATE_REPORT_ID,
  };
}

const PPURIO_BASE = process.env.PPURIO_PROXY_URL ?? 'http://49.247.137.90:3000';

// 토큰 캐시 (24시간 유효 → 23시간으로 보수적으로 캐싱)
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

// Ppurio changeWord 변수: 한글 2바이트 기준 100바이트 한도
function truncate100(str: string): string {
  let bytes = 0;
  for (const ch of str) bytes += ch.charCodeAt(0) > 127 ? 2 : 1;
  if (bytes <= 100) return str;
  // 97바이트까지 자르고 '...' 추가
  let result = '';
  bytes = 0;
  for (const ch of str) {
    const cb = ch.charCodeAt(0) > 127 ? 2 : 1;
    if (bytes + cb > 97) break;
    bytes += cb;
    result += ch;
  }
  return result + '...';
}

async function getToken(account: string, apiKey: string): Promise<string> {
  const cacheKey = `${account}:${apiKey}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const res = await fetch(`${PPURIO_BASE}/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${account}:${apiKey}`).toString('base64')}`,
    },
  });
  const data = await res.json() as { token?: string };
  if (!data.token) throw new Error(`토큰 발급 실패: ${JSON.stringify(data)}`);

  tokenCache.set(cacheKey, { token: data.token, expiresAt: Date.now() + 23 * 60 * 60 * 1000 });
  return data.token;
}

export async function sendPpurioSms(to: string, content: string, academy_id?: string, subject?: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = await getPpurioConfig(academy_id);

  if (!cfg.apiKey || !cfg.account) {
    return { ok: false, error: '뿌리오 설정이 없습니다.' };
  }
  if (!cfg.senderNumber) {
    return { ok: false, error: '뿌리오 SMS 발신번호(PPURIO_SENDER_NUMBER)가 설정되지 않았습니다.' };
  }

  const token = await getToken(cfg.account, cfg.apiKey);
  const byteLen = Buffer.byteLength(content, 'utf8');
  const messageType = byteLen <= 90 ? 'SMS' : 'LMS';

  const res = await fetch(`${PPURIO_BASE}/message`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      account:       cfg.account,
      messageType,
      content,
      ...(messageType === 'LMS' && subject ? { subject } : {}),
      from:          cfg.senderNumber.replace(/-/g, ''),
      duplicateFlag: 'Y',
      targetCount:   1,
      targets:       [{ to: to.replace(/-/g, '') }],
      refKey:        `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    }),
  });

  const result = await res.json() as { code?: string; description?: string };
  console.log('[ppurio] SMS 응답:', JSON.stringify({ httpStatus: res.status, body: result }));

  if (result.code !== '1000') {
    return { ok: false, error: result.description || `code: ${result.code}` };
  }
  return { ok: true };
}

export async function sendAlimtalk(payload: AlimtalkPayload, academy_id?: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = await getPpurioConfig(academy_id);

  if (!cfg.apiKey || !cfg.account || !cfg.senderProfile) {
    return { ok: false, error: '알림톡 채널이 아직 설정되지 않았습니다. 슈퍼어드민 사이트 설정에서 설정해주세요.' };
  }

  const TPL_LABELS: Record<AlimtalkPayload['type'], string> = {
    attendance: '등원/하원', grade: '성적', inquiry_answered: '문의 답변',
    signup: '회원가입', charge: 'CON 충전', report_result: '문제 신고 처리결과', notice: '안내사항',
  };

  let tplCode: string | undefined;
  switch (payload.type) {
    case 'attendance': tplCode = payload.status === '등원' ? cfg.arrivalTplCode : cfg.departureTplCode; break;
    case 'grade':      tplCode = cfg.gradeTplCode; break;
    case 'inquiry_answered': tplCode = cfg.inquiryTplCode; break;
    case 'signup':     tplCode = cfg.signupTplCode; break;
    case 'charge':     tplCode = cfg.chargeTplCode; break;
    case 'report_result': tplCode = cfg.reportTplCode; break;
    case 'notice':     tplCode = cfg.noticeTplCode; break;
  }

  if (!tplCode) {
    return { ok: false, error: `${TPL_LABELS[payload.type]} 알림톡 템플릿이 설정되지 않았습니다.` };
  }

  // attendance:        var1=학원명, var2=날짜, name=학생명
  // grade:             var1=학원명, var2=날짜, var3=성적내역, name=학생명
  // inquiry_answered:  var1=학원명, var2=문의일, var3=답변 요약, name=학원명
  // signup:            var1=학원명, var2=가입일, var3=지급 CON, name=학원명
  // charge:            var1=학원명, var2=충전량, var3=충전후잔액, var4=충전일시, name=학원명
  // report_result:     var1=학원명, var2=신고내용, var3=처리결과, var4=처리사유(없으면 빈 문자열), name=학원명
  // notice:            변수 없음(완전 고정 문구로 승인), name=학생명
  let changeWord: Record<string, string>;
  let targetName: string;
  let resendContent: string;
  switch (payload.type) {
    case 'attendance':
      changeWord = { var1: truncate100(payload.academyName), var2: truncate100(payload.date) };
      targetName = payload.studentName;
      resendContent = `[${payload.academyName}] ${payload.studentName} ${payload.status} 알림\n${payload.date}`;
      break;
    case 'grade':
      changeWord = { var1: truncate100(payload.academyName), var2: truncate100(payload.date), var3: truncate100(payload.content) };
      if (payload.content2) changeWord.var4 = truncate100(payload.content2);
      targetName = payload.studentName;
      resendContent = `[${payload.academyName}]\n${payload.date} ${payload.studentName} 성적 리포트\n\n${payload.content}`;
      break;
    case 'inquiry_answered':
      changeWord = { var1: truncate100(payload.academyName), var2: truncate100(payload.inquiryDate), var3: truncate100(payload.answerExcerpt) };
      targetName = payload.academyName;
      resendContent = `[CON EDU] 문의하신 내용에 답변이 등록되었습니다.\n${payload.inquiryDate}\n\n${payload.answerExcerpt}`;
      break;
    case 'signup':
      changeWord = { var1: truncate100(payload.academyName), var2: truncate100(payload.signupDate), var3: String(payload.bonusCon) };
      targetName = payload.academyName;
      resendContent = `[CON EDU] 회원가입을 환영합니다!\n${payload.academyName}님, 지급 CON: ${payload.bonusCon}C`;
      break;
    case 'charge':
      changeWord = {
        var1: truncate100(payload.academyName), var2: String(payload.chargedAmount),
        var3: String(payload.balanceAfter), var4: truncate100(payload.chargedAt),
      };
      targetName = payload.academyName;
      resendContent = `[CON EDU] CON 충전이 완료되었습니다.\n충전량: ${payload.chargedAmount}C / 충전 후 잔액: ${payload.balanceAfter}C`;
      break;
    case 'report_result':
      changeWord = {
        var1: truncate100(payload.academyName), var2: truncate100(payload.reportSummary),
        var3: payload.result, var4: payload.reason ? truncate100(`사유: ${payload.reason}`) : '',
      };
      targetName = payload.academyName;
      resendContent = `[CON EDU] 신고하신 문제 처리 결과: ${payload.result}\n${payload.reportSummary}`;
      break;
    case 'notice':
      changeWord = {};
      targetName = payload.studentName;
      resendContent = `[${payload.academyName}]\n${payload.content}`;
      break;
  }

  const token = await getToken(cfg.account, cfg.apiKey);
  const useResend = !!cfg.senderNumber;

  const res = await fetch(`${PPURIO_BASE}/kakao`, {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      account:       cfg.account,
      messageType:   'ALT',
      senderProfile: cfg.senderProfile,
      templateCode:  tplCode,
      duplicateFlag: 'N',
      isResend:      useResend ? 'Y' : 'N',
      ...(useResend && {
        resend: {
          messageType: Buffer.byteLength(resendContent, 'utf8') > 90 ? 'LMS' : 'SMS',
          from:        cfg.senderNumber!.replace(/-/g, ''),
          content:     resendContent,
        },
      }),
      refKey:        `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      targetCount:   1,
      targets: [
        {
          to:         payload.to.replace(/-/g, ''),
          name:       targetName,
          changeWord,
        },
      ],
    }),
  });

  const result = await res.json() as { code?: string; description?: string };
  console.log('[ppurio] 응답:', JSON.stringify({ type: payload.type, httpStatus: res.status, body: result }));

  if (result.code !== '1000') {
    return { ok: false, error: result.description || `code: ${result.code}` };
  }
  return { ok: true };
}

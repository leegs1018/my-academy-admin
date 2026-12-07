'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

interface Transaction {
  id: string;
  academy_id: string;
  academy_name: string;
  type: 'charge' | 'deduct';
  amount: number;
  balance_after: number;
  feature_key: string | null;
  description: string;
  created_at: string;
  created_by: string | null;
  difficulty?: string;
}

const DIFF_LABELS: Record<string, string> = {
  a2: '최하', b1: '하', b2: '중', c1: '상', c2: '최상',
};

// 생성 요청 시 description에 {{diff:b2,c1}} 형태로 심어둔 난이도 코드를 분리해 보여준다.
function extractDiffMarker(desc: string | null): { clean: string; diffCodes: string[] } {
  if (!desc) return { clean: '-', diffCodes: [] };
  const m = desc.match(/\{\{diff:([^}]+)\}\}/);
  if (!m) return { clean: desc, diffCodes: [] };
  const diffCodes = [...new Set(m[1].split(',').map(s => s.trim()).filter(Boolean))];
  const clean = desc.replace(/\s*\{\{diff:[^}]+\}\}/, '').trim();
  return { clean, diffCodes };
}

function DifficultyBadge({ codes }: { codes: string[] }) {
  if (codes.length === 0) return <span className="text-slate-600">-</span>;
  return (
    <span className="text-[11px] font-black text-slate-400">
      {codes.map(c => DIFF_LABELS[c] ?? c).join('/')}
    </span>
  );
}

interface Summary {
  total_charge: number;
  total_deduct: number;
  by_feature: Record<string, number>;
}

const WB_TYPE_LABELS: Record<string, string> = {
  passage_analysis: '구문분석', passage_translation: '지문해석지',
  translation: '문장해석', word_order: '단어배열', english_writing: '영작',
  vocab_choice: '어휘고르기', vocab_fill: '어휘채우기',
  grammar_choice: '어법고르기', grammar_correct: '어법고치기', grammar_correct_adv: '어법고치기(심화)',
  combo_grammar_order: '어법+순서', combo_vocab_fill: '영작+어휘',
  summary_sentence: '요약문', paragraph_order: '문단배열', sentence_insertion: '문장삽입',
  suneung_vocab_right: '적절한어휘', suneung_vocab_wrong: '부적절한어휘',
  suneung_grammar_right: '맞는어법', suneung_grammar_wrong: '틀린어법',
  combo_vocab_grammar: '어휘+어법', combo_grammar_insert: '어법+문장삽입',
};

function featureLabel(key: string | null, description?: string): string {
  if (!key) return '-';
  const desc = description ?? '';

  // 지문분석
  if (key === 'pdf_analysis' || key === 'pdf_analysis_direct') {
    if (/모의|mock/i.test(desc)) return '지문분석 (모의고사)';
    if (/ocr|이미지/i.test(desc)) return '지문분석 (직접-OCR)';
    return '지문분석 (직접)';
  }

  // 워크북 직접
  if (key.startsWith('wb_direct_')) {
    const type = key.replace('wb_direct_', '');
    return `워크북 (직접) · ${WB_TYPE_LABELS[type] ?? type}`;
  }
  // 워크북 모의
  if (key.startsWith('wb_mock_')) {
    const type = key.replace('wb_mock_', '');
    return `워크북 (모의) · ${WB_TYPE_LABELS[type] ?? type}`;
  }

  // 실전변형
  if (key === 'ai_question_per_type') return '실전변형 (직접)';
  if (key === 'mock_exam_question_per_type') return '실전변형 (모의고사)';
  if (key.startsWith('ai_type_')) return `실전변형 직접 · ${key.replace('ai_type_', '')}`;
  if (key.startsWith('mock_ai_type_')) return `실전변형 모의 · ${key.replace('mock_ai_type_', '')}`;

  // 출결 SMS/LMS (description에 '출결' 포함)
  if ((key === 'sms' || key === 'lms') && /출결/.test(desc)) {
    return `출결 ${key.toUpperCase()}`;
  }

  // 기타
  const STATIC: Record<string, string> = {
    mock_workbook: '모의고사 툴',
    vocab_choice: '어휘선택',
    sms: 'SMS', lms: 'LMS',
    kiosk: '키오스크 SMS',
    alimtalk: '알림톡',
    payapp_charge: '카드결제', payapp_refund: '카드결제 환불',
    admin_charge: '슈퍼어드민 충전', admin_deduct: '관리자 차감',
    question_report_refund: '문제 신고 환불',
    signup_bonus: '가입 보너스', profile_completion_bonus: '프로필 완성 보너스',
    signup_bonus_referral: '추천인 코드 보너스', referral_reward: '추천인 적립',
  };
  return STATIC[key] ?? key;
}

function translateDesc(desc: string | null): string {
  if (!desc) return '-';
  return Object.entries(WB_TYPE_LABELS).reduce(
    (s, [en, ko]) => s.replace(new RegExp(`\\b${en}\\b`, 'g'), ko),
    desc
  );
}

// 실전변형처럼 한 번의 결제에 여러 유형이 섞인 경우, description에 "[어법 유형, 흐름 유형]"
// 형태로 남겨둔 유형 목록을 분리해 "어법 유형 외 N"으로 축약 표시하기 위해 파싱한다.
function parseUsedTypes(desc: string | null): { types: string[]; rest: string } {
  if (!desc) return { types: [], rest: '-' };
  const m = desc.match(/\[([^\]]+)\]/);
  if (!m || m.index === undefined) return { types: [], rest: desc };
  const types = m[1].split(',').map(s => s.trim()).filter(Boolean);
  const rest = (desc.slice(0, m.index) + desc.slice(m.index + m[0].length)).replace(/\s{2,}/g, ' ').trim();
  return { types, rest };
}

// "유형1 외 N" 축약 + 마우스 오버 시 전체 유형 목록을 보여주는 배지 — 실전변형(단일 행에
// 여러 유형)과 워크북(여러 행을 한 행으로 묶은 경우) 모두에서 재사용한다.
function TypeListBadge({ types }: { types: string[] }) {
  if (types.length === 0) return null;
  return (
    <div className="relative group inline-block w-fit">
      <span>
        {types[0]}
        {types.length > 1 && <span className="text-slate-500"> 외 {types.length - 1}</span>}
      </span>
      {types.length > 1 && (
        <div className="hidden group-hover:block absolute z-10 top-full left-0 mt-1 bg-slate-800 border border-slate-700 rounded-lg shadow-xl p-2 whitespace-nowrap">
          {types.map((ty, i) => (
            <div key={i} className="text-xs font-bold text-slate-200 py-0.5">{ty}</div>
          ))}
        </div>
      )}
    </div>
  );
}

interface DisplayTransaction extends Transaction {
  _groupTypes?: string[];
  _groupSub?: string;
}

// 워크북은 직접입력에서 여러 유형을 동시에 선택해도 유형별로 따로 콘이 차감되어 행이 나뉜다.
// 같은 "생성" 클릭에서 나온 행임을 알 수 있도록 description에 심어둔 {{batch:id}} 마커로
// 묶어서, 실전변형처럼 한 행으로 보여준다 (금액은 합산, 잔액은 배치 내 가장 낮은 값 = 최종 잔액).
function groupWorkbookBatches(list: Transaction[]): DisplayTransaction[] {
  const out: DisplayTransaction[] = [];
  const byBatch = new Map<string, DisplayTransaction>();
  for (const t of list) {
    const isWb = t.feature_key?.startsWith('wb_direct_') || t.feature_key?.startsWith('wb_mock_');
    const bm = isWb ? t.description?.match(/\{\{batch:([^}]+)\}\}/) : null;
    if (!bm) { out.push(t); continue; }

    const batchKey = bm[1];
    const typeKey = t.feature_key!.replace(/^wb_(direct|mock)_/, '');
    const typeLabel = WB_TYPE_LABELS[typeKey] ?? typeKey;
    let g = byBatch.get(batchKey);
    if (!g) {
      const cleanDesc = t.description!.replace(/\s*\{\{batch:[^}]+\}\}/, '');
      const sub = cleanDesc.replace(typeLabel, '').replace(/\s{2,}/g, ' ').trim();
      g = { ...t, description: cleanDesc, _groupTypes: [], _groupSub: sub };
      byBatch.set(batchKey, g);
      out.push(g);
    } else {
      g.amount += t.amount;
      g.balance_after = Math.min(g.balance_after, t.balance_after);
      if (new Date(t.created_at) < new Date(g.created_at)) g.created_at = t.created_at;
    }
    g._groupTypes!.push(typeLabel);
  }
  return out;
}

function toLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const FEATURE_FILTER_OPTIONS = [
  { value: 'all', label: '전체 기능' },
  { value: 'pdf_analysis_direct', label: '지문분석' },
  { value: 'ai_question_per_type', label: '실전변형 문제' },
  { value: 'mock_exam_question_per_type', label: '모의고사변형 문제' },
  { value: 'wb_direct', label: '워크북 (직접입력)' },
  { value: 'wb_mock', label: '워크북 (모의고사)' },
  { value: 'sms', label: 'SMS' },
  { value: 'lms', label: 'LMS' },
  { value: 'kiosk', label: '키오스크 SMS' },
  { value: 'alimtalk', label: '알림톡' },
];

function getThisMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return { start: `${y}-${m}-01`, end: `${y}-${m}-${lastDay}` };
}

export default function ConHistoryPage() {
  const { start: defaultStart, end: defaultEnd } = getThisMonthRange();

  const [academySearch, setAcademySearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [typeFilter, setTypeFilter] = useState('all');
  const [featureFilter, setFeatureFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const displayRows = useMemo(() => groupWorkbookBatches(transactions), [transactions]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Summary>({ total_charge: 0, total_deduct: 0, by_feature: {} });
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');

  // 300ms 디바운스
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(academySearch), 300);
    return () => clearTimeout(t);
  }, [academySearch]);

  const fetchData = useCallback(async (p = 1) => {
    setLoading(true);
    setSearchError('');
    const params = new URLSearchParams({
      academy_search: debouncedSearch,
      start_date: startDate,
      end_date: endDate,
      type: typeFilter,
      feature_key: featureFilter,
      page: String(p),
    });
    try {
      const res = await fetch(`/api/superadmin/con-history?${params}`);
      if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
      const data = await res.json();
      const processed: Transaction[] = (data.transactions || []).map((t: Transaction) => {
        const { clean, diffCodes } = extractDiffMarker(t.description);
        return { ...t, description: clean, difficulty: diffCodes.join(',') };
      });
      setTransactions(processed);
      setTotal(data.total || 0);
      setSummary(data.summary ? { by_feature: {}, ...data.summary } : { total_charge: 0, total_deduct: 0, by_feature: {} });
      setPage(p);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : '조회 중 오류가 발생했습니다.');
      setTransactions([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, startDate, endDate, typeFilter, featureFilter]);

  useEffect(() => {
    fetchData(1);
  }, [fetchData]);

  const pageSize = 50;
  const totalPages = Math.ceil(total / pageSize);

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-black text-white">📋 CON 이력 조회</h1>
        <p className="text-sm text-slate-500 mt-1 font-bold">CON 충전 및 사용 이력을 조회합니다</p>
      </div>

      {/* 필터 영역 */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">학원 검색</label>
            <input
              type="text"
              placeholder="학원명으로 검색"
              value={academySearch}
              onChange={e => setAcademySearch(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && fetchData(1)}
              className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm font-bold text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">유형</label>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm font-bold text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">전체</option>
              <option value="charge">충전</option>
              <option value="deduct">사용</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">기능</label>
            <select
              value={featureFilter}
              onChange={e => setFeatureFilter(e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm font-bold text-white focus:border-indigo-500 focus:outline-none"
            >
              {FEATURE_FILTER_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">조회</label>
            <button
              onClick={() => fetchData(1)}
              className="w-full py-2.5 text-sm font-black bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition-all"
            >
              검색
            </button>
          </div>
        </div>
        {/* 날짜 퀵버튼 */}
        <div className="flex gap-2">
          {([
            { label: '오늘', fn: () => { const d = toLocalDate(new Date()); setStartDate(d); setEndDate(d); } },
            { label: '어제', fn: () => { const d = new Date(); d.setDate(d.getDate() - 1); const s = toLocalDate(d); setStartDate(s); setEndDate(s); } },
            { label: '7일', fn: () => { const s = new Date(); s.setDate(s.getDate() - 6); setStartDate(toLocalDate(s)); setEndDate(toLocalDate(new Date())); } },
            { label: '30일', fn: () => { const s = new Date(); s.setDate(s.getDate() - 29); setStartDate(toLocalDate(s)); setEndDate(toLocalDate(new Date())); } },
          ] as const).map(({ label, fn }) => (
            <button key={label} onClick={fn}
              className="px-3 py-1.5 text-xs font-black bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white rounded-lg border border-slate-700 hover:border-indigo-500 transition-all">
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">시작일</label>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm font-bold text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-black text-slate-400 mb-1.5">종료일</label>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm font-bold text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {searchError && (
        <div className="bg-red-950 border border-red-800 rounded-2xl p-4 text-sm font-bold text-red-300">
          ⚠️ {searchError}
        </div>
      )}

      {/* 집계 카드 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <p className="text-xs font-black text-slate-500 mb-1">총 충전</p>
          <p className="text-2xl font-black text-emerald-400">+{summary.total_charge.toLocaleString()} C</p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <p className="text-xs font-black text-slate-500 mb-1">총 사용</p>
          <p className="text-2xl font-black text-red-400">-{summary.total_deduct.toLocaleString()} C</p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <p className="text-xs font-black text-slate-500 mb-1">순 변동</p>
          <p className={`text-2xl font-black ${summary.total_charge - summary.total_deduct >= 0 ? 'text-yellow-400' : 'text-red-400'}`}>
            {summary.total_charge - summary.total_deduct >= 0 ? '+' : ''}{(summary.total_charge - summary.total_deduct).toLocaleString()} C
          </p>
        </div>
      </div>

      {/* 기능별 사용량 */}
      {Object.keys(summary.by_feature).length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-sm font-black text-white mb-3">기능별 사용량</h3>
          <div className="flex flex-wrap gap-2">
            {Object.entries(summary.by_feature)
              .sort(([, a], [, b]) => b - a)
              .map(([key, amount]) => (
                <div key={key} className="bg-slate-800 rounded-xl px-3 py-2 flex items-center gap-2">
                  <span className="text-xs font-black text-slate-300">{featureLabel(key)}</span>
                  <span className="text-xs font-black text-yellow-400">{amount.toLocaleString()} C</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* 트랜잭션 테이블 */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
          <span className="text-sm font-black text-white">총 {total.toLocaleString()}건</span>
          {loading && <span className="text-xs font-bold text-slate-400 animate-pulse">불러오는 중...</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-800/50">
              <tr>
                <th className="py-3 px-4 text-left text-xs font-black text-slate-500 whitespace-nowrap">날짜</th>
                <th className="py-3 px-4 text-left text-xs font-black text-slate-500 whitespace-nowrap">학원</th>
                <th className="py-3 px-4 text-center text-xs font-black text-slate-500 whitespace-nowrap">유형</th>
                <th className="py-3 px-4 text-left text-xs font-black text-slate-500 whitespace-nowrap">기능</th>
                <th className="py-3 px-4 text-left text-xs font-black text-slate-500 whitespace-nowrap">내용</th>
                <th className="py-3 px-4 text-center text-xs font-black text-slate-500 whitespace-nowrap">난이도</th>
                <th className="py-3 px-4 text-right text-xs font-black text-slate-500 whitespace-nowrap">금액</th>
                <th className="py-3 px-4 text-right text-xs font-black text-slate-500 whitespace-nowrap">잔액</th>
              </tr>
            </thead>
            <tbody>
              {displayRows.map(t => (
                <tr key={t.id} className="border-t border-slate-800/60 hover:bg-slate-800/20 transition-colors">
                  <td className="py-3 px-4 text-xs font-bold text-slate-500 whitespace-nowrap">{formatDate(t.created_at)}</td>
                  <td className="py-3 px-4 font-black text-white text-xs whitespace-nowrap">{t.academy_name}</td>
                  <td className="py-3 px-4 text-center">
                    <span className={`px-2 py-0.5 text-[10px] font-black rounded-md ${t.type === 'charge' ? 'bg-emerald-900/50 text-emerald-400' : 'bg-red-900/50 text-red-400'}`}>
                      {t.type === 'charge' ? '충전' : '사용'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs font-bold text-slate-400 whitespace-nowrap">
                    {t._groupTypes
                      ? `워크북 (${t.feature_key?.startsWith('wb_mock_') ? '모의' : '직접'})`
                      : featureLabel(t.feature_key, t.description)}
                  </td>
                  <td className="py-3 px-4 text-xs font-bold text-slate-300 max-w-xs">
                    {(() => {
                      if (t._groupTypes) {
                        return (
                          <div className="flex flex-col gap-0.5">
                            <TypeListBadge types={t._groupTypes} />
                            {t._groupSub && <span className="text-slate-500 text-[11px]">{t._groupSub}</span>}
                          </div>
                        );
                      }
                      const { types, rest } = parseUsedTypes(t.description);
                      if (types.length === 0) return <span title={t.description ?? ''}>{translateDesc(t.description)}</span>;
                      return (
                        <div className="flex flex-col gap-0.5">
                          <TypeListBadge types={types} />
                          <span className="text-slate-500 text-[11px]">{translateDesc(rest)}</span>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="py-3 px-4 text-center whitespace-nowrap">
                    <DifficultyBadge codes={t.difficulty ? t.difficulty.split(',').filter(Boolean) : []} />
                  </td>
                  <td className="py-3 px-4 text-right font-black whitespace-nowrap">
                    <span className={t.type === 'charge' ? 'text-emerald-400' : 'text-red-400'}>
                      {t.type === 'charge' ? '+' : '-'}{t.amount.toLocaleString()} C
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-black text-yellow-400 whitespace-nowrap">{t.balance_after.toLocaleString()} C</td>
                </tr>
              ))}
              {!loading && displayRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-16 text-center text-slate-600 font-bold">이력이 없습니다</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="px-5 py-3 border-t border-slate-800 flex items-center justify-between">
            <button
              onClick={() => fetchData(page - 1)}
              disabled={page <= 1}
              className="px-4 py-2 text-xs font-black bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-all disabled:opacity-30"
            >
              이전
            </button>
            <span className="text-xs font-bold text-slate-400">{page} / {totalPages}</span>
            <button
              onClick={() => fetchData(page + 1)}
              disabled={page >= totalPages}
              className="px-4 py-2 text-xs font-black bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-all disabled:opacity-30"
            >
              다음
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';

interface PricingItem {
  id: string;
  feature_key: string;
  feature_name: string;
  cost_per_use: number;
  unit_description: string;
  is_active: boolean;
  updated_at: string;
}

interface SubSection { label: string; keys: string[] }
interface SectionConfig {
  key: string; label: string; color: string;
  subsections?: SubSection[]; keys?: string[];
  noToggle?: boolean; note?: string; model?: string;
}
type ModelKey = 'gpt-5.1' | 'gpt-5.5' | 'gpt-5.6-luna' | 'gpt-6.2-sol';
interface ModelPricing { inputPricePerM: number; outputPricePerM: number }
interface FeatureTokens { in: number; out: number; model: ModelKey; steps?: number }

// ─── 레이블 ──────────────────────────────────────────────────────────────────

const WB_TYPE_LABELS: Record<string, string> = {
  passage_analysis: '지문 구문분석', passage_translation: '지문 해석지', vocab_syn_ant: '동반의어표',
  translation: '문장 해석', word_order: '단어 배열', english_writing: '영작 하기',
  vocab_choice: '어휘 고르기', vocab_fill: '어휘 채우기',
  grammar_choice: '어법 고르기', grammar_correct: '어법 고치기', grammar_correct_adv: '어법 고치기(심화)',
  combo_grammar_order: '어법 서술형 + 순서배열', combo_vocab_fill: '영작 서술형 + 어휘',
  summary_sentence: '요약문 서술형', paragraph_order: '문단 배열', sentence_arrange: '문장 배열', sentence_insertion: '문장 삽입',
  suneung_vocab_right: '적절한 어휘', suneung_vocab_wrong: '부적절한 어휘',
  suneung_grammar_right: '맞는 어법', suneung_grammar_wrong: '틀린 어법',
  combo_vocab_grammar: '어휘+어법', combo_grammar_insert: '어법+문장삽입',
};
const getWbLabel = (k: string) => WB_TYPE_LABELS[k.replace(/^wb_(direct|mock)_/, '')] ?? k;

const GRAMMAR_TYPE_LABELS: Record<string, string> = {
  fill_blank_choice: '빈칸 선택(객관식)', wrong_usage_choice: '틀린 어법 찾기(객관식)', correct_usage_choice: '맞는 어법 찾기(객관식)',
  count_correct_choice: '개수 세기(객관식)', underline_usage_choice: '밑줄 어법(객관식)', wrong_part_choice: '틀린 부분 찾기(객관식)',
  error_correction_short: '오류 고치기(주관식)', form_change_short: '어형 변화(주관식)',
  sentence_transform_essay: '문장 전환(서술형)', conditional_writing_essay: '조건 영작(서술형)',
};
const getGrammarTypeLabel = (k: string) => GRAMMAR_TYPE_LABELS[k.replace(/^grammar_type_/, '')] ?? k;

const KEY_DISPLAY_NAMES: Record<string, string> = {
  signup_bonus: '가입 보너스',
  profile_completion_bonus: '프로필 완성 보너스',
  signup_bonus_referral: '추천인 코드 사용 보너스',
  referral_reward: '추천인 적립',
};
const getKeyLabel = (k: string) => {
  if (k.startsWith('wb_')) return getWbLabel(k);
  if (k.startsWith('grammar_type_')) return getGrammarTypeLabel(k);
  return KEY_DISPLAY_NAMES[k] ?? k;
};

// ─── feature key 목록 ─────────────────────────────────────────────────────────

const WB_DIRECT_KEYS = [
  'wb_direct_passage_translation','wb_direct_vocab_syn_ant','wb_direct_passage_analysis',
  'wb_direct_translation','wb_direct_word_order','wb_direct_english_writing',
  'wb_direct_vocab_choice','wb_direct_vocab_fill',
  'wb_direct_grammar_choice','wb_direct_grammar_correct','wb_direct_grammar_correct_adv',
  'wb_direct_combo_grammar_order','wb_direct_combo_vocab_fill','wb_direct_summary_sentence',
  'wb_direct_paragraph_order','wb_direct_sentence_arrange','wb_direct_sentence_insertion',
  'wb_direct_suneung_vocab_right','wb_direct_suneung_vocab_wrong',
  'wb_direct_suneung_grammar_right','wb_direct_suneung_grammar_wrong',
  'wb_direct_combo_vocab_grammar','wb_direct_combo_grammar_insert',
];
const WB_MOCK_KEYS = WB_DIRECT_KEYS.map(k => k.replace('wb_direct_', 'wb_mock_'));

// admin(원장님) 화면의 유형 목록·순서(QUESTION_TYPE_OPTIONS)와 동일하게 맞춘다.
// 지문 변형은 유형 선택이 아니라 별도 옵션(선택 시 추가)이라 맨 위에 둔다.
const AI_DIRECT_KEYS = [
  'ai_type_passage_transform',
  'ai_type_topic_title','ai_type_fill_blank','ai_type_summary','ai_type_phrase_meaning',
  'ai_type_content_match','ai_type_content_mismatch',
  'ai_type_grammar','ai_type_vocab_paraphrase','ai_type_vocab_blank',
  'ai_type_flow','ai_type_sentence_order','ai_type_sentence_insertion',
];
const AI_MOCK_KEYS = AI_DIRECT_KEYS.map(k => k.replace('ai_type_', 'mock_ai_type_'));

// 문법 문제 생성(grammar_generation_jobs) — grammar_question_types.code 10종과 1:1.
const GRAMMAR_TYPE_KEYS = [
  'grammar_type_fill_blank_choice', 'grammar_type_wrong_usage_choice', 'grammar_type_correct_usage_choice',
  'grammar_type_count_correct_choice', 'grammar_type_underline_usage_choice', 'grammar_type_wrong_part_choice',
  'grammar_type_error_correction_short', 'grammar_type_form_change_short',
  'grammar_type_sentence_transform_essay', 'grammar_type_conditional_writing_essay',
];

// admin(원장님) 화면의 유형 이름(QUESTION_TYPE_OPTIONS의 label에서 "유형" 뗀 형태)과 맞춘다.
const AI_QUESTION_TYPE_LABELS: Record<string, string> = {
  topic_title: '주제/제목', fill_blank: '빈칸 추론', summary: '요약문 완성', phrase_meaning: '어구 의미 추론',
  content_match: '내용 일치', content_mismatch: '내용 불일치',
  grammar: '어법', vocab_paraphrase: '어휘 - 낱말 쓰임', vocab_blank: '어휘 (a)(b) 빈칸',
  flow: '흐름', sentence_order: '순서 배열', sentence_insertion: '문장 삽입',
  passage_transform: '지문 변형 (선택 시 추가)',
};
const getQuestionTypeLabel = (k: string) => AI_QUESTION_TYPE_LABELS[k] ?? GRAMMAR_TYPE_LABELS[k] ?? k;

// generate-exam-questions/route.ts의 kiceDiscriminationGuide(평가원형 선지 설계 지침)가
// 실제로 주입된 유형 — 의미·논리 판단으로 정답을 고르는 유형에만 적용돼 있다.
const KICE_GUIDE_TYPES = new Set(['topic_title', 'fill_blank', 'summary', 'phrase_meaning']);
const hasKiceGuide = (featureKey: string): boolean => {
  const type = featureKey.replace(/^(ai_type_|mock_ai_type_)/, '');
  return KICE_GUIDE_TYPES.has(type);
};

interface RetryStat {
  question_type: string; model: string | null;
  total: number; succeeded: number; avgAttempts: number; retryRate: number;
}

interface FeatureStat {
  feature: string; question_type: string | null; model: string;
  count: number; avgInput: number; avgCached: number; avgOutput: number; avgReasoning: number; truncatedCount: number;
}
interface EffortStat {
  model: string; reasoning_effort: string; question_type: string | null;
  count: number; avgInput: number; avgCached: number; avgOutput: number; avgReasoning: number; truncatedCount: number;
}
// 화면에 보여줄 때 Low→Max 순서로 정렬하기 위한 기준 (모르는 값은 뒤로 보낸다)
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];
const effortRank = (e: string) => {
  const i = EFFORT_ORDER.indexOf(e.toLowerCase());
  return i === -1 ? 99 : i;
};

// 실전변형/워크북 feature_key → ai_usage_log에 쌓이는 (feature, question_type) 키로 변환.
// 매칭되는 실측 로그가 없으면 null.
const toUsageKey = (featureKey: string): string | null => {
  if (featureKey.startsWith('wb_direct_')) return `workbook_direct:${featureKey.slice('wb_direct_'.length)}`;
  if (featureKey.startsWith('wb_mock_'))   return `workbook_mock:${featureKey.slice('wb_mock_'.length)}`;
  if (featureKey.startsWith('mock_ai_type_')) return `exam_question:${featureKey.slice('mock_ai_type_'.length)}`;
  if (featureKey.startsWith('ai_type_'))       return `exam_question:${featureKey.slice('ai_type_'.length)}`;
  if (featureKey.startsWith('grammar_type_'))  return `grammar_question:${featureKey.slice('grammar_type_'.length)}`;
  return null;
};

// ─── 유형별 평균 토큰 (프롬프트 분석 기반 추정) ──────────────────────────────

const T = (i: number, o: number, m: ModelKey = 'gpt-5.1', steps = 1): FeatureTokens => ({ in: i, out: o, model: m, steps });

// 워크북 base (wb_direct_* 접두사 없는 순수 타입명)
const WB_TOKENS: Record<string, FeatureTokens> = {
  passage_translation:   T(700,   700),  // 지문 해석지: sentences JSON (title/summary/keyword_bullets 포함)
  vocab_syn_ant:         T(700,   900),  // 동반의어표: vocab_table 15~25개 (동의어3+반의어1, 각 뜻 포함) → 출력 큼
  passage_analysis:      T(700,  2000),  // 구문분석: 전체 문장 chunk JSON → 가장 큰 출력
  translation:           T(600,   500),  // 문장 해석: 10~15문장 en/ko 쌍
  word_order:            T(600,   600),  // 단어 배열: 문장별 scrambled 배열 + answer
  english_writing:       T(600,   500),  // 영작: hint_start/hint_end + answer × 10~12문장
  vocab_choice:          T(650,   900),  // 어휘고르기: 지문에 N[A/B] 삽입 + answer_key
  vocab_fill:            T(650,   900),  // 어휘채우기: sentences JSON (en/ko + 빈칸) + answer_key
  grammar_choice:        T(650,   900),  // 어법고르기: 지문에 N[A/B] 삽입 + answer_key
  grammar_correct:       T(650,   700),  // 어법고치기: 지문에 N[word] 삽입 + answer_key
  grammar_correct_adv:   T(650,   700),  // 어법고치기(심화): sentences JSON + answer_key
  combo_grammar_order:   T(800,  1200),  // 문단배열+어법수정: paragraphs × 5 + grammar_errors × 3
  combo_vocab_fill:      T(800,  1200),  // 어휘+문장완성: passage + q1_choices + q2_items
  summary_sentence:      T(600,   400),  // 요약문 서술형: 짧은 요약문 + 빈칸 + answer_key
  paragraph_order:       T(600,   700),  // 문단 배열: fixed + shuffled × 3~4 + answer
  sentence_arrange:      T(600,   700),  // 문장 배열: fixed + shuffled 문장 × 5~8 + answer
  sentence_insertion:    T(600,   500),  // 문장 삽입: insert_sentence + passage(①~⑤) + answer
  suneung_vocab_right:   T(650,   700),  // 수능 어휘(맞는): passage + choices × 5 + answer
  suneung_vocab_wrong:   T(650,   600),  // 수능 어휘(틀린): passage + answer_key
  suneung_grammar_right: T(650,   700),  // 수능 어법(맞는): passage + choices × 5 + answer
  suneung_grammar_wrong: T(650,   600),  // 수능 어법(틀린): passage + answer_key
  combo_vocab_grammar:   T(800,  1000),  // 어휘+어법: passage(A~E + ①~⑤) + q1/q2 choices
  combo_grammar_insert:  T(800,  1000),  // 어법+문장삽입: passage((A)~(E) + ①~⑤) + grammar + insert
};

const FEATURE_TOKENS: Record<string, FeatureTokens> = {
  // 지문분석: 시스템 프롬프트+지문 / 변형지문+T/F 10개+요약+어휘표 6가지
  pdf_analysis_direct: T(1500, 2200),
  pdf_analysis_mock:   T(1600, 2200), // 모의고사 지문이 약간 더 긺

  // 워크북 직접 입력 (지문 길이 평균)
  ...Object.fromEntries(Object.entries(WB_TOKENS).map(([k, v]) => [`wb_direct_${k}`, v])),
  // 워크북 모의고사 (지문 100토큰 더 긺)
  ...Object.fromEntries(Object.entries(WB_TOKENS).map(([k, v]) => [`wb_mock_${k}`, { ...v, in: v.in + 100 }])),

  // 실전 변형 직접 입력 — gpt-6.2-sol(Medium) 실측 테스트 중 (전 유형 공통)
  // 2단계(MULTI_STEP): grammar/vocab_paraphrase/vocab_blank/fill_blank/summary/phrase_meaning/sentence_order
  // 1단계: topic_title/flow/sentence_insertion/content_match/content_mismatch/passage_transform
  ai_type_topic_title:        T(1500, 1500, 'gpt-6.2-sol'),
  ai_type_grammar:            T(4500, 5500, 'gpt-6.2-sol', 2),
  ai_type_vocab_paraphrase:   T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_vocab_blank:        T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_fill_blank:         T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_summary:            T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_flow:               T(1500, 1500, 'gpt-6.2-sol'),
  ai_type_phrase_meaning:     T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_sentence_order:     T(1500, 1500, 'gpt-6.2-sol', 2),
  ai_type_sentence_insertion: T(1500, 1500, 'gpt-6.2-sol'),
  ai_type_content_match:      T(1500, 1500, 'gpt-6.2-sol'),
  ai_type_content_mismatch:   T(1500, 1500, 'gpt-6.2-sol'),
  ai_type_passage_transform:  T(1500, 1500, 'gpt-6.2-sol'),         // 1단계 · 원문 paraphrase 1회

  // 실전 변형 모의고사 (모의고사 지문 약간 더 긺)
  mock_ai_type_topic_title:        T(1600, 1500, 'gpt-6.2-sol'),
  mock_ai_type_grammar:            T(4500, 5500, 'gpt-6.2-sol', 2),
  mock_ai_type_vocab_paraphrase:   T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_vocab_blank:        T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_fill_blank:         T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_summary:            T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_flow:               T(1600, 1500, 'gpt-6.2-sol'),
  mock_ai_type_phrase_meaning:     T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_sentence_order:     T(1600, 1500, 'gpt-6.2-sol', 2),
  mock_ai_type_sentence_insertion: T(1600, 1500, 'gpt-6.2-sol'),
  mock_ai_type_content_match:      T(1600, 1500, 'gpt-6.2-sol'),
  mock_ai_type_content_mismatch:   T(1600, 1500, 'gpt-6.2-sol'),
  mock_ai_type_passage_transform:  T(1600, 1500, 'gpt-6.2-sol'),

  // 문법 문제 생성 — 객관식은 선지 5개 구성이 들어가 출력이 더 길고, 서술형은 모범답안 여러 개를 요구해 상대적으로 길다.
  grammar_type_fill_blank_choice:        T(1200, 900,  'gpt-6.2-sol'),
  grammar_type_wrong_usage_choice:       T(1200, 1000, 'gpt-6.2-sol'),
  grammar_type_correct_usage_choice:     T(1200, 900,  'gpt-6.2-sol'),
  grammar_type_count_correct_choice:     T(1300, 1100, 'gpt-6.2-sol'),
  grammar_type_underline_usage_choice:   T(1300, 1000, 'gpt-6.2-sol'),
  grammar_type_wrong_part_choice:        T(1200, 900,  'gpt-6.2-sol'),
  grammar_type_error_correction_short:   T(1100, 700,  'gpt-6.2-sol'),
  grammar_type_form_change_short:        T(1100, 700,  'gpt-6.2-sol'),
  grammar_type_sentence_transform_essay: T(1200, 900,  'gpt-6.2-sol'),
  grammar_type_conditional_writing_essay:T(1200, 900,  'gpt-6.2-sol'),
};

// ─── 섹션 설정 ────────────────────────────────────────────────────────────────

const SECTIONS: SectionConfig[] = [
  {
    key: 'signup', label: '가입 CON', color: 'text-yellow-400',
    keys: ['signup_bonus', 'profile_completion_bonus', 'signup_bonus_referral', 'referral_reward'],
    noToggle: true,
    note: '가입 기본 CON · 프로필 완성 보너스 · 추천인 코드 사용 시 추가 · 추천인 적립',
  },
  {
    key: 'sms', label: '메시지 발송 (SMS / 알림톡)', color: 'text-violet-400',
    keys: ['sms', 'lms', 'alimtalk'],
    noToggle: true,
    note: 'SMS: 90바이트 이하 · 초과 시 LMS · 알림톡: 카카오 채널 발송',
  },
  {
    key: 'pdf', label: '지문분석', color: 'text-teal-400',
    model: 'gpt-5.1',
    subsections: [
      { label: '직접 입력', keys: ['pdf_analysis_direct'] },
      { label: '모의고사',  keys: ['pdf_analysis_mock'] },
    ],
  },
  {
    key: 'workbook', label: '워크북', color: 'text-rose-400',
    model: 'gpt-5.1',
    subsections: [
      { label: '직접 입력', keys: WB_DIRECT_KEYS },
      { label: '모의고사',  keys: WB_MOCK_KEYS },
    ],
  },
  {
    key: 'exam_direct', label: '실전 변형 문제 (직접 입력)', color: 'text-blue-400',
    model: 'gpt-6.2-sol × Medium (실측 테스트 중, 전 유형 공통) / 2단계: 어법·어휘낱말쓰임·어휘(a)(b)빈칸·빈칸추론·요약문·어구의미·순서배열 / 1단계: 주제제목·흐름·문장삽입·내용일치·내용불일치·지문변형',
    keys: AI_DIRECT_KEYS,
  },
  {
    key: 'exam_mock', label: '실전 변형 문제 (모의고사)', color: 'text-indigo-400',
    model: 'gpt-6.2-sol × Medium (실측 테스트 중, 전 유형 공통) / 2단계: 어법·어휘낱말쓰임·어휘(a)(b)빈칸·빈칸추론·요약문·어구의미·순서배열 / 1단계: 주제제목·흐름·문장삽입·내용일치·내용불일치·지문변형',
    keys: AI_MOCK_KEYS,
  },
  {
    key: 'grammar', label: '문법 문제 생성', color: 'text-amber-400',
    model: 'gpt-6.2-sol × Medium',
    keys: GRAMMAR_TYPE_KEYS,
  },
];

// ─── 탭 구성 ──────────────────────────────────────────────────────────────────

const TABS = ['지문분석', '워크북', '실전 변형 문제', '문법 문제 생성', '설정 및 통계'] as const;
type TabKey = typeof TABS[number];

// SECTIONS 각 항목이 어느 탭에 속하는지 — 가입 CON/메시지 발송은 콘텐츠 생성이 아니라
// 운영 설정에 가까워 "설정 및 통계" 탭으로 묶는다.
const SECTION_TABS: Record<string, TabKey> = {
  signup: '설정 및 통계',
  sms: '설정 및 통계',
  pdf: '지문분석',
  workbook: '워크북',
  exam_direct: '실전 변형 문제',
  exam_mock: '실전 변형 문제',
  grammar: '문법 문제 생성',
};

// ─── 기본 모델 단가 ───────────────────────────────────────────────────────────

const DEFAULT_MODEL_PRICING: Record<ModelKey, ModelPricing> = {
  'gpt-5.1':      { inputPricePerM: 1.25, outputPricePerM: 10.0 },
  'gpt-5.5':      { inputPricePerM: 5.0,  outputPricePerM: 30.0 },
  'gpt-5.6-luna': { inputPricePerM: 5.0,  outputPricePerM: 30.0 },
  // 추론 모델 — 추론 토큰은 별도 단가가 아니라 출력 토큰과 동일한 단가로 과금된다.
  'gpt-6.2-sol':  { inputPricePerM: 2.0,  outputPricePerM: 10.0 },
};
const MODEL_KEYS: ModelKey[] = ['gpt-5.1', 'gpt-5.5', 'gpt-5.6-luna', 'gpt-6.2-sol'];

// ─── 컴포넌트 ─────────────────────────────────────────────────────────────────

export default function ConPricingPage() {
  const [activeTab, setActiveTab] = useState<TabKey>('지문분석');
  const [pricing, setPricing] = useState<PricingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<Record<string, string>>({});
  const [inserting, setInserting] = useState<string | null>(null);

  const [exchangeRate, setExchangeRate] = useState(1380);
  const [rateDate, setRateDate] = useState('');
  const [rateError, setRateError] = useState(false);
  const [modelPricing, setModelPricing] = useState<Record<ModelKey, ModelPricing>>(DEFAULT_MODEL_PRICING);
  const [costSaveStatus, setCostSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialLoad = useRef(true);

  const [retryStats, setRetryStats] = useState<RetryStat[]>([]);
  const [retryStatsLoading, setRetryStatsLoading] = useState(true);
  const [retryStatsDays, setRetryStatsDays] = useState(7);
  const [retryStatsTotal, setRetryStatsTotal] = useState(0);

  const [featureStats, setFeatureStats] = useState<FeatureStat[]>([]);
  const [effortStats, setEffortStats] = useState<EffortStat[]>([]);
  const [usageStatsLoading, setUsageStatsLoading] = useState(true);
  const [usageStatsDays, setUsageStatsDays] = useState(30);

  useEffect(() => {
    setUsageStatsLoading(true);
    fetch(`/api/superadmin/ai-usage-stats?days=${usageStatsDays}`)
      .then(r => r.json())
      .then(data => {
        setFeatureStats(data.featureStats || []);
        setEffortStats(data.effortStats || []);
      })
      .finally(() => setUsageStatsLoading(false));
  }, [usageStatsDays]);

  useEffect(() => {
    setRetryStatsLoading(true);
    fetch(`/api/superadmin/generation-retry-stats?days=${retryStatsDays}`)
      .then(r => r.json())
      .then(data => {
        setRetryStats(data.stats || []);
        setRetryStatsTotal(data.totalLogged || 0);
      })
      .finally(() => setRetryStatsLoading(false));
  }, [retryStatsDays]);

  useEffect(() => {
    Promise.all([
      fetch('/api/superadmin/credits/pricing').then(r => r.json()),
      fetch('/api/superadmin/site-settings?keys=cost_calc_config').then(r => r.json()),
    ]).then(([pricingData, settingsData]) => {
      setPricing(pricingData.pricing || []);
      const raw = settingsData.settings?.cost_calc_config;
      if (raw) {
        try {
          const saved = JSON.parse(raw);
          if (typeof saved.exchangeRate === 'number') setExchangeRate(saved.exchangeRate);
          if (saved.modelPricing) setModelPricing({ ...DEFAULT_MODEL_PRICING, ...saved.modelPricing });
        } catch { /* 파싱 실패 시 기본값 사용 */ }
      }
      setLoading(false);
    }).catch(() => setLoading(false));

    // 환율은 저장된 값보다 실시간 기준 환율을 우선한다.
    fetch('/api/superadmin/fx-rate')
      .then(r => r.json())
      .then(data => {
        if (typeof data.rate === 'number') {
          setExchangeRate(data.rate);
          setRateDate(data.date);
        } else {
          setRateError(true);
        }
      })
      .catch(() => setRateError(true));
  }, []);

  useEffect(() => {
    if (isInitialLoad.current) { isInitialLoad.current = false; return; }
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    setCostSaveStatus('saving');
    autoSaveTimer.current = setTimeout(() => {
      fetch('/api/superadmin/site-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { cost_calc_config: JSON.stringify({ exchangeRate, modelPricing }) } }),
      }).then(() => {
        setCostSaveStatus('saved');
        setTimeout(() => setCostSaveStatus('idle'), 2000);
      }).catch(() => setCostSaveStatus('idle'));
    }, 1000);
  }, [exchangeRate, modelPricing]);

  const pricingMap = Object.fromEntries(pricing.map(p => [p.feature_key, p]));
  const featureStatsMap = Object.fromEntries(featureStats.map(s => [`${s.feature}:${s.question_type ?? ''}`, s]));

  const calcCost = (featureKey: string): number | null => {
    const tokens = FEATURE_TOKENS[featureKey];
    if (!tokens) return null;
    const mp = modelPricing[tokens.model];
    if (!mp) return null;
    const steps = tokens.steps ?? 1;
    const usd = ((tokens.in / 1_000_000) * mp.inputPricePerM
               + (tokens.out / 1_000_000) * mp.outputPricePerM) * steps;
    return Math.round(usd * exchangeRate * 10) / 10;
  };

  // 실측 로그(ai_usage_log) 평균 토큰 기반 실제 원가 — 쌓인 데이터가 없으면 null.
  const calcRealCost = (featureKey: string): { krw: number; count: number; truncatedCount: number } | null => {
    const usageKey = toUsageKey(featureKey);
    if (!usageKey) return null;
    const stat = featureStatsMap[usageKey];
    if (!stat) return null;
    const mp = modelPricing[stat.model as ModelKey];
    if (!mp) return null;
    const usd = (stat.avgInput / 1_000_000) * mp.inputPricePerM + (stat.avgOutput / 1_000_000) * mp.outputPricePerM;
    return { krw: Math.round(usd * exchangeRate * 10) / 10, count: stat.count, truncatedCount: stat.truncatedCount };
  };

  const startEdit  = (key: string, cur: number) => setEditing(prev => ({ ...prev, [key]: String(cur) }));
  const cancelEdit = (key: string) => {
    setEditing(prev => { const n = { ...prev }; delete n[key]; return n; });
    setSaveMsg(prev => { const n = { ...prev }; delete n[key]; return n; });
  };

  const handleInsert = async (key: string) => {
    setInserting(key);
    const name = getKeyLabel(key);
    try {
      const res = await fetch('/api/superadmin/credits/pricing', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature_key: key, feature_name: name, cost_per_use: 20, unit_description: '1회당', is_active: true }),
      });
      const d = await res.json();
      if (d.success) {
        setPricing(prev => [...prev, {
          id: d.id ?? key, feature_key: key, feature_name: name,
          cost_per_use: 20, unit_description: '1회당', is_active: true,
          updated_at: new Date().toISOString(),
        }]);
      }
    } finally { setInserting(null); }
  };

  const handleSave = async (key: string) => {
    const v = parseInt(editing[key] ?? '', 10);
    if (isNaN(v) || v < 0) return;
    setSaving(key);
    try {
      const res = await fetch('/api/superadmin/credits/pricing', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature_key: key, cost_per_use: v }),
      });
      const d = await res.json();
      if (d.success) {
        setPricing(prev => prev.map(p => p.feature_key === key ? { ...p, cost_per_use: v } : p));
        cancelEdit(key);
        setSaveMsg(prev => ({ ...prev, [key]: '저장됨' }));
        setTimeout(() => setSaveMsg(prev => { const n = { ...prev }; delete n[key]; return n; }), 2000);
      } else {
        setSaveMsg(prev => ({ ...prev, [key]: `오류: ${d.error}` }));
      }
    } catch {
      setSaveMsg(prev => ({ ...prev, [key]: '서버 오류' }));
    } finally { setSaving(null); }
  };

  const handleToggle = useCallback(async (key: string, cur: boolean) => {
    setToggling(key);
    try {
      const res = await fetch('/api/superadmin/credits/pricing', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature_key: key, is_active: !cur }),
      });
      const d = await res.json();
      if (d.success) setPricing(prev => prev.map(p => p.feature_key === key ? { ...p, is_active: !cur } : p));
    } finally { setToggling(null); }
  }, []);

  const renderRow = (item: PricingItem, showToggle: boolean) => {
    const ev = editing[item.feature_key];
    const isSaving = saving === item.feature_key;
    const isToggling = toggling === item.feature_key;
    const msg = saveMsg[item.feature_key];
    const tokens = FEATURE_TOKENS[item.feature_key];
    const costKRW = calcCost(item.feature_key);
    const realCost = calcRealCost(item.feature_key);

    return (
      <tr key={item.id} className={`border-t border-slate-800 transition-colors ${item.is_active ? 'hover:bg-slate-800/20' : 'opacity-40 hover:bg-slate-800/10'}`}>
        <td className="py-3 px-4">
          <p className="font-black text-white text-sm flex items-center gap-1.5">
            {item.feature_key.startsWith('wb_') ? getWbLabel(item.feature_key) : KEY_DISPLAY_NAMES[item.feature_key] ?? item.feature_name}
            {hasKiceGuide(item.feature_key) && (
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40" title="평가원형 선지 설계 지침 적용됨">
                평가원형
              </span>
            )}
          </p>
          <p className="text-[10px] text-slate-600 font-bold mt-0.5">{item.feature_key}</p>
        </td>
        <td className="py-3 px-4 text-slate-400 font-bold text-xs whitespace-nowrap">{item.unit_description}</td>
        <td className="py-3 px-4 text-center">
          {tokens
            ? <span className="text-[11px] font-bold text-slate-500 tabular-nums whitespace-nowrap">
                {tokens.in.toLocaleString()} / {tokens.out.toLocaleString()}
                {tokens.model === 'gpt-5.5' && <span className="ml-1 text-[9px] text-amber-500 font-black">5.5</span>}
                {(tokens.steps ?? 1) > 1 && <span className="ml-1 text-[9px] text-orange-400 font-black">×{tokens.steps}</span>}
              </span>
            : <span className="text-slate-700 text-xs">—</span>
          }
        </td>
        <td className="py-3 px-4 text-center">
          {costKRW !== null
            ? <span className="font-bold text-slate-300 text-xs whitespace-nowrap">~{costKRW.toLocaleString()}원</span>
            : <span className="text-slate-700 text-xs">—</span>
          }
        </td>
        <td className="py-3 px-4 text-center">
          {realCost !== null
            ? <span className="font-bold text-emerald-400 text-xs whitespace-nowrap" title={`최근 ${realCost.count}건 실측 평균`}>
                {realCost.krw.toLocaleString()}원 <span className="text-slate-600">({realCost.count}건)</span>
                {realCost.truncatedCount > 0 && (
                  <span className="ml-1 text-red-400" title={`${realCost.truncatedCount}건이 응답 길이 제한에 걸려 잘림 — 토큰 폭주 가능성`}>⚠️{realCost.truncatedCount}</span>
                )}
              </span>
            : <span className="text-slate-700 text-xs">데이터 없음</span>
          }
        </td>
        <td className="py-3 px-4 text-center">
          {ev !== undefined ? (
            <input type="number" min="0" value={ev}
              onChange={e => setEditing(prev => ({ ...prev, [item.feature_key]: e.target.value }))}
              className="w-20 text-center px-2 py-1.5 bg-slate-800 border-2 border-yellow-500 rounded-lg text-white font-black focus:outline-none text-sm"
              autoFocus />
          ) : (
            <span className="font-black text-yellow-400">{item.cost_per_use} C</span>
          )}
          {msg && <p className={`text-[10px] font-bold mt-0.5 ${msg.startsWith('오류') || msg === '서버 오류' ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>}
        </td>
        {showToggle && (
          <td className="py-3 px-4 text-center">
            <button onClick={() => handleToggle(item.feature_key, item.is_active)} disabled={isToggling}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none disabled:opacity-50 ${item.is_active ? 'bg-emerald-500' : 'bg-slate-600'}`}>
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${item.is_active ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </button>
          </td>
        )}
        <td className="py-3 px-4 text-center">
          {ev !== undefined ? (
            <div className="flex items-center justify-center gap-1.5">
              <button onClick={() => handleSave(item.feature_key)} disabled={isSaving}
                className="px-3 py-1 text-xs font-black bg-yellow-500 hover:bg-yellow-400 text-slate-900 rounded-lg transition-all disabled:opacity-50">
                {isSaving ? '…' : '저장'}
              </button>
              <button onClick={() => cancelEdit(item.feature_key)}
                className="px-3 py-1 text-xs font-black bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg transition-all">
                취소
              </button>
            </div>
          ) : (
            <button onClick={() => startEdit(item.feature_key, item.cost_per_use)}
              className="px-3 py-1 text-xs font-black bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg transition-all">
              수정
            </button>
          )}
        </td>
        <td className="py-3 px-4 text-right text-[10px] text-slate-500 font-bold whitespace-nowrap">
          {new Date(item.updated_at).toLocaleDateString('ko-KR')}
        </td>
      </tr>
    );
  };

  const renderMissingRow = (k: string, showToggle: boolean) => {
    const isIns = inserting === k;
    const name = getKeyLabel(k);
    const colSpanExtra = showToggle ? 1 : 0;
    return (
      <tr key={k} className="border-t border-slate-800 opacity-40">
        <td className="py-3 px-4">
          <p className="font-black text-slate-400 text-sm">{name}</p>
          <p className="text-[10px] text-slate-600 font-bold mt-0.5">{k}</p>
        </td>
        <td className="py-3 px-4 text-slate-600 font-bold text-xs">1회당</td>
        <td className="py-3 px-4 text-center text-slate-700 text-xs">—</td>
        <td className="py-3 px-4 text-center text-slate-700 text-xs">—</td>
        <td className="py-3 px-4 text-center text-slate-700 text-xs">—</td>
        <td className="py-3 px-4 text-center"><span className="font-black text-slate-600 text-xs">미설정</span></td>
        {showToggle && <td />}
        <td className="py-3 px-4 text-center">
          <button onClick={() => handleInsert(k)} disabled={isIns}
            className="px-3 py-1 text-xs font-black bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg transition-all disabled:opacity-50">
            {isIns ? '…' : '추가'}
          </button>
        </td>
        <td />
      </tr>
    );
  };

  const renderTable = (keys: string[], showToggle: boolean) => (
    <>
      {keys.map(k => {
        const item = pricingMap[k];
        return item ? renderRow(item, showToggle) : renderMissingRow(k, showToggle);
      })}
    </>
  );

  const renderSectionCard = (section: SectionConfig) => {
    const showToggle = !section.noToggle;
    const colCount = showToggle ? 9 : 8;
    const hasItems = section.subsections
      ? section.subsections.some(sub => sub.keys.some(k => pricingMap[k]))
      : (section.keys ?? []).some(k => pricingMap[k]);

    return (
      <div key={section.key} className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
        <div className="px-6 py-3 bg-slate-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className={`text-sm font-black ${section.color} whitespace-nowrap`}>{section.label}</h2>
            {section.model && (
              <span className="px-2 py-0.5 text-[10px] font-black bg-slate-700 text-slate-300 rounded-md border border-slate-600 whitespace-nowrap">
                🤖 {section.model}
              </span>
            )}
          </div>
          {section.note && <span className="text-xs font-bold text-slate-400 text-right">{section.note}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead className="bg-slate-800/30">
              <tr>
                <th className="py-2 px-4 text-left text-xs font-black text-slate-500">기능</th>
                <th className="py-2 px-4 text-left text-xs font-black text-slate-500">단위</th>
                <th className="py-2 px-4 text-center text-xs font-black text-slate-500">입력↑ / 출력↓ 토큰</th>
                <th className="py-2 px-4 text-center text-xs font-black text-slate-500">예상 원가</th>
                <th className="py-2 px-4 text-center text-xs font-black text-slate-500">실제 원가</th>
                <th className="py-2 px-4 text-center text-xs font-black text-slate-500">단가 (C)</th>
                {showToggle && <th className="py-2 px-4 text-center text-xs font-black text-slate-500">활성</th>}
                <th className="py-2 px-4 text-center text-xs font-black text-slate-500">수정</th>
                <th className="py-2 px-4 text-right text-xs font-black text-slate-500">수정일</th>
              </tr>
            </thead>
            <tbody>
              {section.subsections ? (
                section.subsections.map((sub, si) => (
                  <Fragment key={`sub-${si}`}>
                    <tr className="bg-slate-800/40 border-t border-slate-700">
                      <td colSpan={colCount} className="px-4 py-2">
                        <span className="text-[10px] font-black text-slate-300 uppercase tracking-wider">└ {sub.label}</span>
                      </td>
                    </tr>
                    {renderTable(sub.keys, showToggle)}
                  </Fragment>
                ))
              ) : renderTable(section.keys ?? [], showToggle)}
              {!hasItems && (
                <tr><td colSpan={colCount} className="py-4 px-4 text-xs text-slate-500 font-bold text-center">
                  DB에 항목 없음 — SQL 마이그레이션을 실행해주세요
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-black text-white">⭐ CON 관리</h1>
        <p className="text-sm text-slate-500 mt-1 font-bold">기능별 CON 단가 및 활성 여부를 설정합니다</p>
      </div>

      <div className="bg-slate-800/50 border border-slate-700 rounded-xl px-4 py-3">
        <p className="text-xs font-bold text-slate-400">
          💡 단가 변경은 즉시 적용됩니다. 유형 OFF 시 원장님 화면에서 숨겨집니다.
          신규 항목이 보이지 않으면 <code className="text-yellow-400">supabase-con-pricing-v2-migration.sql</code>을 실행해주세요.
        </p>
      </div>

      {/* 탭 */}
      <div className="flex gap-1 border-b border-slate-800 overflow-x-auto">
        {TABS.map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`px-4 py-2.5 text-sm font-black whitespace-nowrap border-b-2 transition-colors ${
              activeTab === tab ? 'border-yellow-400 text-white' : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}>
            {tab}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-16 text-slate-400 font-bold">불러오는 중...</div>
      ) : (
        <div className="space-y-4">
          {SECTIONS.filter(s => SECTION_TABS[s.key] === activeTab).map(renderSectionCard)}
          {activeTab === '문법 문제 생성' && <GrammarTagManager />}
          {activeTab === '설정 및 통계' && <SettingsAndStatsExtra
            costSaveStatus={costSaveStatus} exchangeRate={exchangeRate} rateDate={rateDate} rateError={rateError}
            modelPricing={modelPricing} setModelPricing={setModelPricing}
            usageStatsDays={usageStatsDays} setUsageStatsDays={setUsageStatsDays}
            usageStatsLoading={usageStatsLoading} effortStats={effortStats}
            retryStatsDays={retryStatsDays} setRetryStatsDays={setRetryStatsDays}
            retryStatsLoading={retryStatsLoading} retryStats={retryStats} retryStatsTotal={retryStatsTotal}
          />}
        </div>
      )}
    </div>
  );
}

interface SettingsAndStatsExtraProps {
  costSaveStatus: 'idle' | 'saving' | 'saved';
  exchangeRate: number;
  rateDate: string;
  rateError: boolean;
  modelPricing: Record<ModelKey, ModelPricing>;
  setModelPricing: Dispatch<SetStateAction<Record<ModelKey, ModelPricing>>>;
  usageStatsDays: number;
  setUsageStatsDays: Dispatch<SetStateAction<number>>;
  usageStatsLoading: boolean;
  effortStats: EffortStat[];
  retryStatsDays: number;
  setRetryStatsDays: Dispatch<SetStateAction<number>>;
  retryStatsLoading: boolean;
  retryStats: RetryStat[];
  retryStatsTotal: number;
}

function SettingsAndStatsExtra({
  costSaveStatus, exchangeRate, rateDate, rateError, modelPricing, setModelPricing,
  usageStatsDays, setUsageStatsDays, usageStatsLoading, effortStats,
  retryStatsDays, setRetryStatsDays, retryStatsLoading, retryStats, retryStatsTotal,
}: SettingsAndStatsExtraProps) {
  return (
    <>
      {/* 원가 계산기 */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-white">🧮 원가 계산기</h3>
            <p className="text-xs text-slate-500 font-bold mt-1">
              모델별 토큰 단가를 입력하면 각 기능의 원가가 자동 계산됩니다. 변경 시 자동 저장.
            </p>
          </div>
          <div className="shrink-0 text-xs font-black pt-1">
            {costSaveStatus === 'saving' && <span className="text-slate-400">저장 중...</span>}
            {costSaveStatus === 'saved'  && <span className="text-emerald-400">✓ 저장됨</span>}
          </div>
        </div>

        {/* 환율 (자동) */}
        <div className="flex items-center gap-3 p-4 bg-slate-800/50 rounded-xl border border-slate-700">
          <span className="text-xs font-black text-slate-300 whitespace-nowrap">💱 환율</span>
          <span className="min-w-28 text-center px-2 py-1.5 bg-slate-700 border border-slate-600 rounded-lg text-white font-black text-sm">
            {exchangeRate.toLocaleString()}
          </span>
          <span className="text-xs text-slate-500 font-bold">
            원 / 1 USD{rateDate && ` (${rateDate} 기준)`}
          </span>
          {rateError && (
            <span className="text-xs font-bold text-red-400">⚠️ 실시간 환율 조회 실패 — 저장된 값 사용 중</span>
          )}
        </div>

        {/* 모델별 토큰 단가 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {MODEL_KEYS.map(model => (
            <div key={model} className="p-4 bg-slate-800/40 rounded-xl border border-slate-700 space-y-3">
              <p className="text-xs font-black text-white">🤖 {model}</p>
              <div className="grid grid-cols-2 gap-3">
                {([
                  { field: 'inputPricePerM'  as const, label: '입력 토큰 단가', hint: 'USD / 1M tokens' },
                  { field: 'outputPricePerM' as const, label: '출력 토큰 단가', hint: 'USD / 1M tokens' },
                ] as const).map(({ field, label, hint }) => (
                  <div key={field} className="space-y-1">
                    <p className="text-[10px] font-black text-slate-500">{label}</p>
                    <input type="number" min="0" step="0.1"
                      value={modelPricing[model]?.[field] ?? 0}
                      onChange={e => setModelPricing(prev => ({
                        ...prev,
                        [model]: { ...prev[model], [field]: Number(e.target.value) },
                      }))}
                      className="w-full text-center px-2 py-1.5 bg-slate-700 border border-slate-600 rounded-lg text-white font-black focus:outline-none text-sm" />
                    <p className="text-[9px] text-slate-600 font-bold">{hint}</p>
                  </div>
                ))}
              </div>
              <div className="flex gap-4 pt-1 border-t border-slate-700">
                <div className="text-[10px] text-slate-500 font-bold">예시 원가:</div>
                <div className="text-[10px] font-black text-emerald-400">
                  1,000 입력 + 1,000 출력 →{' '}
                  {Math.round(((1000/1_000_000) * (modelPricing[model]?.inputPricePerM ?? 0)
                    + (1000/1_000_000) * (modelPricing[model]?.outputPricePerM ?? 0)) * exchangeRate * 100) / 100}원
                </div>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[10px] text-slate-600 font-bold">
          * 예상 원가 = (평균입력토큰 / 1M × 입력단가 + 평균출력토큰 / 1M × 출력단가) × 환율 · 토큰 수는 실제 프롬프트 분석 기반 추정치
        </p>
      </div>

      {/* 추론 강도별 실측 비교 */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-white">🧪 추론 강도별 실측 비교</h3>
            <p className="text-xs text-slate-500 font-bold mt-1">
              gpt-6.2-sol처럼 reasoning_effort(Low/Medium/High/XHigh/Max)를 쓰는 모델에서 실제 호출 시 기록된 평균 토큰·원가입니다.
            </p>
          </div>
          <select value={usageStatsDays} onChange={e => setUsageStatsDays(Number(e.target.value))}
            className="shrink-0 text-xs font-black px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-white focus:outline-none">
            {[7, 14, 30, 60, 90].map(d => <option key={d} value={d}>최근 {d}일</option>)}
          </select>
        </div>
        {usageStatsLoading ? (
          <p className="text-xs text-slate-500 font-bold text-center py-4">불러오는 중...</p>
        ) : effortStats.length === 0 ? (
          <p className="text-xs text-slate-500 font-bold text-center py-4">
            아직 reasoning_effort가 기록된 호출이 없습니다. gpt-6.2-sol 테스트를 시작하면 여기에 Low~Max별 실측 평균이 쌓입니다.
          </p>
        ) : (
          [...new Set(effortStats.map(s => s.model))].map(model => {
            const rows = effortStats.filter(s => s.model === model)
              .sort((a, b) => effortRank(a.reasoning_effort) - effortRank(b.reasoning_effort)
                || getQuestionTypeLabel(a.question_type ?? '').localeCompare(getQuestionTypeLabel(b.question_type ?? '')));
            const mp = modelPricing[model as ModelKey];
            return (
              <div key={model} className="space-y-2">
                <p className="text-xs font-black text-white">🤖 {model}</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[680px]">
                    <thead className="bg-slate-800/30">
                      <tr>
                        <th className="py-2 px-3 text-left text-xs font-black text-slate-500">추론 강도</th>
                        <th className="py-2 px-3 text-left text-xs font-black text-slate-500">유형</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">샘플 수</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">평균 입력</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">평균 캐시</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">평균 출력</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">평균 추론</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">실제 원가</th>
                        <th className="py-2 px-3 text-center text-xs font-black text-slate-500">⚠️ 길이제한</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(r => {
                        const usd = mp ? (r.avgInput / 1_000_000) * mp.inputPricePerM + (r.avgOutput / 1_000_000) * mp.outputPricePerM : null;
                        const krw = usd !== null ? Math.round(usd * exchangeRate * 10) / 10 : null;
                        return (
                          <tr key={`${r.reasoning_effort}:${r.question_type ?? ''}`} className="border-t border-slate-800">
                            <td className="py-2 px-3 font-black text-slate-200 capitalize">{r.reasoning_effort}</td>
                            <td className="py-2 px-3 text-slate-300 font-bold">{r.question_type ? getQuestionTypeLabel(r.question_type) : '—'}</td>
                            <td className="py-2 px-3 text-center text-slate-400 font-bold">{r.count}</td>
                            <td className="py-2 px-3 text-center text-slate-400 font-bold">{r.avgInput.toLocaleString()}</td>
                            <td className="py-2 px-3 text-center text-slate-400 font-bold">{r.avgCached.toLocaleString()}</td>
                            <td className="py-2 px-3 text-center text-slate-400 font-bold">{r.avgOutput.toLocaleString()}</td>
                            <td className="py-2 px-3 text-center text-slate-400 font-bold">{r.avgReasoning.toLocaleString()}</td>
                            <td className="py-2 px-3 text-center font-black text-emerald-400">{krw !== null ? `${krw.toLocaleString()}원` : '—'}</td>
                            <td className="py-2 px-3 text-center font-black">
                              {r.truncatedCount > 0
                                ? <span className="text-red-400">{r.truncatedCount}/{r.count}건</span>
                                : <span className="text-slate-700">0건</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })
        )}
        <p className="text-[10px] text-slate-600 font-bold">
          * 추론 토큰은 이미 평균 출력 토큰에 포함된 값이라(별도 단가 없음) 실제 원가 계산에 중복으로 더하지 않습니다.
        </p>
      </div>

      {/* 재시도 통계 */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-white">🔁 실전변형 재시도 통계</h3>
            <p className="text-xs text-slate-500 font-bold mt-1">
              유형별 평균 시도 횟수·재시도율입니다. 재시도가 잦은 유형은 실제 원가가 위 계산보다 높습니다.
            </p>
          </div>
          <select value={retryStatsDays} onChange={e => setRetryStatsDays(Number(e.target.value))}
            className="shrink-0 text-xs font-black px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-white focus:outline-none">
            <option value={1}>최근 1일</option>
            <option value={7}>최근 7일</option>
            <option value={30}>최근 30일</option>
            <option value={90}>최근 90일</option>
          </select>
        </div>

        {retryStatsLoading ? (
          <div className="text-center py-8 text-slate-400 font-bold text-sm">불러오는 중...</div>
        ) : retryStats.length === 0 ? (
          <div className="text-center py-8 text-slate-500 font-bold text-sm">
            기록된 데이터가 없습니다.<br />
            <code className="text-yellow-400 text-xs">supabase-generation-retry-log-migration.sql</code>을 아직 실행하지 않았다면 먼저 실행해주세요.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-black text-slate-500 border-b border-slate-800">
                  <th className="py-2 pr-4">유형</th>
                  <th className="py-2 pr-4">모델</th>
                  <th className="py-2 pr-4 text-right">생성 횟수</th>
                  <th className="py-2 pr-4 text-right">성공</th>
                  <th className="py-2 pr-4 text-right">평균 시도</th>
                  <th className="py-2 pr-4 text-right">재시도율</th>
                </tr>
              </thead>
              <tbody>
                {retryStats.map(s => (
                  <tr key={`${s.question_type}:${s.model ?? ''}`} className="border-b border-slate-800/60">
                    <td className="py-2 pr-4 font-bold text-white">{getQuestionTypeLabel(s.question_type)}</td>
                    <td className="py-2 pr-4 text-slate-400 font-bold">{s.model ?? '-'}</td>
                    <td className="py-2 pr-4 text-right text-slate-300 font-bold">{s.total}</td>
                    <td className="py-2 pr-4 text-right text-slate-300 font-bold">{s.succeeded}</td>
                    <td className="py-2 pr-4 text-right text-slate-300 font-bold">{s.avgAttempts}</td>
                    <td className={`py-2 pr-4 text-right font-black ${s.retryRate >= 30 ? 'text-red-400' : s.retryRate >= 10 ? 'text-yellow-400' : 'text-emerald-400'}`}>
                      {s.retryRate}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[10px] text-slate-600 font-bold mt-2">
              * 총 {retryStatsTotal.toLocaleString()}건 기록 · 재시도율 = 2회 이상 시도한 생성의 비율
            </p>
          </div>
        )}
      </div>
    </>
  );
}

/* ───────────────────────────────────────────────────────────────────────── */
/* 문법 문제 생성 — 빠른 선택 태그 관리 */

interface GrammarTagCategoryNode { id: number; name: string; depth: number; children: GrammarTagCategoryNode[] }
interface GrammarTag { id: number; code: string; name: string; sortOrder: number; leafIds: number[] }

function flattenGrammarLeaves(nodes: GrammarTagCategoryNode[]): GrammarTagCategoryNode[] {
  const out: GrammarTagCategoryNode[] = [];
  for (const n of nodes) {
    if (n.depth === 3) out.push(n);
    out.push(...flattenGrammarLeaves(n.children));
  }
  return out;
}

function GrammarTagManager() {
  const [categories, setCategories] = useState<GrammarTagCategoryNode[]>([]);
  const [tags, setTags] = useState<GrammarTag[]>([]);
  const [loading, setLoading] = useState(true);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [draftLeafIds, setDraftLeafIds] = useState<Set<number>>(new Set());
  const [expandedMajorId, setExpandedMajorId] = useState<number | null>(null);
  const [savingAssign, setSavingAssign] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    fetch('/api/superadmin/grammar-tags')
      .then(r => r.json())
      .then(data => {
        setCategories(data.categories ?? []);
        setTags(data.tags ?? []);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async () => {
    setCreateError('');
    if (!newCode.trim() || !newName.trim()) { setCreateError('code와 이름을 모두 입력해주세요.'); return; }
    setCreating(true);
    try {
      const res = await fetch('/api/superadmin/grammar-tags', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: newCode.trim(), name: newName.trim() }),
      });
      const d = await res.json();
      if (!res.ok) { setCreateError(d.error ?? '생성에 실패했습니다.'); return; }
      setTags(prev => [...prev, d.tag]);
      setNewCode(''); setNewName('');
    } finally { setCreating(false); }
  };

  const startEditAssign = (tag: GrammarTag) => {
    setEditingTagId(tag.id);
    setDraftLeafIds(new Set(tag.leafIds));
    setExpandedMajorId(null);
  };

  const saveAssign = async () => {
    if (editingTagId == null) return;
    setSavingAssign(true);
    try {
      const res = await fetch('/api/superadmin/grammar-tags', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tagId: editingTagId, leafIds: [...draftLeafIds] }),
      });
      if (res.ok) {
        setTags(prev => prev.map(t => t.id === editingTagId ? { ...t, leafIds: [...draftLeafIds] } : t));
        setEditingTagId(null);
      }
    } finally { setSavingAssign(false); }
  };

  const handleDelete = async (tagId: number) => {
    if (!confirm('이 태그를 삭제하시겠습니까? 연결된 문법 개념 지정도 함께 삭제됩니다.')) return;
    setDeletingId(tagId);
    try {
      const res = await fetch(`/api/superadmin/grammar-tags?tagId=${tagId}`, { method: 'DELETE' });
      if (res.ok) setTags(prev => prev.filter(t => t.id !== tagId));
    } finally { setDeletingId(null); }
  };

  const startRename = (tag: GrammarTag) => { setRenamingId(tag.id); setRenameValue(tag.name); };
  const saveRename = async (tagId: number) => {
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    const res = await fetch('/api/superadmin/grammar-tags', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tagId, name: trimmed }),
    });
    if (res.ok) {
      setTags(prev => prev.map(t => t.id === tagId ? { ...t, name: trimmed } : t));
      setRenamingId(null);
    }
  };

  const toggleLeaf = (id: number) => {
    setDraftLeafIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
      <div className="px-6 py-3 bg-slate-800/60">
        <h2 className="text-sm font-black text-amber-400">빠른 선택 태그 관리</h2>
        <p className="text-xs text-slate-500 font-bold mt-0.5">
          태그에 문법 개념(소분류)을 미리 지정해두면, 원장님 화면의 &quot;문법 개념&quot; 단계에서 빠른 선택으로 불러와 쓸 수 있습니다.
        </p>
      </div>
      <div className="p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-2 p-3 bg-slate-800/40 rounded-xl border border-slate-700">
          <div>
            <p className="text-[10px] font-black text-slate-500 mb-1">code (영문·숫자·_)</p>
            <input value={newCode} onChange={e => setNewCode(e.target.value)} placeholder="school_exam"
              className="px-2 py-1.5 bg-slate-700 border border-slate-600 rounded-lg text-white text-xs font-bold w-36 focus:outline-none" />
          </div>
          <div>
            <p className="text-[10px] font-black text-slate-500 mb-1">이름</p>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="내신 핵심 문법"
              className="px-2 py-1.5 bg-slate-700 border border-slate-600 rounded-lg text-white text-xs font-bold w-44 focus:outline-none" />
          </div>
          <button onClick={handleCreate} disabled={creating}
            className="px-3 py-1.5 text-xs font-black bg-amber-600 hover:bg-amber-500 text-white rounded-lg disabled:opacity-50">
            {creating ? '생성 중...' : '+ 태그 만들기'}
          </button>
          {createError && <span className="text-xs font-bold text-red-400">{createError}</span>}
        </div>

        {loading ? (
          <p className="text-xs text-slate-500 font-bold text-center py-6">불러오는 중...</p>
        ) : tags.length === 0 ? (
          <p className="text-xs text-slate-500 font-bold text-center py-6">아직 등록된 태그가 없습니다.</p>
        ) : (
          <div className="space-y-2">
            {tags.map(tag => {
              const isEditingThis = editingTagId === tag.id;
              return (
                <div key={tag.id} className="bg-slate-800/40 border border-slate-700 rounded-xl px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      {renamingId === tag.id ? (
                        <div className="flex items-center gap-1.5">
                          <input value={renameValue} onChange={e => setRenameValue(e.target.value)}
                            className="px-2 py-1 bg-slate-700 border border-slate-600 rounded-lg text-white text-sm font-black focus:outline-none" autoFocus />
                          <button onClick={() => saveRename(tag.id)} className="text-xs font-black text-emerald-400 hover:text-emerald-300">저장</button>
                          <button onClick={() => setRenamingId(null)} className="text-xs font-black text-slate-400 hover:text-slate-300">취소</button>
                        </div>
                      ) : (
                        <p className="text-sm font-black text-white truncate">
                          {tag.name} <span className="text-[10px] text-slate-500 font-bold">{tag.code}</span>
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 font-bold mt-0.5">{tag.leafIds.length}개 개념 지정됨</p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {renamingId !== tag.id && (
                        <button onClick={() => startRename(tag)} className="px-2.5 py-1 text-xs font-black bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg">이름 수정</button>
                      )}
                      <button onClick={() => isEditingThis ? setEditingTagId(null) : startEditAssign(tag)}
                        className="px-2.5 py-1 text-xs font-black bg-amber-700/80 hover:bg-amber-600 text-white rounded-lg">
                        {isEditingThis ? '닫기' : '개념 설정'}
                      </button>
                      <button onClick={() => handleDelete(tag.id)} disabled={deletingId === tag.id}
                        className="px-2.5 py-1 text-xs font-black bg-red-900/60 hover:bg-red-800 text-red-200 rounded-lg disabled:opacity-50">
                        삭제
                      </button>
                    </div>
                  </div>

                  {isEditingThis && (
                    <div className="mt-3 pt-3 border-t border-slate-700 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-400">총 {draftLeafIds.size}개 개념 선택됨</span>
                        <div className="flex items-center gap-2">
                          <button onClick={saveAssign} disabled={savingAssign}
                            className="px-3 py-1.5 text-xs font-black bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg disabled:opacity-50">
                            {savingAssign ? '저장 중...' : '저장'}
                          </button>
                          <button onClick={() => setEditingTagId(null)} className="px-3 py-1.5 text-xs font-black bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg">취소</button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {categories.map(major => {
                          const leaves = flattenGrammarLeaves(major.children);
                          const count = leaves.filter(l => draftLeafIds.has(l.id)).length;
                          return (
                            <button key={major.id} onClick={() => setExpandedMajorId(prev => prev === major.id ? null : major.id)}
                              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black border ${expandedMajorId === major.id ? 'bg-amber-600 text-white border-amber-600' : count > 0 ? 'bg-amber-900/30 text-amber-300 border-amber-700/60' : 'bg-slate-800 text-slate-400 border-slate-700'}`}>
                              {major.name}
                              {count > 0 && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30">{count}/{leaves.length}</span>}
                            </button>
                          );
                        })}
                      </div>

                      {expandedMajorId !== null && (() => {
                        const activeMajor = categories.find(m => m.id === expandedMajorId);
                        if (!activeMajor) return null;
                        return (
                          <div className="bg-slate-900 border border-slate-700 rounded-xl p-3 space-y-2.5">
                            <div className="flex items-center justify-between">
                              <p className="text-xs font-black text-slate-300">{activeMajor.name}</p>
                              <div className="flex gap-2 text-[11px] font-black">
                                <button onClick={() => setDraftLeafIds(prev => {
                                  const next = new Set(prev);
                                  for (const leaf of flattenGrammarLeaves(activeMajor.children)) next.add(leaf.id);
                                  return next;
                                })} className="text-amber-400 hover:text-amber-300">전체 선택</button>
                                <button onClick={() => setDraftLeafIds(prev => {
                                  const next = new Set(prev);
                                  for (const leaf of flattenGrammarLeaves(activeMajor.children)) next.delete(leaf.id);
                                  return next;
                                })} className="text-slate-500 hover:text-slate-400">해제</button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
                              {activeMajor.children.map(medium => (
                                <div key={medium.id}>
                                  <p className="text-[11px] font-black text-slate-400 mb-1">{medium.name}</p>
                                  <div className="flex flex-wrap gap-1">
                                    {medium.children.map(leaf => {
                                      const selected = draftLeafIds.has(leaf.id);
                                      return (
                                        <button key={leaf.id} onClick={() => toggleLeaf(leaf.id)}
                                          className={`px-2 py-1 rounded-md text-[11px] font-bold border ${selected ? 'bg-amber-600 text-white border-amber-600' : 'bg-slate-800 text-slate-400 border-slate-700 hover:border-slate-600'}`}>
                                          {leaf.name}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

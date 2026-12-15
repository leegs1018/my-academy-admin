import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { createHash } from 'crypto';
import { randomUUID } from 'crypto';
import { createAdminClient } from '@/lib/supabase-admin';
import { logAiUsage } from '@/lib/aiUsage';
import {
  allocateGrammarQuestions,
  NoSupportedCombinationError,
  InvalidQuestionCountError,
} from '@/lib/grammarAllocation';
import { isGrammarFeatureAllowed } from '@/lib/grammarAccess';

export const runtime = 'nodejs';
export const maxDuration = 300;

const GRAMMAR_MODEL = 'gpt-6.2-sol';
const REASONING_EFFORT = 'medium' as const;
// 추론 모델은 보이는 JSON 출력 전에 내부 추론 토큰도 같은 한도 안에서 소비하므로
// 유형별 max_output_tokens에 이 여유분을 더해준다 (기존 generate-exam-questions와 동일한 이유).
const REASONING_TOKEN_BUDGET = 4000;
const MAX_CONCURRENT_BATCHES = 4;

interface GenerateBody {
  requestId: string;
  categoryIds: number[];
  grade: string;
  difficulty: string;
  questionTypes: string[];
  questionCount: number;
}

interface Slot {
  questionId: string;
  categoryId: number;
  questionType: string;
}

function extractJson(text: string): string {
  const codeBlock = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlock) return codeBlock[1].trim();
  const arrStart = text.indexOf('[');
  const arrEnd = text.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd !== -1 && arrEnd > arrStart) return text.slice(arrStart, arrEnd + 1);
  const objStart = text.indexOf('{');
  const objEnd = text.lastIndexOf('}');
  if (objStart !== -1 && objEnd !== -1) return text.slice(objStart, objEnd + 1);
  return text.trim();
}

function requestHashOf(body: GenerateBody): string {
  const normalized = JSON.stringify({
    categoryIds: [...body.categoryIds].sort((a, b) => a - b),
    grade: body.grade,
    difficulty: body.difficulty,
    questionTypes: [...body.questionTypes].sort(),
    questionCount: body.questionCount,
  });
  return createHash('sha256').update(normalized).digest('hex');
}

// 유형별 출력 필드 — 로컬 구조 검증(10종 한정이라 수기 switch로 처리, 라이브러리 불필요).
function validateShape(questionType: string, q: Record<string, unknown>): string | null {
  const isNonEmptyStr = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  const isStrArr = (v: unknown, min = 1) => Array.isArray(v) && v.length >= min && v.every(isNonEmptyStr);

  switch (questionType) {
    case 'fill_blank_choice':
      if (!isNonEmptyStr(q.sentence)) return 'sentence 누락';
      if (!isStrArr(q.choices, 5) || (q.choices as unknown[]).length !== 5) return 'choices는 5개여야 함';
      if (typeof q.answer_index !== 'number' || q.answer_index < 1 || q.answer_index > 5) return 'answer_index 범위 오류';
      return null;
    case 'wrong_usage_choice':
      if (!isStrArr(q.choices, 5) || (q.choices as unknown[]).length !== 5) return 'choices는 5개여야 함';
      if (typeof q.answer_index !== 'number' || q.answer_index < 1 || q.answer_index > 5) return 'answer_index 범위 오류';
      if (!isNonEmptyStr(q.correction)) return 'correction 누락';
      return null;
    case 'correct_usage_choice':
      if (!isStrArr(q.choices, 5) || (q.choices as unknown[]).length !== 5) return 'choices는 5개여야 함';
      if (typeof q.answer_index !== 'number' || q.answer_index < 1 || q.answer_index > 5) return 'answer_index 범위 오류';
      return null;
    case 'count_correct_choice':
      if (!Array.isArray(q.statements) || q.statements.length < 2) return 'statements 누락';
      if (!Array.isArray(q.correctness) || q.correctness.length !== (q.statements as unknown[]).length) return 'correctness 길이 불일치';
      if (!isStrArr(q.choices, 2)) return 'choices 누락';
      if (typeof q.answer_index !== 'number') return 'answer_index 누락';
      return null;
    case 'underline_usage_choice':
      if (!Array.isArray(q.sentences) || q.sentences.length < 2) return 'sentences 누락';
      if (!Array.isArray(q.marked_parts) || q.marked_parts.length !== (q.sentences as unknown[]).length) return 'marked_parts 길이 불일치';
      if (typeof q.answer_index !== 'number') return 'answer_index 누락';
      return null;
    case 'wrong_part_choice':
      if (!isNonEmptyStr(q.sentence)) return 'sentence 누락';
      if (!isStrArr(q.marked_parts, 5) || (q.marked_parts as unknown[]).length !== 5) return 'marked_parts는 5개여야 함';
      if (typeof q.answer_index !== 'number' || q.answer_index < 1 || q.answer_index > 5) return 'answer_index 범위 오류';
      if (!isNonEmptyStr(q.corrected_part)) return 'corrected_part 누락';
      if (!(q.marked_parts as string[]).every(p => (q.sentence as string).includes(p))) return 'marked_parts가 sentence 안에 없음';
      return null;
    case 'error_correction_short':
      if (!isNonEmptyStr(q.sentence)) return 'sentence 누락';
      if (!isNonEmptyStr(q.error_part)) return 'error_part 누락';
      if (!isNonEmptyStr(q.corrected_part)) return 'corrected_part 누락';
      if (!(q.sentence as string).includes(q.error_part as string)) return 'error_part가 sentence 안에 없음';
      return null;
    case 'form_change_short':
      if (!isNonEmptyStr(q.sentence)) return 'sentence 누락';
      if (!isNonEmptyStr(q.given_word)) return 'given_word 누락';
      if (!isStrArr(q.model_answers, 1)) return 'model_answers 누락';
      return null;
    case 'sentence_transform_essay':
      if (!isNonEmptyStr(q.original_sentence)) return 'original_sentence 누락';
      if (!isNonEmptyStr(q.instruction)) return 'instruction 누락';
      if (!isStrArr(q.model_answers, 1)) return 'model_answers 누락';
      return null;
    case 'conditional_writing_essay':
      if (!isNonEmptyStr(q.korean_sentence)) return 'korean_sentence 누락';
      if (!isStrArr(q.conditions, 1)) return 'conditions 누락';
      if (!isStrArr(q.model_answers, 1)) return 'model_answers 누락';
      return null;
    default:
      return '알 수 없는 question_type';
  }
}

function buildPrompt(params: {
  gradeProfile: { name: string; vocab_level: string | null; sentence_criteria: string | null };
  difficultyProfile: { name: string; judgment_criteria: string | null; clue_criteria: string | null; distractor_criteria: string | null; structure_criteria: string | null; concept_scope: string | null };
  typeRow: { name: string; output_schema: unknown; common_generation_rules: unknown; common_validation_rules: unknown };
  batchSlots: Slot[];
  conceptRuleByCategory: Record<number, {
    definition: string | null; target_forms: unknown; generation_conditions: unknown;
    allowed_patterns: unknown; forbidden_patterns: unknown; common_errors: unknown; confusing_concepts: unknown;
  }>;
  categoryNameById: Record<number, string>;
  extraRuleByComboKey: Record<string, { extra_generation_rules: unknown; extra_distractor_rules: unknown; model_answer_rules: unknown }>;
}): string {
  const { gradeProfile, difficultyProfile, typeRow, batchSlots, conceptRuleByCategory, categoryNameById, extraRuleByComboKey } = params;

  const conceptsSection = batchSlots.map((s, i) => {
    const rule = conceptRuleByCategory[s.categoryId];
    const extra = extraRuleByComboKey[`${s.categoryId}:${s.questionType}`];
    const lines = [
      `[${i + 1}번 문항] 문법 개념: ${categoryNameById[s.categoryId] ?? s.categoryId}`,
      rule?.definition ? `정의: ${rule.definition}` : null,
      rule?.target_forms ? `목표 형태: ${JSON.stringify(rule.target_forms)}` : null,
      rule?.generation_conditions ? `출제 조건: ${JSON.stringify(rule.generation_conditions)}` : null,
      rule?.allowed_patterns ? `허용 패턴: ${JSON.stringify(rule.allowed_patterns)}` : null,
      rule?.forbidden_patterns ? `금지 패턴: ${JSON.stringify(rule.forbidden_patterns)}` : null,
      rule?.common_errors ? `자주 발생하는 오류: ${JSON.stringify(rule.common_errors)}` : null,
      rule?.confusing_concepts ? `혼동하기 쉬운 개념(오답 구성에 활용): ${JSON.stringify(rule.confusing_concepts)}` : null,
      extra?.extra_generation_rules ? `추가 출제 규칙: ${JSON.stringify(extra.extra_generation_rules)}` : null,
      extra?.extra_distractor_rules ? `추가 오답 구성 규칙: ${JSON.stringify(extra.extra_distractor_rules)}` : null,
    ].filter(Boolean).join('\n');
    return lines;
  }).join('\n\n');

  return `당신은 한국 영어 내신/수능 대비 문법 문제를 출제하는 전문가입니다.

[학습 수준: ${gradeProfile.name}]
어휘 수준: ${gradeProfile.vocab_level ?? ''}
문장 기준: ${gradeProfile.sentence_criteria ?? ''}

[난이도: ${difficultyProfile.name}]
판단 기준: ${difficultyProfile.judgment_criteria ?? ''}
단서 기준: ${difficultyProfile.clue_criteria ?? ''}
오답 구성 기준: ${difficultyProfile.distractor_criteria ?? ''}
문장 구조 기준: ${difficultyProfile.structure_criteria ?? ''}
출제 개념 범위: ${difficultyProfile.concept_scope ?? ''}

[문제 유형: ${typeRow.name}]
반드시 지켜야 하는 규칙(절대 어기면 안 됨): ${JSON.stringify(typeRow.common_validation_rules)}
공통 출제 규칙: ${JSON.stringify(typeRow.common_generation_rules)}
출력 JSON 스키마(각 문항은 이 필드를 모두 포함): ${JSON.stringify(typeRow.output_schema)}

[문항별 개념 정보]
${conceptsSection}

아래 ${batchSlots.length}개 문항을 요청 순서 그대로 생성하세요. 각 문항은 위 "출력 JSON 스키마"의 필드를 모두 포함해야 합니다.
instruction(문제 지시문), explanation(해설), grammar_point(출제 포인트)도 함께 작성하세요.
반드시 JSON 배열 하나로만 응답하세요. 배열 길이는 정확히 ${batchSlots.length}개여야 하고, 순서는 요청한 문항 순서와 같아야 합니다.`;
}

export async function POST(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const token = auth.slice(7);

  const db = createAdminClient();
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  if (!(await isGrammarFeatureAllowed(db, user.id, user.email))) {
    return NextResponse.json({ error: '이 기능은 VIP 등급 전용입니다.' }, { status: 403 });
  }
  const academyId = user.id;

  const body = await request.json() as GenerateBody;
  if (!body.requestId || !Array.isArray(body.categoryIds) || body.categoryIds.length === 0) {
    return NextResponse.json({ error: '잘못된 요청입니다.' }, { status: 400 });
  }
  if (!Array.isArray(body.questionTypes) || body.questionTypes.length === 0) {
    return NextResponse.json({ error: '문제 유형을 최소 1개 선택해주세요.' }, { status: 400 });
  }

  // 1) 개념 유효성 검증 — is_generatable && is_active인 것만 허용
  const { data: catRows } = await db
    .from('grammar_categories')
    .select('id, name')
    .in('id', body.categoryIds)
    .eq('is_generatable', true)
    .eq('is_active', true);
  // DB가 반환하는 행 순서는 요청 순서와 무관하다. 프론트 미리보기가 계산한 배분(diagonal 순서
  // 기반)과 실제 생성이 정확히 같은 결과를 내려면, 클라이언트가 보낸 categoryIds의 순서를
  // 그대로 유지한 채 유효한 것만 걸러내야 한다(순서를 DB 조회 순서로 바꾸면 안 됨).
  const validCategoryIdSet = new Set((catRows ?? []).map(c => c.id));
  const validCategoryIds = body.categoryIds.filter(id => validCategoryIdSet.has(id));
  const categoryNameById: Record<number, string> = {};
  for (const c of catRows ?? []) categoryNameById[c.id] = c.name;
  if (validCategoryIds.length === 0) {
    return NextResponse.json({ error: '선택한 문법 개념이 유효하지 않습니다.' }, { status: 400 });
  }

  // 2) 유형/학년/난이도 프로필 검증
  const [typeRowsRes, gradeRes, diffRes] = await Promise.all([
    db.from('grammar_question_types').select('*').in('code', body.questionTypes),
    db.from('grammar_grade_profiles').select('*').eq('code', body.grade).single(),
    db.from('grammar_difficulty_profiles').select('*').eq('code', body.difficulty).single(),
  ]);
  const typeRows = typeRowsRes.data ?? [];
  if (typeRows.length === 0) return NextResponse.json({ error: '문제 유형이 유효하지 않습니다.' }, { status: 400 });
  if (!gradeRes.data) return NextResponse.json({ error: '학습 수준이 유효하지 않습니다.' }, { status: 400 });
  if (!diffRes.data) return NextResponse.json({ error: '난이도가 유효하지 않습니다.' }, { status: 400 });
  const typeRowByCode: Record<string, typeof typeRows[number]> = {};
  for (const t of typeRows) typeRowByCode[t.code] = t;
  // 개념과 마찬가지로 유형도 클라이언트가 보낸 순서를 유지한 채 유효한 것만 걸러낸다.
  const validTypeSet = new Set(typeRows.map(t => t.code));
  const validTypes = body.questionTypes.filter(t => validTypeSet.has(t));

  // 3) 호환성 매트릭스
  const { data: compatRows } = await db
    .from('grammar_category_question_types')
    .select('category_id, question_type, is_supported')
    .in('category_id', validCategoryIds)
    .in('question_type', validTypes);
  const supportedSet = new Set((compatRows ?? []).filter(r => r.is_supported).map(r => `${r.category_id}:${r.question_type}`));
  // 호환성 행이 아예 없는 조합은 기본 지원으로 간주(예외 목록 방식 — "등록 안 된 건 기본 true")
  const explicitlyBlockedSet = new Set((compatRows ?? []).filter(r => !r.is_supported).map(r => `${r.category_id}:${r.question_type}`));
  const isSupported = (categoryId: number, questionType: string) => {
    const key = `${categoryId}:${questionType}`;
    if (explicitlyBlockedSet.has(key)) return false;
    return true;
  };
  void supportedSet; // 명시적 is_supported=true 행은 isSupported()의 기본 true와 동일하므로 별도 사용 없음

  // 4) 배분
  let allocation;
  try {
    allocation = allocateGrammarQuestions(validCategoryIds, validTypes, body.questionCount, isSupported);
  } catch (e) {
    if (e instanceof NoSupportedCombinationError) {
      return NextResponse.json({ error: '선택한 조합으로는 생성할 수 있는 문제가 없습니다.' }, { status: 400 });
    }
    if (e instanceof InvalidQuestionCountError) {
      return NextResponse.json({ error: '문항 수를 올바르게 입력해주세요.' }, { status: 400 });
    }
    throw e;
  }
  const { plan, coverageNote } = allocation;

  // 5) 가격 계산
  const { data: pricingRows } = await db
    .from('con_pricing')
    .select('feature_key, cost_per_use')
    .in('feature_key', validTypes.map(t => `grammar_type_${t}`))
    .eq('is_active', true);
  const priceByType: Record<string, number> = {};
  for (const row of pricingRows ?? []) {
    const type = row.feature_key.replace('grammar_type_', '');
    priceByType[type] = row.cost_per_use;
  }
  let totalCost = 0;
  for (const item of plan) totalCost += (priceByType[item.questionType] ?? 0) * item.count;

  // 6) Job 생성 + CON 차감 (원자적 RPC)
  // job.id로 requestId를 그대로 쓴다 — 이 POST 응답은 전체 생성이 끝나야 돌아오므로,
  // 클라이언트가 응답을 기다리지 않고도 이 id로 즉시 진행률을 폴링할 수 있어야 한다.
  const requestHash = requestHashOf(body);
  const { data: job, error: jobError } = await db.rpc('create_and_charge_grammar_job', {
    p_job_id: body.requestId,
    p_academy_id: academyId,
    p_request_id: body.requestId,
    p_request_hash: requestHash,
    p_requested_count: body.questionCount,
    p_total_cost: totalCost,
    p_pricing_snapshot: priceByType,
    p_plan: plan,
  });
  if (jobError) {
    if (jobError.message?.includes('INSUFFICIENT_CON')) {
      return NextResponse.json({ error: 'INSUFFICIENT_CON', required: totalCost }, { status: 402 });
    }
    if (jobError.message?.includes('REQUEST_ID_CONFLICT')) {
      return NextResponse.json({ error: '이미 다른 요청에 사용된 ID입니다.' }, { status: 409 });
    }
    return NextResponse.json({ error: `생성 요청 처리 중 오류: ${jobError.message}` }, { status: 500 });
  }
  // 멱등 재시도로 이미 완료된 job이 그대로 돌아온 경우 바로 응답
  if (job.status === 'completed' || job.status === 'partial_completed' || job.status === 'failed') {
    return NextResponse.json({ jobId: job.id, status: job.status, coverageNote });
  }

  await db.from('grammar_generation_jobs').update({ status: 'generating', heartbeat_at: new Date().toISOString() }).eq('id', job.id);

  // 7) 개념 규칙 / Layer3 개별 규칙 / 슬롯 전개
  const slots: Slot[] = [];
  for (const item of plan) {
    for (let i = 0; i < item.count; i++) {
      slots.push({ questionId: randomUUID(), categoryId: item.categoryId, questionType: item.questionType });
    }
  }
  const uniqueCategoryIds = [...new Set(plan.map(p => p.categoryId))];
  const [conceptRulesRes, extraRulesRes] = await Promise.all([
    db.from('grammar_concept_rules').select('*').in('category_id', uniqueCategoryIds),
    db.from('grammar_generation_rules').select('*').in('category_id', uniqueCategoryIds).in('question_type', validTypes).eq('is_active', true),
  ]);
  const conceptRuleByCategory: Record<number, typeof conceptRulesRes.data extends (infer U)[] | null ? U : never> = {};
  for (const r of conceptRulesRes.data ?? []) conceptRuleByCategory[r.category_id] = r;
  const extraRuleByComboKey: Record<string, typeof extraRulesRes.data extends (infer U)[] | null ? U : never> = {};
  for (const r of extraRulesRes.data ?? []) {
    const key = `${r.category_id}:${r.question_type}`;
    const existing = extraRuleByComboKey[key];
    if (!existing || r.version > existing.version) extraRuleByComboKey[key] = r;
  }

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });

  // 8) 유형별 배치로 묶어 생성 — 동시 호출 수 제한
  const slotsByType: Record<string, Slot[]> = {};
  for (const s of slots) (slotsByType[s.questionType] ??= []).push(s);

  const batches: Slot[][] = [];
  for (const type of Object.keys(slotsByType)) {
    const batchSize = Math.max(1, typeRowByCode[type]?.batch_size ?? 5);
    const arr = slotsByType[type];
    for (let i = 0; i < arr.length; i += batchSize) batches.push(arr.slice(i, i + batchSize));
  }

  const resultsBySlotId: Record<string, Record<string, unknown> | null> = {};

  const reportProgress = async (generatedDelta: number, failedDelta: number) => {
    if (generatedDelta === 0 && failedDelta === 0) return;
    await db.rpc('increment_grammar_job_progress', {
      p_job_id: job.id,
      p_generated_delta: generatedDelta,
      p_failed_delta: failedDelta,
    });
  };

  const runBatch = async (batchSlots: Slot[], reportAsNewProgress = true): Promise<void> => {
    const type = batchSlots[0].questionType;
    const typeRow = typeRowByCode[type];
    const maxRetries = Math.max(1, typeRow?.max_retries ?? 4);
    let remaining = batchSlots;

    for (let attempt = 0; attempt < maxRetries && remaining.length > 0; attempt++) {
      const prompt = buildPrompt({
        gradeProfile: gradeRes.data,
        difficultyProfile: diffRes.data,
        typeRow,
        batchSlots: remaining,
        conceptRuleByCategory,
        categoryNameById,
        extraRuleByComboKey,
      });
      try {
        const startedAt = Date.now();
        const response = await client.chat.completions.create({
          model: GRAMMAR_MODEL,
          max_completion_tokens: (typeRow?.max_output_tokens ?? 2000) + REASONING_TOKEN_BUDGET,
          messages: [{ role: 'user', content: prompt }],
          reasoning_effort: REASONING_EFFORT,
        });
        logAiUsage({
          feature: 'grammar_question', questionType: type, model: GRAMMAR_MODEL, step: 'generate',
          usage: response.usage, durationMs: Date.now() - startedAt, academyId,
          finishReason: response.choices[0]?.finish_reason, reasoningEffort: REASONING_EFFORT,
        });
        const raw = response.choices[0]?.message?.content ?? '';
        const parsed = JSON.parse(extractJson(raw)) as Record<string, unknown>[];
        const stillFailed: Slot[] = [];
        remaining.forEach((slot, i) => {
          const q = parsed[i];
          if (!q || typeof q !== 'object') { stillFailed.push(slot); return; }
          const shapeError = validateShape(type, q);
          if (shapeError) { stillFailed.push(slot); return; }
          // AI가 보낸 메타데이터는 신뢰하지 않고 서버가 확정한 plan 값으로 덮어쓴다.
          resultsBySlotId[slot.questionId] = {
            ...q,
            question_id: slot.questionId,
            concept_id: slot.categoryId,
            question_type: slot.questionType,
            grade: body.grade,
            difficulty: body.difficulty,
          };
        });
        remaining = stillFailed;
      } catch (e) {
        console.error(`[grammar/generate] 배치 생성 실패(type=${type}, attempt=${attempt}):`, e);
      }
    }
    // 끝까지 실패한 슬롯은 null로 남겨 미달분 환불 대상으로 집계
    for (const slot of remaining) resultsBySlotId[slot.questionId] = null;

    if (reportAsNewProgress) {
      const failedCount = remaining.length;
      const generatedCount = batchSlots.length - failedCount;
      await reportProgress(generatedCount, failedCount);
    }
  };

  // 동시 호출 수 제한 큐
  let cursor = 0;
  const workers = Array.from({ length: Math.min(MAX_CONCURRENT_BATCHES, batches.length) }, async () => {
    while (cursor < batches.length) {
      const idx = cursor++;
      await runBatch(batches[idx]);
    }
  });
  await Promise.all(workers);

  await db.from('grammar_generation_jobs').update({ status: 'validating', heartbeat_at: new Date().toISOString() }).eq('id', job.id);

  // 9) AI 2차 검증 — Layer1 필수규칙 + Layer2 validation_conditions + Layer3 model_answer_rules
  //    배치 단위로 "복수 정답 가능성/문법 오류/개념 불일치"를 재확인하고, 실패분만 1회 재생성한다.
  const successSlots = slots.filter(s => resultsBySlotId[s.questionId]);
  const slotsByTypeForValidation: Record<string, Slot[]> = {};
  for (const s of successSlots) (slotsByTypeForValidation[s.questionType] ??= []).push(s);

  for (const type of Object.keys(slotsByTypeForValidation)) {
    const typeRow = typeRowByCode[type];
    const batchSize = Math.max(1, typeRow?.batch_size ?? 5);
    const arr = slotsByTypeForValidation[type];
    for (let i = 0; i < arr.length; i += batchSize) {
      const chunk = arr.slice(i, i + batchSize);
      const questions = chunk.map(s => resultsBySlotId[s.questionId]);
      const validationPrompt = `다음은 "${typeRow?.name}" 유형으로 생성된 문법 문제들이다. 각 문항에 대해 아래를 확인하라.
1) 반드시 지켜야 하는 규칙 위반 여부: ${JSON.stringify(typeRow?.common_validation_rules)}
2) 개념별 검증 조건: ${JSON.stringify(chunk.map(s => conceptRuleByCategory[s.categoryId]?.validation_conditions ?? []))}
3) 복수 정답 가능성, 문법 오류, 출제 개념과의 불일치 여부

문항: ${JSON.stringify(questions)}

각 문항에 대해 {"index": 0부터시작, "valid": true/false, "reason": "불합격 사유(합격이면 빈 문자열)"} 형태의 JSON 배열로만 응답하라. 배열 길이는 ${chunk.length}개여야 한다.`;
      try {
        const startedAt = Date.now();
        const response = await client.chat.completions.create({
          model: GRAMMAR_MODEL,
          max_completion_tokens: 1500 + REASONING_TOKEN_BUDGET,
          messages: [{ role: 'user', content: validationPrompt }],
          reasoning_effort: REASONING_EFFORT,
        });
        logAiUsage({
          feature: 'grammar_question', questionType: type, model: GRAMMAR_MODEL, step: 'validate',
          usage: response.usage, durationMs: Date.now() - startedAt, academyId,
          finishReason: response.choices[0]?.finish_reason, reasoningEffort: REASONING_EFFORT,
        });
        const raw = response.choices[0]?.message?.content ?? '';
        const verdicts = JSON.parse(extractJson(raw)) as { index: number; valid: boolean; reason?: string }[];
        for (const v of verdicts) {
          if (!v.valid) {
            const slot = chunk[v.index];
            if (slot) {
              // 검증 실패 — 1회만 재생성 시도(동일 프롬프트, 배치 크기 1).
              // 이 슬롯은 1단계에서 이미 generated_count에 집계됐으므로, 재생성이 끝까지
              // 실패해 null로 떨어진 경우에만 generated→failed로 보정한다.
              await runBatch([slot], false);
              if (!resultsBySlotId[slot.questionId]) await reportProgress(-1, 1);
            }
          }
        }
      } catch (e) {
        console.error(`[grammar/generate] AI 2차 검증 실패(type=${type}):`, e);
      }
      await db.from('grammar_generation_jobs').update({ heartbeat_at: new Date().toISOString() }).eq('id', job.id);
    }
  }

  // 10) 최종 집계 + 미달분 환불
  const finalQuestions = slots.map(s => resultsBySlotId[s.questionId]).filter(Boolean) as Record<string, unknown>[];
  const generatedCount = finalQuestions.length;
  const failedSlots = slots.filter(s => !resultsBySlotId[s.questionId]);
  const failedCount = failedSlots.length;

  let refundAmount = 0;
  for (const s of failedSlots) refundAmount += priceByType[s.questionType] ?? 0;
  if (refundAmount > 0) {
    await db.rpc('refund_grammar_job', {
      p_job_id: job.id,
      p_refund_amount: refundAmount,
      p_description: `문법 문제 생성 중 ${failedCount}문항 생성 실패분 환불`,
    });
  }

  const finalStatus = generatedCount === 0 ? 'failed' : (failedCount > 0 ? 'partial_completed' : 'completed');

  // 11) Draft 저장 + Job 완료 처리
  if (generatedCount > 0) {
    const ruleVersions = uniqueCategoryIds.map(id => ({ category_id: id, version: conceptRuleByCategory[id]?.version ?? null }));
    const { error: draftError } = await db.from('generated_grammar_drafts').insert({
      academy_id: academyId,
      job_id: job.id,
      category_ids: validCategoryIds,
      grade: body.grade,
      difficulty: body.difficulty,
      questions: finalQuestions,
      rule_versions: ruleVersions,
      question_types: validTypes,
      status: 'pending',
    });
    if (draftError) {
      console.error('[grammar/generate] draft 저장 실패:', draftError.message);
      await db.from('grammar_generation_jobs').update({
        status: 'failed', error_message: `draft 저장 실패: ${draftError.message}`, updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      // 결과가 어디에도 남지 않았으므로 전액 환불 처리(실패분 환불과 별개로 멱등 보장은 RPC 쪽에서 처리)
      await db.rpc('refund_grammar_job', {
        p_job_id: job.id,
        p_refund_amount: totalCost - refundAmount,
        p_description: '생성 결과 저장 실패로 인한 전액 환불',
      });
      return NextResponse.json({ error: '생성 결과 저장에 실패했습니다. CON은 환불되었습니다.' }, { status: 500 });
    }
  }

  await db.from('grammar_generation_jobs').update({
    status: finalStatus,
    generated_count: generatedCount,
    failed_count: failedCount,
    result_summary: { generatedCount, failedCount, refundAmount },
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', job.id);

  return NextResponse.json({
    jobId: job.id,
    status: finalStatus,
    generatedCount,
    failedCount,
    refundAmount,
    coverageNote,
    questions: finalQuestions,
  });
}

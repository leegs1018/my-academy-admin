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
import { BASE_INSTRUCTION_BY_TYPE } from '@/lib/grammarQuestionTypes';

export const runtime = 'nodejs';
export const maxDuration = 300;

const GRAMMAR_MODEL = 'gpt-6.2-sol';
const REASONING_EFFORT = 'medium' as const;
// 추론 모델은 보이는 JSON 출력 전에 내부 추론 토큰도 같은 한도 안에서 소비하므로
// 유형별 max_output_tokens에 이 여유분을 더해준다 (기존 generate-exam-questions와 동일한 이유).
const REASONING_TOKEN_BUDGET = 4000;
const MAX_CONCURRENT_BATCHES = 4;
// AI 2차 검증은 "새 문제를 만드는" 생성과 달리 "이미 만든 문제가 규칙을 어겼는지 판단"만
// 하므로 생성보다 낮은 추론 강도로도 충분하다(GPT 피드백 기반). 응답시간을 줄여 전체 실행
// 시간을 Vercel maxDuration 아래로 유지하는 것이 목적이라, 품질 저하가 보이면 이 값만 올리면 된다.
const VALIDATION_REASONING_EFFORT = 'low' as const;
const VALIDATION_REASONING_TOKEN_BUDGET = 1500;

// 학습 수준(학년) 프로필은 어휘·문장 길이·구조·소재만 결정하고, 문법적 판단 난이도는
// 별도의 난이도(하/중/상) 프로필이 담당한다 — 두 축이 섞이지 않도록 모든 학년 공통으로
// 명시한다(GPT 피드백 기반 운영 기준).
const GRADE_COMMON_RULES = [
  '학습 수준은 출제 문장의 어휘, 문장 길이, 문장 구조, 소재 및 표현 수준을 결정하는 기준이다.',
  '학습 수준을 기준으로 사용자가 선택한 문법 개념을 임의로 변경하거나 제외하지 않는다. 해당 학년에서 일반적으로 학습하지 않는 문법 개념이라도 사용자가 선택했다면 반드시 해당 개념을 출제한다.',
  '학년별 문장 길이는 권장 범위이며 절대적인 최소·최대 제한이 아니다. 출제 개념과 문제 유형에 따라 자연스럽게 조정한다.',
  '문장 길이, 어휘 수준 및 구조적 복잡성을 기계적으로 증가시키지 않는다.',
  '선택된 문법 개념과 직접 관련되지 않은 문법 구조는 평가를 방해하지 않는 범위에서만 활용한다.',
  '학습 수준과 문제 난이도를 독립적으로 적용한다. 학습 수준은 언어적 복잡성을 결정하고, 문제 난이도는 문법적 판단 과정, 정답 단서, 오답의 정교함 및 개념 응용 수준을 결정한다.',
  '모든 문장은 문법적 정확성과 의미적 자연스러움을 갖추어야 한다. 단, 의도적으로 문법 오류를 포함하는 문제에서는 출제 의도에 해당하는 오류만 허용한다.',
  '동일한 문제 세트에서 문장 구조, 어휘, 소재 및 표현이 지나치게 반복되지 않도록 한다.',
  '선택지로 여러 예문을 제시하는 유형에서는 문장 길이와 어휘 수준이 정답을 추측하는 단서가 되지 않도록 한다.',
  '학습 수준을 충족시키기 위해 출제 개념의 정확성, 정답의 유일성 또는 문장의 자연스러움을 희생하지 않는다.',
];

// 난이도(하/중/상)는 문법적 판단 과정·정답 단서의 직접성·오답의 정교함·개념 응용 수준을 결정하고,
// 학습 수준이 정한 어휘·문장 범위 안에서만 조절한다 — 두 축이 충돌하지 않도록 공통 규칙으로 명시한다.
const DIFFICULTY_COMMON_RULES = [
  '난이도는 학습자의 문법적 판단 과정, 개념 응용 수준, 정답 단서의 직접성 및 오답의 정교함을 결정한다.',
  '학습 수준은 어휘, 문장 길이, 문장 구조 및 표현 수준의 허용 범위를 결정한다. 난이도는 해당 범위 안에서 조절한다.',
  '난이도가 높아지더라도 사용자가 선택한 문법 개념과 출제 범위를 변경하지 않는다.',
  '심화 문법 개념을 난이도 하로 출제할 경우 해당 심화 개념의 기본 원리와 대표적인 적용 형태를 평가한다.',
  '기초 문법 개념을 난이도 상으로 출제할 경우 해당 기초 개념의 정교한 적용과 유사 표현의 구별 능력을 평가한다.',
  '문장 길이, 어휘 난이도, 수식어의 개수만으로 문제의 난이도를 결정하지 않는다.',
  '모든 난이도에서 객관식 문항의 정답은 하나로 명확하게 결정되어야 한다. 주관식 및 서술형은 문법적으로 타당하고 제시 조건을 충족하는 복수의 답안을 허용할 수 있다.',
  '의도된 문법 오류 이외의 문법적 오류, 의미적 부자연스러움 및 모호한 표현을 포함하지 않는다.',
  '문법 개념별 출제 규칙과 문제 유형별 필수 조건을 준수한다. 난이도 조절을 위해 해당 규칙을 위반하지 않는다.',
  '모든 문항이 동일한 난이도 구현 방식을 반복하지 않도록 한다. 문법 개념과 문제 유형에 적합한 다양한 판단 구조를 활용한다.',
  '학습 수준과 난이도 조건을 충족하기 어렵다면 출제 개념의 정확성, 정답의 타당성 및 문장의 자연스러움을 우선한다.',
];

// Layer 0 — 전체 문법 공통 출제 원칙. 학년/난이도와 달리 축이 하나뿐이므로 선택지 없이
// 모든 문법 문제 생성·검증에 항상 적용한다(GPT 피드백 "문법 개념별 상세 출제 프롬프트 구축" 기준).
const GRAMMAR_COMMON_RULES = `[전체 문법 공통 출제 원칙]
1. 출제 개념의 정확성
- 각 문항은 지정된 문법 개념을 핵심 평가 대상으로 삼아야 한다.
- 지정된 문법 개념의 정의, 핵심 구조, 출제 범위 및 상세 출제 규칙을 준수한다.
- 해당 문법 개념이 문장에 포함되어 있다는 이유만으로 출제 목적을 충족했다고 판단하지 않는다.
- 학습자가 해당 문법 개념을 이해하고 적용해야 정답을 판단할 수 있도록 구성한다.
- 지정된 문법 개념을 다른 문법 개념으로 임의 변경하지 않는다.
2. 문법적 정확성
- 표준 현대 영어에서 문법적으로 타당하고 자연스러운 표현을 사용한다.
- 의도적으로 문법 오류를 포함하는 문제에서는 지정된 문법 개념과 관련된 오류만 포함한다.
- 출제 대상과 무관한 문법 오류를 포함하지 않는다.
- 실제로 존재하지 않는 문법 규칙이나 예외를 만들어내지 않는다.
- 문체, 격식, 사용 빈도 및 영국식·미국식 영어의 차이를 절대적인 문법 오류로 처리하지 않는다.
3. 출제 범위 준수
- 선택된 문법 개념의 형태, 기능, 의미, 적용 조건 및 사용상의 제한을 평가한다.
- 관련 문법 개념은 비교 및 오답 구성에 활용할 수 있으나 지정된 출제 개념을 대체해서는 안 된다.
- 난이도를 높이기 위해 선택하지 않은 심화 문법 개념을 주된 평가 대상으로 삼지 않는다.
- 개념별 출제 제한 사항을 반드시 준수한다.
4. 정답의 유일성과 타당성
- 객관식 문제의 정답은 반드시 하나로 명확하게 결정되어야 한다.
- 모든 오답에는 구체적이고 객관적인 배제 근거가 존재해야 한다.
- 문법적으로 허용되는 대체 표현을 오답으로 처리하지 않는다.
- 주관식 및 서술형에서는 문법적으로 타당하고 제시된 조건을 충족하는 다양한 답안을 허용할 수 있다.
5. 문장 및 문맥 구성
- 지정된 학습 수준의 어휘, 문장 길이 및 문장 구조 기준을 준수한다.
- 정답 판단에 필요한 정보가 충분히 제공되어야 한다.
- 정보 부족이나 문맥의 모호함을 난이도 상승 수단으로 사용하지 않는다.
6. 오답 구성
- 해당 문법 개념에서 실제로 발생할 수 있는 학습 오류를 활용한다.
- 철자 오류, 무관한 어휘 오류 및 지나치게 부자연스러운 표현을 주요 오답으로 사용하지 않는다.
- 선택지의 길이, 형태 및 표현 방식이 정답을 추측하는 단서가 되지 않도록 한다.
- 한 문항 안에서 동일한 문법 오류 패턴을 과도하게 반복하지 않는다(예: 5개 선택지 중 다수가 모두 "형용사 자리에 부사를 씀" 같은 동일한 오류 유형이면, 학생이 개념을 몰라도 패턴만으로 정답을 추측할 수 있다).
- 난이도 중·상에서는 가능한 경우 서로 다른 문법적 판단 요소(형태, 문장 성분, 어순, 수식 관계, 의미 관계, 적용 조건 등)를 선택된 문법 개념의 범위 안에서 다양하게 활용해 오답을 구성한다.
- 선택된 문법 개념의 특성상 오류 유형이 제한적인 경우에는 이 다양성 규칙의 예외를 허용하되, 그 경우에도 출제 개념과 무관한 오류를 추가하지 않는다.
7. 난이도 적용
- 난이도가 높아지더라도 지정된 문법 개념의 범위를 벗어나지 않는다.
- 기초 문법 개념을 난이도 상으로 출제할 경우 정교한 적용과 유사 표현의 구별 능력을 평가한다.
- 심화 문법 개념을 난이도 하로 출제할 경우 기본적인 적용 원리를 평가한다.
8. 문항 다양성
- 동일한 문법 개념의 여러 문항은 소재, 어휘, 문장 구조 및 판단 방식이 다양해야 한다.
- 주어·목적어·동사만 교체한 유사 문항을 반복 생성하지 않으며, 대표 예문을 그대로 복제하지 않는다.
- 객관식 정답 위치가 특정 번호에 편중되지 않도록 한다.
9. 해설 작성
- 정답의 구체적인 문법적 근거를 한국어로 설명한다.
- 객관식에서는 오답이 적절하지 않은 이유를 설명한다.
- 문법적으로 가능하지만 해당 문맥에서 적절하지 않은 표현은 그 차이를 명확하게 설명한다.
10. 출제 우선순위
문법적 정확성, 정답의 타당성, 출제 개념의 일치 및 문제 유형의 필수 조건을 최우선으로 한다.
학습 수준, 난이도 및 문항 다양성을 충족하기 위해 위 조건을 위반해서는 안 된다.
모든 조건을 충족하는 문항을 생성하기 어렵다면 잘못된 문항을 반환하지 말고 생성 실패로 처리한다.`;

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
      if (!isStrArr(q.conditions, 1)) return 'conditions 누락';
      if (!isStrArr(q.model_answers, 1)) return 'model_answers 누락';
      if (Array.isArray(q.target_phrases) && !(q.target_phrases as string[]).every(p => (q.original_sentence as string).includes(p))) return 'target_phrases가 original_sentence 안에 없음';
      return null;
    case 'conditional_writing_essay':
      if (!isNonEmptyStr(q.korean_sentence)) return 'korean_sentence 누락';
      if (!isStrArr(q.conditions, 1)) return 'conditions 누락';
      if (!isStrArr(q.given_words, 1)) return 'given_words 누락';
      if (!isStrArr(q.model_answers, 1)) return 'model_answers 누락';
      return null;
    default:
      return '알 수 없는 question_type';
  }
}

// 서술형 조건문의 길이·개수는 생성 실패(재시도) 사유가 아니라 운영 모니터링용 경고일 뿐이므로
// 로컬 구조 검증과 분리해 경고 수준으로만 기록한다(GPT 피드백 "서술형 출제 조건 개선" 기준).
function warnConditionStyle(questionType: string, q: Record<string, unknown>): void {
  if (questionType !== 'sentence_transform_essay' && questionType !== 'conditional_writing_essay') return;
  const conditions = Array.isArray(q.conditions) ? (q.conditions as string[]) : [];
  if (conditions.length === 0) return;
  if (conditions.length > 6) {
    console.warn(`[grammar/generate] 조건문 개수가 많음(${conditions.length}개): ${JSON.stringify(conditions)}`);
  }
  const outOfRange = conditions.filter(c => c.length < 8 || c.length > 60);
  if (outOfRange.length > 0) {
    console.warn(`[grammar/generate] 조건문 길이가 권장 범위(15~45자)를 크게 벗어남: ${JSON.stringify(outOfRange)}`);
  }
}

// 어법 오류 수정 유형은 error_part가 항상 sentence의 부분 문자열이도록 로컬 검증에서
// 보장되므로(validateShape), 실제로는 거의 항상 밑줄이 표시된다 — 그래도 과거 데이터 등
// 예외를 대비해 조건부로 판단한다(GPT 피드백 "발문 개선" 기준).
function resolveInstruction(questionType: string, q: Record<string, unknown>): string {
  if (questionType === 'error_correction_short') {
    const sentence = typeof q.sentence === 'string' ? q.sentence : '';
    const errorPart = typeof q.error_part === 'string' ? q.error_part : '';
    if (errorPart && sentence.includes(errorPart)) return '다음 문장의 밑줄 친 부분을 바르게 고치시오.';
  }
  return BASE_INSTRUCTION_BY_TYPE[questionType] ?? '';
}

// 제시어 전체 사용/형태 변형 허용/추가 단어 허용 같은 "공통 조건"은 AI가 매번 다르게 문장으로
// 쓰게 두지 않고, AI가 판단한 불리언 값만 받아 서버가 고정된 표준 문구로 conditions에 덧붙인다
// (GPT 피드백 "구조화된 설정값 기반 표준 문구 출력" 기준). 해당 없는 조건은 출력하지 않는다.
const STANDARD_CONDITION_PHRASES: { key: string; phrase: string }[] = [
  { key: 'use_all_given_words', phrase: '제시어를 모두 사용할 것.' },
  { key: 'allow_word_form_change', phrase: '필요시 제시어의 형태를 바꿀 것.' },
  { key: 'allow_extra_words', phrase: '필요한 단어를 추가할 수 있음.' },
];
function appendStandardConditions(questionType: string, q: Record<string, unknown>): Record<string, unknown> {
  if (questionType !== 'conditional_writing_essay') return q;
  const extra = STANDARD_CONDITION_PHRASES.filter(({ key }) => q[key] === true).map(({ key }) => key)
    .map(key => STANDARD_CONDITION_PHRASES.find(p => p.key === key)!.phrase);
  const { use_all_given_words, allow_word_form_change, allow_extra_words, ...rest } = q;
  void use_all_given_words; void allow_word_form_change; void allow_extra_words;
  if (extra.length === 0) return rest;
  const baseConditions = Array.isArray(rest.conditions) ? (rest.conditions as string[]) : [];
  return { ...rest, conditions: [...baseConditions, ...extra] };
}

interface ConceptRule {
  definition: string | null; target_forms: unknown; learning_objectives: unknown; concept_scope: unknown;
  generation_conditions: unknown; allowed_patterns: unknown; judgment_rules: unknown; forbidden_patterns: unknown;
  distractor_rules: unknown; common_errors: unknown; confusing_concepts: unknown;
  difficulty_guidelines: unknown; restrictions: unknown; validation_conditions: unknown;
  examples: unknown; explanation_rules: unknown; version?: number | null;
}

function buildPrompt(params: {
  gradeProfile: {
    name: string; cefr_reference: string | null; recommended_min_words: number | null; recommended_max_words: number | null;
    vocabulary_rules: string | null; sentence_structure_rules: string | null; topic_rules: string | null; restrictions: string | null;
  };
  difficultyProfile: {
    code: string; name: string; purpose: string | null; judgment_criteria: string | null; clue_criteria: string | null;
    distractor_criteria: string | null; structure_criteria: string | null; concept_scope: string | null;
    type_application: string | null; restrictions: string | null;
  };
  typeRow: { name: string; category: string; output_schema: unknown; common_generation_rules: unknown; common_validation_rules: unknown };
  batchSlots: Slot[];
  conceptRuleByCategory: Record<number, ConceptRule>;
  categoryNameById: Record<number, string>;
  majorNameByCategoryId: Record<number, string>;
  majorRulesByName: Record<string, unknown>;
  mediumNameByCategoryId: Record<number, string>;
  mediumRulesByName: Record<string, unknown>;
  extraRuleByComboKey: Record<string, { extra_generation_rules: unknown; extra_distractor_rules: unknown; model_answer_rules: unknown }>;
}): string {
  const {
    gradeProfile, difficultyProfile, typeRow, batchSlots, conceptRuleByCategory, categoryNameById,
    majorNameByCategoryId, majorRulesByName, mediumNameByCategoryId, mediumRulesByName, extraRuleByComboKey,
  } = params;

  // 배치 내 동일 개념이 여러 문항에 걸쳐 반복되더라도 개념/대분류/중분류 공통 규칙은 한 번만
  // 삽입한다(동일 규칙 중복 삽입 금지) — 문항별로는 어떤 개념이 배정되었는지만 짧게 안내한다.
  const uniqueCategoryIds = [...new Set(batchSlots.map(s => s.categoryId))];
  const isChoiceType = typeRow.category === 'choice';
  const type = batchSlots[0]?.questionType;

  const ruleListText = (rules: unknown): string | null => {
    if (!Array.isArray(rules) || rules.length === 0) return null;
    return rules.map((r, i) => `${i + 1}. ${r}`).join('\n');
  };

  const majorBlocks = [...new Set(uniqueCategoryIds.map(id => majorNameByCategoryId[id]).filter((n): n is string => !!n))]
    .map(name => {
      const text = ruleListText(majorRulesByName[name]);
      return text ? `[대분류 공통 규칙: ${name}]\n${text}` : null;
    }).filter(Boolean).join('\n\n');

  const mediumBlocks = [...new Set(uniqueCategoryIds.map(id => mediumNameByCategoryId[id]).filter((n): n is string => !!n))]
    .map(name => {
      const text = ruleListText(mediumRulesByName[name]);
      return text ? `[중분류 공통 규칙: ${name}]\n${text}` : null;
    }).filter(Boolean).join('\n\n');

  const conceptBlocks = uniqueCategoryIds.map(categoryId => {
    const rule = conceptRuleByCategory[categoryId];
    const extra = extraRuleByComboKey[`${categoryId}:${type}`];
    const diffGuide = (rule?.difficulty_guidelines as Record<string, unknown> | null)?.[difficultyProfile.code];
    const firstExample = (rule?.examples as { correct?: { sentence: string }[] } | null)?.correct?.[0];
    const lines = [
      `[문법 개념: ${categoryNameById[categoryId] ?? categoryId}]`,
      rule?.definition ? `정의: ${rule.definition}` : null,
      rule?.target_forms ? `핵심 문법 구조: ${JSON.stringify(rule.target_forms)}` : null,
      rule?.learning_objectives ? `평가 목표: ${JSON.stringify(rule.learning_objectives)}` : null,
      rule?.concept_scope ? `출제 범위: ${JSON.stringify(rule.concept_scope)}` : null,
      rule?.generation_conditions ? `출제 규칙: ${JSON.stringify(rule.generation_conditions)}` : null,
      rule?.allowed_patterns ? `허용 패턴: ${JSON.stringify(rule.allowed_patterns)}` : null,
      rule?.judgment_rules ? `정답 판단 기준: ${JSON.stringify(rule.judgment_rules)}` : null,
      rule?.forbidden_patterns ? `금지 패턴: ${JSON.stringify(rule.forbidden_patterns)}` : null,
      (isChoiceType && rule?.distractor_rules) ? `오답 구성 규칙: ${JSON.stringify(rule.distractor_rules)}` : null,
      rule?.common_errors ? `자주 발생하는 오류: ${JSON.stringify(rule.common_errors)}` : null,
      rule?.confusing_concepts ? `혼동하기 쉬운 개념(오답 구성에 활용 가능, 출제 대상 대체 금지): ${JSON.stringify(rule.confusing_concepts)}` : null,
      rule?.restrictions ? `출제 제한 사항: ${JSON.stringify(rule.restrictions)}` : null,
      rule?.explanation_rules ? `해설 작성 기준: ${JSON.stringify(rule.explanation_rules)}` : null,
      diffGuide ? `이 개념의 난이도(${difficultyProfile.name}) 적용 기준: ${JSON.stringify(diffGuide)}` : null,
      firstExample ? `참고용 예문(그대로 반복 금지, 변형하여 활용): ${firstExample.sentence}` : null,
      extra?.extra_generation_rules ? `추가 출제 규칙(이 문제 유형 전용): ${JSON.stringify(extra.extra_generation_rules)}` : null,
      extra?.extra_distractor_rules ? `추가 오답 구성 규칙(이 문제 유형 전용): ${JSON.stringify(extra.extra_distractor_rules)}` : null,
    ].filter(Boolean).join('\n');
    return lines;
  }).join('\n\n');

  const assignmentList = batchSlots.map((s, i) => `${i + 1}번 문항 → 개념: ${categoryNameById[s.categoryId] ?? s.categoryId}`).join('\n');

  return `당신은 한국 영어 내신/수능 대비 문법 문제를 출제하는 전문가입니다.

${GRAMMAR_COMMON_RULES}

[학습 수준: ${gradeProfile.name}]
CEFR 참고 수준: ${gradeProfile.cefr_reference ?? ''}
권장 문장 길이: ${gradeProfile.recommended_min_words ?? ''}~${gradeProfile.recommended_max_words ?? ''}단어 내외 (강제 제한이 아닌 목표 범위)
어휘 수준:
${gradeProfile.vocabulary_rules ?? ''}
문장 구조:
${gradeProfile.sentence_structure_rules ?? ''}
소재 및 문맥:
${gradeProfile.topic_rules ?? ''}
출제 제한:
${gradeProfile.restrictions ?? ''}

[학습 수준 공통 적용 규칙]
${GRADE_COMMON_RULES.map((r, i) => `${i + 1}. ${r}`).join('\n')}

[난이도: ${difficultyProfile.name}]
출제 목적:
${difficultyProfile.purpose ?? ''}
문법적 판단 기준:
${difficultyProfile.judgment_criteria ?? ''}
정답 단서:
${difficultyProfile.clue_criteria ?? ''}
오답 구성:
${difficultyProfile.distractor_criteria ?? ''}
문장 구조:
${difficultyProfile.structure_criteria ?? ''}
출제 개념 범위:
${difficultyProfile.concept_scope ?? ''}
문제 유형별 적용:
${difficultyProfile.type_application ?? ''}
출제 제한:
${difficultyProfile.restrictions ?? ''}

[난이도 공통 적용 규칙]
${DIFFICULTY_COMMON_RULES.map((r, i) => `${i + 1}. ${r}`).join('\n')}

[문제 유형: ${typeRow.name}]
반드시 지켜야 하는 규칙(절대 어기면 안 됨): ${JSON.stringify(typeRow.common_validation_rules)}
공통 출제 규칙: ${JSON.stringify(typeRow.common_generation_rules)}
출력 JSON 스키마(각 문항은 이 필드를 모두 포함): ${JSON.stringify(typeRow.output_schema)}
${majorBlocks ? `\n${majorBlocks}\n` : ''}${mediumBlocks ? `\n${mediumBlocks}\n` : ''}
[문법 개념 상세 규칙]
${conceptBlocks}

[문항 배정]
${assignmentList}

아래 ${batchSlots.length}개 문항을 요청 순서 그대로 생성하세요. 각 문항은 위 "출력 JSON 스키마"의 필드를 모두 포함해야 합니다.
문항의 기본 발문(지시문)은 서버가 고정 문구로 표시하므로 instruction 필드는 작성하지 마세요. 세부 조건은 반드시 conditions/given_words 같은 구조화된 필드로만 전달하고, 발문에 풀어서 쓰지 마세요.
explanation(해설), grammar_point(출제 포인트)는 모든 문항에 함께 작성하세요.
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
    .select('id, name, parent_id')
    .in('id', body.categoryIds)
    .eq('is_generatable', true)
    .eq('is_active', true);
  // DB가 반환하는 행 순서는 요청 순서와 무관하다. 프론트 미리보기가 계산한 배분(diagonal 순서
  // 기반)과 실제 생성이 정확히 같은 결과를 내려면, 클라이언트가 보낸 categoryIds의 순서를
  // 그대로 유지한 채 유효한 것만 걸러내야 한다(순서를 DB 조회 순서로 바꾸면 안 됨).
  const validCategoryIdSet = new Set((catRows ?? []).map(c => c.id));
  const validCategoryIds = body.categoryIds.filter(id => validCategoryIdSet.has(id));
  const categoryNameById: Record<number, string> = {};
  const leafParentId: Record<number, number | null> = {};
  for (const c of catRows ?? []) { categoryNameById[c.id] = c.name; leafParentId[c.id] = c.parent_id; }
  if (validCategoryIds.length === 0) {
    return NextResponse.json({ error: '선택한 문법 개념이 유효하지 않습니다.' }, { status: 400 });
  }

  // Layer1(대분류)/Layer "중분류" 공통 규칙 — 리프의 parent 체인을 2단계(중분류→대분류)만
  // 조회하면 된다(깊이가 항상 3으로 고정이므로).
  const mediumIds = [...new Set(validCategoryIds.map(id => leafParentId[id]).filter((v): v is number => v != null))];
  const { data: mediumCatRows } = mediumIds.length > 0
    ? await db.from('grammar_categories').select('id, name, parent_id, common_rules').in('id', mediumIds)
    : { data: [] as { id: number; name: string; parent_id: number | null; common_rules: unknown }[] };
  const mediumById: Record<number, { name: string; parent_id: number | null; common_rules: unknown }> = {};
  for (const m of mediumCatRows ?? []) mediumById[m.id] = m;
  const majorIds = [...new Set((mediumCatRows ?? []).map(m => m.parent_id).filter((v): v is number => v != null))];
  const { data: majorCatRows } = majorIds.length > 0
    ? await db.from('grammar_categories').select('id, name, common_rules').in('id', majorIds)
    : { data: [] as { id: number; name: string; common_rules: unknown }[] };
  const majorById: Record<number, { name: string; common_rules: unknown }> = {};
  for (const mj of majorCatRows ?? []) majorById[mj.id] = mj;

  const majorNameByCategoryId: Record<number, string> = {};
  const majorRulesByName: Record<string, unknown> = {};
  const mediumNameByCategoryId: Record<number, string> = {};
  const mediumRulesByName: Record<string, unknown> = {};
  for (const leafId of validCategoryIds) {
    const mediumId = leafParentId[leafId];
    const medium = mediumId != null ? mediumById[mediumId] : undefined;
    if (medium) {
      mediumNameByCategoryId[leafId] = medium.name;
      mediumRulesByName[medium.name] = medium.common_rules;
      const major = medium.parent_id != null ? majorById[medium.parent_id] : undefined;
      if (major) {
        majorNameByCategoryId[leafId] = major.name;
        majorRulesByName[major.name] = major.common_rules;
      }
    }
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

  const reportProgress = async (generatedDelta: number, failedDelta: number, questionType?: string) => {
    if (generatedDelta === 0 && failedDelta === 0) return;
    await db.rpc('increment_grammar_job_progress', {
      p_job_id: job.id,
      p_generated_delta: generatedDelta,
      p_failed_delta: failedDelta,
      p_question_type: questionType ?? null,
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
        majorNameByCategoryId,
        majorRulesByName,
        mediumNameByCategoryId,
        mediumRulesByName,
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
          warnConditionStyle(type, q);
          // AI가 보낸 메타데이터는 신뢰하지 않고 서버가 확정한 plan 값으로 덮어쓴다.
          // instruction(발문)도 AI가 자유 작성한 문구 대신 유형별 고정 문구로 덮어써서
          // 문항마다 발문이 들쭉날쭉해지는 것을 막는다(GPT 피드백 기반 — 발문 표준화).
          resultsBySlotId[slot.questionId] = {
            ...appendStandardConditions(slot.questionType, q),
            question_id: slot.questionId,
            concept_id: slot.categoryId,
            question_type: slot.questionType,
            grade: body.grade,
            difficulty: body.difficulty,
            instruction: resolveInstruction(slot.questionType, q),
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
      await reportProgress(generatedCount, failedCount, type);
    }
  };

  // 9) AI 2차 검증 — Layer1 필수규칙 + Layer2 validation_conditions + Layer3 model_answer_rules
  //    배치 단위로 "복수 정답 가능성/문법 오류/개념 불일치"를 재확인하고, 실패분만 1회 재생성한다.
  //    과거에는 "전체 배치 생성 완료 → 전체 배치 검증 시작"의 2단계 구조였는데, 재시도로 오래
  //    걸리는 배치 하나가 다른 워커들의 검증 시작까지 막는 배리어가 되어, 문항 수가 많아질수록
  //    (예: 50문항) 전체 실행 시간이 Vercel 함수 실행 시간 제한(maxDuration)을 넘겨 응답이 중간에
  //    끊기는 문제가 있었다(끊기면 Vercel이 JSON이 아닌 자체 오류 페이지를 반환해 프론트의
  //    res.json()이 "Unexpected token... is not valid JSON" 에러를 던짐). 이번에는 배치별로
  //    생성→검증을 같은 워커 안에서 바로 이어 붙여(파이프라인 처리, GPT 피드백 기반), 끝난 워커가
  //    배리어 없이 바로 다음 배치로 넘어가게 한다. 검증은 생성보다 가벼운 판단 작업이므로 추론
  //    강도도 별도로 낮춘다.
  const runValidationChunk = async (type: string, chunk: Slot[]): Promise<void> => {
    if (chunk.length === 0) return;
    const typeRow = typeRowByCode[type];
    const questions = chunk.map(s => resultsBySlotId[s.questionId]);

    // 검증 AI는 생성 AI와 다른 필드 집합을 받는다(GPT 피드백의 "생성/검증 필드 분리" 기준) —
    // judgment_rules/restrictions/validation_conditions 중심, distractor_rules/examples 등은 제외.
    // 동일 개념이 여러 문항에 걸쳐 있어도 규칙은 한 번만 제시한다.
    const uniqueCatIdsInChunk = [...new Set(chunk.map(s => s.categoryId))];
    const conceptValidationBlocks = uniqueCatIdsInChunk.map(categoryId => {
      const rule = conceptRuleByCategory[categoryId];
      const diffGuide = (rule?.difficulty_guidelines as Record<string, unknown> | null)?.[body.difficulty];
      const lines = [
        `[문법 개념: ${categoryNameById[categoryId] ?? categoryId}]`,
        rule?.definition ? `정의: ${rule.definition}` : null,
        rule?.target_forms ? `핵심 문법 구조: ${JSON.stringify(rule.target_forms)}` : null,
        rule?.learning_objectives ? `평가 목표: ${JSON.stringify(rule.learning_objectives)}` : null,
        rule?.concept_scope ? `출제 범위: ${JSON.stringify(rule.concept_scope)}` : null,
        rule?.judgment_rules ? `정답 판단 기준: ${JSON.stringify(rule.judgment_rules)}` : null,
        rule?.confusing_concepts ? `혼동 개념(출제 대상이 바뀌지 않았는지 확인용): ${JSON.stringify(rule.confusing_concepts)}` : null,
        rule?.restrictions ? `출제 제한 사항: ${JSON.stringify(rule.restrictions)}` : null,
        rule?.validation_conditions ? `개념별 검증 조건: ${JSON.stringify(rule.validation_conditions)}` : null,
        rule?.explanation_rules ? `해설 작성 기준(해설 검증용): ${JSON.stringify(rule.explanation_rules)}` : null,
        diffGuide ? `이 개념의 난이도(${body.difficulty}) 적용 기준: ${JSON.stringify(diffGuide)}` : null,
      ].filter(Boolean).join('\n');
      return lines;
    }).join('\n\n');

    const majorValidationBlocks = [...new Set(uniqueCatIdsInChunk.map(id => majorNameByCategoryId[id]).filter((n): n is string => !!n))]
      .map(name => {
        const rules = majorRulesByName[name];
        if (!Array.isArray(rules) || rules.length === 0) return null;
        return `[대분류 공통 규칙: ${name}]\n${rules.map((r, i2) => `${i2 + 1}. ${r}`).join('\n')}`;
      }).filter(Boolean).join('\n\n');

    const validationAssignmentList = chunk.map((s, i2) => `${i2}번 문항 → 개념: ${categoryNameById[s.categoryId] ?? s.categoryId}`).join('\n');

    const validationPrompt = `다음은 "${typeRow?.name}" 유형으로 생성된 문법 문제들이다. 각 문항에 대해 아래를 확인하라.
1) 반드시 지켜야 하는 규칙 위반 여부: ${JSON.stringify(typeRow?.common_validation_rules)}
${majorValidationBlocks ? `2) 대분류 공통 규칙 위반 여부:\n${majorValidationBlocks}\n\n` : ''}3) 개념별 상세 규칙 및 검증 조건 충족 여부:
${conceptValidationBlocks}

4) 문항 배정(각 문항이 어떤 개념에 대한 것인지):
${validationAssignmentList}

5) 복수 정답 가능성, 문법 오류, 출제 개념과의 불일치 여부

문항: ${JSON.stringify(questions)}

각 문항에 대해 {"index": 0부터시작, "valid": true/false, "reason": "불합격 사유(합격이면 빈 문자열)"} 형태의 JSON 배열로만 응답하라. 배열 길이는 ${chunk.length}개여야 한다.`;
    try {
      const startedAt = Date.now();
      const response = await client.chat.completions.create({
        model: GRAMMAR_MODEL,
        max_completion_tokens: 1500 + VALIDATION_REASONING_TOKEN_BUDGET,
        messages: [{ role: 'user', content: validationPrompt }],
        reasoning_effort: VALIDATION_REASONING_EFFORT,
      });
      logAiUsage({
        feature: 'grammar_question', questionType: type, model: GRAMMAR_MODEL, step: 'validate',
        usage: response.usage, durationMs: Date.now() - startedAt, academyId,
        finishReason: response.choices[0]?.finish_reason, reasoningEffort: VALIDATION_REASONING_EFFORT,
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
            if (!resultsBySlotId[slot.questionId]) await reportProgress(-1, 1, type);
          }
        }
      }
    } catch (e) {
      console.error(`[grammar/generate] AI 2차 검증 실패(type=${type}):`, e);
    }
    await db.from('grammar_generation_jobs').update({ heartbeat_at: new Date().toISOString() }).eq('id', job.id);
  };

  const runBatchPipeline = async (batchSlots: Slot[]): Promise<void> => {
    await runBatch(batchSlots);
    const successChunk = batchSlots.filter(s => resultsBySlotId[s.questionId]);
    await runValidationChunk(batchSlots[0].questionType, successChunk);
  };

  // 동시 호출 수 제한 큐 — 생성과 검증을 합친 하나의 작업 단위를 워커 큐로 처리한다.
  let cursor = 0;
  const workers = Array.from({ length: Math.min(MAX_CONCURRENT_BATCHES, batches.length) }, async () => {
    while (cursor < batches.length) {
      const idx = cursor++;
      await runBatchPipeline(batches[idx]);
    }
  });
  await Promise.all(workers);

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

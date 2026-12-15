// 문법 문제 생성 — 개념(categoryId) × 문제유형(questionType) 조합에 문항 수를 배분한다.
// 프론트(미리보기)와 백엔드(/api/grammar/generate)가 이 함수 하나를 공유해 동일한
// 결과를 내도록 한다 — 서버 배분과 프론트 미리보기가 어긋나는 일을 막기 위함.
//
// 정책: 문항 수가 유효 조합 수보다 적어도 에러로 막지 않는다. 대신 대각선 순서로
// 개념·유형을 최대한 고르게 커버하는 일부 조합만 선택해 생성을 허용하고, 어느
// 정도까지만 커버됐는지 coverageNote로 안내한다.

export interface AllocationCombo {
  categoryId: number;
  questionType: string;
}

export interface AllocationPlanItem {
  categoryId: number;
  questionType: string;
  count: number;
}

export interface AllocationResult {
  plan: AllocationPlanItem[];
  coverageNote: string | null;
  totalCombinations: number;
}

export class NoSupportedCombinationError extends Error {
  constructor() {
    super('NO_SUPPORTED_COMBINATION');
  }
}

export class InvalidQuestionCountError extends Error {
  constructor() {
    super('INVALID_QUESTION_COUNT');
  }
}

const comboKey = (c: AllocationCombo) => `${c.categoryId}:${c.questionType}`;

// 대각선(diagonal) 순서: categoryIds를 순회하며 questionTypes를 한 칸씩 밀어서 짝지으면,
// 앞에서부터 잘라도 카테고리와 유형이 최대한 고르게 섞인 부분집합이 된다.
function diagonalOrder(categoryIds: number[], questionTypes: string[]): AllocationCombo[] {
  const nCat = categoryIds.length;
  const nType = questionTypes.length;
  const combos: AllocationCombo[] = [];
  for (let offset = 0; offset < nType; offset++) {
    for (let ci = 0; ci < nCat; ci++) {
      const ti = (ci + offset) % nType;
      combos.push({ categoryId: categoryIds[ci], questionType: questionTypes[ti] });
    }
  }
  return combos;
}

export function allocateGrammarQuestions(
  categoryIds: number[],
  questionTypes: string[],
  questionCount: number,
  isSupported: (categoryId: number, questionType: string) => boolean
): AllocationResult {
  if (!Number.isFinite(questionCount) || questionCount < 1) {
    throw new InvalidQuestionCountError();
  }

  const diagonal = diagonalOrder(categoryIds, questionTypes).filter(c => isSupported(c.categoryId, c.questionType));
  const total = diagonal.length;
  if (total === 0) {
    throw new NoSupportedCombinationError();
  }

  const counts = new Map<string, number>();
  let coverageNote: string | null = null;

  const base = Math.floor(questionCount / total);
  const remainder = questionCount % total;

  if (base >= 1) {
    diagonal.forEach(c => counts.set(comboKey(c), base));
    for (let i = 0; i < remainder; i++) {
      const c = diagonal[i];
      counts.set(comboKey(c), (counts.get(comboKey(c)) ?? 0) + 1);
    }
  } else {
    const selected = diagonal.slice(0, questionCount);
    selected.forEach(c => counts.set(comboKey(c), 1));
    coverageNote = `선택한 ${total}개 조합 중 ${questionCount}개 조합에서만 생성됩니다. 모든 문법 개념과 문제 유형이 포함되지 않을 수 있습니다.`;
  }

  const plan: AllocationPlanItem[] = diagonal
    .map(c => ({ categoryId: c.categoryId, questionType: c.questionType, count: counts.get(comboKey(c)) ?? 0 }))
    .filter(p => p.count > 0);

  return { plan, coverageNote, totalCombinations: total };
}

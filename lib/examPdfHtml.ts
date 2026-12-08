// 실전변형 문제(JSON)를 PDF용 HTML 문서로 변환 — 슈퍼어드민이 "복구 가능한 미저장
// 문제" 백업(generated_question_drafts)을 선생님 대신 PDF로 받아볼 때 사용한다.
// 선생님 화면의 정식 PDF(html-to-image 캡처)와 완전히 동일하진 않지만, 급할 때 바로
// 전달할 수 있는 수준의 보기 좋은 PDF를 만드는 것이 목적이다.

export interface ExamChoiceLike {
  number: number;
  text: string;
}

export interface ExamQuestionLike {
  type: string;
  question_text: string;
  modified_passage?: string;
  choices: ExamChoiceLike[];
  choice_translations?: string[];
  answer: number;
  explanation: string;
  summary_translation?: string;
  grammar_points?: string[];
}

const CIRCLE_NUMS = ['①', '②', '③', '④', '⑤'];

const TYPE_LABELS: Record<string, string> = {
  topic_title: '주제/제목', grammar: '어법', vocab_paraphrase: '어휘 - 낱말 쓰임',
  vocab_blank: '어휘 (a)(b) 빈칸', fill_blank: '빈칸 추론', summary: '요약문 완성',
  flow: '흐름', phrase_meaning: '어구 의미', sentence_order: '순서 배열',
  sentence_insertion: '문장 삽입', content_match: '내용 일치', content_mismatch: '내용 불일치',
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function nl2br(s: string): string {
  return escapeHtml(s).replace(/\n/g, '<br/>');
}

const BASE_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;600;800&display=swap');
  * { box-sizing: border-box; }
  body { font-family: 'Noto Sans KR', 'Malgun Gothic', sans-serif; color: #1a1a1a; font-size: 13px; line-height: 1.6; padding: 10px 6px; }
  h1 { font-size: 18px; margin: 0 0 14px; }
  .passage { background: #f5f6f8; border: 1px solid #e2e4e8; border-radius: 10px; padding: 14px 16px; margin-bottom: 18px; white-space: pre-wrap; }
  .question { page-break-inside: avoid; margin-bottom: 22px; }
  .q-num { font-weight: 800; margin-bottom: 6px; }
  .q-type { display: inline-block; font-size: 10px; font-weight: 800; color: #4338ca; background: #eef2ff; border-radius: 6px; padding: 1px 7px; margin-left: 6px; }
  .choices { margin-top: 8px; }
  .choice { margin: 3px 0; }
  .choice.correct { color: #b91c1c; font-weight: 800; }
  .translation { color: #6b7280; font-size: 11px; margin-left: 20px; }
  .explanation { margin-top: 8px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px; padding: 10px 12px; font-size: 12px; }
  .explanation b { color: #c2410c; }
`;

function buildChoicesHtml(q: ExamQuestionLike, showAnswers: boolean): string {
  const isGrammar = q.type === 'grammar';
  return q.choices.map((c, i) => {
    const isAnswer = showAnswers && c.number === q.answer;
    const circle = CIRCLE_NUMS[i] ?? `${c.number}.`;
    const extra = isGrammar
      ? (showAnswers && q.grammar_points?.[i] ? `<div class="translation">${escapeHtml(q.grammar_points[i])}</div>` : '')
      : (showAnswers && q.choice_translations?.[i] ? `<div class="translation">${escapeHtml(q.choice_translations[i])}</div>` : '');
    return `<div class="choice${isAnswer ? ' correct' : ''}">${circle} ${escapeHtml(c.text)}</div>${extra}`;
  }).join('');
}

export function buildExamQuestionsHtml(opts: {
  title: string;
  passageText: string | null;
  questions: ExamQuestionLike[];
  showAnswers: boolean;
}): string {
  const { title, passageText, questions, showAnswers } = opts;

  // 질문별로 passage가 달라지는 경우(지문변형 포함)와, 공통 지문 하나를 공유하는 경우를 구분한다.
  const hasPerQuestionPassage = questions.some(q => !!q.modified_passage);

  const sharedPassageHtml = (!hasPerQuestionPassage && passageText)
    ? `<div class="passage">${nl2br(passageText)}</div>`
    : '';

  const questionsHtml = questions.map((q, i) => {
    const perQuestionPassage = hasPerQuestionPassage
      ? `<div class="passage">${nl2br(q.modified_passage || passageText || '')}</div>`
      : '';
    const answerLine = showAnswers
      ? `<div class="explanation"><b>정답: ${CIRCLE_NUMS[q.answer - 1] ?? q.answer}</b><br/>${nl2br(q.explanation || '')}${q.summary_translation ? `<br/><br/>${nl2br(q.summary_translation)}` : ''}</div>`
      : '';
    return `
      <div class="question">
        <div class="q-num">${i + 1}. <span class="q-type">${TYPE_LABELS[q.type] ?? q.type}</span></div>
        ${perQuestionPassage}
        <div>${nl2br(q.question_text)}</div>
        <div class="choices">${buildChoicesHtml(q, showAnswers)}</div>
        ${answerLine}
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"/><style>${BASE_STYLE}</style></head>
<body>
  <h1>${escapeHtml(title)}${showAnswers ? ' (정답지)' : ''}</h1>
  ${sharedPassageHtml}
  ${questionsHtml}
</body></html>`;
}

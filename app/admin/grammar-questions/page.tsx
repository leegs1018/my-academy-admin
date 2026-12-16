'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pencil } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { generateId } from '@/lib/uuid';
import { notifyConBalanceChanged, CON_BALANCE_CHANGED_EVENT } from '@/lib/conBalance';
import ConInsufficientModal from '@/components/ConInsufficientModal';
import GenerationProgressCard from '@/components/GenerationProgressCard';
import {
  allocateGrammarQuestions,
  NoSupportedCombinationError,
  InvalidQuestionCountError,
  type AllocationResult,
} from '@/lib/grammarAllocation';

// ─── 타입 ─────────────────────────────────────────────────────────────────

interface CategoryNode {
  id: number;
  code: string;
  name: string;
  nameEn: string | null;
  depth: number;
  description: string | null;
  isGeneratable: boolean;
  tags: string[];
  supportedTypes: string[];
  children: CategoryNode[];
}

interface BootstrapData {
  categories: CategoryNode[];
  questionTypes: { code: string; name: string; category: string }[];
  gradeProfiles: { code: string; name: string; cefrReference: string | null; recommendedMinWords: number | null; recommendedMaxWords: number | null }[];
  difficultyProfiles: { code: string; name: string }[];
}

interface GrammarQuestion {
  question_id: string;
  concept_id: number;
  question_type: string;
  grade: string;
  difficulty: string;
  instruction?: string;
  explanation?: string;
  grammar_point?: string;
  sentence?: string;
  choices?: string[];
  answer_index?: number;
  correction?: string;
  statements?: string[];
  correctness?: boolean[];
  sentences?: string[];
  marked_parts?: string[];
  error_part?: string;
  corrected_part?: string;
  given_word?: string;
  model_answers?: string[];
  original_sentence?: string;
  korean_sentence?: string;
  conditions?: string[];
  given_words?: string[];
  target_phrases?: string[];
}

interface HistoryItem {
  id: string;
  job_id: string | null;
  title: string | null;
  category_ids: number[];
  grade: string | null;
  difficulty: string | null;
  question_types: string[];
  question_pdf_path: string;
  answer_pdf_path: string | null;
  created_at: string;
}

interface RecoverableGrammarDraft {
  id: string;
  job_id: string | null;
  category_ids: number[];
  grade: string | null;
  difficulty: string | null;
  question_types: string[];
  question_count: number;
  created_at: string;
}

const STEP_LABELS = ['문법 개념', '학습 수준', '난이도', '문제 유형', '문항 수'];
const CIRCLE_NUMS = ['①', '②', '③', '④', '⑤'];

const TYPE_INFO: Record<string, { label: string; description: string; defaultInstruction: string; icon: string; example: string }> = {
  fill_blank_choice: {
    label: '빈칸 선택형', description: '빈칸에 들어갈 적절한 표현 선택', icon: '✏️',
    defaultInstruction: '다음 빈칸에 들어갈 말로 가장 적절한 것을 고르시오.',
    example: 'The girl ________ near the window is my sister.\n① stand ② stood ③ standing ④ stands ⑤ to standing',
  },
  wrong_usage_choice: {
    label: '어법상 틀린 문장 찾기', description: '5개 문장 중 틀린 문장 선택', icon: '❌',
    defaultInstruction: '다음 중 어법상 틀린 것을 고르시오.',
    example: '① Look at the sleeping baby.\n② The man standing there is my uncle.\n③ The crying child needs help.\n④ The boy played soccer now is my brother.\n⑤ I saw a bird flying in the sky.',
  },
  correct_usage_choice: {
    label: '어법상 맞는 문장 찾기', description: '5개 문장 중 올바른 문장 선택', icon: '✅',
    defaultInstruction: '다음 중 어법상 옳은 것을 고르시오.',
    example: "① The boy play soccer every day.\n② She don't like coffee.\n③ He has lived here since 2010.\n④ I have saw that movie before.\n⑤ They was happy with the result.",
  },
  count_correct_choice: {
    label: '옳은 문장 개수 찾기', description: '제시된 문장의 정오 판단', icon: '🔢',
    defaultInstruction: '다음 중 어법상 옳은 문장의 개수를 고르시오.',
    example: 'a. She has been to Paris twice.\nb. He is interesting in music.\nc. I have lived here for 10 years.\n→ ① 0개 ② 1개 ③ 2개 ④ 3개',
  },
  underline_usage_choice: {
    label: '밑줄 쓰임 다른 것 찾기', description: '문법적 기능 및 용법 비교', icon: '➖',
    defaultInstruction: '다음 밑줄 친 부분의 쓰임이 나머지 넷과 다른 것을 고르시오.',
    example: '① I saw him crossing the street.\n② Crossing the street, he waved at me.\n③ The boy crossing the street is my friend.\n④ She kept crossing the street.\n⑤ The man crossing the street dropped his bag.',
  },
  wrong_part_choice: {
    label: '어법상 틀린 부분 찾기', description: '한 문장 안에서 틀린 부분 선택', icon: '🔍',
    defaultInstruction: '다음 밑줄 친 부분 중 어법상 틀린 것을 고르시오.',
    example: 'She is one of the ①most dedicated students ②who has ③ever attended this school, ④and she always ⑤submits her assignments early.\n정답: ② (who has → who have)',
  },
  error_correction_short: {
    label: '어법 오류 수정', description: '잘못된 문법 표현을 바르게 수정', icon: '🖊️',
    defaultInstruction: '다음 문장의 밑줄 친 부분을 바르게 고치시오.',
    example: 'The woman talked to Tom right now is my teacher.\n정답: ____________________',
  },
  form_change_short: {
    label: '어형 변환', description: '제시어를 알맞은 형태로 변환', icon: '🔄',
    defaultInstruction: '다음 문장에서 제시어를 어법에 맞게 바꾸어 쓰시오.',
    example: 'The boy ________ a book over there is Mike.\n제시어: read',
  },
  sentence_transform_essay: {
    label: '문장 전환', description: '의미를 유지하며 문장 구조 변환', icon: '📝',
    defaultInstruction: '다음 문장을 주어진 조건에 맞게 바꾸어 쓰시오.',
    example: 'The boy who is running in the park is my brother.\n→ The boy ____________________ is my brother.\n조건: 현재분사를 사용할 것',
  },
  conditional_writing_essay: {
    label: '조건 영작', description: '주어진 문법 조건에 맞게 영작', icon: '🖋️',
    defaultInstruction: '다음 우리말을 주어진 조건에 맞게 영작하시오.',
    example: '공원에서 달리고 있는 소년은 내 남동생이다.\n조건: 현재분사를 사용할 것',
  },
};
const TYPE_GROUP_LABELS: Record<string, string> = { choice: '객관식', short: '주관식', essay: '서술형' };

// 난이도 카드 설명 + 출제 예시 — 정적 데이터(AI 호출 없음). 실제 출제 결과를 보며 문구를 조정할 수 있다.
const DIFFICULTY_INFO: Record<string, {
  subtitle: string; bullets: string[]; bars: number;
  example: { grammarPoint: string; instruction: string; sentence: string; choices: string[]; answerIndex: number };
}> = {
  low: {
    subtitle: '기초 개념 확인', bars: 1,
    bullets: ['단순하고 명확한 문장 구조', '직접적인 정답 단서', '기본 문법 개념 적용'],
    example: {
      grammarPoint: '주어와 동사의 수 일치',
      instruction: '다음 빈칸에 들어갈 말로 가장 적절한 것은?',
      sentence: 'The student in this class ___ English every day.',
      choices: ['studies', 'study', 'studying'],
      answerIndex: 1,
    },
  },
  mid: {
    subtitle: '문법 개념 응용', bars: 2,
    bullets: ['다양한 문장 구조', '문맥을 통한 정답 판단', '혼동하기 쉬운 오답 구성'],
    example: {
      grammarPoint: '주어와 동사의 수 일치',
      instruction: '다음 빈칸에 들어갈 말로 가장 적절한 것은?',
      sentence: 'The students in this class ___ English every day.',
      choices: ['studies', 'study', 'studying'],
      answerIndex: 2,
    },
  },
  high: {
    subtitle: '심화 문법 판단', bars: 3,
    bullets: ['복합적이고 복잡한 문장 구조', '정답 단서의 간접적 제시', '정교하고 매력적인 오답 구성'],
    example: {
      grammarPoint: '주어와 동사의 수 일치',
      instruction: '다음 빈칸에 들어갈 말로 가장 적절한 것은?',
      sentence: 'Each of the students in this class, despite their differing levels of experience, ___ English with remarkable enthusiasm every day.',
      choices: ['study', 'studies', 'studying'],
      answerIndex: 2,
    },
  },
};

const GRADE_FULL_NAME: Record<string, string> = {
  g1: '중학교 1학년', g2: '중학교 2학년', g3: '중학교 3학년',
  h1: '고등학교 1학년', h2: '고등학교 2학년', h3: '고등학교 3학년',
};

// 최대 생성 문항 수 — AI 배치 처리 속도·Vercel 실행 시간(maxDuration=300s)을 아직 실측하지
// 않았으므로 보수적으로 50까지만 허용. 실사용 타이밍을 측정한 뒤 상향 여부를 재검토한다.
const MAX_QUESTION_COUNT = 50;
const QUICK_QUESTION_COUNTS = [10, 20, 30, 40, 50];
const ALLOCATION_BAR_COLORS = ['bg-indigo-600', 'bg-indigo-400', 'bg-violet-500', 'bg-violet-300', 'bg-purple-400', 'bg-purple-300'];

// ─── 트리 유틸 ────────────────────────────────────────────────────────────

function flattenLeaves(nodes: CategoryNode[]): CategoryNode[] {
  const out: CategoryNode[] = [];
  const walk = (ns: CategoryNode[]) => {
    for (const n of ns) {
      if (n.depth === 3) out.push(n);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

// ─── PDF 생성 ─────────────────────────────────────────────────────────────

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');

function escUnderline(sentence: string | undefined, markedPart: string | undefined): string {
  const s = sentence ?? '';
  if (!markedPart || !s.includes(markedPart)) return esc(s);
  const idx = s.indexOf(markedPart);
  const before = s.slice(0, idx), mid = s.slice(idx, idx + markedPart.length), after = s.slice(idx + markedPart.length);
  return `${esc(before)}<span style="text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700;">${esc(mid)}</span>${esc(after)}`;
}

// 한 문장 안에 ①~⑤로 표시된 여러 구간을 순서대로 밑줄 처리 (wrong_part_choice 전용).
function escMultiMark(sentence: string | undefined, markedParts: string[] | undefined): string {
  const s = sentence ?? '';
  if (!markedParts?.length) return esc(s);
  let result = '', cursor = 0;
  markedParts.forEach((part, i) => {
    const idx = s.indexOf(part, cursor);
    if (idx === -1) return;
    result += esc(s.slice(cursor, idx));
    result += `<span style="text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700;">${CIRCLE_NUMS[i] ?? i + 1}${esc(part)}</span>`;
    cursor = idx + part.length;
  });
  result += esc(s.slice(cursor));
  return result;
}

// 문장 전환(sentence_transform_essay) 전용 — 번호 없이, 전환 대상 어구(들)만 순서대로 밑줄 처리.
// 어구가 원문 안에 없으면(복합적인 절 재구성 등) 해당 어구는 조용히 건너뛴다.
function escUnderlineMulti(sentence: string | undefined, parts: string[] | undefined): string {
  const s = sentence ?? '';
  if (!parts?.length) return esc(s);
  let result = '', cursor = 0;
  for (const part of parts) {
    const idx = s.indexOf(part, cursor);
    if (idx === -1) continue;
    result += esc(s.slice(cursor, idx));
    result += `<span style="text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700;">${esc(part)}</span>`;
    cursor = idx + part.length;
  }
  result += esc(s.slice(cursor));
  return result;
}

// word-break:keep-all — 발문(짧은 한 문장)이 거의 다 들어가고 마지막 한두 글자(주로 "~시오."
// 같은 어미)만 다음 줄로 밀려나는 현상을 줄인다. 글자 단위가 아닌 어절 단위로만 줄바꿈해
// 끝 단어 전체가 넘어가거나 그대로 한 줄에 남게 한다(GPT 피드백 "발문 개선" 기준).
const instrP = (content: string) =>
  `<p style="font-size:13px;font-weight:700;color:#1e293b;margin:0 0 6px;line-height:1.5;word-break:keep-all;overflow-wrap:break-word;">${content}</p>`;
const sentenceBox = (content: string) =>
  `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;padding:8px 10px;margin-bottom:7px;font-size:13px;line-height:1.65;color:#1e293b;">${content}</div>`;
const answerBlank = (lines = 2) =>
  Array.from({ length: lines }).map(() =>
    `<div style="border-bottom:1px solid #94a3b8;height:18px;margin-bottom:4px;"></div>`
  ).join('');

// 서술형(문장 전환/조건 영작) 전용 — 조건1/조건2/조건3을 따로 나열하지 않고 하나의 [조건]
// 영역으로 통합, ①②③으로 구분한다. 제시어는 별도의 [제시어] 영역에 슬래시로 구분해 표시.
function conditionGivenBox(conditions?: string[], givenWords?: string[]): string {
  if (!conditions?.length && !givenWords?.length) return '';
  let inner = '';
  if (conditions?.length) {
    // flex:1;min-width:0 — 조건문이 두 줄 이상으로 넘어갈 때 두 번째 줄이 번호가 아닌 본문
    // 시작 위치에 맞춰 내어쓰기 되도록 한다(GPT 피드백 "PDF 가독성 개선" 기준).
    inner += `<div style="font-weight:700;color:#3a3a3a;margin-bottom:2px;">[조건]</div>` +
      conditions.map((c, i) =>
        `<div style="display:flex;gap:4px;">` +
          `<span style="flex-shrink:0;">${CIRCLE_NUMS[i] ?? `${i + 1}.`}</span>` +
          `<span style="flex:1;min-width:0;">${esc(c)}</span>` +
        `</div>`
      ).join('');
  }
  if (givenWords?.length) {
    inner += `<div style="font-weight:700;color:#3a3a3a;margin:${conditions?.length ? '6px' : '0'} 0 2px;">[제시어]</div><div>${esc(givenWords.join(' / '))}</div>`;
  }
  return `<div style="border:1px solid #cbd5e1;border-radius:4px;padding:7px 10px;margin-bottom:7px;font-size:11px;color:#3a3a3a;line-height:1.55;">${inner}</div>`;
}

function buildQuestionHtml(q: GrammarQuestion, num: number): string {
  const info = TYPE_INFO[q.question_type];
  const instruction = q.instruction || info?.defaultInstruction || '';
  let html = `<div><div style="font-size:9px;font-weight:700;color:#64748b;background:#f1f5f9;padding:1px 6px;border-radius:3px;display:inline-block;margin-bottom:4px;">${esc(info?.label ?? q.question_type)}</div>\n`;
  html += instrP(`${num}. ${esc(instruction)}`);

  switch (q.question_type) {
    case 'fill_blank_choice':
      html += sentenceBox(esc(q.sentence));
      break;
    case 'error_correction_short':
      html += escUnderline(q.sentence, q.error_part) ? sentenceBox(escUnderline(q.sentence, q.error_part)) : sentenceBox(esc(q.sentence));
      html += answerBlank(1);
      break;
    case 'form_change_short':
      html += sentenceBox(`${esc(q.sentence)}`);
      html += `<div style="font-size:11px;color:#3a3a3a;margin-bottom:4px;">제시어: <b>${esc(q.given_word)}</b></div>`;
      html += answerBlank(1);
      break;
    case 'sentence_transform_essay':
      html += sentenceBox(escUnderlineMulti(q.original_sentence, q.target_phrases));
      html += conditionGivenBox(q.conditions, undefined);
      html += answerBlank(2);
      break;
    case 'conditional_writing_essay':
      html += sentenceBox(esc(q.korean_sentence));
      html += conditionGivenBox(q.conditions, q.given_words);
      html += answerBlank(2);
      break;
    case 'count_correct_choice':
      if (q.statements?.length) {
        html += `<div style="display:flex;flex-direction:column;gap:3px;margin-bottom:6px;">` +
          q.statements.map((s, i) => `<div style="font-size:12px;color:#1e293b;"><b>${String.fromCharCode(97 + i)}.</b> ${esc(s)}</div>`).join('') +
          `</div>`;
      }
      break;
    case 'underline_usage_choice':
      if (q.sentences?.length) {
        html += `<div style="display:flex;flex-direction:column;gap:3px;margin-bottom:6px;">` +
          q.sentences.map((s, i) => `<div style="font-size:12px;color:#1e293b;"><b>${CIRCLE_NUMS[i] ?? i + 1}</b> ${escUnderline(s, q.marked_parts?.[i])}</div>`).join('') +
          `</div>`;
      }
      break;
    case 'wrong_part_choice':
      html += sentenceBox(escMultiMark(q.sentence, q.marked_parts));
      break;
    default:
      break;
  }
  html += `</div>`;

  const isChoiceType = ['fill_blank_choice', 'wrong_usage_choice', 'correct_usage_choice', 'count_correct_choice', 'underline_usage_choice'].includes(q.question_type);
  if (isChoiceType && q.choices?.length) {
    html += `<div style="display:flex;flex-direction:column;gap:3px;">`;
    q.choices.forEach((c, j) => {
      html += `<div style="display:flex;gap:4px;align-items:flex-start;"><span style="font-weight:900;color:#475569;flex-shrink:0;min-width:14px;font-size:13px;">${CIRCLE_NUMS[j] ?? j + 1}</span><span style="font-size:13px;color:#1e293b;line-height:1.5;">${esc(c)}</span></div>`;
    });
    html += `</div>`;
  }
  return html;
}

function buildAnswerHtml(q: GrammarQuestion, num: number): string {
  const info = TYPE_INFO[q.question_type];
  let answerLine = '';
  const isChoiceType = ['fill_blank_choice', 'wrong_usage_choice', 'correct_usage_choice', 'count_correct_choice', 'underline_usage_choice'].includes(q.question_type);
  if (isChoiceType) {
    answerLine = `정답: ${q.answer_index ? (CIRCLE_NUMS[q.answer_index - 1] ?? q.answer_index) : '-'}`;
    if (q.correction) answerLine += ` (수정: ${esc(q.correction)})`;
  } else if (q.question_type === 'error_correction_short') {
    answerLine = `정답: ${esc(q.error_part)} → ${esc(q.corrected_part)}`;
  } else if (q.question_type === 'wrong_part_choice') {
    answerLine = `정답: ${q.answer_index ? (CIRCLE_NUMS[q.answer_index - 1] ?? q.answer_index) : '-'}`;
    if (q.corrected_part) answerLine += ` (수정: ${esc(q.corrected_part)})`;
  } else {
    answerLine = `정답: ${(q.model_answers ?? []).map(esc).join(' / ')}`;
  }
  return `<div style="margin-bottom:6px;">
    <div style="font-size:9px;font-weight:700;color:#64748b;background:#f1f5f9;padding:1px 6px;border-radius:3px;display:inline-block;margin-bottom:3px;">${esc(info?.label ?? q.question_type)}</div>
    <div style="font-size:12px;font-weight:700;color:#1e293b;">${num}. ${answerLine}</div>
    ${q.grammar_point ? `<div style="font-size:11px;color:#6366f1;margin-top:2px;">출제 포인트: ${esc(q.grammar_point)}</div>` : ''}
    ${q.explanation ? `<div style="font-size:11px;color:#475569;margin-top:2px;line-height:1.5;">${esc(q.explanation)}</div>` : ''}
  </div>`;
}

async function generateGrammarPdfBlob(questions: GrammarQuestion[], title: string, mode: 'question' | 'answer'): Promise<Blob | null> {
  if (questions.length === 0) return null;
  const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
  const { jsPDF } = await import('jspdf');
  let fontEmbedCSS: string | undefined;
  try { fontEmbedCSS = await getFontEmbedCSS(document.body); } catch { /* 시스템 폰트로 계속 진행 */ }

  const W = 210, M = 8, GAP = 4;
  const colW = (W - 2 * M - GAP) / 2;
  const A4_H = 297;
  const BOTTOM = A4_H - M - 8;
  const RENDER_W = 360;
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

  let leftY = M, rightY = M, currentCol: 'left' | 'right' = 'left', pageNum = 1, lineTopY = M;

  const finalizePage = () => {
    pdf.setDrawColor(200, 200, 200); pdf.setLineWidth(0.3);
    pdf.line(M + colW + GAP / 2, lineTopY, M + colW + GAP / 2, BOTTOM + 5);
    pdf.setFontSize(9); pdf.setTextColor(150, 150, 150);
    pdf.text(`— ${pageNum} —`, W / 2, A4_H - 7, { align: 'center' });
  };
  const placeImage = (url: string, h_mm: number) => {
    if (currentCol === 'left') {
      if (leftY + h_mm <= BOTTOM) { pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm); leftY += h_mm + 2; return; }
      currentCol = 'right';
    }
    if (rightY + h_mm <= BOTTOM) { pdf.addImage(url, 'JPEG', M + colW + GAP, rightY, colW, h_mm); rightY += h_mm + 2; return; }
    finalizePage(); pdf.addPage(); pageNum++;
    leftY = M; rightY = M; currentCol = 'left'; lineTopY = M;
    pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm); leftY += h_mm + 2;
  };
  const renderEl = async (html: string, w: number, padding: number) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;top:0;left:0;width:${w}px;background:white;padding:${padding}px;box-sizing:border-box;font-family:'Malgun Gothic',Arial,Helvetica,sans-serif;z-index:-9999;`;
    el.innerHTML = html;
    document.body.appendChild(el);
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(r));
    const ratio = el.scrollHeight / el.offsetWidth;
    const url = await toJpeg(el, { pixelRatio: 2, quality: 0.92, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) });
    document.body.removeChild(el);
    return { url, ratio };
  };

  if (title) {
    const { url, ratio } = await renderEl(
      `<div style="text-align:center;border-bottom:2px solid #334155;padding-bottom:6px;"><div style="font-size:14px;font-weight:900;color:#1e293b;">${esc(title)} ${mode === 'answer' ? '— 정답 및 해설' : ''}</div></div>`,
      760, 8
    );
    const fullW = W - 2 * M;
    const h = fullW * ratio;
    pdf.addImage(url, 'JPEG', M, M, fullW, h);
    leftY = rightY = lineTopY = M + h + 3;
  }

  const htmlList = questions.map((q, i) => mode === 'question' ? buildQuestionHtml(q, i + 1) : buildAnswerHtml(q, i + 1));
  const rendered = await Promise.all(htmlList.map(html => renderEl(html, RENDER_W, 10)));
  for (const { url, ratio } of rendered) {
    const h_mm = colW * ratio;
    placeImage(url, h_mm);
  }
  finalizePage();
  return pdf.output('blob');
}

// ─── 컴포넌트 ─────────────────────────────────────────────────────────────

export default function GrammarQuestionsPage() {
  const [activeTab, setActiveTab] = useState<'generate' | 'history'>('generate');
  const [step, setStep] = useState(1);

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);

  const [selectedLeafIds, setSelectedLeafIds] = useState<Set<number>>(new Set());
  const [expandedMajorId, setExpandedMajorId] = useState<number | null>(null);
  const [expandedMediumIds, setExpandedMediumIds] = useState<Set<number>>(new Set());

  const [grade, setGrade] = useState('');
  const [difficulty, setDifficulty] = useState('mid');
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(new Set());
  const [expandedExampleTypes, setExpandedExampleTypes] = useState<Set<string>>(new Set());
  const [questionCount, setQuestionCount] = useState<number | ''>(20);
  const [expandedSummaryMajors, setExpandedSummaryMajors] = useState<Set<number>>(new Set());
  const [showIncludedConcepts, setShowIncludedConcepts] = useState(false);
  const [showExcludedConcepts, setShowExcludedConcepts] = useState(false);
  const [showTypeDetail, setShowTypeDetail] = useState(false);
  const [returnToStep, setReturnToStep] = useState<number | null>(null);
  const editSnapshotRef = useRef<{ selectedLeafIds: Set<number>; grade: string; difficulty: string; selectedTypes: Set<string> } | null>(null);

  // 문항 수(5단계) "출제 설정 확인"에서 특정 단계로 돌아가 수정하는 경우, 진입 시점의
  // 선택값을 스냅샷해둔다 — "수정 취소"를 누르면 그 사이 바꾼 내용을 되돌리기 위함.
  const enterEditMode = useCallback((targetStep: number) => {
    setReturnToStep(prev => {
      if (prev === null) {
        editSnapshotRef.current = { selectedLeafIds: new Set(selectedLeafIds), grade, difficulty, selectedTypes: new Set(selectedTypes) };
      }
      return 5;
    });
    setStep(targetStep);
  }, [selectedLeafIds, grade, difficulty, selectedTypes]);

  const completeEdit = useCallback(() => {
    editSnapshotRef.current = null;
    setStep(returnToStep ?? 5);
    setReturnToStep(null);
  }, [returnToStep]);

  const cancelEdit = useCallback(() => {
    const snap = editSnapshotRef.current;
    if (snap) {
      setSelectedLeafIds(snap.selectedLeafIds);
      setGrade(snap.grade);
      setDifficulty(snap.difficulty);
      setSelectedTypes(snap.selectedTypes);
    }
    editSnapshotRef.current = null;
    setStep(returnToStep ?? 5);
    setReturnToStep(null);
  }, [returnToStep]);

  // 배분(diagonal 순서)에 쓰이는 개념 순서 — selectedLeafIds가 바뀌면 추가/삭제만 반영하고
  // 기존 순서는 유지한다. "개념 재배분" 버튼이 이 순서를 섞어 미출제 개념을 바꿔볼 수 있게 한다.
  // 미리보기와 실제 생성이 반드시 같은 배분 결과를 내도록, 이 순서 그대로를 생성 요청에 보낸다.
  const [conceptOrder, setConceptOrder] = useState<number[]>([]);
  useEffect(() => {
    setConceptOrder(prev => {
      const stillSelected = prev.filter(id => selectedLeafIds.has(id));
      const newOnes = [...selectedLeafIds].filter(id => !prev.includes(id));
      if (newOnes.length === 0 && stillSelected.length === prev.length) return prev;
      return [...stillSelected, ...newOnes];
    });
  }, [selectedLeafIds]);

  const handleReshuffle = useCallback(() => {
    setConceptOrder(prev => {
      const arr = [...prev];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    });
  }, []);

  const [pricing, setPricing] = useState<Record<string, number>>({});
  const [conBalance, setConBalance] = useState<number | null>(null);
  const [conModal, setConModal] = useState<{ required: number; balance: number } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [typeProgress, setTypeProgress] = useState<{ code: string; label: string; requested: number; generated: number }[]>([]);
  const [currentJobId, setCurrentJobId] = useState<string | null>(null);
  const [resultQuestions, setResultQuestions] = useState<GrammarQuestion[]>([]);
  const [resultSummary, setResultSummary] = useState<{ generatedCount: number; failedCount: number; refundAmount: number; coverageNote: string | null } | null>(null);
  const [resultError, setResultError] = useState<string | null>(null);
  const [revealedAnswers, setRevealedAnswers] = useState<Set<string>>(new Set());
  const [pdfLoading, setPdfLoading] = useState<false | '문제' | '답안'>(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [saveErrorMsg, setSaveErrorMsg] = useState('');
  const [pdfTitle, setPdfTitle] = useState('');

  const [historyList, setHistoryList] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyDate, setHistoryDate] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [recoverableDrafts, setRecoverableDrafts] = useState<RecoverableGrammarDraft[]>([]);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const leafById = useMemo(() => {
    const map = new Map<number, CategoryNode>();
    if (bootstrap) for (const leaf of flattenLeaves(bootstrap.categories)) map.set(leaf.id, leaf);
    return map;
  }, [bootstrap]);

  // ─── 데이터 로딩 ───────────────────────────────────────────────────────

  const loadBootstrap = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const res = await fetch('/api/grammar/categories', { headers: { Authorization: `Bearer ${session.access_token}` } });
    if (res.status === 403) { setAccessDenied(true); setLoadingBootstrap(false); return; }
    const json = await res.json() as BootstrapData;
    setBootstrap(json);
    setLoadingBootstrap(false);
  }, []);

  const loadPricing = useCallback(async () => {
    const res = await fetch('/api/credits/pricing');
    const json = await res.json() as { pricing?: { feature_key: string; cost_per_use: number }[] };
    const map: Record<string, number> = {};
    for (const p of json.pricing ?? []) {
      if (p.feature_key.startsWith('grammar_type_')) map[p.feature_key.replace('grammar_type_', '')] = p.cost_per_use;
    }
    setPricing(map);
  }, []);

  const fetchConBalance = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const { data } = await supabase.from('academy_config').select('points').eq('user_id', session.user.id).single();
    setConBalance(data?.points ?? 0);
  }, []);

  const loadHistory = useCallback(async (date = historyDate, q = historyQuery) => {
    setHistoryLoading(true);
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setHistoryLoading(false); return; }
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (q) params.set('q', q);
    const res = await fetch(`/api/grammar/history?${params.toString()}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
    const json = await res.json() as { history?: HistoryItem[] };
    setHistoryList(json.history ?? []);
    setHistoryLoading(false);
  }, [historyDate, historyQuery]);

  // 생성은 됐지만 자동 저장까지 끝내지 못하고 남은 백업을 조회 — "지금 저장"으로 AI 재호출 없이 복구 가능.
  const fetchRecoverableDrafts = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const res = await fetch('/api/grammar/drafts', { headers: { Authorization: `Bearer ${session.access_token}` } });
      const json = await res.json() as { drafts?: RecoverableGrammarDraft[] };
      if (res.ok) setRecoverableDrafts(json.drafts ?? []);
    } catch { /* 복구 목록은 조회 실패해도 이력 조회 자체에는 영향 없음 */ }
  }, []);

  const dismissRecoverableDraft = useCallback(async (id: string) => {
    if (!confirm('이 미저장 문제를 삭제할까요? 삭제하면 복구할 수 없습니다.')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await fetch(`/api/grammar/drafts?id=${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` } });
      setRecoverableDrafts(prev => prev.filter(d => d.id !== id));
    } catch { /* ignore */ }
  }, []);

  const recoverDraft = useCallback(async (draftMeta: RecoverableGrammarDraft) => {
    if (!draftMeta.job_id) { alert('job 정보가 없어 복구할 수 없습니다.'); return; }
    setRecoveringId(draftMeta.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { alert('로그인이 필요합니다.'); return; }

      const detailRes = await fetch('/api/grammar/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: draftMeta.id }),
      });
      const detailJson = await detailRes.json() as { draft?: { questions: GrammarQuestion[] }; error?: string };
      if (!detailRes.ok || !detailJson.draft) { alert(detailJson.error || '백업을 불러오지 못했습니다.'); return; }
      const qs = detailJson.draft.questions;

      const [qBlob, aBlob] = await Promise.all([
        generateGrammarPdfBlob(qs, '', 'question'),
        generateGrammarPdfBlob(qs, '', 'answer'),
      ]);
      if (!qBlob) { alert('PDF 생성에 실패했습니다.'); return; }

      const urlRes = await fetch('/api/grammar/upload-urls', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
      const urlJson = await urlRes.json() as { question?: { path: string; token: string }; answer?: { path: string; token: string } | null; error?: string };
      if (!urlRes.ok || !urlJson.question) { alert(urlJson.error || '업로드 URL 발급에 실패했습니다.'); return; }

      const { error: upErr } = await supabase.storage.from('pdf-history').uploadToSignedUrl(urlJson.question.path, urlJson.question.token, qBlob, { contentType: 'application/pdf' });
      if (upErr) { alert(`PDF 업로드 실패: ${upErr.message}`); return; }
      if (urlJson.answer && aBlob) {
        await supabase.storage.from('pdf-history').uploadToSignedUrl(urlJson.answer.path, urlJson.answer.token, aBlob, { contentType: 'application/pdf' });
      }

      const saveRes = await fetch('/api/save-grammar-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          jobId: draftMeta.job_id, questionPdfPath: urlJson.question.path, answerPdfPath: urlJson.answer?.path ?? null,
          title: null, categoryIds: draftMeta.category_ids, grade: draftMeta.grade, difficulty: draftMeta.difficulty,
          questionTypes: draftMeta.question_types,
        }),
      });
      if (!saveRes.ok) { const j = await saveRes.json().catch(() => ({})) as { error?: string }; alert(j.error || '저장에 실패했습니다.'); return; }

      alert('✅ 저장 완료! 생성 이력에서 확인하실 수 있습니다.');
      setRecoverableDrafts(prev => prev.filter(d => d.id !== draftMeta.id));
      loadHistory();
    } catch (e) {
      alert(e instanceof Error ? e.message : '복구 중 오류가 발생했습니다.');
    } finally {
      setRecoveringId(null);
    }
  }, [loadHistory]);

  useEffect(() => { loadBootstrap(); loadPricing(); }, [loadBootstrap, loadPricing]);
  useEffect(() => {
    fetchConBalance();
    window.addEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
    return () => window.removeEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
  }, [fetchConBalance]);
  useEffect(() => { if (activeTab === 'history') { loadHistory(); fetchRecoverableDrafts(); } }, [activeTab, loadHistory, fetchRecoverableDrafts]);
  useEffect(() => () => { if (pollTimerRef.current) clearInterval(pollTimerRef.current); }, []);

  // ─── 선택 로직 ─────────────────────────────────────────────────────────

  const toggleLeaf = useCallback((id: number) => {
    setSelectedLeafIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const mediumState = useCallback((medium: CategoryNode): 'all' | 'partial' | 'none' => {
    const leafIds = medium.children.map(c => c.id);
    if (leafIds.length === 0) return 'none';
    const selectedCount = leafIds.filter(id => selectedLeafIds.has(id)).length;
    if (selectedCount === 0) return 'none';
    if (selectedCount === leafIds.length) return 'all';
    return 'partial';
  }, [selectedLeafIds]);

  const toggleMediumAll = useCallback((medium: CategoryNode) => {
    const state = mediumState(medium);
    setSelectedLeafIds(prev => {
      const next = new Set(prev);
      const leafIds = medium.children.map(c => c.id);
      if (state === 'all') leafIds.forEach(id => next.delete(id));
      else leafIds.forEach(id => next.add(id));
      return next;
    });
  }, [mediumState]);

  const majorSelectedCount = useCallback((major: CategoryNode): number => {
    let count = 0;
    for (const medium of major.children) for (const leaf of medium.children) if (selectedLeafIds.has(leaf.id)) count++;
    return count;
  }, [selectedLeafIds]);

  const majorTotalLeaves = useCallback((major: CategoryNode): number => {
    let count = 0;
    for (const medium of major.children) count += medium.children.length;
    return count;
  }, []);

  const toggleType = useCallback((code: string) => {
    setSelectedTypes(prev => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code); else next.add(code);
      return next;
    });
  }, []);

  // 선택된 개념들 중 이 유형을 지원하는 비율 — 04단계 배지("전체 지원"/"일부 지원"/"미지원") 계산용
  const typeSupportRatio = useCallback((typeCode: string): { supported: number; total: number } => {
    const ids = [...selectedLeafIds];
    const supported = ids.filter(id => leafById.get(id)?.supportedTypes.includes(typeCode)).length;
    return { supported, total: ids.length };
  }, [selectedLeafIds, leafById]);

  const isSupportedFn = useCallback((categoryId: number, type: string) => {
    return leafById.get(categoryId)?.supportedTypes.includes(type) ?? false;
  }, [leafById]);

  // ─── 배분 미리보기 / 비용 추정 ─────────────────────────────────────────

  const allocationPreview: { result: AllocationResult | null; error: string | null } = useMemo(() => {
    if (conceptOrder.length === 0 || selectedTypes.size === 0 || !questionCount || questionCount < 1) {
      return { result: null, error: null };
    }
    try {
      const result = allocateGrammarQuestions(conceptOrder, [...selectedTypes], Number(questionCount), isSupportedFn);
      return { result, error: null };
    } catch (e) {
      if (e instanceof NoSupportedCombinationError) return { result: null, error: '선택한 조합으로는 생성할 수 있는 문제가 없습니다. 다른 문제 유형을 선택해주세요.' };
      if (e instanceof InvalidQuestionCountError) return { result: null, error: '문항 수를 올바르게 입력해주세요.' };
      return { result: null, error: '배분 계산 중 오류가 발생했습니다.' };
    }
  }, [conceptOrder, selectedTypes, questionCount, isSupportedFn]);

  const estimatedCost = useMemo(() => {
    if (!allocationPreview.result) return 0;
    return allocationPreview.result.plan.reduce((sum, item) => sum + (pricing[item.questionType] ?? 0) * item.count, 0);
  }, [allocationPreview, pricing]);

  // STEP 5 "출제 설정 확인" — 대분류 → 중분류 → 소분류 순으로 펼쳐볼 수 있게 묶는다.
  const conceptSummary = useMemo(() => {
    if (!bootstrap) return [];
    return bootstrap.categories
      .map(major => {
        const mediums = major.children
          .map(medium => ({
            name: medium.name,
            leafNames: medium.children.filter(l => selectedLeafIds.has(l.id)).map(l => l.name),
          }))
          .filter(m => m.leafNames.length > 0);
        const count = mediums.reduce((sum, m) => sum + m.leafNames.length, 0);
        return { id: major.id, name: major.name, count, mediums };
      })
      .filter(m => m.count > 0);
  }, [bootstrap, selectedLeafIds]);

  // STEP 5 "출제 설정 확인" — 선택된 문제 유형을 객관식/주관식/서술형 그룹별로 묶는다.
  const typeSummaryByGroup = useMemo(() => {
    if (!bootstrap) return [];
    return (['choice', 'short', 'essay'] as const)
      .map(group => {
        const types = bootstrap.questionTypes.filter(t => t.category === group && selectedTypes.has(t.code));
        return { group, label: TYPE_GROUP_LABELS[group] ?? group, names: types.map(t => TYPE_INFO[t.code]?.label ?? t.name) };
      })
      .filter(g => g.names.length > 0);
  }, [bootstrap, selectedTypes]);

  // STEP 5 "예상 문항 배분" — 개념×유형 배분 계획을 유형별로 합산한다.
  const typeBreakdown = useMemo(() => {
    if (!allocationPreview.result) return [];
    const byType = new Map<string, number>();
    for (const item of allocationPreview.result.plan) {
      byType.set(item.questionType, (byType.get(item.questionType) ?? 0) + item.count);
    }
    return [...byType.entries()]
      .map(([code, count]) => ({ code, count, label: TYPE_INFO[code]?.label ?? code }))
      .sort((a, b) => b.count - a.count);
  }, [allocationPreview]);

  // STEP 5 "문법 개념별 출제 범위" — 실제 배분 계획(plan)의 concept_id 기준으로 계산한다.
  // (질문 수 입력값이 아니라, 유형 호환성 필터링까지 끝난 뒤 실제로 배분된 개념 집합을 센다.)
  const conceptCoverage = useMemo(() => {
    const selected = selectedLeafIds.size;
    if (!allocationPreview.result || selected === 0) return null;
    const includedIds = new Set(allocationPreview.result.plan.map(p => p.categoryId));
    const excludedIds = new Set([...selectedLeafIds].filter(id => !includedIds.has(id)));
    const unsupportedCount = [...excludedIds].filter(id => {
      const supported = leafById.get(id)?.supportedTypes ?? [];
      return !supported.some(t => selectedTypes.has(t));
    }).length;
    const included = includedIds.size;
    const excluded = excludedIds.size;
    const percent = selected > 0 ? Math.round((included / selected) * 1000) / 10 : 0;
    let message: string;
    if (excluded === 0) {
      message = '선택한 모든 문법 개념이 출제됩니다.';
    } else if (unsupportedCount > 0) {
      message = `일부 문법 개념을 출제할 수 없습니다. 선택한 문제 유형과 호환되는 유형이 없는 개념 ${unsupportedCount}개가 제외됩니다.`;
    } else {
      message = `문항 수가 선택한 문법 개념 수보다 적어 ${excluded}개 개념이 이번 출제에서 제외됩니다.`;
    }
    return { selected, included, excluded, percent, includedIds, excludedIds, message };
  }, [allocationPreview, selectedLeafIds, selectedTypes, leafById]);

  // 개념 id 집합을 대분류 → 중분류 묶음으로 그룹화 (출제 예정/미출제 개념 상세 표시에 재사용).
  const groupLeavesByMajor = useCallback((ids: Set<number>) => {
    if (!bootstrap) return [];
    return bootstrap.categories
      .map(major => {
        const mediums = major.children
          .map(medium => ({
            name: medium.name,
            leafNames: medium.children.filter(l => ids.has(l.id)).map(l => l.name),
          }))
          .filter(m => m.leafNames.length > 0);
        const count = mediums.reduce((sum, m) => sum + m.leafNames.length, 0);
        return { id: major.id, name: major.name, count, mediums };
      })
      .filter(m => m.count > 0);
  }, [bootstrap]);

  const includedConceptSummary = useMemo(
    () => conceptCoverage ? groupLeavesByMajor(conceptCoverage.includedIds) : [],
    [conceptCoverage, groupLeavesByMajor]
  );
  const excludedConceptSummary = useMemo(
    () => conceptCoverage ? groupLeavesByMajor(conceptCoverage.excludedIds) : [],
    [conceptCoverage, groupLeavesByMajor]
  );

  const canProceed = (s: number): boolean => {
    if (s === 1) return selectedLeafIds.size > 0;
    if (s === 2) return grade !== '';
    if (s === 3) return difficulty !== '';
    if (s === 4) return selectedTypes.size > 0;
    return true;
  };

  // ─── 생성 ─────────────────────────────────────────────────────────────

  // 다른 문제 생성 페이지(지문분석/워크북/실전변형문제)와 동일하게, 생성 직후 원장님이
  // 따로 "이력에 저장" 버튼을 누르지 않아도 자동으로 PDF를 만들어 이력에 저장한다.
  // 실패 시 최대 2회 재시도하고, 그래도 실패하면 수동 재시도 버튼을 보여준다(CON 재차감 없음).
  const autoSaveGrammarHistory = useCallback(async (
    questions: GrammarQuestion[], jobId: string, categoryIds: number[], gradeArg: string, difficultyArg: string,
    questionTypes: string[], attempt = 0
  ): Promise<void> => {
    const fail = async (msg: string) => {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1500));
        return autoSaveGrammarHistory(questions, jobId, categoryIds, gradeArg, difficultyArg, questionTypes, attempt + 1);
      }
      setSaveStatus('error');
      setSaveErrorMsg(msg);
    };
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return fail('로그인 세션 없음');

      const [qBlob, aBlob] = await Promise.all([
        generateGrammarPdfBlob(questions, '', 'question'),
        generateGrammarPdfBlob(questions, '', 'answer'),
      ]);
      if (!qBlob) return fail('PDF 생성 실패');

      const urlRes = await fetch('/api/grammar/upload-urls', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
      const urlJson = await urlRes.json() as { question?: { path: string; token: string }; answer?: { path: string; token: string } | null; error?: string };
      if (!urlRes.ok || !urlJson.question) return fail(urlJson.error || '업로드 URL 발급 실패');

      const { error: upErr } = await supabase.storage.from('pdf-history').uploadToSignedUrl(urlJson.question.path, urlJson.question.token, qBlob, { contentType: 'application/pdf' });
      if (upErr) return fail(`PDF 업로드 실패: ${upErr.message}`);
      if (urlJson.answer && aBlob) {
        await supabase.storage.from('pdf-history').uploadToSignedUrl(urlJson.answer.path, urlJson.answer.token, aBlob, { contentType: 'application/pdf' });
      }

      const saveRes = await fetch('/api/save-grammar-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          jobId, questionPdfPath: urlJson.question.path, answerPdfPath: urlJson.answer?.path ?? null,
          title: null, categoryIds, grade: gradeArg, difficulty: difficultyArg, questionTypes,
        }),
      });
      if (!saveRes.ok) {
        const j = await saveRes.json().catch(() => ({})) as { error?: string };
        return fail(j.error || '저장 실패');
      }
      setSaveStatus('done');
    } catch (e) {
      return fail(e instanceof Error ? e.message : '네트워크 오류');
    }
  }, []);

  const handleGenerate = useCallback(async () => {
    if (!allocationPreview.result || !questionCount) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    const requestId = generateId();
    setResultError(null);
    setResultQuestions([]);
    setResultSummary(null);
    setSaveStatus('idle');
    setGenerating(true);
    setProgressPercent(0);
    setCurrentJobId(requestId);
    setTypeProgress(typeBreakdown.map(t => ({ code: t.code, label: t.label, requested: t.count, generated: 0 })));

    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/grammar/jobs/${requestId}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
        if (!res.ok) return;
        const json = await res.json() as { requestedCount?: number; generatedCount?: number; progressByType?: Record<string, number> };
        if (json.requestedCount) setProgressPercent(Math.min(99, Math.round(((json.generatedCount ?? 0) / json.requestedCount) * 100)));
        if (json.progressByType) {
          const pbt = json.progressByType;
          setTypeProgress(prev => prev.map(tp => ({ ...tp, generated: Math.max(0, Math.min(tp.requested, pbt[tp.code] ?? tp.generated)) })));
        }
      } catch { /* 폴링 실패는 무시하고 다음 틱에 재시도 */ }
    }, 1500);

    try {
      const res = await fetch('/api/grammar/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          requestId, categoryIds: conceptOrder, grade, difficulty,
          questionTypes: [...selectedTypes], questionCount: Number(questionCount),
        }),
      });
      const json = await res.json() as {
        error?: string; required?: number; jobId?: string; questions?: GrammarQuestion[];
        generatedCount?: number; failedCount?: number; refundAmount?: number; coverageNote?: string | null;
      };
      if (!res.ok) {
        if (json.error === 'INSUFFICIENT_CON') setConModal({ required: json.required ?? 0, balance: conBalance ?? 0 });
        else setResultError(json.error || '생성 중 오류가 발생했습니다.');
        return;
      }
      setProgressPercent(100);
      const questions = json.questions ?? [];
      setResultQuestions(questions);
      setResultSummary({
        generatedCount: json.generatedCount ?? 0, failedCount: json.failedCount ?? 0,
        refundAmount: json.refundAmount ?? 0, coverageNote: json.coverageNote ?? null,
      });
      const jobId = json.jobId ?? requestId;
      setCurrentJobId(jobId);
      notifyConBalanceChanged();
      fetchConBalance();
      if (questions.length > 0) {
        setSaveStatus('saving');
        autoSaveGrammarHistory(questions, jobId, [...selectedLeafIds], grade, difficulty, [...selectedTypes]);
      }
    } catch (e) {
      setResultError(e instanceof Error ? e.message : '생성 중 오류가 발생했습니다.');
    } finally {
      setGenerating(false);
      if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
    }
  }, [allocationPreview, questionCount, conceptOrder, grade, difficulty, selectedTypes, conBalance, fetchConBalance, selectedLeafIds, autoSaveGrammarHistory, typeBreakdown]);

  const handleDownloadPdf = useCallback(async (kind: 'question' | 'answer') => {
    if (resultQuestions.length === 0) return;
    setPdfLoading(kind === 'question' ? '문제' : '답안');
    try {
      const blob = await generateGrammarPdfBlob(resultQuestions, pdfTitle, kind);
      if (!blob) { alert('PDF 생성에 실패했습니다.'); return; }
      triggerDownload(blob, `${pdfTitle || '문법문제'}_${kind === 'question' ? '문제' : '정답'}.pdf`);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'PDF 생성 중 오류가 발생했습니다.');
    } finally {
      setPdfLoading(false);
    }
  }, [resultQuestions, pdfTitle]);

  const resetWizard = () => {
    setStep(1); setSelectedLeafIds(new Set()); setGrade(''); setDifficulty('');
    setSelectedTypes(new Set()); setQuestionCount(20); setResultQuestions([]); setResultSummary(null);
    setResultError(null); setCurrentJobId(null); setPdfTitle(''); setSaveStatus('idle');
  };

  if (accessDenied) {
    return (
      <div className="max-w-md mx-auto p-8 text-center">
        <p className="text-3xl mb-3">🔒</p>
        <p className="text-lg font-black text-slate-700 mb-1">VIP 전용 기능입니다</p>
        <p className="text-sm text-slate-400">문법 문제 생성은 VIP 등급 학원만 이용할 수 있어요. 이용을 원하시면 문의하기로 연락해주세요.</p>
      </div>
    );
  }

  if (loadingBootstrap || !bootstrap) {
    return <div className="p-8 text-center text-slate-400 font-bold">불러오는 중...</div>;
  }

  // ─── 렌더링 ───────────────────────────────────────────────────────────

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6">
      <h1 className="text-xl font-black text-slate-800 mb-4">🔤 문법 문제 생성</h1>

      <div className="flex gap-2 mb-6 border-b border-slate-200">
        {(['generate', 'history'] as const).map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-black border-b-2 transition-colors ${activeTab === tab ? 'border-indigo-500 text-indigo-600' : 'border-transparent text-slate-400 hover:text-slate-600'}`}>
            {tab === 'generate' ? '문제 생성' : '생성 이력'}
          </button>
        ))}
      </div>

      {activeTab === 'history' ? (
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-bold text-amber-700">
            생성 이력은 생성일로부터 30일 후 자동 삭제됩니다.
          </div>

          {/* 복구 가능한 미저장 문제 */}
          {recoverableDrafts.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 space-y-3">
              <p className="text-sm font-black text-red-700">
                ⚠️ 생성은 됐지만 이력에 저장되지 못한 문제가 {recoverableDrafts.length}건 있습니다
              </p>
              <p className="text-xs font-bold text-red-500">
                생성 도중 저장이 실패했던 결과입니다. AI를 다시 호출하지 않으니 CON 재차감 없이 그대로 저장할 수 있습니다.
              </p>
              <div className="space-y-2">
                {recoverableDrafts.map(d => {
                  const conceptNames = d.category_ids.map(id => leafById.get(id)?.name).filter((n): n is string => !!n);
                  const gradeName = bootstrap?.gradeProfiles.find(g => g.code === d.grade)?.name ?? d.grade ?? '-';
                  const diffName = bootstrap?.difficultyProfiles.find(diff => diff.code === d.difficulty)?.name ?? d.difficulty ?? '-';
                  return (
                    <div key={d.id} className="flex items-center justify-between gap-3 bg-white border border-red-100 rounded-xl px-3 py-2">
                      <div className="text-xs font-bold text-slate-600">
                        <span className="font-black text-slate-800">{conceptNames[0] ?? '문법 문제'}</span>
                        {conceptNames.length > 1 && ` 외 ${conceptNames.length - 1}개`}
                        {' · '}{d.question_count}문항 · {gradeName} · {diffName}
                        <span className="text-slate-400"> · {new Date(d.created_at).toLocaleString('ko-KR')}</span>
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button
                          onClick={() => recoverDraft(d)}
                          disabled={recoveringId === d.id}
                          className="px-3 py-1.5 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all disabled:opacity-50"
                        >
                          {recoveringId === d.id ? '저장 중...' : '💾 지금 저장'}
                        </button>
                        <button
                          onClick={() => dismissRecoverableDraft(d.id)}
                          disabled={recoveringId === d.id}
                          className="px-3 py-1.5 text-xs font-black bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-lg transition-all disabled:opacity-50"
                        >
                          삭제
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-wrap gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-black text-slate-500">날짜</label>
              <input type="date" value={historyDate} onChange={e => setHistoryDate(e.target.value)}
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <div className="flex flex-col gap-1 flex-1 min-w-[180px]">
              <label className="text-xs font-black text-slate-500">문법 개념 검색</label>
              <input type="text" value={historyQuery} onChange={e => setHistoryQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && loadHistory(historyDate, historyQuery)}
                placeholder="예: 관계대명사, 분사구문..."
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <button onClick={() => loadHistory(historyDate, historyQuery)} disabled={historyLoading}
              className="px-4 py-2 bg-indigo-600 text-white text-sm font-black rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50">🔍 검색</button>
            {(historyDate || historyQuery) && (
              <button onClick={() => { setHistoryDate(''); setHistoryQuery(''); loadHistory('', ''); }}
                className="px-4 py-2 bg-gray-100 text-gray-600 text-sm font-black rounded-xl hover:bg-gray-200 transition-all">초기화</button>
            )}
          </div>

          {historyLoading ? (
            <div className="flex justify-center py-16"><div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" /></div>
          ) : historyList.length === 0 ? (
            <div className="bg-white rounded-[2rem] p-16 text-center shadow-lg border border-slate-100">
              <p className="text-5xl mb-4">📭</p>
              <p className="font-black text-slate-500 text-lg">생성된 이력이 없습니다</p>
              <p className="text-slate-400 font-bold text-sm mt-2">문제를 생성하면 자동으로 이곳에 기록돼요</p>
            </div>
          ) : (
            <div className="bg-white rounded-[2rem] shadow-lg border border-slate-100 overflow-hidden">
              <div className="grid grid-cols-[130px_1fr_90px_64px_64px_64px] gap-2 px-4 py-3 bg-slate-50 border-b border-slate-100 text-xs font-black text-slate-500">
                {['날짜', '문법 개념', '학습 수준', '난이도', '문제', '해설'].map((h, i) => (
                  <span key={i} className={i >= 4 ? 'text-center' : ''}>{h}</span>
                ))}
              </div>
              {historyList.map((item, i) => {
                const conceptNames = item.category_ids.map(id => leafById.get(id)?.name).filter((n): n is string => !!n);
                const gradeName = bootstrap?.gradeProfiles.find(g => g.code === item.grade)?.name ?? item.grade ?? '-';
                const diffName = bootstrap?.difficultyProfiles.find(d => d.code === item.difficulty)?.name ?? item.difficulty ?? '-';
                return (
                  <div key={item.id}
                    className={`grid grid-cols-[130px_1fr_90px_64px_64px_64px] gap-2 px-4 py-3 items-center border-b border-slate-100 last:border-0 hover:bg-indigo-50/40 transition-colors ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
                    <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                      {new Date(item.created_at).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <div className="flex items-center gap-1 flex-wrap min-w-0">
                      <span className="text-xs font-bold text-slate-700 truncate">{conceptNames[0] ?? '-'}</span>
                      {conceptNames.length > 1 && (
                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded border bg-gray-50 text-gray-500 border-gray-200 cursor-default flex-shrink-0">
                          외 {conceptNames.length - 1}개
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-bold text-slate-600">{gradeName}</span>
                    <span className="text-xs font-black px-2 py-1 rounded-full text-center bg-slate-100 text-slate-600">{diffName}</span>
                    <div className="flex justify-center">
                      {item.question_pdf_path ? (
                        <button
                          onClick={async () => {
                            const { data } = await supabase.storage.from('pdf-history').createSignedUrl(item.question_pdf_path, 60);
                            if (data?.signedUrl) window.open(data.signedUrl, '_blank');
                          }}
                          className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 문제</button>
                      ) : <span className="text-xs text-slate-300 text-center w-full">-</span>}
                    </div>
                    <div className="flex justify-center">
                      {item.answer_pdf_path ? (
                        <button
                          onClick={async () => {
                            const { data } = await supabase.storage.from('pdf-history').createSignedUrl(item.answer_pdf_path!, 60);
                            if (data?.signedUrl) window.open(data.signedUrl, '_blank');
                          }}
                          className="px-2 py-1 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 해설</button>
                      ) : <span className="text-xs text-slate-300 text-center w-full">-</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : resultQuestions.length > 0 || resultError ? (
        <div className="space-y-4">
          {resultError && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm font-bold text-red-600">{resultError}</div>
          )}
          {resultSummary && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 text-sm">
              <p className="font-black text-indigo-700">생성 완료: {resultSummary.generatedCount}문항 {resultSummary.failedCount > 0 && `(실패 ${resultSummary.failedCount}문항, ${resultSummary.refundAmount.toLocaleString()}C 환불됨)`}</p>
              {resultSummary.coverageNote && <p className="text-xs text-indigo-500 mt-1">{resultSummary.coverageNote}</p>}
            </div>
          )}

          {resultQuestions.length > 0 && (
            <>
              <div className={`rounded-xl px-4 py-3 text-sm font-bold flex items-center gap-2 flex-wrap
                ${saveStatus === 'done' ? 'bg-green-50 text-green-700' :
                  saveStatus === 'saving' ? 'bg-blue-50 text-blue-700' :
                  saveStatus === 'error' ? 'bg-red-50 text-red-600' : 'hidden'}`}>
                {saveStatus === 'done' && '✅ 이력에 자동 저장되었습니다.'}
                {saveStatus === 'saving' && '💾 저장 중... (문제가 많으면 시간이 걸릴 수 있어요. 창을 닫지 말아주세요)'}
                {saveStatus === 'error' && (
                  <>
                    <span>❌ 저장 실패: {saveErrorMsg} — 위 문제는 그대로 남아있습니다 (CON 재차감 없음).</span>
                    <button
                      onClick={() => {
                        if (!currentJobId) return;
                        setSaveStatus('saving');
                        autoSaveGrammarHistory(resultQuestions, currentJobId, [...selectedLeafIds], grade, difficulty, [...selectedTypes]);
                      }}
                      className="px-3 py-1 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all"
                    >
                      🔄 다시 저장
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap gap-2 items-center bg-white border border-slate-200 rounded-2xl p-4">
                <input value={pdfTitle} onChange={e => setPdfTitle(e.target.value)} placeholder="제목 (선택)"
                  className="flex-1 min-w-[160px] px-3 py-2 border border-slate-200 rounded-xl text-sm" />
                <button onClick={() => handleDownloadPdf('question')} disabled={!!pdfLoading}
                  className="px-4 py-2 bg-indigo-600 text-white text-sm font-black rounded-xl hover:bg-indigo-500 disabled:opacity-50">
                  {pdfLoading === '문제' ? '생성 중...' : '문제 PDF'}
                </button>
                <button onClick={() => handleDownloadPdf('answer')} disabled={!!pdfLoading}
                  className="px-4 py-2 bg-slate-100 text-slate-700 text-sm font-black rounded-xl hover:bg-slate-200 disabled:opacity-50">
                  {pdfLoading === '답안' ? '생성 중...' : '정답 PDF'}
                </button>
                <button onClick={resetWizard} className="px-4 py-2 bg-slate-100 text-slate-500 text-sm font-black rounded-xl hover:bg-slate-200">
                  새로 생성
                </button>
              </div>

              <div className="space-y-3">
                {resultQuestions.map((q, i) => {
                  const info = TYPE_INFO[q.question_type];
                  const revealed = revealedAnswers.has(q.question_id);
                  const isChoiceType = ['fill_blank_choice', 'wrong_usage_choice', 'correct_usage_choice', 'count_correct_choice', 'underline_usage_choice'].includes(q.question_type);
                  return (
                    <div key={q.question_id} className="bg-white border border-slate-200 rounded-2xl p-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black text-slate-400 bg-slate-100 px-2 py-0.5 rounded">{info?.label ?? q.question_type}</span>
                        <button onClick={() => setRevealedAnswers(prev => { const n = new Set(prev); if (n.has(q.question_id)) n.delete(q.question_id); else n.add(q.question_id); return n; })}
                          className="text-xs font-black text-indigo-500">{revealed ? '정답 숨기기' : '정답 보기'}</button>
                      </div>
                      <p className="text-sm font-bold text-slate-800 mb-2">{i + 1}. {q.instruction || info?.defaultInstruction}</p>
                      {q.sentence && <p className="text-sm bg-slate-50 rounded-lg p-2 mb-2">{q.sentence}</p>}
                      {q.original_sentence && (
                        q.target_phrases?.length
                          ? <p className="text-sm bg-slate-50 rounded-lg p-2 mb-2" dangerouslySetInnerHTML={{ __html: escUnderlineMulti(q.original_sentence, q.target_phrases) }} />
                          : <p className="text-sm bg-slate-50 rounded-lg p-2 mb-2">{q.original_sentence}</p>
                      )}
                      {q.korean_sentence && <p className="text-sm bg-slate-50 rounded-lg p-2 mb-2">{q.korean_sentence}</p>}
                      {(q.conditions?.length || q.given_words?.length) ? (
                        <div className="mb-2" dangerouslySetInnerHTML={{ __html: conditionGivenBox(q.conditions, q.given_words) }} />
                      ) : null}
                      {q.statements && (
                        <ul className="text-sm space-y-1 mb-2">
                          {q.statements.map((s, j) => <li key={j}>{String.fromCharCode(97 + j)}. {s}</li>)}
                        </ul>
                      )}
                      {q.sentences && (
                        <ul className="text-sm space-y-1 mb-2">
                          {q.sentences.map((s, j) => <li key={j}>{CIRCLE_NUMS[j] ?? j + 1} {s}</li>)}
                        </ul>
                      )}
                      {q.question_type === 'wrong_part_choice' && q.marked_parts && (
                        <ul className="text-sm space-y-1 mb-2">
                          {q.marked_parts.map((p, j) => (
                            <li key={j} className={revealed && q.answer_index === j + 1 ? 'font-black text-indigo-600' : ''}>
                              {CIRCLE_NUMS[j] ?? j + 1} {p}
                            </li>
                          ))}
                        </ul>
                      )}
                      {isChoiceType && q.choices && (
                        <ul className="text-sm space-y-1">
                          {q.choices.map((c, j) => (
                            <li key={j} className={revealed && q.answer_index === j + 1 ? 'font-black text-indigo-600' : ''}>
                              {CIRCLE_NUMS[j] ?? j + 1} {c}
                            </li>
                          ))}
                        </ul>
                      )}
                      {revealed && q.question_type === 'wrong_part_choice' && (
                        <p className="text-sm font-black text-indigo-600 mt-2">정답: {q.corrected_part}</p>
                      )}
                      {revealed && !isChoiceType && q.question_type !== 'wrong_part_choice' && (
                        <p className="text-sm font-black text-indigo-600 mt-2">
                          정답: {q.question_type === 'error_correction_short' ? `${q.error_part} → ${q.corrected_part}` : (q.model_answers ?? []).join(' / ')}
                        </p>
                      )}
                      {revealed && q.explanation && <p className="text-xs text-slate-400 mt-2">{q.explanation}</p>}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : (
        <div>
          {/* 단계 표시 */}
          <div className="flex items-center gap-1 mb-6">
            {STEP_LABELS.map((label, i) => (
              <div key={label} className="flex items-center flex-1">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black flex-shrink-0 ${step === i + 1 ? 'bg-indigo-600 text-white' : step > i + 1 ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'}`}>
                  {i + 1}
                </div>
                <span className={`ml-1.5 text-xs font-bold whitespace-nowrap ${step === i + 1 ? 'text-indigo-600' : 'text-slate-400'}`}>{label}</span>
                {i < STEP_LABELS.length - 1 && <div className="flex-1 h-0.5 bg-slate-100 mx-2" />}
              </div>
            ))}
          </div>

          {returnToStep !== null && step !== returnToStep && (
            <div className="mb-5 flex items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5">
              <span className="text-xs font-black text-indigo-600">✏️ 출제 설정 수정 모드</span>
              <span className="text-xs font-bold text-indigo-400">— 하단의 &apos;수정 완료&apos;를 누르면 문항 수 설정으로 돌아갑니다.</span>
            </div>
          )}

          {/* STEP 1: 문법 개념 */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-black text-slate-700">대분류</p>
                <p className="text-xs text-slate-400 mb-2">출제할 문법 단원을 선택하세요.</p>
                <div className="flex flex-wrap gap-2">
                  {bootstrap.categories.map(major => {
                    const count = majorSelectedCount(major);
                    return (
                      <button key={major.id} onClick={() => setExpandedMajorId(prev => prev === major.id ? null : major.id)}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-black border transition-colors ${expandedMajorId === major.id ? 'bg-indigo-600 text-white border-indigo-600' : count > 0 ? 'bg-indigo-50 text-indigo-600 border-indigo-200' : 'bg-white text-slate-600 border-slate-200'}`}>
                        {major.name}
                        {count > 0 && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${expandedMajorId === major.id ? 'bg-white/20 text-white' : 'bg-indigo-600 text-white'}`}>{count}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {expandedMajorId !== null && (() => {
                const activeMajor = bootstrap.categories.find(m => m.id === expandedMajorId);
                if (!activeMajor) return null;
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between mb-1">
                      <div>
                        <p className="text-sm font-black text-slate-700">{activeMajor.name}</p>
                        <p className="text-xs text-slate-400">출제할 세부 문법 개념을 선택하세요.</p>
                      </div>
                      <div className="flex gap-2 text-xs font-black">
                        <button onClick={() => setSelectedLeafIds(prev => {
                          const next = new Set(prev);
                          for (const medium of activeMajor.children) for (const leaf of medium.children) next.add(leaf.id);
                          return next;
                        })} className="text-indigo-500 hover:text-indigo-600">전체 선택</button>
                        <button onClick={() => setSelectedLeafIds(prev => {
                          const next = new Set(prev);
                          for (const medium of activeMajor.children) for (const leaf of medium.children) next.delete(leaf.id);
                          return next;
                        })} className="text-slate-400 hover:text-slate-500">해제</button>
                      </div>
                    </div>
                    {activeMajor.children.map(medium => {
                      const state = mediumState(medium);
                      const selectedCount = medium.children.filter(l => selectedLeafIds.has(l.id)).length;
                      const isExpanded = expandedMediumIds.has(medium.id);
                      const singleLeaf = medium.children.length === 1;
                      return (
                        <div key={medium.id} className={`rounded-xl border ${state !== 'none' ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-200'}`}>
                          <div className="flex items-center gap-2.5 p-3">
                            <input type="checkbox" checked={state === 'all'}
                              ref={el => { if (el) el.indeterminate = state === 'partial'; }}
                              onChange={() => toggleMediumAll(medium)}
                              className="w-4 h-4 accent-indigo-600" />
                            <span className="flex-1 text-sm font-bold text-slate-700">{medium.name}</span>
                            {selectedCount > 0 && <span className="text-xs text-indigo-500 font-bold">{selectedCount}/{medium.children.length} 선택</span>}
                            {!singleLeaf && (
                              <button onClick={() => setExpandedMediumIds(prev => { const n = new Set(prev); if (n.has(medium.id)) n.delete(medium.id); else n.add(medium.id); return n; })}
                                className="text-xs text-slate-400 font-bold px-2">{isExpanded ? '접기 ▲' : `상세 (${medium.children.length}) ▼`}</button>
                            )}
                          </div>
                          {!singleLeaf && isExpanded && (
                            <div className="px-3 pb-3 flex flex-wrap gap-2">
                              {medium.children.map(leaf => (
                                <label key={leaf.id} className={`px-3 py-1.5 rounded-lg text-sm font-bold cursor-pointer border ${selectedLeafIds.has(leaf.id) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                                  <input type="checkbox" checked={selectedLeafIds.has(leaf.id)} onChange={() => toggleLeaf(leaf.id)} className="hidden" />
                                  {selectedLeafIds.has(leaf.id) && '✓ '}{leaf.name}
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {selectedLeafIds.size > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-black text-slate-700">선택한 문법 개념 {selectedLeafIds.size}개</p>
                    <button onClick={() => setSelectedLeafIds(new Set())} className="text-xs font-bold text-slate-400">초기화</button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {bootstrap.categories.filter(major => majorSelectedCount(major) > 0).map(major => {
                      const count = majorSelectedCount(major);
                      const total = majorTotalLeaves(major);
                      return (
                        <span key={major.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-600 text-xs font-black rounded-full">
                          {major.name} {count === total ? '전체' : `(${count})`}
                          <button onClick={() => setSelectedLeafIds(prev => {
                            const next = new Set(prev);
                            for (const medium of major.children) for (const leaf of medium.children) next.delete(leaf.id);
                            return next;
                          })}>×</button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: 학습 수준 */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-black text-slate-700">학습 수준 선택</p>
                <p className="text-xs text-slate-400">문제를 풀 학생의 학습 수준을 선택하세요.</p>
              </div>
              {(['중학교', '고등학교'] as const).map(schoolLabel => {
                const prefix = schoolLabel === '중학교' ? 'g' : 'h';
                const gradesInGroup = bootstrap.gradeProfiles.filter(g => g.code.startsWith(prefix));
                if (gradesInGroup.length === 0) return null;
                return (
                  <div key={schoolLabel}>
                    <p className="text-xs font-black text-slate-500 mb-1.5">{schoolLabel}</p>
                    <div className="grid grid-cols-3 gap-2">
                      {gradesInGroup.map(g => (
                        <button key={g.code} onClick={() => setGrade(g.code)}
                          className={`py-4 rounded-2xl text-sm font-black border ${grade === g.code ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'}`}>
                          {g.name}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {(() => {
                const g = bootstrap.gradeProfiles.find(g => g.code === grade);
                if (!g) return null;
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex gap-2.5">
                    <span className="text-lg flex-shrink-0">🎓</span>
                    <div>
                      <p className="text-sm font-black text-slate-700 mb-0.5">{g.name} 학습 수준</p>
                      <p className="text-xs text-slate-500">
                        {g.cefrReference ? `CEFR ${g.cefrReference}` : ''}
                        {g.recommendedMinWords && g.recommendedMaxWords ? ` · 문장당 ${g.recommendedMinWords}~${g.recommendedMaxWords}단어 내외` : ''} 기준으로 문제를 생성합니다.
                      </p>
                    </div>
                  </div>
                );
              })()}
              <p className="text-[11px] text-slate-400">ⓘ 학습 수준은 어휘와 문장 구조의 기준이며, 문제의 난이도는 다음 단계에서 별도로 설정할 수 있습니다.</p>
            </div>
          )}

          {/* STEP 3: 난이도 */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-black text-slate-700">난이도 선택</p>
                <p className="text-xs text-slate-400">선택한 학습 수준에 맞춰 문법 문제의 난이도를 설정하세요.</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {bootstrap.difficultyProfiles.map(d => {
                  const info = DIFFICULTY_INFO[d.code];
                  const selected = difficulty === d.code;
                  return (
                    <button key={d.code} onClick={() => setDifficulty(d.code)}
                      className={`text-left p-3 rounded-2xl border transition-colors ${selected ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-end gap-0.5 h-3.5">
                          {[1, 2, 3].map(i => (
                            <span key={i} className={`w-1 rounded-sm ${i <= (info?.bars ?? 0) ? 'bg-indigo-500' : 'bg-slate-200'}`} style={{ height: `${i * 4 + 4}px` }} />
                          ))}
                        </span>
                        <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] font-black ${selected ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300'}`}>
                          {selected && '✓'}
                        </span>
                      </div>
                      <p className="text-lg font-black text-slate-800">{d.name}</p>
                      <p className="text-xs font-bold text-indigo-500 mb-2">{info?.subtitle}</p>
                      <ul className="space-y-1">
                        {(info?.bullets ?? []).map((b, i) => (
                          <li key={i} className="text-[11px] text-slate-500 flex gap-1">
                            <span className="text-indigo-400 flex-shrink-0">✓</span>{b}
                          </li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>
              {(() => {
                const example = DIFFICULTY_INFO[difficulty]?.example;
                if (!example) return null;
                const diffName = bootstrap.difficultyProfiles.find(d => d.code === difficulty)?.name ?? difficulty;
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-black text-slate-500">👁 난이도 &quot;{diffName}&quot; 출제 예시</p>
                      <p className="text-[11px] font-bold text-slate-400">{example.grammarPoint}</p>
                    </div>
                    <p className="text-sm font-bold text-slate-700 mb-2">{example.instruction}</p>
                    <p className="text-sm bg-white border border-slate-200 rounded-xl px-3 py-2 mb-2">{example.sentence}</p>
                    <p className="text-sm text-slate-600 mb-1">
                      {example.choices.map((c, i) => `${CIRCLE_NUMS[i] ?? i + 1} ${c}`).join('  ')}
                    </p>
                    <p className="text-sm font-black text-indigo-600">정답: {CIRCLE_NUMS[example.answerIndex - 1] ?? example.answerIndex} {example.choices[example.answerIndex - 1]}</p>
                  </div>
                );
              })()}
              <p className="text-[11px] text-slate-400">ⓘ 난이도는 학년과 별개로 설정되며, 선택한 학습 수준 내에서 문법적 판단의 복잡성을 조절합니다.</p>
            </div>
          )}

          {/* STEP 4: 문제 유형 */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <p className="text-sm font-black text-slate-700">문제 유형</p>
                <p className="text-xs text-slate-400">출제할 문제 유형을 선택하세요. 복수 선택이 가능합니다.</p>
                <p className="text-xs text-slate-400">◎ 표시된 CON은 문항 1개당 차감되는 금액입니다.</p>
              </div>
              {(['choice', 'short', 'essay'] as const).map(group => {
                const typesInGroup = bootstrap.questionTypes.filter(t => t.category === group);
                if (typesInGroup.length === 0) return null;
                return (
                  <div key={group}>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-sm font-black text-slate-600">{TYPE_GROUP_LABELS[group] ?? group} {typesInGroup.length}종</p>
                      <button onClick={() => setSelectedTypes(prev => {
                        const next = new Set(prev);
                        for (const t of typesInGroup) {
                          const { supported, total } = typeSupportRatio(t.code);
                          if (!(total > 0 && supported === 0)) next.add(t.code);
                        }
                        return next;
                      })} className="text-xs font-black text-indigo-500 hover:text-indigo-600">전체 선택</button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {typesInGroup.map(t => {
                        const { supported, total } = typeSupportRatio(t.code);
                        const none = total > 0 && supported === 0;
                        const partial = supported > 0 && supported < total;
                        const info = TYPE_INFO[t.code];
                        const selected = selectedTypes.has(t.code);
                        const exampleOpen = expandedExampleTypes.has(t.code);
                        const price = pricing[t.code];
                        return (
                          <div key={t.code} className={`rounded-2xl border transition-colors ${selected ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500' : none ? 'bg-slate-50 border-slate-100 text-slate-300' : 'bg-white border-slate-200 text-slate-700'}`}>
                            <button type="button" disabled={none} onClick={() => toggleType(t.code)}
                              className={`w-full p-3 text-left ${none ? 'cursor-not-allowed' : 'hover:bg-black/[0.02]'}`}>
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2 min-w-0">
                                  <span className={`mt-0.5 flex-shrink-0 w-4 h-4 rounded border flex items-center justify-center text-[10px] font-black ${selected ? 'bg-indigo-600 border-indigo-600 text-white' : none ? 'border-slate-200' : 'border-slate-300'}`}>
                                    {selected && '✓'}
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block text-sm font-black">{info?.label ?? t.name}</span>
                                    <span className="block text-xs text-slate-400 mt-0.5">{info?.description}</span>
                                    {none && <span className="block text-xs font-bold text-slate-300 mt-1">미지원</span>}
                                    {partial && <span className="block text-xs font-bold text-amber-500 mt-1">일부 지원 {supported}/{total}</span>}
                                  </span>
                                </div>
                                <span className={`flex-shrink-0 text-xs font-black mt-0.5 ${none ? 'text-slate-300' : 'text-indigo-500'}`}>
                                  {typeof price === 'number' ? `${price} C` : '미설정'}
                                </span>
                              </div>
                            </button>
                            {info?.example && (
                              <div className="px-3 pb-3 pl-9">
                                <button type="button" onClick={() => setExpandedExampleTypes(prev => {
                                  const next = new Set(prev);
                                  if (next.has(t.code)) next.delete(t.code); else next.add(t.code);
                                  return next;
                                })} className="text-[11px] font-bold text-indigo-400 hover:text-indigo-500">
                                  예시 보기 {exampleOpen ? '▲' : '▼'}
                                </button>
                                {exampleOpen && (
                                  <pre className="mt-1.5 whitespace-pre-wrap break-words text-[11px] font-medium text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-2">
                                    {info.example}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* STEP 5: 문항 수 */}
          {step === 5 && (
            <div className="space-y-5">
              <div>
                <p className="text-sm font-black text-slate-700">문항 수 설정</p>
                <p className="text-xs text-slate-400">생성할 전체 문항 수를 설정하세요.</p>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {QUICK_QUESTION_COUNTS.map(n => (
                  <button key={n} onClick={() => setQuestionCount(n)}
                    className={`py-3 rounded-2xl text-sm font-black border ${questionCount === n ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'}`}>
                    {n}문항
                  </button>
                ))}
              </div>

              <div>
                <p className="text-xs font-black text-slate-500 mb-1.5">직접 입력</p>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => setQuestionCount(c => Math.max(1, Number(c || 0) - 1))}
                    className="w-9 h-9 flex-shrink-0 rounded-full bg-slate-100 text-slate-500 font-black hover:bg-slate-200">−</button>
                  <input type="number" min={1} max={MAX_QUESTION_COUNT} value={questionCount}
                    onChange={e => setQuestionCount(e.target.value === '' ? '' : Math.min(MAX_QUESTION_COUNT, Math.max(1, Number(e.target.value))))}
                    className="w-24 px-3 py-2 border border-slate-200 rounded-xl text-center text-lg font-black" />
                  <button type="button" onClick={() => setQuestionCount(c => Math.min(MAX_QUESTION_COUNT, Number(c || 0) + 1))}
                    className="w-9 h-9 flex-shrink-0 rounded-full bg-slate-100 text-slate-500 font-black hover:bg-slate-200">+</button>
                  <span className="text-sm font-bold text-slate-400">문항</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">한 번에 최대 {MAX_QUESTION_COUNT}문항까지 생성할 수 있습니다.</p>
              </div>

              {/* 출제 설정 확인 */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <p className="text-sm font-black text-slate-700 mb-2">출제 설정 확인</p>
                <div className="divide-y divide-slate-200">
                  <div className="py-2.5">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-400">문법 개념</span>
                      <button onClick={() => enterEditMode(1)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-500 hover:text-indigo-600"><Pencil className="w-3 h-3" />수정</button>
                    </div>
                    <div className="space-y-1.5">
                      {conceptSummary.map(m => {
                        const open = expandedSummaryMajors.has(m.id);
                        return (
                          <div key={m.id} className="bg-white border border-slate-200 rounded-xl px-3 py-2">
                            <button onClick={() => setExpandedSummaryMajors(prev => {
                              const next = new Set(prev);
                              if (next.has(m.id)) next.delete(m.id); else next.add(m.id);
                              return next;
                            })} className="w-full flex items-center justify-between">
                              <span className="text-sm font-black text-slate-800">{m.name}</span>
                              <span className="flex items-center gap-2">
                                <span className="text-[11px] font-bold text-indigo-500">{m.count}개 선택</span>
                                <span className="text-[11px] font-bold text-slate-400">상세 보기 {open ? '▲' : '▼'}</span>
                              </span>
                            </button>
                            {open && (
                              <div className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
                                {m.mediums.map((medium, j) => (
                                  <div key={j}>
                                    <p className="text-xs font-black text-slate-700">{medium.name}</p>
                                    <p className="text-xs text-slate-500 mt-0.5">{medium.leafNames.join(', ')}</p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-400">학습 수준</span>
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-black text-slate-800">{GRADE_FULL_NAME[grade] ?? bootstrap.gradeProfiles.find(g => g.code === grade)?.name}</span>
                      <button onClick={() => enterEditMode(2)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-500 hover:text-indigo-600"><Pencil className="w-3 h-3" />수정</button>
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-400">난이도</span>
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-black text-slate-800">
                        {bootstrap.difficultyProfiles.find(d => d.code === difficulty)?.name}
                        {DIFFICULTY_INFO[difficulty]?.subtitle ? ` · ${DIFFICULTY_INFO[difficulty].subtitle}` : ''}
                      </span>
                      <button onClick={() => enterEditMode(3)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-500 hover:text-indigo-600"><Pencil className="w-3 h-3" />수정</button>
                    </span>
                  </div>
                  <div className="py-2.5">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-slate-400">문제 유형</span>
                      <button onClick={() => enterEditMode(4)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-500 hover:text-indigo-600"><Pencil className="w-3 h-3" />수정</button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-black text-slate-800">
                        {typeSummaryByGroup.map(g => `${g.label} ${g.names.length}종`).join(' · ')}
                      </span>
                      <button onClick={() => setShowTypeDetail(v => !v)} className="text-[11px] font-bold text-slate-400 hover:text-slate-500">
                        상세 보기 {showTypeDetail ? '▲' : '▼'}
                      </button>
                    </div>
                    {showTypeDetail && (
                      <div className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
                        {typeSummaryByGroup.map(g => (
                          <div key={g.group}>
                            <p className="text-xs font-black text-slate-700">{g.label}</p>
                            <p className="text-xs text-slate-500 mt-0.5">{g.names.join(', ')}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-400">총 문항 수</span>
                    <span className="text-sm font-black text-indigo-600">{questionCount || 0}문항</span>
                  </div>
                </div>
              </div>

              {allocationPreview.error && (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm font-bold text-red-600">{allocationPreview.error}</div>
              )}

              {/* 예상 문항 배분 */}
              {allocationPreview.result && typeBreakdown.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4">
                  <p className="text-sm font-black text-slate-700 mb-2.5">예상 문항 배분</p>

                  {conceptCoverage && (
                    <>
                      <div className="grid grid-cols-3 gap-2 mb-2.5">
                        <div className="bg-slate-50 rounded-xl py-2 text-center">
                          <p className="text-[11px] font-bold text-slate-400">선택 문법 개념</p>
                          <p className="text-base font-black text-slate-700">{conceptCoverage.selected}개</p>
                        </div>
                        <div className="bg-indigo-50 rounded-xl py-2 text-center">
                          <p className="text-[11px] font-bold text-indigo-400">출제 예정 개념</p>
                          <p className="text-base font-black text-indigo-600">{conceptCoverage.included}개</p>
                        </div>
                        <div className="bg-slate-50 rounded-xl py-2 text-center">
                          <p className="text-[11px] font-bold text-slate-400">미출제 개념</p>
                          <p className="text-base font-black text-slate-500">{conceptCoverage.excluded}개</p>
                        </div>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mb-1">
                        <div className="h-full bg-indigo-500" style={{ width: `${conceptCoverage.percent}%` }} />
                      </div>
                      <p className="text-[11px] text-slate-400 mb-2">선택한 문법 개념의 {conceptCoverage.percent}% 출제 예정</p>
                      <p className={`text-xs font-bold mb-2 ${conceptCoverage.excluded > 0 ? 'text-amber-600' : 'text-indigo-500'}`}>
                        {conceptCoverage.excluded > 0 ? '⚠️ ' : '✓ '}{conceptCoverage.message}
                      </p>
                      {conceptCoverage.excluded > 0 && (
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-xs font-bold text-slate-500">출제 개념을 다시 선정할 수 있습니다.</span>
                          <button onClick={handleReshuffle}
                            className="flex-shrink-0 flex items-center gap-1 px-3 py-1.5 border border-indigo-200 text-indigo-600 text-xs font-black rounded-full hover:bg-indigo-50">
                            ⇅ 출제 개념 다시 섞기
                          </button>
                        </div>
                      )}

                      {/* 출제 예정 개념 — 기본 접힘 */}
                      <div className="mb-2">
                        <button onClick={() => setShowIncludedConcepts(v => !v)}
                          className="w-full flex items-center justify-between py-2 px-3 bg-indigo-50 rounded-xl">
                          <span className="text-xs font-black text-indigo-600">✓ 출제 예정 개념 ({conceptCoverage.included}개)</span>
                          <span className="text-xs text-indigo-400">{showIncludedConcepts ? '▲' : '▼'}</span>
                        </button>
                        {showIncludedConcepts && (
                          <div className="mt-1.5 space-y-2.5 px-1">
                            {includedConceptSummary.map(m => (
                              <div key={m.id}>
                                <p className="text-xs font-black text-slate-700 mb-1">{m.name} <span className="font-bold text-slate-400">({m.count})</span></p>
                                <div className="flex flex-wrap gap-1.5">
                                  {m.mediums.flatMap(med => med.leafNames).map((name, j) => (
                                    <span key={j} className="px-2 py-1 bg-slate-100 text-slate-600 text-[11px] font-bold rounded-lg">{name}</span>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 미출제 개념 — 있을 때만, 기본 접힘 */}
                      {conceptCoverage.excluded > 0 && (
                        <div className="mb-3">
                          <button onClick={() => setShowExcludedConcepts(v => !v)}
                            className="w-full flex items-center justify-between py-2 px-3 bg-slate-50 rounded-xl">
                            <span className="text-xs font-black text-slate-500">⊝ 미출제 개념 ({conceptCoverage.excluded}개)</span>
                            <span className="text-xs text-slate-400">{showExcludedConcepts ? '▲' : '▼'}</span>
                          </button>
                          {showExcludedConcepts && (
                            <div className="mt-1.5 space-y-2.5 px-1">
                              {excludedConceptSummary.map(m => (
                                <div key={m.id}>
                                  <p className="text-xs font-black text-slate-600 mb-1">{m.name} <span className="font-bold text-slate-400">({m.count})</span></p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {m.mediums.flatMap(med => med.leafNames).map((name, j) => (
                                      <span key={j} className="px-2 py-1 bg-slate-100 text-slate-500 text-[11px] font-bold rounded-lg">{name}</span>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100 mb-3">
                    {typeBreakdown.map((t, i) => (
                      <div key={t.code} className={ALLOCATION_BAR_COLORS[i % ALLOCATION_BAR_COLORS.length]}
                        style={{ width: `${(t.count / Math.max(1, Number(questionCount) || 1)) * 100}%` }} />
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    {typeBreakdown.map((t, i) => (
                      <div key={t.code} className="flex items-center justify-between text-sm">
                        <span className="flex items-center gap-1.5 text-slate-600">
                          <span className={`w-2 h-2 rounded-full flex-shrink-0 ${ALLOCATION_BAR_COLORS[i % ALLOCATION_BAR_COLORS.length]}`} />
                          {t.label}
                        </span>
                        <span className="font-black text-slate-700">{t.count}문항</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* CON 차감 */}
              {allocationPreview.result && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-black text-indigo-700">예상 CON 차감</span>
                    <span className="text-xl font-black text-indigo-700">{estimatedCost.toLocaleString()} C</span>
                  </div>
                  {conBalance !== null && (
                    <>
                      <div className="flex items-center justify-between text-xs text-indigo-500">
                        <span>현재 잔액</span><span>{conBalance.toLocaleString()} C</span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-indigo-500">
                        <span>생성 후 예상 잔액</span><span>{Math.max(0, conBalance - estimatedCost).toLocaleString()} C</span>
                      </div>
                    </>
                  )}
                </div>
              )}

              {generating && (
                <GenerationProgressCard
                  icon="🔤" title="문법 문제를 생성하고 있습니다." subtitle="문항을 생성하고 검증하고 있습니다."
                  percent={progressPercent}
                  items={typeProgress.map(tp => ({
                    label: tp.label,
                    status: tp.generated >= tp.requested ? 'done' : 'active',
                    rightText: `${tp.generated}/${tp.requested}`,
                  }))}
                />
              )}
            </div>
          )}

          <div className="flex justify-between items-center gap-3 mt-6">
            <button onClick={returnToStep !== null && step !== returnToStep ? cancelEdit : () => setStep(s => Math.max(1, s - 1))}
              disabled={!(returnToStep !== null && step !== returnToStep) && step === 1}
              className="flex-shrink-0 px-5 py-2.5 bg-slate-100 text-slate-500 text-sm font-black rounded-xl disabled:opacity-30">
              {returnToStep !== null && step !== returnToStep ? '수정 취소' : '이전'}
            </button>
            {step < 5 ? (
              <div className="flex items-center gap-3">
                {step === 1 && <span className="text-xs font-bold text-slate-400">{selectedLeafIds.size}개 개념 선택</span>}
                {step === 4 && <span className="text-xs font-bold text-slate-400">총 {selectedTypes.size}개 유형 선택</span>}
                {returnToStep !== null && step !== returnToStep ? (
                  <button onClick={completeEdit} disabled={!canProceed(step)}
                    className="px-5 py-2.5 bg-indigo-600 text-white text-sm font-black rounded-xl disabled:opacity-30">✓ 수정 완료</button>
                ) : (
                  <button onClick={() => setStep(s => Math.min(5, s + 1))} disabled={!canProceed(step)}
                    className="px-5 py-2.5 bg-indigo-600 text-white text-sm font-black rounded-xl disabled:opacity-30">다음</button>
                )}
              </div>
            ) : (
              <button onClick={handleGenerate} disabled={generating || !allocationPreview.result}
                className="flex-1 py-3 bg-indigo-600 text-white text-sm font-black rounded-xl hover:bg-indigo-500 disabled:opacity-50">
                {generating ? '생성 중...' : `✨ ${questionCount || 0}문항 생성하기`}
              </button>
            )}
          </div>
        </div>
      )}

      <ConInsufficientModal isOpen={!!conModal} onClose={() => setConModal(null)} required={conModal?.required ?? 0} balance={conModal?.balance ?? 0} />
    </div>
  );
}

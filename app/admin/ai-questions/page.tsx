'use client';

import { useState, useCallback, useRef, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { generateId } from '@/lib/uuid';
import { supabase } from '@/lib/supabase';
import { useProgressSimulator } from '@/lib/useProgressSimulator';
import { trackEvent } from '@/lib/trackEvent';
import { notifyConBalanceChanged, CON_BALANCE_CHANGED_EVENT } from '@/lib/conBalance';
import ConInsufficientModal from '@/components/ConInsufficientModal';
import GenerationProgressCard, { type ProgressCardItem } from '@/components/GenerationProgressCard';
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext, verticalListSortingStrategy, useSortable, arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

interface ExamChoice {
  number: number;
  text: string;
}

interface ExamQuestion {
  type: string;
  question_text: string;
  modified_passage?: string;
  choices: ExamChoice[];
  choice_translations?: string[];
  answer: number;
  explanation: string;
  summary_translation?: string;
  grammar_points?: string[];
  _passageText?: string;
  _passageNumber?: number;
  // 모의고사 탭에서 서로 다른 시험을 섞어 선택한 경우, 그룹 헤더에 지문 순번 대신
  // 각 문항이 실제로 어느 시험 몇 번인지 표시하기 위한 라벨 (예: "24년 9월 18번").
  _examLabel?: string;
}

interface ExamHistoryItem {
  id: string;
  created_at: string;
  title?: string;
  passage_excerpt: string;
  // 이력 목록 조회에서는 용량이 큰 원문 전체를 가져오지 않는다 — "[전체 보기]" 클릭 시 lazy fetch.
  passage_full?: string;
  question_types: string[];
  question_pdf_path: string;
  answer_pdf_path?: string;
  difficulty?: string;
}

interface MockExamHistoryItem {
  id: string;
  created_at: string;
  year: number;
  grade: string;
  institution: string;
  question_numbers: number[];
  question_types: string[];
  difficulty: string;
  question_pdf_path: string;
  answer_pdf_path?: string;
}

type UnifiedExamHistoryItem =
  | (ExamHistoryItem & { _source: 'input' })
  | (MockExamHistoryItem & { _source: 'mock' });

interface QuestionTypeOption {
  key: string;
  label: string;
  description: string;
  color: string;
}

interface TypeConfig {
  id: string;
  type: string;
  difficulty: 'a2' | 'b1' | 'b2' | 'c1' | 'c2';
  count: number;    // 1~3
  enabled: boolean;
  isCustom: boolean;
}

const DIFF_OPTIONS = [
  { key: 'a2' as const, label: '최하', sub: 'A2', icon: '🌰', active: 'border-lime-400 bg-lime-50 text-lime-700' },
  { key: 'b1' as const, label: '하',   sub: 'B1', icon: '🌱', active: 'border-sky-400 bg-sky-50 text-sky-700' },
  { key: 'b2' as const, label: '중',   sub: 'B2', icon: '🌳', active: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
  { key: 'c1' as const, label: '상',   sub: 'C1', icon: '🔥', active: 'border-orange-500 bg-orange-50 text-orange-700' },
  { key: 'c2' as const, label: '최상', sub: 'C2', icon: '⚡', active: 'border-rose-500 bg-rose-50 text-rose-700' },
];

const QUESTION_TYPE_OPTIONS: QuestionTypeOption[] = [
  { key: 'topic_title',        label: '주제/제목 유형',    description: '글의 주제나 제목 파악',                   color: 'bg-blue-100 text-blue-700 border-blue-200' },
  { key: 'fill_blank',         label: '빈칸 추론 유형',    description: '핵심 빈칸에 들어갈 표현',                 color: 'bg-rose-100 text-rose-700 border-rose-200' },
  { key: 'summary',            label: '요약문 완성 유형',  description: '요약문의 (A)(B) 빈칸 완성',               color: 'bg-teal-100 text-teal-700 border-teal-200' },
  { key: 'phrase_meaning',     label: '어구 의미 추론 유형', description: '밑줄 어구의 문맥 속 의미 추론',          color: 'bg-orange-100 text-orange-700 border-orange-200' },
  { key: 'content_match',      label: '내용 일치 유형',    description: '글의 내용과 일치하는 것 찾기',            color: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  { key: 'content_mismatch',   label: '내용 불일치 유형',  description: '글의 내용과 일치하지 않는 것 찾기',       color: 'bg-red-100 text-red-700 border-red-200' },
  { key: 'grammar',            label: '어법 유형',         description: '어법상 틀린 것 찾기 ①~⑤',               color: 'bg-green-100 text-green-700 border-green-200' },
  { key: 'vocab_paraphrase',   label: '어휘 - 낱말 쓰임 유형', description: '문맥상 적절하지 않은 낱말 찾기',      color: 'bg-purple-100 text-purple-700 border-purple-200' },
  { key: 'vocab_blank',        label: '어휘 (a)(b) 빈칸 유형', description: '두 빈칸에 알맞은 어휘 쌍',             color: 'bg-amber-100 text-amber-700 border-amber-200' },
  { key: 'flow',               label: '흐름 유형',         description: '전체 흐름과 관계 없는 문장 찾기',         color: 'bg-cyan-100 text-cyan-700 border-cyan-200' },
  { key: 'sentence_order',     label: '순서 배열 유형',    description: '글의 순서로 가장 적절한 것은?',           color: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
  { key: 'sentence_insertion', label: '문장 삽입 유형',    description: '주어진 문장이 들어가기에 가장 적절한 곳', color: 'bg-violet-100 text-violet-700 border-violet-200' },
];

const TYPE_COLOR_MAP: Record<string, string> = {};
QUESTION_TYPE_OPTIONS.forEach(o => { TYPE_COLOR_MAP[o.key] = o.color; });

const TYPE_LABEL_MAP: Record<string, string> = {};
QUESTION_TYPE_OPTIONS.forEach(o => { TYPE_LABEL_MAP[o.key] = o.label; });

const CIRCLE_NUMS = ['①', '②', '③', '④', '⑤'];

// ── SortableTypeCard ─────────────────────────────────────────
function SortableTypeCard({
  cfg,
  onUpdate,
  onRemove,
  cost,
}: {
  cfg: TypeConfig;
  onUpdate: (id: string, patch: Partial<TypeConfig>) => void;
  onRemove: (id: string) => void;
  cost?: number;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: cfg.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-3 bg-white rounded-2xl border-2 px-4 py-4 shadow-sm transition-all
        ${cfg.enabled ? 'border-indigo-100' : 'border-gray-100 opacity-60'}`}
    >
      {/* 드래그 핸들 */}
      <button
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing text-gray-300 hover:text-gray-500 flex-shrink-0 text-lg touch-none select-none"
        tabIndex={-1}
      >
        ⠿
      </button>

      {/* 체크박스 */}
      <input
        type="checkbox"
        checked={cfg.enabled}
        onChange={e => onUpdate(cfg.id, { enabled: e.target.checked })}
        className="w-5 h-5 accent-indigo-600 flex-shrink-0 cursor-pointer"
      />

      {/* 유형명 */}
      <div className="w-36 flex-shrink-0">
        {cfg.isCustom ? (
          <select
            value={cfg.type}
            onChange={e => onUpdate(cfg.id, { type: e.target.value })}
            className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold text-gray-700 outline-none focus:border-indigo-400 bg-white"
          >
            <option value="">유형 선택</option>
            {QUESTION_TYPE_OPTIONS.map(o => (
              <option key={o.key} value={o.key}>{o.label}</option>
            ))}
          </select>
        ) : (
          <div className="flex flex-col gap-0.5">
            <span className={`inline-block text-xs font-black px-2.5 py-1 rounded-lg border ${TYPE_COLOR_MAP[cfg.type] ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
              {TYPE_LABEL_MAP[cfg.type] ?? cfg.type}
            </span>
            {cost !== undefined && cost > 0 && (
              <span className="text-[10px] font-black text-amber-500 pl-1">{cost}C/회</span>
            )}
          </div>
        )}
      </div>

      {/* 난이도 버튼 (이전 버전 스타일) */}
      <div className="flex gap-1.5 flex-1">
        {DIFF_OPTIONS.map(d => (
          <button
            key={d.key}
            onClick={() => onUpdate(cfg.id, { difficulty: d.key })}
            className={`flex-1 py-2 rounded-xl font-black text-xs transition-all border-2
              ${cfg.difficulty === d.key
                ? d.active
                : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}
          >
            <div className="text-base leading-none mb-0.5">{d.icon}</div>
            <div className="text-[9px] font-bold opacity-60 leading-none mb-0.5">{d.sub}</div>
            <div className="leading-none">{d.label}</div>
          </button>
        ))}
      </div>

      {/* 수량 스피너 */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <button
          onClick={() => onUpdate(cfg.id, { count: Math.max(1, cfg.count - 1) })}
          className="w-7 h-7 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 font-black text-sm flex items-center justify-center transition-all"
        >−</button>
        <span className="w-5 text-center text-base font-black text-indigo-700">{cfg.count}</span>
        <button
          onClick={() => onUpdate(cfg.id, { count: Math.min(3, cfg.count + 1) })}
          className="w-7 h-7 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 font-black text-sm flex items-center justify-center transition-all"
        >+</button>
      </div>

      {/* 삭제 (추가 행만) */}
      {cfg.isCustom && (
        <button
          onClick={() => onRemove(cfg.id)}
          className="text-red-300 hover:text-red-500 text-base font-black flex-shrink-0 leading-none"
        >✕</button>
      )}
    </div>
  );
}

// 어법/낱말쓰임 지문 속 ①②③④⑤ — 검정 볼드 + 뒤따르는 단어 밑줄
// singleWordOnly=true 이면 선지에서 첫 번째 단어만 추출 (vocab_paraphrase용)
function renderPassageWithCircles(text: string, choices?: ExamChoice[], singleWordOnly?: boolean) {
  const CIRCLES = ['①','②','③','④','⑤'];
  const parts = text.split(/(①|②|③|④|⑤)/g);
  const ulStyle: React.CSSProperties = {textDecoration: 'underline', textDecorationThickness: '2px', textUnderlineOffset: '3px', fontWeight: 700, color: '#111827'};

  return parts.map((part, i) => {
    if (CIRCLES.includes(part)) {
      return <span key={i} style={{fontWeight: 900, color: '#111827'}}>{part}</span>;
    }
    if (i > 0 && CIRCLES.includes(parts[i - 1])) {
      // 우선순위 1: 선지 텍스트로 밑줄 범위 결정
      const circleIdx = CIRCLES.indexOf(parts[i - 1]);
      const rawChoice = choices?.[circleIdx]?.text ?? '';
      const fullChoiceWord = rawChoice.replace(/^[①②③④⑤]\s*/, '').trim();
      // singleWordOnly=true 이면 첫 단어만 사용 (AI가 여러 단어를 반환해도 첫 단어만)
      const choiceWord = singleWordOnly ? (fullChoiceWord.split(/\s+/)[0] ?? fullChoiceWord) : fullChoiceWord;
      if (choiceWord) {
        const escaped = choiceWord
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/\s+/g, '\\s+'); // 공백 종류 무관하게 매칭
        const cm = part.match(new RegExp(`^(\\s*)(${escaped})([\\s\\S]*)$`, 'i'));
        if (cm) return <span key={i}>{cm[1]}<span style={ulStyle}>{cm[2]}</span>{cm[3]}</span>;
      }
      // 우선순위 2: [대괄호] 형식
      const bracketM = part.match(/^(\s*)(\[[^\]]+\])([\s\S]*)$/);
      if (bracketM) return <span key={i}>{bracketM[1]}<span style={ulStyle}>{bracketM[2].slice(1, -1)}</span>{bracketM[3]}</span>;
      // 우선순위 3: 첫 단어 fallback
      const m = part.match(/^(\s*)(\S+)([\s\S]*)$/);
      if (m) return <span key={i}>{m[1]}<span style={ulStyle}>{m[2]}</span>{m[3]}</span>;
    }
    return <span key={i}>{part}</span>;
  });
}

// 어법 선지 ① 단어 형식 렌더링 (circle 볼드 + 단어 일반)
function renderGrammarChoice(text: string, isCorrect: boolean, choiceNumber?: number) {
  const m = text.match(/^([①②③④⑤])\s*(.+)$/);
  const color = isCorrect ? '#4338ca' : '#111827';
  const circle = m ? m[1] : (choiceNumber != null ? CIRCLE_NUMS[choiceNumber - 1] : '');
  const word = m ? m[2] : text;
  return (
    <span>
      <span style={{fontWeight: 900, fontSize: '15px', color}}>{circle}</span>
      {' '}
      <span style={{fontWeight: 600, fontSize: '13px', color}}>{word}</span>
    </span>
  );
}

// 어휘 Paraphrase형 [단어] → 밑줄 렌더링 (inline style로 확실히 표시)
function renderWithUnderline(text: string) {
  const parts = text.split(/(\[[^\]]+\])/g);
  return parts.map((part, i) =>
    part.startsWith('[') && part.endsWith(']')
      ? <span key={i} style={{textDecoration: 'underline', textDecorationThickness: '2.5px', textUnderlineOffset: '4px', fontWeight: 900, color: '#111827'}}>{part.slice(1, -1)}</span>
      : <span key={i}>{part}</span>
  );
}

// flow형 지문 — ①~⑤ 인라인 마킹, 줄바꿈 제거하여 단락 흐름으로 표시
function renderFlowPassage(text: string) {
  const CIRCLES = ['①','②','③','④','⑤'];
  // 줄바꿈을 공백으로 통일, ①~⑤ 앞 공백 정리
  const normalized = text.replace(/\n+/g, ' ').replace(/\s*(①|②|③|④|⑤)/g, ' $1').trim();
  const parts = normalized.split(/(①|②|③|④|⑤)/g);
  return parts.map((part, i) => {
    if (CIRCLES.includes(part)) {
      return <span key={i} style={{fontWeight: 900, color: '#7c3aed'}}>{part}</span>;
    }
    return <span key={i}>{part}</span>;
  });
}

// 문장 삽입형 지문 — ①~⑤ 기호를 인라인 강조로 렌더링
function renderSentenceInsertionPassage(text: string) {
  const CIRCLES = ['①','②','③','④','⑤'];
  const normalized = text.replace(/\n+/g, ' ').replace(/\s*(①|②|③|④|⑤)/g, ' $1').trim();
  const parts = normalized.split(/(①|②|③|④|⑤)/g);
  return parts.map((part, i) => {
    if (CIRCLES.includes(part)) {
      return <span key={i} style={{fontWeight: 900, color: '#6d28d9'}}>{part}</span>;
    }
    return <span key={i}>{part}</span>;
  });
}

// 어휘 (a)(b) 빈칸형 지문 — (a)/(b) 배지 + 밑줄 공간 표시
function renderVocabBlankPassage(text: string) {
  const normalized = text.replace(/\(([ab])\)\s*_+/gi, '($1)');
  const parts = normalized.split(/(\(a\)|\(b\))/gi);
  return parts.map((part, i) => {
    const lower = part.toLowerCase();
    if (lower === '(a)' || lower === '(b)') {
      return (
        <span key={i} style={{display: 'inline-flex', alignItems: 'center', gap: '4px', margin: '0 3px', verticalAlign: 'middle'}}>
          <span style={{fontWeight: 900, color: '#4338ca', background: '#eef2ff', padding: '1px 7px', borderRadius: '5px', fontSize: '13px', lineHeight: '1.6'}}>{lower}</span>
          <span style={{display: 'inline-block', width: '76px', borderBottom: '2px solid #374151', marginBottom: '1px', verticalAlign: 'bottom'}}>&nbsp;</span>
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

// 모의고사 문항 선택 키: 년도/학년/시험명을 문항 번호와 함께 묶어야 서로 다른 시험의
// 같은 번호(예: 23년 9월 18번, 24년 9월 18번)를 서로 다른 항목으로 구분해서 선택할 수 있다.
function mockKey(year: string, grade: string, institution: string, num: string): string {
  return `${year}__${grade}__${institution}__${num}`;
}
function parseMockKey(key: string): { year: string; grade: string; institution: string; num: string } {
  const [year, grade, institution, num] = key.split('__');
  return { year, grade, institution, num };
}
function mockExamLabel(year: string, institution: string): string {
  const short = institution.split('/')[0]?.trim() || institution;
  return `${year}년 ${short}`;
}
function compareMockKeys(a: string, b: string): number {
  const pa = parseMockKey(a), pb = parseMockKey(b);
  if (pa.year !== pb.year) return parseInt(pa.year) - parseInt(pb.year);
  if (pa.institution !== pb.institution) return pa.institution.localeCompare(pb.institution);
  return parseInt(pa.num) - parseInt(pb.num);
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function generateQuestionPdfBlob(questions: ExamQuestion[], title: string, originalPassage?: string): Promise<Blob | null> {
  const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
  const { jsPDF } = await import('jspdf');
  // 문항들을 Promise.all로 동시에 캡처하면, html-to-image가 원격 폰트(전역 CSS의 구글 폰트
  // @import)를 캡처마다 따로 fetch하려다 경합하며 "Error loading remote css: Failed to
  // fetch"가 나는 경우가 있다 — 캡처 시작 전에 한 번만 fetch해서 모든 캡처가 공유하게 한다.
  let fontEmbedCSS: string | undefined;
  try { fontEmbedCSS = await getFontEmbedCSS(document.body); } catch { /* 실패해도 캡처는 시스템 폰트로 계속 진행 */ }

  const W = 210, M = 8, GAP = 4;
  const colW = (W - 2 * M - GAP) / 2; // ~95mm per column
  const A4_H = 297;
  const BOTTOM = A4_H - M - 8; // bottom content limit
  const RENDER_W = 360; // px width — matches PDF column (~95mm at 96dpi)

  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

  const esc = (s: string | null | undefined) =>
    (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');

  // 지문 전용: \n을 공백으로 치환하여 자연스러운 텍스트 흐름 유지
  const escP = (s: string | null | undefined) =>
    (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();

  const escGrammar = (s: string | null | undefined, choices?: ExamChoice[], singleWord?: boolean) => {
    const CG = ['①','②','③','④','⑤'];
    const raw = s ?? '';
    const parts = raw.split(/(①|②|③|④|⑤)/g);
    const ul = (w: string) => `<span style="text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700;color:#111827;">${w}</span>`;
    const cc = (c: string) => `<span style="font-weight:900;color:#111827;">${c}</span>`;
    const ss = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n+/g, ' ');
    return parts.map((part, i) => {
      if (CG.includes(part)) return cc(part);
      const safe = ss(part);
      if (i > 0 && CG.includes(parts[i - 1])) {
        const ci = CG.indexOf(parts[i - 1]);
        const fullCw = ss((choices?.[ci]?.text ?? '').replace(/^[①②③④⑤]\s*/, '').trim());
        // singleWord=true 이면 첫 단어만 사용
        const cw = singleWord ? (fullCw.split(/\s+/)[0] ?? fullCw) : fullCw;
        if (cw) {
          const cwEsc = cw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
          const cm = safe.match(new RegExp(`^(\\s*)(${cwEsc})(\\s|[^\\w]|$)([\\s\\S]*)$`, 'i'));
          if (cm) return `${cm[1]}${ul(cm[2])}${cm[3]}${cm[4]}`;
        }
        const bm = safe.match(/^(\s*)(\[[^\]]+\])([\s\S]*)$/);
        if (bm) return `${bm[1]}${ul(bm[2].slice(1, -1))}${bm[3]}`;
        const m = safe.match(/^(\s*)(\S+)([\s\S]*)$/);
        if (m) return `${m[1]}${ul(m[2])}${m[3]}`;
      }
      return safe;
    }).join('');
  };

  const escFlow = (s: string | null | undefined) => {
    const CG = ['①','②','③','④','⑤'];
    const raw = s ?? '';
    const parts = raw.split(/(①|②|③|④|⑤)/g);
    const ss = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n+/g, ' ');
    return parts.map(part =>
      CG.includes(part)
        ? `<span style="font-weight:900;color:#7c3aed;">${part}</span>`
        : ss(part)
    ).join('');
  };

  const escWithUnderline = (s: string | null | undefined) => {
    const raw = s ?? '';
    const parts = raw.split(/(\[[^\]]+\])/g);
    const ss = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n+/g, ' ');
    return parts.map(part =>
      part.startsWith('[') && part.endsWith(']')
        ? `<span style="text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700;color:#111827;">${ss(part.slice(1, -1))}</span>`
        : ss(part)
    ).join('');
  };

  const escVocabBlank = (s: string | null | undefined) => {
    const raw = (s ?? '').replace(/\(([ab])\)\s*_+/gi, '($1)');
    const parts = raw.split(/(\(a\)|\(b\))/gi);
    const ss = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n+/g, ' ');
    return parts.map(part => {
      const lower = part.toLowerCase();
      if (lower === '(a)' || lower === '(b)') {
        return `<span style="display:inline-block;border-bottom:2.5px solid #374151;min-width:82px;text-align:center;font-weight:900;color:#4338ca;font-size:12px;margin:0 3px;vertical-align:bottom;padding-bottom:1px;">${lower}</span>`;
      }
      return ss(part);
    }).join('');
  };

  const passageBox = (content: string) =>
    `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;padding:6px 8px;margin-bottom:7px;font-size:13px;line-height:1.65;color:#1e293b;text-align:justify;word-break:break-word;">${content}</div>`;
  const instrP = (content: string) =>
    `<p style="font-size:13px;font-weight:700;color:#1e293b;margin:0 0 5px;line-height:1.5;white-space:pre-wrap;">${content}</p>`;

  const buildHtml = (q: ExamQuestion, num: number) => {
    const typeLabel = TYPE_LABEL_MAP[q.type] || q.type;
    // data-pdf-row: 지문이 길어 한 문항 전체가 한 칸/페이지에 안 들어갈 때, 이 표시가 있는
    // 블록(선택지 하나하나) 경계에서만 안전하게 나눠 배치한다 — 선택지 중간에서 페이지가
    // 끊겨 ④⑤번이 통째로 잘려 보이는 문제가 있었다. 헤더+지문 부분은 표시하지 않는데,
    // 지문 자체는 일반 텍스트처럼 페이지 경계에서 자연스럽게 이어져도 무방하지만(교재에서
    // 흔한 방식) 선택지는 항목 하나가 반드시 통째로 보여야 하기 때문이다.
    let html = `<div><div style="font-size:9px;font-weight:700;color:#64748b;background:#f1f5f9;padding:1px 6px;border-radius:3px;display:inline-block;margin-bottom:4px;">${esc(typeLabel)}</div>\n`;

    if (q.type === 'vocab_paraphrase') {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      if (q.modified_passage) html += passageBox(escGrammar(q.modified_passage, q.choices, true));
    } else if (q.type === 'summary') {
      const pts = q.question_text.split('\n\n');
      const instr = pts[0]?.trim() || '';
      const sumText = pts.slice(1).join('\n\n').replace(/^\[요약문\]\s*/i, '').trim();
      html += instrP(`${num}. ${esc(instr)}`);
      const passageForSummary = q._passageText || originalPassage;
      if (passageForSummary) html += passageBox(escP(passageForSummary));
      if (sumText) {
        html += `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:10px;margin-bottom:10px;">`;
        html += `<div style="font-size:10px;font-weight:700;color:#94a3b8;margin-bottom:4px;">[요약문]</div>`;
        html += `<div style="font-size:12px;line-height:1.8;color:#334155;">${escP(sumText)}</div></div>`;
      }
    } else if (q.type === 'topic_title' && (q._passageText || originalPassage)) {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escP(q._passageText || originalPassage || ''));
    } else if ((q.type === 'content_match' || q.type === 'content_mismatch') && (q._passageText || originalPassage)) {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escP(q._passageText || originalPassage || ''));
    } else if (q.modified_passage && q.type === 'grammar') {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escGrammar(q.modified_passage.replace(/\[([^\]]+)\]/g, '$1'), q.choices));
    } else if (q.modified_passage && q.type === 'flow') {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escFlow(q.modified_passage));
    } else if (q.modified_passage && q.type === 'phrase_meaning') {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escWithUnderline(q.modified_passage));
    } else if (q.modified_passage && q.type === 'vocab_blank') {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escVocabBlank(q.modified_passage));
    } else if (q.type === 'sentence_order') {
      const soInstruction = q.question_text.split('[주어진 글]')[0].trim();
      html += instrP(`${num}. ${esc(soInstruction)}`);
      const passage = q.modified_passage || q.question_text;
      const givenM = passage.match(/\[주어진 글\]\s*([\s\S]*?)(?=\(A\))/);
      const aM = passage.match(/\(A\)\s*([\s\S]*?)(?=\(B\))/);
      const bM = passage.match(/\(B\)\s*([\s\S]*?)(?=\(C\))/);
      const cM = passage.match(/\(C\)\s*([\s\S]*?)$/);
      if (givenM) html += `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;padding:5px 8px;margin-bottom:5px;width:100%;box-sizing:border-box;"><div style="font-size:9px;font-weight:900;color:#94a3b8;margin-bottom:2px;">[주어진 글]</div><div style="font-size:12px;line-height:1.6;color:#1e293b;text-align:justify;word-break:break-word;">${escP(givenM[1].trim())}</div></div>`;
      for (const [lbl, m] of [['A', aM], ['B', bM], ['C', cM]] as [string, RegExpMatchArray | null][]) {
        if (m) html += `<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:4px;padding:5px 8px;margin-bottom:5px;width:100%;box-sizing:border-box;"><div style="font-size:9px;font-weight:900;color:#6366f1;margin-bottom:2px;">(${lbl})</div><div style="font-size:12px;line-height:1.6;color:#1e293b;text-align:justify;word-break:break-word;">${escP(m[1].trim())}</div></div>`;
      }
    } else if (q.type === 'sentence_insertion') {
      const siParts = q.question_text.split('[주어진 문장]');
      const siInstruction = siParts[0].trim();
      const siSentence = (siParts[1] ?? '').trim();
      html += instrP(`${num}. ${esc(siInstruction)}`);
      html += `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;padding:5px 8px;margin-bottom:5px;width:100%;box-sizing:border-box;"><div style="font-size:9px;font-weight:900;color:#94a3b8;margin-bottom:2px;">[주어진 문장]</div><div style="font-size:12px;line-height:1.6;color:#1e293b;word-break:break-word;">${esc(siSentence)}</div></div>`;
      if (q.modified_passage) {
        const siPassage = q.modified_passage.replace(/\n+/g, ' ').replace(/\s*(①|②|③|④|⑤)/g, ' $1').trim();
        const siHtml = siPassage.replace(/(①|②|③|④|⑤)/g, '<span style="font-weight:900;color:#6d28d9;">$1</span>');
        html += `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;padding:5px 8px;margin-bottom:5px;font-size:12px;line-height:1.7;color:#1e293b;text-align:justify;word-break:break-word;">${siHtml}</div>`;
      }
    } else if (q.modified_passage) {
      html += instrP(`${num}. ${esc(q.question_text)}`);
      html += passageBox(escP(q.modified_passage));
    } else {
      html += instrP(`${num}. ${esc(q.question_text)}`);
    }
    html += `</div>`; // data-pdf-row 헤더+지문 블록 닫기

    if (q.type !== 'flow' && q.type !== 'grammar' && q.type !== 'sentence_insertion') {
      html += `<div style="display:flex;flex-direction:column;gap:3px;">`;
      for (let j = 0; j < (q.choices ?? []).length; j++) {
        const c = (q.choices ?? [])[j];
        if (q.type === 'vocab_paraphrase') {
          const gm = c.text.match(/^([①②③④⑤])\s*(.+)$/);
          const ch = gm ? gm[1] : (CIRCLE_NUMS[c.number - 1] ?? '');
          const wd = gm ? gm[2] : c.text;
          html += `<div data-pdf-row="true" style="display:flex;gap:4px;align-items:center;"><span style="font-size:12px;font-weight:900;color:#111827;">${esc(ch)}</span><span style="font-size:13px;font-weight:600;color:#1f2937;">${esc(wd)}</span></div>`;
        } else if (q.type === 'sentence_order' || q.type === 'sentence_insertion') {
          html += `<div data-pdf-row="true" style="font-size:13px;color:#1e293b;line-height:1.55;">${esc(c.text)}</div>`;
        } else {
          html += `<div data-pdf-row="true" style="display:flex;gap:4px;align-items:flex-start;"><span style="font-weight:900;color:#475569;flex-shrink:0;min-width:14px;font-size:13px;">${CIRCLE_NUMS[j] ?? (j+1)}</span><span style="font-size:13px;color:#1e293b;line-height:1.55;">${esc(c.text)}</span></div>`;
        }
      }
      html += `</div>`;
    }
    return html;
  };

  // Layout state
  let leftY = M, rightY = M;
  let currentCol: 'left' | 'right' = 'left';
  let pageNum = 1;
  let lineTopY = M;

  const finalizePage = () => {
    pdf.setDrawColor(200, 200, 200);
    pdf.setLineWidth(0.3);
    pdf.line(M + colW + GAP / 2, lineTopY, M + colW + GAP / 2, BOTTOM + 5);
    pdf.setFontSize(9);
    pdf.setTextColor(150, 150, 150);
    pdf.text(`— ${pageNum} —`, W / 2, A4_H - 7, { align: 'center' });
  };

  const placeImage = (url: string, h_mm: number) => {
    if (currentCol === 'left') {
      if (leftY + h_mm <= BOTTOM) {
        pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm);
        leftY += h_mm + 2;
        return;
      }
      currentCol = 'right';
    }
    if (currentCol === 'right') {
      if (rightY + h_mm <= BOTTOM) {
        pdf.addImage(url, 'JPEG', M + colW + GAP, rightY, colW, h_mm);
        rightY += h_mm + 2;
        return;
      }
      finalizePage();
      pdf.addPage();
      pageNum++;
      leftY = M; rightY = M; currentCol = 'left';
      lineTopY = M;
      pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm);
      leftY += h_mm + 2;
    }
  };

  const renderEl = async (html: string, w: number, padding: number) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;top:0;left:0;width:${w}px;background:white;padding:${padding}px;box-sizing:border-box;font-family:'Malgun Gothic',Arial,Helvetica,sans-serif;z-index:-9999;`;
    el.innerHTML = html;
    document.body.appendChild(el);
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(r));
    const ratio = el.scrollHeight / el.offsetWidth;
    // 문항이 한 칸(컬럼)보다 길 때 안전하게 나눠 배치하기 위해, 캡처 전에
    // data-pdf-row 블록들의 위치(CSS px, 컨테이너 기준)를 미리 측정해둔다.
    const containerTop = el.getBoundingClientRect().top;
    const rowBoundariesCss = Array.from(el.querySelectorAll('[data-pdf-row="true"]')).map(r => {
      const rect = (r as HTMLElement).getBoundingClientRect();
      return { top: rect.top - containerTop, bottom: rect.bottom - containerTop };
    });
    const url = await toJpeg(el, { pixelRatio: 2, quality: 0.92, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) });
    document.body.removeChild(el);
    return { url, ratio, rowBoundariesCss };
  };

  // 한 문항(지문+선택지)이 한 칸의 최대 높이보다 길면, 선택지가 중간에서 잘려 보이지
  // 않도록 안전한 블록 경계(data-pdf-row)에서 여러 조각으로 나눈다. 각 조각은 이후
  // placeImage()가 기존 로직대로 왼쪽 칸 → 오른쪽 칸 → 새 페이지 순으로 자연스럽게 배치한다.
  const MAX_COL_H_MM = BOTTOM - M;
  const sliceIntoColumnSizedPieces = async (
    item: { url: string; ratio: number; rowBoundariesCss: { top: number; bottom: number }[] }
  ): Promise<Array<{ url: string; h_mm: number }>> => {
    const img = document.createElement('img') as HTMLImageElement;
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('img load')); img.src = item.url; });
    const naturalW = img.naturalWidth, naturalH = img.naturalHeight;
    const scale = naturalW / RENDER_W; // CSS px -> raster px 배율 (renderEl의 pixelRatio와 동일)
    const mmPerPx = colW / naturalW;
    const maxSlicePx = Math.max(1, Math.floor(MAX_COL_H_MM / mmPerPx));

    const canvas = document.createElement('canvas');
    canvas.width = naturalW; canvas.height = naturalH;
    const ctx = canvas.getContext('2d')!; ctx.drawImage(img, 0, 0);

    const pieces: Array<{ url: string; h_mm: number }> = [];
    let sliceY = 0;
    while (sliceY < naturalH) {
      let sliceH = Math.min(maxSlicePx, naturalH - sliceY);
      if (item.rowBoundariesCss.length > 0 && sliceY + sliceH < naturalH) {
        const tentativeCssY = (sliceY + sliceH) / scale;
        const straddling = item.rowBoundariesCss.find(r => r.top < tentativeCssY - 0.5 && r.bottom > tentativeCssY + 0.5);
        if (straddling) {
          const adjusted = Math.round(straddling.top * scale) - sliceY;
          if (adjusted > 0) sliceH = adjusted; // 블록 하나가 한 칸보다 큰 극단적 경우엔 원래 경계 유지
        }
      }
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = naturalW; sliceCanvas.height = sliceH;
      const sctx = sliceCanvas.getContext('2d')!;
      sctx.drawImage(canvas, 0, sliceY, naturalW, sliceH, 0, 0, naturalW, sliceH);
      pieces.push({ url: sliceCanvas.toDataURL('image/jpeg', 0.92), h_mm: sliceH * mmPerPx });
      sliceY += sliceH;
    }
    return pieces;
  };

  // Title spanning both columns
  if (title) {
    const { url: titleUrl, ratio: titleRatio } = await renderEl(
      `<div style="text-align:center;border-bottom:2px solid #334155;padding-bottom:6px;margin-bottom:2px;">
        <div style="font-size:14px;font-weight:900;color:#1e293b;letter-spacing:-0.3px;">${esc(title)}</div>
      </div>`,
      760, 8
    );
    const fullW = W - 2 * M;
    const titleMmH = fullW * titleRatio;
    pdf.addImage(titleUrl, 'JPEG', M, M, fullW, titleMmH);
    leftY = M + titleMmH + 3;
    rightY = leftY;
    lineTopY = leftY;
  }

  // Questions in 2-column layout
  // 렌더링(toJpeg 캡처)은 문항별로 독립적이므로 병렬로 실행하고,
  // pdf 배치(placeImage)만 순서를 보존하기 위해 순차 실행한다.
  const rendered = await Promise.all(
    questions.map((q, i) => renderEl(buildHtml(q, i + 1), RENDER_W, 6))
  );
  for (const item of rendered) {
    const h_mm_full = colW * item.ratio;
    if (h_mm_full <= MAX_COL_H_MM) {
      placeImage(item.url, h_mm_full);
    } else {
      const pieces = await sliceIntoColumnSizedPieces(item);
      for (const piece of pieces) placeImage(piece.url, piece.h_mm);
    }
  }

  finalizePage();
  return pdf.output('blob');
}

async function buildAnswerPdfBlob(questions: ExamQuestion[], title: string): Promise<Blob> {
  const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
  const { jsPDF } = await import('jspdf');
  // 문항들을 Promise.all로 동시에 캡처하면, html-to-image가 원격 폰트(전역 CSS의 구글 폰트
  // @import)를 캡처마다 따로 fetch하려다 경합하며 "Error loading remote css: Failed to
  // fetch"가 나는 경우가 있다 — 캡처 시작 전에 한 번만 fetch해서 모든 캡처가 공유하게 한다.
  let fontEmbedCSS: string | undefined;
  try { fontEmbedCSS = await getFontEmbedCSS(document.body); } catch { /* 실패해도 캡처는 시스템 폰트로 계속 진행 */ }

  const W = 210, M = 8, GAP = 4;
  const colW = (W - 2 * M - GAP) / 2;
  const A4_H = 297;
  const BOTTOM = A4_H - M - 8;
  const RENDER_W = 400;

  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

  const esc = (s: string | null | undefined) =>
    (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');

  let leftY = M, rightY = M;
  let currentCol: 'left' | 'right' = 'left';
  let pageNum = 1;
  let lineTopY = M;

  const finalizePage = () => {
    pdf.setDrawColor(200, 200, 200);
    pdf.setLineWidth(0.3);
    pdf.line(M + colW + GAP / 2, lineTopY, M + colW + GAP / 2, BOTTOM + 5);
    pdf.setFontSize(9);
    pdf.setTextColor(150, 150, 150);
    pdf.text(`— ${pageNum} —`, W / 2, A4_H - 7, { align: 'center' });
  };

  const placeImage = (url: string, h_mm: number) => {
    if (currentCol === 'left') {
      if (leftY + h_mm <= BOTTOM) {
        pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm);
        leftY += h_mm + 2;
        return;
      }
      currentCol = 'right';
    }
    if (currentCol === 'right') {
      if (rightY + h_mm <= BOTTOM) {
        pdf.addImage(url, 'JPEG', M + colW + GAP, rightY, colW, h_mm);
        rightY += h_mm + 2;
        return;
      }
      finalizePage();
      pdf.addPage();
      pageNum++;
      leftY = M; rightY = M; currentCol = 'left';
      lineTopY = M;
      pdf.addImage(url, 'JPEG', M, leftY, colW, h_mm);
      leftY += h_mm + 2;
    }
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

  // Title spanning both columns
  if (title) {
    const { url: titleUrl, ratio: titleRatio } = await renderEl(
      `<div style="text-align:center;border-bottom:2px solid #334155;padding-bottom:6px;margin-bottom:2px;">
        <div style="font-size:14px;font-weight:900;color:#1e293b;letter-spacing:-0.3px;">${esc(title)} — 정답 및 해설</div>
      </div>`,
      760, 8
    );
    const fullW = W - 2 * M;
    const titleMmH = fullW * titleRatio;
    pdf.addImage(titleUrl, 'JPEG', M, M, fullW, titleMmH);
    leftY = M + titleMmH + 3;
    rightY = leftY;
    lineTopY = leftY;
  }

  // Answer blocks per question
  // html 문자열 조립은 순수 동기 작업이라 먼저 모두 만들고,
  // 비용이 큰 렌더링(toJpeg 캡처)만 병렬로 실행한 뒤 순서대로 배치한다.
  const answerHtmls = questions.map((q, i) => {
    const typeLabel = TYPE_LABEL_MAP[q.type] || q.type;

    let html = '';

    html += `<div style="border-left:3px solid #4338ca;padding:6px 8px;border-radius:0 4px 4px 0;background:#fafafa;">`;
    html += `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;">`;
    html += `<div style="display:flex;align-items:center;gap:6px;">`;
    html += `<span style="font-size:11px;font-weight:900;color:#1e293b;">${i + 1}번</span>`;
    html += `<span style="font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;background:#e0e7ff;color:#4338ca;">${esc(typeLabel)}</span>`;
    html += `</div>`;
    html += `<span style="font-size:11px;font-weight:900;color:#7c3aed;">정답 ${q.answer}번</span>`;
    html += `</div>`;

    if (q.type === 'summary') {
      const pts = q.question_text.split('\n\n');
      const sumText = pts.slice(1).join('\n\n').replace(/^\[요약문\]\s*/i, '').trim();
      if (sumText) {
        // (A)(B) 빈칸을 정답 선지의 내용으로 채워서 해설지에서 바로 정답을 확인할 수 있게 한다.
        const answerChoiceText = q.choices?.[q.answer - 1]?.text;
        const m = answerChoiceText?.match(/\(A\)\s*([^\n]+?)\s*-{2,3}\s*\(B\)\s*(.+)/i);
        let filled = esc(sumText);
        if (m) {
          const [, aVal, bVal] = m;
          filled = filled
            .replace(/\(A\)\s*_{3,}/i, `(A) <b style="color:#7c3aed;">${esc(aVal.trim())}</b>`)
            .replace(/\(B\)\s*_{3,}/i, `(B) <b style="color:#7c3aed;">${esc(bVal.trim())}</b>`);
        }
        html += `<div style="font-size:9px;color:#475569;margin-bottom:6px;padding:5px 7px;background:#f0f4ff;border-radius:3px;line-height:1.6;border:1px solid #c7d2fe;">${filled}</div>`;
        if (q.summary_translation) {
          // AI가 (A)(B)에 해당하는 한글 번역 부분을 **마크다운bold**로 감싸 주면
          // 영어 요약문 쪽 (A)(B) 강조와 맞춰 밑줄+볼드로 표시한다.
          const translationHtml = esc(q.summary_translation)
            .replace(/\*\*(.+?)\*\*/g, '<u><b style="color:#7c3aed;">$1</b></u>');
          html += `<div style="font-size:9px;color:#475569;margin-bottom:6px;padding:5px 7px;background:#f8fafc;border-radius:3px;line-height:1.6;border:1px solid #e2e8f0;">`;
          html += `<p style="font-weight:900;color:#94a3b8;margin:0 0 2px;">[요약문 해석]</p>`;
          html += `<p style="margin:0;">${translationHtml}</p>`;
          html += `</div>`;
        }
      }
    }

    if (q.grammar_points && q.grammar_points.length === (q.choices?.length ?? 0)) {
      html += `<div style="font-size:9px;color:#475569;margin-bottom:6px;padding:5px 7px;background:#f8fafc;border-radius:3px;line-height:1.7;border:1px solid #e2e8f0;">`;
      html += `<p style="font-weight:900;color:#94a3b8;margin:0 0 2px;">[어법 포인트]</p>`;
      html += q.grammar_points.map((t, ci) => `<p style="margin:0;">${CIRCLE_NUMS[ci] ?? (ci + 1)} ${esc(t)}</p>`).join('');
      html += `</div>`;
    } else if (q.choice_translations && q.choice_translations.length === (q.choices?.length ?? 0)) {
      html += `<div style="font-size:9px;color:#475569;margin-bottom:6px;padding:5px 7px;background:#f8fafc;border-radius:3px;line-height:1.7;border:1px solid #e2e8f0;">`;
      html += `<p style="font-weight:900;color:#94a3b8;margin:0 0 2px;">[선지 해석]</p>`;
      html += q.choice_translations.map((t, ci) => `<p style="margin:0;">${CIRCLE_NUMS[ci] ?? (ci + 1)} ${esc(t)}</p>`).join('');
      html += `</div>`;
    }

    html += `<p style="font-size:9.5px;color:#374151;line-height:1.65;margin:0;">${esc(q.explanation)}</p>`;
    html += `</div>`;
    return html;
  });

  const answerRendered = await Promise.all(
    answerHtmls.map(html => renderEl(html, RENDER_W, 6))
  );
  for (const { url, ratio } of answerRendered) {
    placeImage(url, colW * ratio);
  }

  finalizePage();
  return pdf.output('blob');
}

function AiQuestionsContent() {
  const searchParams = useSearchParams();
  const [activeMainTab, setActiveMainTab] = useState<'input' | 'mock' | 'history'>(() =>
    searchParams.get('tab') === 'mock' ? 'mock' : 'input'
  );
  const [inputSubTab, setInputSubTab] = useState<'generate' | 'bulk'>('generate');
  const [inputMode, setInputMode] = useState<'text' | 'image'>('text');

  // 페이지 진입 1회만 기록 (탭 전환 시 중복 기록 방지)
  useEffect(() => { trackEvent('ai_page_viewed', { page: 'ai-questions' }); }, []);

  // 지문 입력(직접 입력 타이핑 / 모의고사 지문 선택 / 샘플 체험)을 세션당 1회만 기록
  const passageEnteredLoggedRef = useRef(false);
  const logPassageEnteredOnce = useCallback((source: 'manual' | 'sample' | 'exam_selection') => {
    if (passageEnteredLoggedRef.current) return;
    passageEnteredLoggedRef.current = true;
    trackEvent('passage_entered', { page: 'ai-questions', source });
  }, []);

  const [manualText, setManualText] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrDone, setOcrDone] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pdfTitle, setPdfTitle] = useState('');
  // 원문 그대로 생성할지, 어휘/표현을 바꾼 변형 지문으로 생성할지 — 변형 지문은 추가 CON 차감.
  const [transformPassage, setTransformPassage] = useState(false);
  const [mockTransformPassage, setMockTransformPassage] = useState(false);

  // 다중 지문 (지문 1은 기존 manualText/ocrText, 추가 지문은 extraPassages)
  interface ExtraPassage { text: string; mode: 'text' | 'image'; ocrText: string; ocrDone: boolean; ocrLoading: boolean; imageFile: File | null; imagePreview: string | null; }
  const [extraPassages, setExtraPassages] = useState<ExtraPassage[]>([]);
  const [pdfLayout, setPdfLayout] = useState<'passage' | 'type' | 'random'>('passage');
  const [pdfSortedQuestions, setPdfSortedQuestions] = useState<ExamQuestion[]>([]);

  const [typeConfigs, setTypeConfigs] = useState<TypeConfig[]>(() =>
    QUESTION_TYPE_OPTIONS.map(o => ({
      id: generateId(),
      type: o.key,
      difficulty: 'b2' as const,
      count: 1,
      // 기본값은 전부 선택 해제 — 원하는 유형만 직접 켜도록 한다.
      enabled: false,
      isCustom: false,
    }))
  );
  const [bulkDifficulty, setBulkDifficulty] = useState<'a2' | 'b1' | 'b2' | 'c1' | 'c2' | ''>('');
  const [bulkCount, setBulkCount] = useState<number | ''>(1);

  // ── 대량 생성 상태 ──
  const [bulkTexts, setBulkTexts] = useState<string[]>(['', '']);
  const [bulkTitles, setBulkTitles] = useState<string[]>(['', '']);
  const [bulkProgress, setBulkProgress] = useState<
    Array<{ status: 'idle' | 'loading' | 'success' | 'error'; message?: string }>
  >([{ status: 'idle' }, { status: 'idle' }]);
  const [bulkLoading, setBulkLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState('');
  const genProgress = useProgressSimulator(20);
  const [genProgressItems, setGenProgressItems] = useState<ProgressCardItem[]>([]);
  const [questions, setQuestions] = useState<ExamQuestion[] | null>(null);
  const [originalPassageText, setOriginalPassageText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [revealedAnswers, setRevealedAnswers] = useState<Set<number>>(new Set());
  const [pdfLoading, setPdfLoading] = useState<false | '문제' | '답안'>(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [saveErrorMsg, setSaveErrorMsg] = useState('');
  // 지문별로 서버에 임시 백업된 원본 문제들의 id 목록 — 이력 저장이 끝나면 비워서 백업을 정리한다.
  const [inputDraftIds, setInputDraftIds] = useState<string[]>([]);
  const msgIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── 모의고사 탭 state ──
  const [mockSession, setMockSession] = useState<{ user: { id: string }; access_token: string } | null>(null);
  const [mockYears, setMockYears] = useState<number[]>([]);
  const [mockGrades, setMockGrades] = useState<string[]>([]);
  const [mockInstitutions, setMockInstitutions] = useState<string[]>([]);
  const [mockQuestionEntries, setMockQuestionEntries] = useState<{ question_number: number; question_group: string | null }[]>([]);
  const [mockSelectedYear, setMockSelectedYear] = useState('');
  const [mockSelectedGrade, setMockSelectedGrade] = useState('');
  const [mockSelectedInstitution, setMockSelectedInstitution] = useState('');
  const [mockSelectedNumbers, setMockSelectedNumbers] = useState<string[]>([]);
  const [mockPassageMap, setMockPassageMap] = useState<Record<string, string>>({});
  const [mockLoadingNumbers, setMockLoadingNumbers] = useState<Set<string>>(new Set());
  const [mockQuestions, setMockQuestions] = useState<ExamQuestion[]>([]);
  // 지문 준비 없이 바로 체험할 수 있도록, 학년→년도→시험명→문제번호를 자동으로 한 번에 골라주는 기능.
  // 각 단계는 기존 cascade useEffect(학년→년도→시험명)가 순서대로 목록을 채워줄 때까지 기다렸다가 다음 단계로 진행한다.
  const [quickSampleActive, setQuickSampleActive] = useState(false);
  const [showAutoSampleNotice, setShowAutoSampleNotice] = useState(false);
  const [mockPdfTitle, setMockPdfTitle] = useState('');
  const [mockGenerating, setMockGenerating] = useState(false);
  const [mockProgress, setMockProgress] = useState('');
  const mockGenProgress = useProgressSimulator(20);
  const [mockGenProgressItems, setMockGenProgressItems] = useState<ProgressCardItem[]>([]);
  const [mockRevealedAnswers, setMockRevealedAnswers] = useState<Set<number>>(new Set());
  const [mockPdfLayout, setMockPdfLayout] = useState<'passage' | 'type' | 'random'>('passage');
  const [mockPdfSortedQuestions, setMockPdfSortedQuestions] = useState<ExamQuestion[]>([]);
  const [mockPdfLoading, setMockPdfLoading] = useState<false | '문제' | '답안'>(false);
  const [mockAutoSaveStatus, setMockAutoSaveStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [mockSaveErrorMsg, setMockSaveErrorMsg] = useState('');
  // 지문별로 서버에 임시 백업된 원본 문제들의 id 목록 — 이력 저장이 끝나면 비워서 백업을 정리한다.
  const [mockDraftIds, setMockDraftIds] = useState<string[]>([]);

  const [historyList, setHistoryList] = useState<UnifiedExamHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // 생성은 됐지만 이력 저장까지 끝나지 못하고 서버에 남아있는 임시 백업(복구 가능 목록)
  interface RecoverableDraft {
    id: string; source: 'input' | 'mock';
    mock_meta: { year: string; grade: string; institution: string; numbers: string[] } | null;
    question_types: string[]; difficulty: string | null; question_count: number; created_at: string;
  }
  const [recoverableDrafts, setRecoverableDrafts] = useState<RecoverableDraft[]>([]);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);

  const [userId, setUserId] = useState('');
  const [aiPrice, setAiPrice] = useState<number | null>(null);
  const [typePricing, setTypePricing] = useState<Record<string, number>>({});
  const [mockTypePricing, setMockTypePricing] = useState<Record<string, number>>({});
  const [pricingLoaded, setPricingLoaded] = useState(false);
  const [conModal, setConModal] = useState<{ required: number; balance: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDate, setSearchDate] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [passageModal, setPassageModal] = useState<{ title: string; text: string; loading?: boolean } | null>(null);
  const [questionRatings, setQuestionRatings] = useState<Record<string, 'good' | 'bad' | null>>({});
  const [mockQuestionRatings, setMockQuestionRatings] = useState<Record<string, 'good' | 'bad' | null>>({});
  const [ratingHistoryId, setRatingHistoryId] = useState<string | null>(null);
  const [mockRatingHistoryId, setMockRatingHistoryId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const textToSend = inputMode === 'text' ? manualText : ocrText;

  // 세션 + AI 단가 로드
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user?.id) setUserId(session.user.id);
      if (session) setMockSession(session as typeof mockSession);
    });
    fetch('/api/credits/pricing')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const items: { feature_key: string; cost_per_use: number }[] = data?.pricing ?? [];
        // 유형별 단가 파싱 (ai_type_grammar → grammar: 20)
        const prices: Record<string, number> = {};
        const activeTypeKeys = new Set<string>();
        items.forEach(p => {
          if (p.feature_key.startsWith('ai_type_')) {
            const typeKey = p.feature_key.replace('ai_type_', '');
            prices[typeKey] = p.cost_per_use;
            activeTypeKeys.add(typeKey);
          }
        });
        setTypePricing(prices);
        // 모의고사 유형별 단가 파싱
        const mockPrices: Record<string, number> = {};
        items.forEach(p => {
          if (p.feature_key.startsWith('mock_ai_type_')) {
            mockPrices[p.feature_key.replace('mock_ai_type_', '')] = p.cost_per_use;
          }
        });
        setMockTypePricing(mockPrices);
        // 비활성 유형 필터링 (슈퍼어드민이 OFF한 유형 숨김)
        if (activeTypeKeys.size > 0) {
          setTypeConfigs(prev => prev.filter(c => c.isCustom || activeTypeKeys.has(c.type)));
        }
        // fallback: 구형 ai_question_per_type 단가
        const ai = items.find(p => p.feature_key === 'ai_question_per_type');
        if (ai) setAiPrice(ai.cost_per_use);
        else if (activeTypeKeys.size === 0) setAiPrice(20);
        setPricingLoaded(true);
      })
      .catch(() => { setPricingLoaded(true); });
  }, []);

  // 생성 요청 전에 "선택한 지문·유형 조합이 잔액보다 비싸지 않은지" 미리 확인하기 위한
  // 현재 CON 잔액 — 차감이 일어날 때마다(생성 성공/환불 등) 헤더와 동일한 이벤트로 갱신한다.
  const [conBalance, setConBalance] = useState<number | null>(null);
  const fetchConBalance = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const { data } = await supabase.from('academy_config').select('points').eq('user_id', session.user.id).single();
    setConBalance(data?.points ?? 0);
  }, []);
  useEffect(() => {
    fetchConBalance();
    window.addEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
    return () => window.removeEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
  }, [fetchConBalance]);

  // ── 이력 조회 ──
  const fetchHistory = useCallback(async (query = searchQuery, date = searchDate) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      await fetch('/api/cleanup-old-history', { method: 'POST' });
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setHistoryError('로그인 정보를 확인할 수 없습니다.'); return; }

      // 이력 목록에는 passage_full(원문 전체)처럼 용량이 큰 컬럼을 가져오지 않는다.
      // 이력이 많아질수록 select('*') 전체 다운로드가 느려지는 원인이었음 — 필요한 항목만 조회하고,
      // 원문 전체는 "[전체 보기]" 클릭 시 해당 행만 lazy fetch 한다.
      const HISTORY_PAGE_SIZE = 100;
      let qInput = supabase
        .from('exam_question_history')
        .select('id, created_at, title, passage_excerpt, question_types, question_pdf_path, answer_pdf_path, difficulty')
        .eq('academy_id', user.id)
        .order('created_at', { ascending: false })
        .limit(HISTORY_PAGE_SIZE);
      let qMock = supabase
        .from('mock_exam_question_history')
        .select('id, created_at, year, grade, institution, question_numbers, question_types, difficulty, question_pdf_path, answer_pdf_path')
        .eq('academy_id', user.id)
        .order('created_at', { ascending: false })
        .limit(HISTORY_PAGE_SIZE);

      if (date) {
        qInput = qInput.gte('created_at', date).lte('created_at', date + 'T23:59:59');
        qMock = qMock.gte('created_at', date).lte('created_at', date + 'T23:59:59');
      }
      if (query) {
        // select()에 포함하지 않은 컬럼도 필터(ilike)로는 사용 가능 — 원문 전체를
        // 내려받지 않으면서도 서버(DB)에서 전체 텍스트 검색은 그대로 유지된다.
        qInput = qInput.ilike('passage_full', `%${query}%`);
        qMock = qMock.ilike('institution', `%${query}%`);
      }

      const [{ data: inputData, error: inputErr }, { data: mockData, error: mockErr }] = await Promise.all([qInput, qMock]);
      if (inputErr) { setHistoryError(`조회 오류: ${inputErr.message}`); return; }
      if (mockErr) { setHistoryError(`조회 오류: ${mockErr.message}`); return; }

      const combined: UnifiedExamHistoryItem[] = [
        ...(inputData ?? []).map((r: ExamHistoryItem) => ({ ...r, _source: 'input' as const })),
        ...(mockData ?? []).map((r: MockExamHistoryItem) => ({ ...r, _source: 'mock' as const })),
      ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setHistoryList(combined);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : '알 수 없는 오류');
    } finally {
      setHistoryLoading(false);
    }
  }, [searchQuery, searchDate]);

  const openFullPassageModal = useCallback(async (historyId: string, label: string) => {
    setPassageModal({ title: label, text: '', loading: true });
    const { data, error } = await supabase.from('exam_question_history').select('passage_full').eq('id', historyId).single();
    if (error || !data) {
      setPassageModal({ title: label, text: '지문을 불러오지 못했습니다.', loading: false });
      return;
    }
    let text = data.passage_full ?? '';
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) text = parsed.map((p, i) => `[지문 ${String.fromCharCode(65 + i)}]\n${p}`).join('\n\n');
    } catch { /* 단일 지문 문자열 그대로 사용 */ }
    setPassageModal({ title: label, text, loading: false });
  }, []);

  // 생성은 됐지만 저장되지 못하고 남은 백업을 조회 — "다시 저장"으로 AI 재호출 없이 복구 가능.
  const fetchRecoverableDrafts = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const res = await fetch('/api/generation-drafts', { headers: { Authorization: `Bearer ${session.access_token}` } });
      const json = await res.json() as { drafts?: RecoverableDraft[] };
      if (res.ok) setRecoverableDrafts(json.drafts ?? []);
    } catch { /* 복구 목록은 조회 실패해도 이력 조회 자체에는 영향 없음 */ }
  }, []);

  const dismissRecoverableDraft = useCallback(async (id: string) => {
    if (!confirm('이 미저장 문제를 삭제할까요? 삭제하면 복구할 수 없습니다.')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await fetch(`/api/generation-drafts?id=${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` } });
      setRecoverableDrafts(prev => prev.filter(d => d.id !== id));
    } catch { /* ignore */ }
  }, []);

  const recoverDraft = useCallback(async (draftMeta: RecoverableDraft) => {
    setRecoveringId(draftMeta.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { alert('로그인이 필요합니다.'); return; }

      const detailRes = await fetch('/api/generation-drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: draftMeta.id }),
      });
      const detailJson = await detailRes.json() as {
        draft?: { id: string; source: 'input' | 'mock'; passages: string[] | null; mock_meta: { year: string; grade: string; institution: string; numbers: string[] } | null; questions: ExamQuestion[]; question_types: string[]; difficulty: string | null };
        error?: string;
      };
      if (!detailRes.ok || !detailJson.draft) { alert(detailJson.error || '백업을 불러오지 못했습니다.'); return; }
      const draft = detailJson.draft;
      const qs = draft.questions;

      const urlRes = await fetch('/api/storage/get-upload-urls', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
      const urlData = await urlRes.json() as { question: { path: string; signedUrl: string; token: string }; answer: { path: string; signedUrl: string; token: string } | null };
      if (!urlRes.ok || !urlData?.question) { alert('업로드 URL 발급 실패'); return; }
      const { question: qUrl, answer: aUrl } = urlData;

      const passageForPdf = draft.source === 'input' ? (draft.passages?.[0] ?? '') : undefined;
      const [qBlob, aBlob] = await Promise.all([
        generateQuestionPdfBlob(qs, '', passageForPdf),
        buildAnswerPdfBlob(qs, ''),
      ]);
      if (!qBlob) { alert('PDF 생성 실패'); return; }
      const { error: uploadErr } = await supabase.storage.from('pdf-history').uploadToSignedUrl(qUrl.path, qUrl.token, qBlob, { contentType: 'application/pdf' });
      if (uploadErr) { alert(`PDF 업로드 실패: ${uploadErr.message}`); return; }
      if (aUrl && aBlob) await supabase.storage.from('pdf-history').uploadToSignedUrl(aUrl.path, aUrl.token, aBlob, { contentType: 'application/pdf' });

      if (draft.source === 'mock' && draft.mock_meta) {
        const meta = draft.mock_meta;
        const res = await fetch('/api/save-mock-exam-question-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({
            questionPdfPath: qUrl.path, answerPdfPath: aUrl?.path ?? null,
            year: parseInt(meta.year), grade: meta.grade, institution: meta.institution,
            questionNumbers: meta.numbers.map(n => parseInt(n)),
            questionTypes: draft.question_types, difficulty: draft.difficulty, draftIds: [draft.id],
          }),
        });
        if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; alert(j.error || '저장 실패'); return; }
      } else {
        const passages = draft.passages ?? [];
        const res = await fetch('/api/save-exam-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({
            questionPdfPath: qUrl.path, answerPdfPath: aUrl?.path ?? null,
            title: null,
            passageExcerpt: (passages[0] ?? '').slice(0, 150),
            passageFull: passages.length > 1 ? JSON.stringify(passages) : (passages[0] ?? ''),
            questionTypes: draft.question_types, difficulty: draft.difficulty, draftIds: [draft.id],
          }),
        });
        if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; alert(j.error || '저장 실패'); return; }
      }

      alert('✅ 저장 완료! 생성 이력에서 확인하실 수 있습니다.');
      setRecoverableDrafts(prev => prev.filter(d => d.id !== draftMeta.id));
      fetchHistory();
    } catch (e) {
      alert(e instanceof Error ? e.message : '복구 중 오류가 발생했습니다.');
    } finally {
      setRecoveringId(null);
    }
  }, [fetchHistory]);

  useEffect(() => {
    if (activeMainTab === 'history') { fetchHistory(); fetchRecoverableDrafts(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMainTab]);

  // ── 모의고사 cascade useEffects (학년 → 년도 → 시험명) ──
  useEffect(() => {
    supabase.from('mock_exam_passages').select('grade').order('grade', { ascending: true })
      .then(({ data }) => { setMockGrades([...new Set((data ?? []).map((r: { grade: string }) => r.grade))]); });
  }, []);

  useEffect(() => {
    if (!mockSelectedGrade) return;
    setMockSelectedYear(''); setMockSelectedInstitution('');
    supabase.from('mock_exam_passages').select('year').eq('grade', mockSelectedGrade).order('year', { ascending: false })
      .then(({ data }) => { setMockYears([...new Set((data ?? []).map((r: { year: number }) => r.year))]); });
  }, [mockSelectedGrade]);

  useEffect(() => {
    if (!mockSelectedGrade || !mockSelectedYear) return;
    setMockSelectedInstitution('');
    supabase.from('mock_exam_passages').select('institution').eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade).order('institution', { ascending: true })
      .then(({ data }) => {
        const unique = [...new Set((data ?? []).map((r: { institution: string }) => r.institution))];
        unique.sort((a, b) => {
          const ma = parseInt(a.match(/^(\d+)/)?.[1] ?? '99');
          const mb = parseInt(b.match(/^(\d+)/)?.[1] ?? '99');
          return ma - mb;
        });
        setMockInstitutions(unique);
      });
  }, [mockSelectedGrade, mockSelectedYear]);

  useEffect(() => {
    if (!mockSelectedYear || !mockSelectedGrade || !mockSelectedInstitution) return;
    supabase.from('mock_exam_passages').select('question_number, question_group').eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade).eq('institution', mockSelectedInstitution).order('question_number')
      .then(({ data }) => { setMockQuestionEntries((data ?? []).map((r: { question_number: number; question_group: string | null }) => ({ question_number: r.question_number, question_group: r.question_group ?? null }))); });
  }, [mockSelectedYear, mockSelectedGrade, mockSelectedInstitution]);

  // ── 이미지 처리 ──
  const handleImageFile = (file: File) => {
    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(file);
    setOcrText('');
    setOcrDone(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) handleImageFile(file);
  };

  // ── OCR ──
  const runOcr = async () => {
    if (!imageFile) return;
    setOcrLoading(true);
    setOcrText('');
    setOcrDone(false);
    try {
      const formData = new FormData();
      formData.append('image', imageFile);
      const res = await fetch('/api/ocr', { method: 'POST', body: formData });
      const json = await res.json() as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'OCR 실패');
      setOcrText(json.text || '');
      setOcrDone(true);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'OCR 오류');
    } finally {
      setOcrLoading(false);
    }
  };

  // ── TypeConfig 핸들러 ──
  const updateConfig = (id: string, patch: Partial<TypeConfig>) => {
    setTypeConfigs(prev => prev.map(c => c.id === id ? { ...c, ...patch } : c));
  };
  const removeConfig = (id: string) => {
    setTypeConfigs(prev => prev.filter(c => c.id !== id));
  };
  const addCustomConfig = () => {
    setTypeConfigs(prev => [...prev, {
      id: generateId(),
      type: '',
      difficulty: 'b2',
      count: 1,
      enabled: true,
      isCustom: true,
    }]);
  };
  const applyBulk = () => {
    setTypeConfigs(prev => prev.map(c => {
      if (!c.enabled) return c;
      return {
        ...c,
        ...(bulkDifficulty ? { difficulty: bulkDifficulty } : {}),
        ...(bulkCount !== '' ? { count: Math.max(1, Math.min(3, bulkCount)) } : {}),
      };
    }));
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setTypeConfigs(prev => {
        const oldIdx = prev.findIndex(c => c.id === active.id);
        const newIdx = prev.findIndex(c => c.id === over.id);
        return arrayMove(prev, oldIdx, newIdx);
      });
    }
  };
  const validConfigs = typeConfigs.filter(c => c.enabled && c.type !== '');

  // pdfSortedQuestions 초기화 (새 문제 생성 시 + 레이아웃 변경 시).
  // "무작위" 레이아웃은 호출마다 다른 순서를 만들어내므로, 레이아웃을 바꾸지 않고
  // 초기화도 하지 않으면 문제 PDF를 내려받은 뒤 레이아웃을 바꿔 답안 PDF만 다시
  // 내려받을 때 예전 순서(예: 지문별로 뭉쳐 보이는 순서)가 그대로 재사용되는
  // 문제가 있었다. 레이아웃이 바뀌면 캐시를 비워 다음 다운로드에서 새로 섞이게 하고,
  // 같은 레이아웃을 유지하는 동안은(문제→답안 연속 다운로드) 순서가 유지되어
  // 문제 번호와 답안 번호가 어긋나지 않는다.
  useEffect(() => { setPdfSortedQuestions([]); }, [questions, pdfLayout, typeConfigs]);
  useEffect(() => { setMockPdfSortedQuestions([]); }, [mockQuestions, mockPdfLayout, typeConfigs]);

  const sortQuestionsForPdf = useCallback((qs: ExamQuestion[]): ExamQuestion[] => {
    if (pdfLayout === 'passage') return [...qs];
    if (pdfLayout === 'type') {
      const typeOrder = typeConfigs.filter(c => c.enabled && c.type).map(c => c.type);
      return [...qs].sort((a, b) => {
        const ai = typeOrder.indexOf(a.type); const bi = typeOrder.indexOf(b.type);
        const safeA = ai === -1 ? 999 : ai; const safeB = bi === -1 ? 999 : bi;
        if (safeA !== safeB) return safeA - safeB;
        return (a._passageNumber ?? 0) - (b._passageNumber ?? 0);
      });
    }
    const arr = [...qs];
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return arr;
  }, [pdfLayout, typeConfigs]);

  // ── 모의고사 탭 함수 ──
  const toggleMockNumber = async (num: string, source: 'sample' | 'exam_selection' = 'exam_selection') => {
    // 선택 항목은 "년도__학년__시험명__번호" 키로 저장해, 서로 다른 시험의 같은 번호를
    // 서로 다른 항목으로 구분한다 (현재 화면에 보이는 시험 기준으로 토글).
    const key = mockKey(mockSelectedYear, mockSelectedGrade, mockSelectedInstitution, num);
    if (mockSelectedNumbers.includes(key)) {
      setMockSelectedNumbers(prev => prev.filter(k => k !== key));
      setMockPassageMap(prev => { const next = { ...prev }; delete next[key]; return next; });
    } else {
      setMockSelectedNumbers(prev => [...prev, key]);
      setMockLoadingNumbers(prev => new Set([...prev, key]));
      // 같은 (연도/학년/시험명/번호)로 지문이 중복 저장돼 있어도 조회가 실패하지
      // 않도록 .single() 대신 최신 1건만 가져온다.
      const { data } = await supabase.from('mock_exam_passages').select('passage_text')
        .eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade).eq('institution', mockSelectedInstitution)
        .eq('question_number', parseInt(num)).order('created_at', { ascending: false }).limit(1);
      setMockPassageMap(prev => ({ ...prev, [key]: data?.[0]?.passage_text ?? '' }));
      setMockLoadingNumbers(prev => { const next = new Set(prev); next.delete(key); return next; });
      if (data?.[0]?.passage_text) logPassageEnteredOnce(source);
    }
  };

  // 샘플 지문 체험: 먼저 "변형하기 적당한 길이"의 지문 중 하나를 무작위로 골라두고,
  // 학년을 세팅해 기존 cascade useEffect가 년도/시험명 목록을 순서대로 채워줄 때마다
  // 미리 골라둔 지문이 나올 때까지 이 체인이 자동으로 다음 단계를 선택한다.
  const quickSampleTargetRef = useRef<{ grade: string; year: number; institution: string; questionNumber: number } | null>(null);
  const startQuickSample = async () => {
    setQuickSampleActive(true);
    try {
      const { data } = await supabase.from('mock_exam_passages')
        .select('grade, year, institution, question_number, passage_text').limit(300);
      const rows = data ?? [];
      // 너무 짧거나(변형 소재 부족) 너무 긴(난이도 과도) 지문은 제외하고 그 안에서 무작위로 고른다.
      const pool = rows.filter(r => { const len = (r.passage_text ?? '').length; return len >= 400 && len <= 1200; });
      const candidates = pool.length > 0 ? pool : rows;
      if (candidates.length === 0) { setQuickSampleActive(false); alert('등록된 모의고사 지문이 없습니다.'); return; }
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      quickSampleTargetRef.current = { grade: chosen.grade, year: chosen.year, institution: chosen.institution, questionNumber: chosen.question_number };
      setMockSelectedNumbers([]); setMockPassageMap({});
      setMockSelectedGrade(chosen.grade);
    } catch {
      setQuickSampleActive(false);
    }
  };
  useEffect(() => {
    const target = quickSampleTargetRef.current;
    if (!quickSampleActive || !target || !mockSelectedGrade || mockSelectedYear || mockYears.length === 0) return;
    setMockSelectedYear(String(target.year));
  }, [quickSampleActive, mockSelectedGrade, mockSelectedYear, mockYears]);
  useEffect(() => {
    const target = quickSampleTargetRef.current;
    if (!quickSampleActive || !target || !mockSelectedYear || mockSelectedInstitution || mockInstitutions.length === 0) return;
    setMockSelectedInstitution(target.institution);
  }, [quickSampleActive, mockSelectedYear, mockSelectedInstitution, mockInstitutions]);
  useEffect(() => {
    const target = quickSampleTargetRef.current;
    if (!quickSampleActive || !target || !mockSelectedInstitution || mockQuestionEntries.length === 0 || mockSelectedNumbers.length > 0) return;
    setQuickSampleActive(false);
    toggleMockNumber(String(target.questionNumber), 'sample');
    trackEvent('sample_passage_used', { page: 'ai-questions' });
    quickSampleTargetRef.current = null;
  }, [quickSampleActive, mockSelectedInstitution, mockQuestionEntries, mockSelectedNumbers]);

  // 온보딩의 "무료로 체험하기"를 눌러 들어온 경우, "샘플 지문으로 빠르게 체험하기" 버튼을
  // 직접 찾아 눌러야 하는 불편을 없애기 위해 진입 즉시 자동으로 샘플을 불러온다.
  const autoSampleRequested = searchParams.get('sample') === '1';
  const autoSampleTriggeredRef = useRef(false);
  useEffect(() => {
    if (!autoSampleRequested || autoSampleTriggeredRef.current) return;
    autoSampleTriggeredRef.current = true;
    setShowAutoSampleNotice(true);
    startQuickSample();
    // 체험 흐름에서는 유형 선택까지 직접 하지 않아도 바로 생성 결과를 볼 수 있도록
    // 기본으로 "주제/제목 유형" 1개만 체크해둔다.
    setTypeConfigs(prev => prev.map(c => c.type === 'topic_title' ? { ...c, enabled: true, count: 1 } : c));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 요약 목록의 ✕ 버튼은 현재 화면의 필터(학년/년도/시험명)와 무관하게 특정 항목을
  // 직접 키로 지정해 제거해야 한다 — toggleMockNumber는 현재 필터 기준으로 키를
  // 새로 만들기 때문에, 다른 시험 소속 항목을 제거할 때 엉뚱한 키를 건드리게 된다.
  const removeMockSelection = (key: string) => {
    setMockSelectedNumbers(prev => prev.filter(k => k !== key));
    setMockPassageMap(prev => { const next = { ...prev }; delete next[key]; return next; });
  };

  const mockSortedSelectedNumbers = [...mockSelectedNumbers].sort(compareMockKeys);
  const mockAllPassagesReady = mockSelectedNumbers.length > 0 && mockSelectedNumbers.every(k => mockPassageMap[k]) && mockLoadingNumbers.size === 0;

  const mockSortQuestionsForPdf = (qs: ExamQuestion[]): ExamQuestion[] => {
    if (mockPdfLayout === 'passage') return [...qs];
    if (mockPdfLayout === 'type') {
      const typeOrder = typeConfigs.filter(c => c.enabled && c.type).map(c => c.type);
      return [...qs].sort((a, b) => {
        const ai = typeOrder.indexOf(a.type); const bi = typeOrder.indexOf(b.type);
        const safeA = ai === -1 ? 999 : ai; const safeB = bi === -1 ? 999 : bi;
        if (safeA !== safeB) return safeA - safeB;
        return (a._passageNumber ?? 0) - (b._passageNumber ?? 0);
      });
    }
    const arr = [...qs];
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return arr;
  };

  const autoSaveMockExamHistory = async (qs: ExamQuestion[], sess: typeof mockSession, draftIds: string[], attempt = 1): Promise<void> => {
    if (!sess || qs.length === 0 || mockSortedSelectedNumbers.length === 0) return;
    // 여러 시험을 섞어 선택했을 수 있으므로, 저장 이력의 대표 시험 정보는 선택된 항목 중
    // 첫 번째 것의 시험 정보를 사용한다 (문항별 상세 시험 정보는 questionNumbers에 담긴 순서로 유추 가능).
    const { year: repYear, grade: repGrade, institution: repInstitution } = parseMockKey(mockSortedSelectedNumbers[0]);
    setMockAutoSaveStatus('saving');
    setMockSaveErrorMsg('');
    // 일시적 오류(네트워크 끊김 등)는 사용자가 알아채기 전에 자동으로 한 번 더 재시도한다.
    // 그래도 실패하면 에러 UI(수동 재시도 버튼)를 보여준다.
    const fail = async (msg: string) => {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1500));
        return autoSaveMockExamHistory(qs, sess, draftIds, attempt + 1);
      }
      setMockAutoSaveStatus('error');
      setMockSaveErrorMsg(msg);
    };
    try {
      const urlRes = await fetch('/api/storage/get-upload-urls', { method: 'POST', headers: { Authorization: `Bearer ${sess.access_token}` } });
      let urlData: { question: { path: string; signedUrl: string; token: string }; answer: { path: string; signedUrl: string; token: string } | null } | null = null;
      try {
        urlData = JSON.parse(await urlRes.text());
      } catch {
        return fail(`URL 발급 응답 오류 (${urlRes.status})`);
      }
      if (!urlRes.ok || !urlData?.question) {
        return fail('업로드 URL 발급 실패');
      }
      const { question: qUrl, answer: aUrl } = urlData;

      const [qBlob, aBlob] = await Promise.all([
        generateQuestionPdfBlob(qs, mockPdfTitle.trim()),
        buildAnswerPdfBlob(qs, mockPdfTitle.trim()),
      ]);
      if (!qBlob) return fail('PDF 생성 실패');

      const { error: uploadErr } = await supabase.storage
        .from('pdf-history')
        .uploadToSignedUrl(qUrl.path, qUrl.token, qBlob, { contentType: 'application/pdf' });
      if (uploadErr) return fail(`PDF 업로드 실패: ${uploadErr.message}`);
      if (aUrl && aBlob) await supabase.storage.from('pdf-history').uploadToSignedUrl(aUrl.path, aUrl.token, aBlob, { contentType: 'application/pdf' });

      const difficultyLabel = [...new Set(validConfigs.map(c => c.difficulty))].join(',');
      const res = await fetch('/api/save-mock-exam-question-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess.access_token}` },
        body: JSON.stringify({
          questionPdfPath: qUrl.path,
          answerPdfPath: aUrl?.path ?? null,
          year: parseInt(repYear),
          grade: repGrade,
          institution: repInstitution,
          questionNumbers: mockSortedSelectedNumbers.map(k => parseInt(parseMockKey(k).num)),
          questionTypes: [...new Set(qs.map(q => q.type))],
          difficulty: difficultyLabel,
          draftIds,
        }),
      });
      let saveJson: { success?: boolean; error?: string; id?: string } = {};
      try { saveJson = await res.json(); } catch { /* non-JSON response */ }
      if (res.ok) {
        setMockAutoSaveStatus('done');
        if (saveJson.id) setMockRatingHistoryId(saveJson.id);
        setMockQuestionRatings({});
        setMockDraftIds([]);
      } else {
        return fail(saveJson.error || `저장 실패 (${res.status})`);
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : '네트워크 오류');
    }
  };

  const handleMockGenerate = async () => {
    if (!mockAllPassagesReady || validConfigs.length === 0 || !mockSession) return;
    const validKeys = mockSortedSelectedNumbers.filter(k => mockPassageMap[k]);

    // 선택한 지문 수만큼 병렬로 생성 요청을 보내는데, 그중 하나라도 CON 부족으로 실패하면
    // 이미 성공해 차감된 나머지 결과까지 전부 화면에 못 띄우고 버려지는 문제가 있었다.
    // 그래서 요청을 보내기 전에 "전체 조합" 기준 예상 비용을 미리 계산해 잔액과 비교한다.
    const perPassageCost = validConfigs.reduce((sum, c) =>
      sum + (mockTypePricing[c.type] ?? typePricing[c.type] ?? 0) * Math.max(1, Math.min(3, c.count)), 0)
      + (mockTransformPassage ? (mockTypePricing['passage_transform'] ?? 5) : 0);
    const estimatedTotalCost = perPassageCost * validKeys.length;
    if (conBalance !== null && estimatedTotalCost > conBalance) {
      setConModal({ required: estimatedTotalCost, balance: conBalance });
      return;
    }

    const genStartedAt = Date.now();
    trackEvent('generation_clicked', { page: 'ai-questions', mode: 'mock' });
    setMockGenerating(true); setMockQuestions([]); setMockRevealedAnswers(new Set()); setMockAutoSaveStatus('idle');
    let completedCount = 0;
    setMockProgress(`0/${validKeys.length}개 지문 생성 중...`);
    mockGenProgress.start(validKeys.length);
    setMockGenProgressItems(validKeys.map(key => ({ label: `${parseMockKey(key).num}번 지문`, status: 'active' as const })));
    const questionSlots = new Array<ExamQuestion[]>(validKeys.length).fill([]);
    const shortfallMsgs: string[] = [];
    const draftIds: string[] = [];
    const settled = await Promise.allSettled(
      validKeys.map(async (key, i) => {
        const text = mockPassageMap[key];
        const { year, grade, institution, num } = parseMockKey(key);
        try {
          const res = await fetch('/api/generate-exam-questions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mockSession.access_token}` },
            body: JSON.stringify({ text, typeConfigs: validConfigs.map(c => ({ type: c.type, difficulty: c.difficulty, count: c.count })), feature_key: 'mock_exam_question_per_type', mockMeta: { year, grade, institution, numbers: [num] }, academy_id: mockSession.user.id, transformPassage: mockTransformPassage }),
          });
          const json = await res.json() as { questions?: ExamQuestion[]; error?: string; required?: number; balance?: number; shortfalls?: { type: string; label: string; requested: number; generated: number }[]; draftId?: string | null; usedText?: string };
          if (json.error === 'INSUFFICIENT_CON') { setConModal({ required: json.required ?? 0, balance: json.balance ?? 0 }); throw new Error('INSUFFICIENT_CON'); }
          if (!res.ok) throw new Error(json.error || '생성 실패');
          // 변형 지문을 선택했다면 서버가 돌려준 usedText(변형된 지문)를 미리보기/PDF에 사용한다.
          const shownText = json.usedText || text;
          questionSlots[i] = (json.questions ?? []).map(q => ({ ...q, _passageText: shownText, _passageNumber: i + 1, _examLabel: `${mockExamLabel(year, institution)} ${num}번` }));
          if (json.draftId) draftIds.push(json.draftId);
          if (json.shortfalls && json.shortfalls.length > 0) {
            for (const s of json.shortfalls) {
              shortfallMsgs.push(`${num}번 지문 · ${s.label} ${s.requested - s.generated}개 생성 실패 (CON 환불됨)`);
            }
          }
          completedCount++;
          setMockProgress(`${completedCount}/${validKeys.length}개 지문 생성 완료...`);
          mockGenProgress.complete();
          setMockGenProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'done' } : it));
        } catch (e) {
          setMockGenProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'error' } : it));
          throw e;
        }
      })
    );
    const firstFailed = settled.find(r => r.status === 'rejected');
    if (firstFailed) {
      const msg = (firstFailed as PromiseRejectedResult).reason?.message;
      if (msg !== 'INSUFFICIENT_CON') setMockProgress(msg || '생성 오류');
      trackEvent('generation_failed', { page: 'ai-questions', mode: 'mock', reason: msg ?? 'unknown' });
      setMockGenerating(false);
      mockGenProgress.stop();
      return;
    }
    const allQuestions = questionSlots.flat();
    setMockQuestions(allQuestions);
    if (shortfallMsgs.length > 0) {
      setMockProgress(`${allQuestions.length}개 문제 생성 완료 (⚠️ 일부 생성 실패 ${shortfallMsgs.length}건 — CON 환불됨)`);
      alert(`일부 문제가 생성되지 않았습니다 (실패한 만큼 CON은 자동 환불되었습니다):\n\n${shortfallMsgs.join('\n')}\n\n해당 지문/유형만 다시 생성해주세요.`);
    } else {
      setMockProgress(`${allQuestions.length}개 문제 생성 완료`);
    }
    mockGenProgress.finish();
    setMockGenerating(false);
    trackEvent('generation_completed', { page: 'ai-questions', mode: 'mock', count: allQuestions.length, durationMs: Date.now() - genStartedAt });
    notifyConBalanceChanged();
    setMockDraftIds(draftIds);
    setTimeout(() => autoSaveMockExamHistory(allQuestions, mockSession, draftIds), 1000);
  };

  const handleMockDownloadQuestion = async () => {
    if (!mockQuestions.length) return;
    setMockPdfLoading('문제');
    try {
      const sorted = mockSortQuestionsForPdf(mockQuestions);
      setMockPdfSortedQuestions(sorted);
      const blob = await generateQuestionPdfBlob(sorted, mockPdfTitle.trim());
      if (blob) triggerDownload(blob, `${mockPdfTitle.trim() || '모의고사변형문제'}_문제.pdf`);
    } finally { setMockPdfLoading(false); }
  };

  const handleMockDownloadAnswer = async () => {
    if (!mockQuestions.length) return;
    setMockPdfLoading('답안');
    try {
      let sorted = mockPdfSortedQuestions;
      if (!sorted.length) {
        sorted = mockSortQuestionsForPdf(mockQuestions);
        setMockPdfSortedQuestions(sorted);
      }
      const blob = await buildAnswerPdfBlob(sorted, mockPdfTitle.trim());
      triggerDownload(blob, `${mockPdfTitle.trim() || '모의고사변형문제'}_답안해설.pdf`);
    } finally { setMockPdfLoading(false); }
  };

  // ── 문제 평가 (👍/👎) ──
  const handleRateQuestion = async (
    idx: number,
    rating: 'good' | 'bad',
    q: ExamQuestion,
    historyId: string | null,
    ratingsState: Record<string, 'good' | 'bad' | null>,
    setRatingsState: React.Dispatch<React.SetStateAction<Record<string, 'good' | 'bad' | null>>>,
    conAmount: number,
  ) => {
    const key = String(idx);
    if (ratingsState[key]) return;
    setRatingsState(prev => ({ ...prev, [key]: rating }));
    if (rating === 'bad') {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await fetch('/api/report-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          history_id: historyId ?? 'unknown',
          question_index: idx,
          question_type: q.type,
          question_json: q,
          passage_text: q._passageText ?? '',
          con_amount: conAmount,
          rating: 'bad',
        }),
      });
    }
  };

  // ── 자동 저장 ──
  const autoSaveExam = useCallback(async (qs: ExamQuestion[], text: string, types: string[], titleSnapshot: string, allPassages: string[], difficultyLevel: string, draftIds: string[], attempt = 1): Promise<void> => {
    const originalPassage = allPassages[0] ?? text;
    setSaveStatus('saving');
    setSaveErrorMsg('');
    // 일시적 오류(네트워크 끊김 등)는 사용자가 알아채기 전에 자동으로 한 번 더 재시도한다.
    const fail = async (msg: string) => {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1500));
        return autoSaveExam(qs, text, types, titleSnapshot, allPassages, difficultyLevel, draftIds, attempt + 1);
      }
      setSaveStatus('error');
      setSaveErrorMsg(msg);
    };
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return fail('로그인 세션 없음');

      // 1. 서버에서 서명된 업로드 URL 발급
      const urlRes = await fetch('/api/storage/get-upload-urls', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.access_token}` },
      });
      let urlData: { question: { path: string; signedUrl: string; token: string }; answer: { path: string; signedUrl: string; token: string } | null } | null = null;
      try {
        const rawText = await urlRes.text();
        urlData = JSON.parse(rawText);
      } catch {
        return fail(`URL 발급 응답 오류 (${urlRes.status})`);
      }
      if (!urlRes.ok || !urlData?.question) {
        return fail('업로드 URL 발급 실패');
      }
      const { question: qUrl, answer: aUrl } = urlData;

      // 2. PDF 생성
      const [questionBlob, answerBlob] = await Promise.all([
        generateQuestionPdfBlob(qs, titleSnapshot.trim(), originalPassage),
        buildAnswerPdfBlob(qs, titleSnapshot.trim()),
      ]);
      if (!questionBlob) return fail('PDF 생성 실패');

      // 3. 클라이언트에서 Supabase 스토리지에 직접 업로드
      const { error: uploadErr } = await supabase.storage
        .from('pdf-history')
        .uploadToSignedUrl(qUrl.path, qUrl.token, questionBlob, { contentType: 'application/pdf' });
      if (uploadErr) return fail(`PDF 업로드 실패: ${uploadErr.message}`);
      if (aUrl && answerBlob) {
        await supabase.storage.from('pdf-history').uploadToSignedUrl(aUrl.path, aUrl.token, answerBlob, { contentType: 'application/pdf' });
      }

      // 4. 서버에 경로만 전달해 DB 저장
      const res = await fetch('/api/save-exam-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({
          questionPdfPath: qUrl.path,
          answerPdfPath: aUrl?.path ?? null,
          title: titleSnapshot.trim() || null,
          passageExcerpt: (allPassages[0] ?? text).slice(0, 150),
          passageFull: allPassages.length > 1 ? JSON.stringify(allPassages) : (allPassages[0] ?? text),
          questionTypes: types,
          difficulty: difficultyLevel,
          draftIds,
        }),
      });
      let json: { success?: boolean; error?: string; id?: string } = {};
      try { json = await res.json(); } catch { /* non-JSON response */ }
      if (res.ok && json.success) {
        setSaveStatus('done');
        if (json.id) setRatingHistoryId(json.id);
        setQuestionRatings({});
        setInputDraftIds([]);
      } else {
        return fail(json.error || `저장 실패 (${res.status})`);
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : '네트워크 오류');
    }
  }, []);

  // ── 대량 생성 저장 (text 파라미터 버전) ──
  const autoSaveBulkExam = useCallback(async (passageText: string, qs: ExamQuestion[], customTitle?: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const types = [...new Set(qs.map(q => q.type))];
      const diffLevel = [...new Set(validConfigs.map(c => c.difficulty))].join(',');
      const titleSnapshot = customTitle?.trim()
        || passageText.slice(0, 30) + (passageText.length > 30 ? '...' : '');

      const [questionBlob, answerBlob] = await Promise.all([
        generateQuestionPdfBlob(qs, titleSnapshot, passageText),
        buildAnswerPdfBlob(qs, titleSnapshot),
      ]);
      if (!questionBlob) return;

      const urlRes = await fetch('/api/storage/get-upload-urls', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.access_token}` },
      });
      if (!urlRes.ok) return;
      const { question: qUrl, answer: aUrl } = await urlRes.json() as {
        question: { path: string; signedUrl: string; token: string };
        answer: { path: string; signedUrl: string; token: string } | null;
      };

      await supabase.storage.from('pdf-history').uploadToSignedUrl(qUrl.path, qUrl.token, questionBlob, { contentType: 'application/pdf' });
      if (aUrl && answerBlob) {
        await supabase.storage.from('pdf-history').uploadToSignedUrl(aUrl.path, aUrl.token, answerBlob, { contentType: 'application/pdf' });
      }

      await fetch('/api/save-exam-history', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          questionPdfPath: qUrl.path,
          answerPdfPath: aUrl?.path ?? null,
          title: titleSnapshot,
          passageExcerpt: passageText.slice(0, 150),
          passageFull: passageText,
          questionTypes: types,
          difficulty: diffLevel,
        }),
      });
    } catch {
      // 저장 실패해도 대량 생성 흐름은 계속
    }
  }, [validConfigs]);

  // ── 대량 생성 핸들러 ──
  const addBulkText = () => {
    if (bulkTexts.length < 10) {
      setBulkTexts(prev => [...prev, '']);
      setBulkTitles(prev => [...prev, '']);
      setBulkProgress(prev => [...prev, { status: 'idle' }]);
    }
  };
  const removeBulkText = (idx: number) => {
    if (bulkTexts.length > 1) {
      setBulkTexts(prev => prev.filter((_, i) => i !== idx));
      setBulkTitles(prev => prev.filter((_, i) => i !== idx));
      setBulkProgress(prev => prev.filter((_, i) => i !== idx));
    }
  };

  const handleBulkGenerate = async () => {
    const activeList = bulkTexts
      .map((t, i) => ({ text: t.trim(), idx: i }))
      .filter(({ text }) => text.length >= 50);
    if (activeList.length === 0 || validConfigs.length === 0) return;

    setBulkLoading(true);
    const progress: Array<{ status: 'idle' | 'loading' | 'success' | 'error'; message?: string }> =
      bulkTexts.map(() => ({ status: 'idle' }));
    setBulkProgress([...progress]);

    for (const { text, idx } of activeList) {
      progress[idx] = { status: 'loading', message: 'AI 생성 중...' };
      setBulkProgress([...progress]);

      try {
        const res = await fetch('/api/generate-exam-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            typeConfigs: validConfigs.map(c => ({ type: c.type, difficulty: c.difficulty, count: c.count })),
            academy_id: userId || undefined,
          }),
        });
        const json = await res.json() as { questions?: ExamQuestion[]; error?: string; required?: number; balance?: number; success?: boolean; shortfalls?: { type: string; label: string; requested: number; generated: number }[] };

        if (!res.ok || !json.success) {
          if (json.error === 'INSUFFICIENT_CON') {
            setConModal({ required: json.required ?? 0, balance: json.balance ?? 0 });
            progress[idx] = { status: 'error', message: 'CON 부족 — 중단됨' };
            setBulkProgress([...progress]);
            break;
          }
          progress[idx] = { status: 'error', message: json.error ?? '생성 실패' };
          setBulkProgress([...progress]);
          continue;
        }

        await autoSaveBulkExam(text, json.questions ?? [], bulkTitles[idx]);
        const shortfallNote = json.shortfalls && json.shortfalls.length > 0
          ? ` (⚠️ ${json.shortfalls.map(s => `${s.label} ${s.requested - s.generated}개 실패·환불됨`).join(', ')})`
          : '';
        progress[idx] = { status: 'success', message: `저장 완료${shortfallNote}` };
        setBulkProgress([...progress]);
      } catch {
        progress[idx] = { status: 'error', message: '오류 발생' };
        setBulkProgress([...progress]);
      }
    }

    setBulkLoading(false);
    notifyConBalanceChanged();
  };

  // ── 문제 생성 ──
  const handleGenerate = async () => {
    // 모든 지문 수집
    const allPassageTexts = [
      textToSend.trim(),
      ...extraPassages.map(p => (p.mode === 'text' ? p.text : p.ocrText).trim()),
    ].filter(t => t.length >= 50);

    if (validConfigs.length === 0 || allPassageTexts.length === 0) return;

    // 모의고사 탭과 동일한 이유로, 여러 지문을 한꺼번에 돌릴 때 중간에 CON이 모자라
    // 이미 성공한 결과까지 통째로 날아가지 않도록 요청 전에 예상 비용을 먼저 확인한다.
    const perPassageCost = validConfigs.reduce((sum, c) =>
      sum + (typePricing[c.type] ?? 0) * Math.max(1, Math.min(3, c.count)), 0)
      + (transformPassage ? (typePricing['passage_transform'] ?? 5) : 0);
    const estimatedTotalCost = perPassageCost * allPassageTexts.length;
    if (conBalance !== null && estimatedTotalCost > conBalance) {
      setConModal({ required: estimatedTotalCost, balance: conBalance });
      return;
    }

    const genStartedAt = Date.now();
    trackEvent('generation_clicked', { page: 'ai-questions', mode: 'input' });
    setLoading(true);
    setError(null);
    setQuestions(null);
    setRevealedAnswers(new Set());
    setSaveStatus('idle');

    const msgs = ['AI가 지문을 분석하고 있어요... 🤖', '수능 스타일 문제를 생성하고 있어요... ✍️', '선지와 해설을 작성하고 있어요... 📝', '거의 완성됐어요! 잠시만요... ✨'];
    let msgIdx = 0;
    setLoadingMsg(msgs[0]);
    msgIntervalRef.current = setInterval(() => { msgIdx = (msgIdx + 1) % msgs.length; setLoadingMsg(msgs[msgIdx]); }, 8000);

    genProgress.start(allPassageTexts.length);
    setGenProgressItems(allPassageTexts.map((_, i) => ({ label: `지문 ${i + 1}`, status: 'active' as const })));
    try {
      const questionSlots = new Array<ExamQuestion[]>(allPassageTexts.length).fill([]);
      // 변형 지문을 선택했다면 서버가 돌려준 변형된 지문을 저장/미리보기 전체에서 일관되게 쓴다.
      const usedPassageTexts = [...allPassageTexts];
      let completedCount = 0;
      const shortfallMsgs: string[] = [];
      const draftIds: string[] = [];
      if (allPassageTexts.length > 1) setLoadingMsg(`0/${allPassageTexts.length}개 지문 생성 중...`);
      const settled = await Promise.allSettled(
        allPassageTexts.map(async (passageText, pi) => {
          try {
            const res = await fetch('/api/generate-exam-questions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: passageText,
                typeConfigs: validConfigs.map(c => ({ type: c.type, difficulty: c.difficulty, count: c.count })),
                academy_id: userId || undefined,
                transformPassage,
              }),
            });
            const json = await res.json() as { questions?: ExamQuestion[]; error?: string; required?: number; balance?: number; shortfalls?: { type: string; label: string; requested: number; generated: number }[]; draftId?: string | null; usedText?: string };
            if (json.error === 'INSUFFICIENT_CON') { setConModal({ required: json.required ?? 0, balance: json.balance ?? 0 }); throw new Error('INSUFFICIENT_CON'); }
            if (!res.ok) throw new Error(json.error || '오류가 발생했습니다.');
            // 변형 지문을 선택했다면 서버가 돌려준 usedText(변형된 지문)를 미리보기/PDF에 사용한다.
            const shownText = json.usedText || passageText;
            usedPassageTexts[pi] = shownText;
            questionSlots[pi] = (json.questions ?? []).map(q => ({ ...q, _passageText: shownText, _passageNumber: pi + 1 }));
            if (json.draftId) draftIds.push(json.draftId);
            if (json.shortfalls && json.shortfalls.length > 0) {
              for (const s of json.shortfalls) {
                shortfallMsgs.push(`${pi + 1}번째 지문 · ${s.label} ${s.requested - s.generated}개 생성 실패 (CON 환불됨)`);
              }
            }
            completedCount++;
            genProgress.complete();
            setGenProgressItems(prev => prev.map((it, j) => j === pi ? { ...it, status: 'done' } : it));
            if (allPassageTexts.length > 1) setLoadingMsg(`${completedCount}/${allPassageTexts.length}개 지문 생성 완료...`);
          } catch (e) {
            setGenProgressItems(prev => prev.map((it, j) => j === pi ? { ...it, status: 'error' } : it));
            throw e;
          }
        })
      );
      const firstFailed = settled.find(r => r.status === 'rejected');
      if (firstFailed) {
        const msg = (firstFailed as PromiseRejectedResult).reason?.message;
        if (msg !== 'INSUFFICIENT_CON') throw new Error(msg || '오류가 발생했습니다.');
        trackEvent('generation_failed', { page: 'ai-questions', mode: 'input', reason: msg });
        return;
      }
      const allQuestions = questionSlots.flat();

      setOriginalPassageText(usedPassageTexts[0]);
      setQuestions(allQuestions);
      genProgress.finish();
      trackEvent('generation_completed', { page: 'ai-questions', mode: 'input', count: allQuestions.length, durationMs: Date.now() - genStartedAt });
      notifyConBalanceChanged();
      if (shortfallMsgs.length > 0) {
        alert(`일부 문제가 생성되지 않았습니다 (실패한 만큼 CON은 자동 환불되었습니다):\n\n${shortfallMsgs.join('\n')}\n\n해당 지문/유형만 다시 생성해주세요.`);
      }

      const typesArr = validConfigs.map(c => c.type);
      const diffLabel = validConfigs.map(c => c.difficulty).join(',');
      const titleSnapshot = pdfTitle;
      setInputDraftIds(draftIds);
      setTimeout(() => autoSaveExam(allQuestions, usedPassageTexts[0], typesArr, titleSnapshot, usedPassageTexts, diffLabel, draftIds), 800);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '오류가 발생했습니다.';
      setError(msg);
      trackEvent('generation_failed', { page: 'ai-questions', mode: 'input', reason: msg });
      genProgress.stop();
    } finally {
      if (msgIntervalRef.current) clearInterval(msgIntervalRef.current);
      setLoading(false);
    }
  };

  // ── 다운로드 ──
  const handleDownloadQuestion = async () => {
    if (!questions) return;
    setPdfLoading('문제');
    try {
      const sorted = sortQuestionsForPdf(questions);
      setPdfSortedQuestions(sorted);
      const blob = await generateQuestionPdfBlob(sorted, pdfTitle.trim(), originalPassageText);
      if (blob) triggerDownload(blob, `${pdfTitle.trim() || '수능형문제'}_문제.pdf`);
    } finally {
      setPdfLoading(false);
    }
  };

  const handleDownloadAnswer = async () => {
    if (!questions) return;
    setPdfLoading('답안');
    try {
      let sorted = pdfSortedQuestions;
      if (!sorted.length) {
        sorted = sortQuestionsForPdf(questions);
        setPdfSortedQuestions(sorted);
      }
      const blob = await buildAnswerPdfBlob(sorted, pdfTitle.trim());
      triggerDownload(blob, `${pdfTitle.trim() || '수능형문제'}_답안해설.pdf`);
    } finally {
      setPdfLoading(false);
    }
  };

  // ── 이력 다운로드/삭제 ──
  const downloadFromHistory = async (pdfPath: string, filename: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { alert('로그인이 필요합니다.'); return; }
    const res = await fetch('/api/get-signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
      body: JSON.stringify({ path: pdfPath }),
    });
    const json = await res.json() as { signedUrl?: string; error?: string };
    if (!res.ok || !json.signedUrl) {
      alert('다운로드 링크 생성에 실패했습니다.');
      return;
    }
    const blob = await fetch(json.signedUrl).then(r => r.blob());
    triggerDownload(blob, filename);
  };

  const downloadSelected = async () => {
    setBulkDownloading(true);
    const items = historyList.filter(i => selectedIds.has(i.id));
    for (const item of items) {
      const base = item._source === 'input'
        ? (item.title || '실전변형문제')
        : `${item.year}_${item.institution}`;
      if (item.question_pdf_path) {
        await downloadFromHistory(item.question_pdf_path, `${base}_문제.pdf`);
        await new Promise(r => setTimeout(r, 600));
      }
      if (item.answer_pdf_path) {
        await downloadFromHistory(item.answer_pdf_path, `${base}_답안해설.pdf`);
        await new Promise(r => setTimeout(r, 600));
      }
    }
    setBulkDownloading(false);
  };

  const deleteSelected = async () => {
    if (selectedIds.size === 0) return;
    if (!confirm(`선택한 ${selectedIds.size}개 항목을 삭제하시겠습니까?`)) return;
    setBulkDeleting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setBulkDeleting(false); alert('로그인이 필요합니다.'); return; }
      const inputIds = historyList.filter(i => selectedIds.has(i.id) && i._source === 'input').map(i => i.id);
      const mockIds = historyList.filter(i => selectedIds.has(i.id) && i._source === 'mock').map(i => i.id);
      const reqs = [];
      if (inputIds.length > 0) reqs.push(fetch('/api/delete-exam-history', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ ids: inputIds }) }));
      if (mockIds.length > 0) reqs.push(fetch('/api/delete-mock-exam-question-history', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ ids: mockIds }) }));
      await Promise.all(reqs);
      setSelectedIds(new Set());
      await fetchHistory();
    } finally {
      setBulkDeleting(false);
    }
  };

  const filteredHistory = historyList.filter(item => {
    if (!searchQuery) return true;
    // 목록에는 지문 전체를 내려받지 않으므로, 입력 중 실시간 필터는 제목/요약(excerpt) 기준으로
    // 좁혀본다. 지문 전체 텍스트 검색은 Enter/검색 버튼으로 서버(DB)에 다시 질의할 때 적용된다.
    if (item._source === 'input') return item.passage_excerpt?.includes(searchQuery) || item.title?.includes(searchQuery);
    return item.institution?.includes(searchQuery);
  });

  // ── 렌더링 ──
  return (
    <div className="min-h-screen bg-gray-50">
      {/* 헤더 */}
      <div className="mb-6">
        <h1 className="text-2xl font-black text-gray-900">🎯 실전 변형 문제</h1>
        <p className="text-sm text-gray-500 mt-1">수능/모의고사형 변형 문제를 AI로 즉시 생성합니다.</p>
      </div>

      {/* 메인 탭 */}
      <div className="flex gap-2 mb-6 border-b-2 border-slate-100">
        {([
          { key: 'input', label: '✏️ 직접 입력' },
          { key: 'mock',  label: '📖 모의고사 지문' },
          { key: 'history', label: '📋 생성 이력' },
        ] as const).map(tab => (
          <button key={tab.key} onClick={() => setActiveMainTab(tab.key)}
            className={`px-6 py-3 font-black text-base rounded-t-xl transition-all
              ${activeMainTab === tab.key ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-600'}`}>
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── 직접 입력 탭 ── */}
      {activeMainTab === 'input' && (
        <div>
          {/* 서브 탭 */}
          <div className="flex gap-2 mb-4">
            {([
              { key: 'generate', label: '✏️ 문제 생성' },
              { key: 'bulk',    label: '📦 문제 생성(대량)' },
            ] as const).map(sub => (
              <button key={sub.key} onClick={() => setInputSubTab(sub.key)}
                className={`px-5 py-2 font-black text-sm rounded-xl transition-all border-2
                  ${inputSubTab === sub.key ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-gray-200 text-gray-500 hover:border-indigo-300 hover:text-indigo-600'}`}>
                {sub.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── 단일 생성 서브탭 ── */}
      {activeMainTab === 'input' && inputSubTab === 'generate' && (
        <div className="space-y-6">

          {/* STEP 1 — 문제 제목 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-base font-black text-gray-800 mb-4">STEP 1 — 문제 제목</h2>
            <input
              type="text"
              value={pdfTitle}
              onChange={e => setPdfTitle(e.target.value)}
              placeholder="예) 2025 수능 34번 변형"
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
          </div>

          {/* STEP 2 — 지문 입력 (다중 지문 지원) */}
          <div className="space-y-3">
            <h2 className="text-base font-black text-gray-800">STEP 2 — 지문 입력</h2>
            {/* 지문 1 — 기존 UI */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-black text-gray-800">📄 지문 1</h2>
                <div className="flex gap-2">
                  {(['text', 'image'] as const).map(mode => (
                    <button key={mode} onClick={() => setInputMode(mode)}
                      className={`px-4 py-2 rounded-xl text-sm font-bold transition-all ${inputMode === mode ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                      {mode === 'text' ? '📝 직접 입력' : '📷 사진 등록'}
                    </button>
                  ))}
                </div>
              </div>
              {inputMode === 'text' ? (
                <textarea value={manualText} onChange={e => { setManualText(e.target.value); if (e.target.value.trim()) logPassageEnteredOnce('manual'); }}
                  placeholder="영어 지문을 여기에 입력하세요..." rows={8}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-none leading-relaxed" />
              ) : (
                <div className="space-y-4">
                  <div onDragOver={e => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${isDragging ? 'border-indigo-400 bg-indigo-50' : 'border-gray-200 hover:border-indigo-300 hover:bg-gray-50'}`}>
                    {imagePreview ? <img src={imagePreview} alt="preview" className="max-h-48 mx-auto rounded-lg object-contain" /> : (
                      <div className="text-gray-400"><div className="text-4xl mb-2">📷</div><p className="font-bold text-sm">클릭하거나 이미지를 드래그하세요</p><p className="text-xs mt-1">JPG, PNG, GIF, WebP (최대 10MB)</p></div>
                    )}
                  </div>
                  <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageFile(f); }} />
                  {imageFile && !ocrDone && (
                    <button onClick={runOcr} disabled={ocrLoading} className="w-full py-3 rounded-xl font-black text-sm bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-all">
                      {ocrLoading ? '🔍 텍스트 추출 중...' : '🔍 텍스트 추출 (OCR)'}
                    </button>
                  )}
                  {ocrDone && ocrText && (
                    <div className="space-y-2">
                      <p className="text-xs font-black text-green-600">✅ 텍스트 추출 완료</p>
                      <textarea value={ocrText} onChange={e => setOcrText(e.target.value)} rows={6}
                        className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-none" />
                    </div>
                  )}
                </div>
              )}
              <p className="mt-2 text-xs text-gray-400">{textToSend.length > 0 ? `${textToSend.length}자 입력됨` : '지문을 입력하세요 (최소 50자)'}</p>
            </div>

            {/* 추가 지문 카드 */}
            {extraPassages.map((ep, i) => (
              <div key={i} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-black text-gray-800">📄 지문 {i + 2}</h2>
                  <div className="flex items-center gap-2">
                    {(['text', 'image'] as const).map(mode => (
                      <button key={mode} onClick={() => setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, mode } : p))}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${ep.mode === mode ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                        {mode === 'text' ? '📝 직접 입력' : '📷 사진 등록'}
                      </button>
                    ))}
                    <button onClick={() => setExtraPassages(prev => prev.filter((_, j) => j !== i))}
                      className="text-xs font-black text-gray-400 hover:text-red-500 px-2 py-1 rounded-lg hover:bg-red-50 transition-all">✕ 제거</button>
                  </div>
                </div>
                {ep.mode === 'text' ? (
                  <textarea value={ep.text} onChange={e => setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, text: e.target.value } : p))}
                    placeholder="영어 지문을 여기에 입력하세요..." rows={6}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-none leading-relaxed" />
                ) : (
                  <div className="space-y-3">
                    <div onClick={() => { const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*'; input.onchange = async (ev) => { const f = (ev.target as HTMLInputElement).files?.[0]; if (!f) return; const reader = new FileReader(); reader.onloadend = () => setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, imageFile: f, imagePreview: reader.result as string, ocrDone: false, ocrText: '' } : p)); reader.readAsDataURL(f); }; input.click(); }}
                      className="border-2 border-dashed rounded-xl p-6 text-center cursor-pointer hover:border-indigo-300 hover:bg-gray-50 transition-all">
                      {ep.imagePreview ? <img src={ep.imagePreview} alt="preview" className="max-h-40 mx-auto rounded-lg object-contain" /> : (
                        <div className="text-gray-400"><div className="text-3xl mb-1">📷</div><p className="font-bold text-sm">클릭하여 이미지 등록</p></div>
                      )}
                    </div>
                    {ep.imageFile && !ep.ocrDone && (
                      <button disabled={ep.ocrLoading} onClick={async () => {
                        if (!ep.imageFile) return;
                        setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, ocrLoading: true } : p));
                        try {
                          const fd = new FormData(); fd.append('image', ep.imageFile);
                          const r = await fetch('/api/ocr', { method: 'POST', body: fd });
                          const json = await r.json() as { text?: string };
                          setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, ocrText: json.text || '', ocrDone: true, ocrLoading: false } : p));
                        } catch { setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, ocrLoading: false } : p)); }
                      }} className="w-full py-3 rounded-xl font-black text-sm bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-all">
                        {ep.ocrLoading ? '🔍 텍스트 추출 중...' : '🔍 텍스트 추출 (OCR)'}
                      </button>
                    )}
                    {ep.ocrDone && ep.ocrText && (
                      <div className="space-y-2">
                        <p className="text-xs font-black text-green-600">✅ 텍스트 추출 완료</p>
                        <textarea value={ep.ocrText} onChange={e => setExtraPassages(prev => prev.map((p, j) => j === i ? { ...p, ocrText: e.target.value } : p))} rows={5}
                          className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-none" />
                      </div>
                    )}
                  </div>
                )}
                <p className="mt-2 text-xs text-gray-400">{(ep.mode === 'text' ? ep.text : ep.ocrText).length}자 입력됨</p>
              </div>
            ))}

            {/* 지문 추가 버튼 */}
            {extraPassages.length < 4 && (
              <button onClick={() => setExtraPassages(prev => [...prev, { text: '', mode: 'text', ocrText: '', ocrDone: false, ocrLoading: false, imageFile: null, imagePreview: null }])}
                className="w-full py-3 border-2 border-dashed border-indigo-200 rounded-2xl text-sm font-black text-indigo-500 hover:border-indigo-400 hover:bg-indigo-50 transition-all">
                + 지문 추가 ({1 + extraPassages.length}/5)
              </button>
            )}
          </div>

          {/* STEP 3 — 원문 그대로 / 변형 지문으로 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-base font-black text-gray-800 mb-4">STEP 3 — 지문 사용 방식</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button onClick={() => setTransformPassage(false)}
                className={`text-left p-4 rounded-xl border-2 transition-all ${!transformPassage ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-gray-300'}`}>
                <p className="text-sm font-black text-gray-800">원문 그대로</p>
                <p className="text-xs text-gray-500 mt-1">입력하신 지문으로 유형이 생성됩니다. (CON 추가 없음)</p>
              </button>
              <button onClick={() => setTransformPassage(true)}
                className={`text-left p-4 rounded-xl border-2 transition-all ${transformPassage ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-gray-300'}`}>
                <p className="text-sm font-black text-gray-800">변형 지문으로</p>
                <p className="text-xs text-gray-500 mt-1">
                  변형된 지문으로 유형이 생성됩니다.
                  {' '}(지문당 {typePricing['passage_transform'] ?? 5}C 사용)
                </p>
              </button>
            </div>
          </div>

          {/* STEP 4 — 문제 유형 슬라이드 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            {/* 헤더 */}
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-black text-gray-800">STEP 4 — 문제 유형 설정</h2>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    const allEnabled = typeConfigs.every(c => c.enabled);
                    setTypeConfigs(prev => prev.map(c => ({ ...c, enabled: !allEnabled })));
                  }}
                  className="px-3 py-1.5 bg-gray-100 text-gray-600 text-xs font-black rounded-xl hover:bg-gray-200 transition-all">
                  {typeConfigs.every(c => c.enabled) ? '전체 해제' : '전체 선택'}
                </button>
                <button
                  onClick={addCustomConfig}
                  className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-black rounded-xl hover:bg-indigo-700 transition-all"
                >
                  + 유형 추가
                </button>
              </div>
            </div>

            {/* 일괄 설정 바 */}
            <div className="flex items-center justify-end gap-2 mb-3 px-3 py-2.5 bg-gray-50 rounded-xl border border-gray-200">
              <span className="text-xs font-black text-gray-500 flex-shrink-0 mr-1">일괄 설정</span>
              {/* 난이도 버튼 */}
              <div className="flex gap-1">
                {DIFF_OPTIONS.map(d => (
                  <button
                    key={d.key}
                    onClick={() => setBulkDifficulty(prev => prev === d.key ? '' : d.key)}
                    className={`flex flex-col items-center justify-center w-12 py-1.5 rounded-xl font-black text-[10px] transition-all border-2
                      ${bulkDifficulty === d.key
                        ? d.active
                        : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}
                  >
                    <span className="text-sm leading-none mb-0.5">{d.icon}</span>
                    <span className="text-[8px] font-bold opacity-60 leading-none mb-0.5">{d.sub}</span>
                    <span className="leading-none">{d.label}</span>
                  </button>
                ))}
              </div>
              {/* 수량 스피너 */}
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400 font-bold">수량</span>
                <button onClick={() => setBulkCount(v => v === '' ? 1 : Math.max(1, v - 1))}
                  className="w-6 h-6 rounded-lg bg-gray-200 hover:bg-gray-300 text-xs font-black flex items-center justify-center">−</button>
                <span className="w-5 text-center text-sm font-black text-indigo-700">{bulkCount}</span>
                <button onClick={() => setBulkCount(v => v === '' ? 1 : Math.min(3, v + 1))}
                  className="w-6 h-6 rounded-lg bg-gray-200 hover:bg-gray-300 text-xs font-black flex items-center justify-center">+</button>
              </div>
              {/* 적용 버튼 */}
              <button
                onClick={applyBulk}
                className="px-3 py-1.5 bg-indigo-100 text-indigo-700 text-xs font-black rounded-lg hover:bg-indigo-200 transition-all"
              >적용</button>
            </div>

            {/* 카드 목록 */}
            {!pricingLoaded ? (
              <div className="py-6 text-center text-sm text-gray-400 font-bold">유형 불러오는 중...</div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={typeConfigs.map(c => c.id)} strategy={verticalListSortingStrategy}>
                  <div className="space-y-2">
                    {typeConfigs.map(cfg => (
                      <SortableTypeCard
                        key={cfg.id}
                        cfg={cfg}
                        onUpdate={updateConfig}
                        onRemove={removeConfig}
                        cost={typePricing[cfg.type]}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}

          </div>

          {/* STEP 5 — PDF 배치 선택 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <h2 className="text-base font-black text-gray-800 mb-3">STEP 5 — PDF 문제 배치</h2>
            <div className="flex gap-2">
              {([
                { key: 'passage', label: '지문별', desc: 'A지문 → B지문 순서' },
                { key: 'type',    label: '유형별', desc: '어법 → 어휘 → 빈칸 순서' },
                { key: 'random',  label: '무작위', desc: '지문·유형 모두 섞기' },
              ] as const).map(({ key, label, desc }) => (
                <button key={key} type="button" onClick={() => setPdfLayout(key)}
                  className={`flex-1 py-2.5 px-3 rounded-xl border-2 text-xs font-black transition-all text-center ${
                    pdfLayout === key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-500 border-gray-200 hover:border-indigo-300 hover:text-indigo-600'
                  }`}>
                  <div>{label}</div>
                  <div className={`text-[10px] mt-0.5 font-medium ${pdfLayout === key ? 'text-indigo-200' : 'text-gray-400'}`}>{desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* CON 차감 안내 */}
          {(() => {
            const passageCount = 1 + extraPassages.length;
            const defaultPrice = aiPrice ?? 20;
            const typeCon = validConfigs.reduce((s, c) => s + (typePricing[c.type] ?? defaultPrice) * c.count, 0);
            const transformCon = transformPassage ? (typePricing['passage_transform'] ?? 5) : 0;
            const conPerPassage = typeCon + transformCon;
            const totalCon = passageCount * conPerPassage;
            if (totalCon <= 0 || validConfigs.length === 0) return null;
            return (
              <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-800 font-bold text-center space-y-1">
                {transformPassage && (
                  <p className="text-xs text-amber-700">변형 지문 설정: 지문당 {transformCon}C 사용</p>
                )}
                <p>지문당 {conPerPassage} CON × {passageCount}지문</p>
                <p>총 <span className="font-black text-amber-900">{totalCon.toLocaleString()} CON</span> 차감 예정</p>
                <p className="text-xs text-amber-600 font-medium">생성되는 유형이 많을수록 시간이 더 소요됩니다.</p>
              </div>
            );
          })()}

          {/* 생성 버튼 */}
          <button
            onClick={handleGenerate}
            disabled={loading || textToSend.trim().length < 50 || validConfigs.length === 0}
            className="w-full py-4 rounded-2xl font-black text-base bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            {loading ? loadingMsg : 'AI 문제 생성하기'}
          </button>
          {loading && (
            <div className="mt-3">
              <GenerationProgressCard icon="🎯" title="실전 변형 문제를 생성하고 있습니다." percent={genProgress.percent} items={genProgressItems} />
            </div>
          )}

          {/* 에러 */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm font-bold text-red-600">
              ⚠️ {error}
            </div>
          )}

          {/* 결과 */}
          {questions && questions.length > 0 && (
            <div className="space-y-6">
              {/* 저장 상태 */}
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
                        const allPassages = [...new Set(
                          [...questions].sort((a, b) => (a._passageNumber ?? 0) - (b._passageNumber ?? 0)).map(q => q._passageText ?? '')
                        )].filter(Boolean);
                        const typesArr = [...new Set(questions.map(q => q.type))];
                        const diffLabel = validConfigs.map(c => c.difficulty).join(',');
                        autoSaveExam(questions, allPassages[0] ?? originalPassageText, typesArr, pdfTitle, allPassages.length > 0 ? allPassages : [originalPassageText], diffLabel, inputDraftIds);
                      }}
                      className="px-3 py-1 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all"
                    >
                      🔄 다시 저장
                    </button>
                  </>
                )}
              </div>

              {/* 문제 카드 */}
              <div id="exam-print-area" className="space-y-6">
                {questions.map((q, idx) => {
                  const typeOpt = QUESTION_TYPE_OPTIONS.find(o => o.key === q.type);
                  const isRevealed = revealedAnswers.has(idx);
                  const answerDisplay = (q.type === 'grammar' || q.type === 'vocab_paraphrase' || q.type === 'flow') ? CIRCLE_NUMS[q.answer - 1] : (q.type === 'sentence_order' ? ((q.choices ?? [])[q.answer - 1]?.text ?? `${q.answer}번`) : `${q.answer}번`);
                  return (
                    <div key={idx} id={`exam-q-${idx}`} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
                      {/* 카드 헤더 */}
                      <div className="flex items-center gap-3 mb-4">
                        <span className={`text-xs font-black px-3 py-1 rounded-full border ${typeOpt?.color ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
                          {typeOpt?.label ?? q.type}
                        </span>
                        <span className="text-base font-black text-gray-800">문제 {idx + 1}</span>
                      </div>

                      {/* vocab_paraphrase: 낱말 쓰임 — 지시문 → 지문(①~⑤) → 선지 */}
                      {q.type === 'vocab_paraphrase' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {renderPassageWithCircles(q.modified_passage, q.choices)}
                            </div>
                          )}
                        </>
                      )}

                      {/* summary: [질문] + [원본 지문] + [요약문박스] */}
                      {q.type === 'summary' && (() => {
                        const parts = q.question_text.split('\n\n');
                        const instruction = parts[0]?.trim() || '';
                        const summaryText = parts.slice(1).join('\n\n').replace(/^\[요약문\]\s*/i, '').trim();
                        const passageToShow = q._passageText || originalPassageText;
                        return (
                          <>
                            <p className="text-sm font-bold text-gray-800 mb-3 whitespace-pre-wrap">{instruction}</p>
                            {passageToShow && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                                {passageToShow}
                              </div>
                            )}
                            {summaryText && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4">
                                <p className="text-xs font-black text-slate-400 mb-2">[요약문]</p>
                                <p className="text-sm text-slate-700 font-medium whitespace-pre-wrap">{summaryText}</p>
                              </div>
                            )}
                          </>
                        );
                      })()}

                      {/* topic_title: [질문] + [원본 지문] */}
                      {q.type === 'topic_title' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {(q._passageText || originalPassageText) && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {q._passageText || originalPassageText}
                            </div>
                          )}
                        </>
                      )}
                      {/* content_match / content_mismatch: [질문] + [원본 지문] */}
                      {(q.type === 'content_match' || q.type === 'content_mismatch') && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {(q._passageText || originalPassageText) && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {q._passageText || originalPassageText}
                            </div>
                          )}
                        </>
                      )}
                      {/* grammar: [질문] + [지문 ①②③④⑤] */}
                      {q.type === 'grammar' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {renderPassageWithCircles(q.modified_passage.replace(/\[([^\]]+)\]/g, '$1'), q.choices, false)}
                            </div>
                          )}
                        </>
                      )}
                      {/* vocab_blank: [질문] / [(a)(b) 지문] — 순서 고정 */}
                      {q.type === 'vocab_blank' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-6 leading-relaxed">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6 text-sm text-slate-700 leading-relaxed font-medium whitespace-pre-wrap">
                              {renderVocabBlankPassage(q.modified_passage)}
                            </div>
                          )}
                        </>
                      )}
                      {/* fill_blank: [질문] + [빈칸 지문] */}
                      {q.type === 'fill_blank' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {q.modified_passage}
                            </div>
                          )}
                        </>
                      )}

                      {/* sentence_insertion: [지시문 + 주어진 문장] + [①~⑤ 삽입 지문] */}
                      {q.type === 'sentence_insertion' && (() => {
                        const parts = q.question_text.split('[주어진 문장]');
                        const instruction = parts[0].trim();
                        const givenSentence = (parts[1] ?? '').trim();
                        return (
                          <>
                            <div className="text-sm font-bold text-gray-800 mb-3 leading-relaxed">{instruction}</div>
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4">
                              <p className="text-xs font-black text-slate-400 mb-2">[주어진 문장]</p>
                              <p className="text-sm font-medium text-slate-700 leading-relaxed">{givenSentence}</p>
                            </div>
                            {q.modified_passage && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed font-medium">
                                {renderSentenceInsertionPassage(q.modified_passage)}
                              </div>
                            )}
                          </>
                        );
                      })()}

                      {/* flow: [질문] + [①~⑤ 문장 지문] */}
                      {q.type === 'flow' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed font-medium">
                              {renderFlowPassage(q.modified_passage)}
                            </div>
                          )}
                        </>
                      )}

                      {/* phrase_meaning: [질문] + [밑줄 지문] */}
                      {q.type === 'phrase_meaning' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                            {q.question_text}
                          </div>
                          {q.modified_passage && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">
                              {renderWithUnderline(q.modified_passage)}
                            </div>
                          )}
                        </>
                      )}

                      {/* sentence_order: [질문] + [주어진 글 + (A)(B)(C) 단락] */}
                      {q.type === 'sentence_order' && (() => {
                        // AI가 question_text에 지문까지 넣는 경우 방어: [주어진 글] 이전 지시문만 추출
                        const instruction = q.question_text.split('[주어진 글]')[0].trim();
                        // modified_passage 우선, 없으면 question_text에서 파싱
                        const raw = q.modified_passage || q.question_text;
                        const passage = raw ?? '';
                        const givenMatch = passage.match(/\[주어진 글\]\s*([\s\S]*?)(?=\(A\))/);
                        const aMatch = passage.match(/\(A\)\s*([\s\S]*?)(?=\(B\))/);
                        const bMatch = passage.match(/\(B\)\s*([\s\S]*?)(?=\(C\))/);
                        const cMatch = passage.match(/\(C\)\s*([\s\S]*?)$/);
                        return (
                          <>
                            <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed">
                              {instruction}
                            </div>
                            {givenMatch && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-3">
                                <p className="text-xs font-black text-slate-400 mb-2">[주어진 글]</p>
                                <p className="text-sm text-slate-700 font-medium leading-relaxed" style={{textAlign:'justify',wordBreak:'break-word'}}>{givenMatch[1].trim()}</p>
                              </div>
                            )}
                            {[['A', aMatch], ['B', bMatch], ['C', cMatch]].map(([label, match]) => match && (
                              <div key={label as string} className="bg-white border border-slate-200 rounded-xl p-4 mb-3">
                                <p className="text-xs font-black text-indigo-500 mb-2">({label})</p>
                                <p className="text-sm text-slate-700 font-medium leading-relaxed" style={{textAlign:'justify',wordBreak:'break-word'}}>{(match as RegExpMatchArray)[1].trim()}</p>
                              </div>
                            ))}
                          </>
                        );
                      })()}

                      {/* 문제 지시문 (아래 유형은 위에서 이미 처리) */}
                      {q.type !== 'vocab_paraphrase' && q.type !== 'summary' && q.type !== 'vocab_blank' && q.type !== 'topic_title' && q.type !== 'grammar' && q.type !== 'fill_blank' && q.type !== 'flow' && q.type !== 'phrase_meaning' && q.type !== 'sentence_order' && q.type !== 'sentence_insertion' && q.type !== 'content_match' && q.type !== 'content_mismatch' && (
                        <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">
                          {q.question_text}
                        </div>
                      )}

                      {/* 선지 */}
                      {q.type !== 'flow' && q.type !== 'grammar' && q.type !== 'sentence_insertion' && (
                        <div className="space-y-2.5 mb-5">
                          {(q.choices ?? []).map((c, ci) => {
                            const isCorrect = isRevealed && (c.number === q.answer || ci + 1 === q.answer);
                            return (
                              <div key={ci}
                                className={`flex gap-3 items-start p-3 rounded-xl transition-all
                                  ${isCorrect
                                    ? 'bg-indigo-50 border border-indigo-200'
                                    : 'bg-gray-50 border border-transparent'}`}>
                                {(q.type === 'grammar' || q.type === 'vocab_paraphrase') ? (
                                  renderGrammarChoice(c.text, isCorrect, c.number)
                                ) : (q.type === 'sentence_order' || q.type === 'sentence_insertion') ? (
                                  <span className={`text-sm leading-relaxed font-medium
                                    ${isCorrect ? 'font-black text-indigo-700' : 'text-gray-700'}`}>
                                    {c.text}
                                  </span>
                                ) : (
                                  <>
                                    <span className={`font-black flex-shrink-0 text-sm pt-0.5 min-w-[20px]
                                      ${isCorrect ? 'text-indigo-600' : 'text-gray-600'}`}>
                                      {CIRCLE_NUMS[ci]}
                                    </span>
                                    <span className={`text-sm leading-relaxed
                                      ${isCorrect ? 'font-black text-indigo-700' : 'font-medium text-gray-700'}`}>
                                      {c.text}
                                    </span>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* 정답/해설 토글 */}
                      <div className="exam-answer">
                        <button
                          onClick={() => {
                            setRevealedAnswers(prev => {
                              const next = new Set(prev);
                              if (next.has(idx)) next.delete(idx); else next.add(idx);
                              return next;
                            });
                          }}
                          className="text-xs font-black text-indigo-600 hover:text-indigo-800 transition-all border border-indigo-200 px-3 py-1.5 rounded-lg hover:bg-indigo-50"
                        >
                          {isRevealed ? '🙈 정답/해설 숨기기' : '✅ 정답/해설 보기'}
                        </button>
                        {isRevealed && (
                          <div className="mt-3 bg-indigo-50 border border-indigo-200 rounded-xl p-4 space-y-3">
                            <p className="text-sm font-black text-indigo-700">정답: {answerDisplay}</p>
                            <div className="border-t border-indigo-200 pt-3">
                              <p className="text-xs font-black text-indigo-500 mb-1">해설</p>
                              <p className="text-sm font-medium text-slate-800 leading-relaxed whitespace-pre-wrap">
                                {q.explanation || '해설 데이터가 없습니다.'}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 문제 품질 평가 */}
                      {(() => {
                        const rKey = String(idx);
                        const rated = questionRatings[rKey];
                        return (
                          <div className="mt-4 pt-3 border-t border-gray-100 flex items-center gap-3">
                            <span className="text-xs font-black text-gray-400">문제 품질</span>
                            <button
                              disabled={!!rated}
                              onClick={() => handleRateQuestion(idx, 'good', q, ratingHistoryId, questionRatings, setQuestionRatings, typePricing[q.type] ?? aiPrice ?? 20)}
                              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black transition-all border
                                ${rated === 'good' ? 'bg-emerald-500 text-white border-emerald-500' : 'border-gray-200 text-gray-400 hover:border-emerald-400 hover:text-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed'}`}
                            >
                              👍 좋아요
                            </button>
                            <button
                              disabled={!!rated}
                              onClick={() => handleRateQuestion(idx, 'bad', q, ratingHistoryId, questionRatings, setQuestionRatings, typePricing[q.type] ?? aiPrice ?? 20)}
                              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black transition-all border
                                ${rated === 'bad' ? 'bg-rose-500 text-white border-rose-500' : 'border-gray-200 text-gray-400 hover:border-rose-400 hover:text-rose-600 disabled:opacity-40 disabled:cursor-not-allowed'}`}
                            >
                              👎 신고
                            </button>
                            {rated === 'bad' && <span className="text-xs font-bold text-rose-500">신고가 접수되었습니다. 검토 후 CON이 환불됩니다.</span>}
                            {rated === 'good' && <span className="text-xs font-bold text-emerald-600">감사합니다!</span>}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── 대량 생성 서브탭 ── */}
      {activeMainTab === 'input' && inputSubTab === 'bulk' && (
        <div className="space-y-6">

          {/* 지문 입력 카드들 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-black text-gray-800">📄 지문 입력 <span className="text-sm font-bold text-gray-400">(최대 10개)</span></h2>
              <button
                onClick={addBulkText}
                disabled={bulkTexts.length >= 10}
                className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-black rounded-xl hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                + 지문 추가
              </button>
            </div>
            <div className="space-y-4">
              {bulkTexts.map((text, idx) => {
                const prog = bulkProgress[idx] ?? { status: 'idle' };
                return (
                  <div key={idx} className={`rounded-2xl border-2 p-4 transition-all
                    ${prog.status === 'success' ? 'border-green-200 bg-green-50/30' :
                      prog.status === 'error'   ? 'border-red-200 bg-red-50/30' :
                      prog.status === 'loading' ? 'border-indigo-200 bg-indigo-50/30' :
                      'border-gray-100 bg-white'}`}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-black text-gray-500">지문 {idx + 1}</span>
                      <div className="flex items-center gap-2">
                        {/* 상태 뱃지 */}
                        {prog.status === 'idle' && (
                          <span className="text-[11px] font-bold text-gray-400 px-2 py-0.5 bg-gray-100 rounded-full">대기중</span>
                        )}
                        {prog.status === 'loading' && (
                          <span className="text-[11px] font-bold text-indigo-600 px-2 py-0.5 bg-indigo-100 rounded-full animate-pulse">AI 생성 중...</span>
                        )}
                        {prog.status === 'success' && (
                          <span className="text-[11px] font-bold text-green-700 px-2 py-0.5 bg-green-100 rounded-full">✓ {prog.message}</span>
                        )}
                        {prog.status === 'error' && (
                          <span className="text-[11px] font-bold text-red-600 px-2 py-0.5 bg-red-100 rounded-full">✗ {prog.message}</span>
                        )}
                        {/* 삭제 버튼 */}
                        {bulkTexts.length > 1 && !bulkLoading && (
                          <button
                            onClick={() => removeBulkText(idx)}
                            className="text-gray-300 hover:text-red-400 text-base font-black leading-none transition-all"
                          >✕</button>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={bulkTitles[idx] ?? ''}
                      onChange={e => {
                        const next = [...bulkTitles];
                        next[idx] = e.target.value;
                        setBulkTitles(next);
                      }}
                      disabled={bulkLoading}
                      placeholder="제목 (선택) — 비워두면 지문 앞부분이 제목으로 저장됩니다"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2 text-sm font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 mb-2 disabled:bg-gray-50 disabled:text-gray-500"
                    />
                    <textarea
                      value={text}
                      onChange={e => {
                        const next = [...bulkTexts];
                        next[idx] = e.target.value;
                        setBulkTexts(next);
                      }}
                      disabled={bulkLoading}
                      placeholder="영어 지문을 여기에 입력하세요... (최소 50자)"
                      rows={5}
                      className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-none leading-relaxed disabled:bg-gray-50 disabled:text-gray-500"
                    />
                    <p className="mt-1 text-[11px] text-gray-400">
                      {text.trim().length > 0
                        ? text.trim().length < 50
                          ? `${text.trim().length}자 — 50자 이상 입력하세요`
                          : `${text.trim().length}자`
                        : '지문을 입력하세요 (최소 50자)'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 문제 유형 설정 (공유) */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-black text-gray-800">📌 문제 유형 설정</h2>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    const allEnabled = typeConfigs.every(c => c.enabled);
                    setTypeConfigs(prev => prev.map(c => ({ ...c, enabled: !allEnabled })));
                  }}
                  className="px-3 py-1.5 bg-gray-100 text-gray-600 text-xs font-black rounded-xl hover:bg-gray-200 transition-all">
                  {typeConfigs.every(c => c.enabled) ? '전체 해제' : '전체 선택'}
                </button>
                <button
                  onClick={addCustomConfig}
                  className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-black rounded-xl hover:bg-indigo-700 transition-all"
                >
                  + 유형 추가
                </button>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 mb-3 px-3 py-2.5 bg-gray-50 rounded-xl border border-gray-200">
              <span className="text-xs font-black text-gray-500 flex-shrink-0 mr-1">일괄 설정</span>
              <div className="flex gap-1">
                {DIFF_OPTIONS.map(d => (
                  <button key={d.key}
                    onClick={() => setBulkDifficulty(prev => prev === d.key ? '' : d.key)}
                    className={`flex flex-col items-center justify-center w-12 py-1.5 rounded-xl font-black text-[10px] transition-all border-2
                      ${bulkDifficulty === d.key ? d.active : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}>
                    <span className="text-sm leading-none mb-0.5">{d.icon}</span>
                    <span className="text-[8px] font-bold opacity-60 leading-none mb-0.5">{d.sub}</span>
                    <span className="leading-none">{d.label}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400 font-bold">수량</span>
                <button onClick={() => setBulkCount(v => v === '' ? 1 : Math.max(1, v - 1))}
                  className="w-6 h-6 rounded-lg bg-gray-200 hover:bg-gray-300 text-xs font-black flex items-center justify-center">−</button>
                <span className="w-5 text-center text-sm font-black text-indigo-700">{bulkCount}</span>
                <button onClick={() => setBulkCount(v => v === '' ? 1 : Math.min(3, v + 1))}
                  className="w-6 h-6 rounded-lg bg-gray-200 hover:bg-gray-300 text-xs font-black flex items-center justify-center">+</button>
              </div>
              <button onClick={applyBulk}
                className="px-3 py-1.5 bg-indigo-100 text-indigo-700 text-xs font-black rounded-lg hover:bg-indigo-200 transition-all">적용</button>
            </div>
            {!pricingLoaded ? (
              <div className="py-6 text-center text-sm text-gray-400 font-bold">유형 불러오는 중...</div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={typeConfigs.map(c => c.id)} strategy={verticalListSortingStrategy}>
                  <div className="space-y-2">
                    {typeConfigs.map(cfg => (
                      <SortableTypeCard key={cfg.id} cfg={cfg} onUpdate={updateConfig} onRemove={removeConfig} cost={mockTypePricing[cfg.type] ?? typePricing[cfg.type]} />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
            <p className="mt-2 text-[11px] text-gray-400">
              체크된 유형 {validConfigs.length}개 · 지문당 {validConfigs.reduce((s, c) => s + c.count, 0)}문제 생성 예정
            </p>
          </div>

          {/* CON 안내 */}
          {(() => {
            const defaultPrice = aiPrice ?? 20;
            const conPerPassage = validConfigs.reduce((s, c) => s + (typePricing[c.type] ?? defaultPrice) * c.count, 0);
            const validBulkCount = bulkTexts.filter(t => t.trim().length >= 50).length;
            if (conPerPassage <= 0 || validBulkCount === 0) return null;
            return (
              <div className="px-4 py-3 bg-yellow-50 border border-yellow-200 rounded-2xl space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm">⭐</span>
                  <span className="text-xs font-black text-yellow-700">지문당 {conPerPassage} CON · {validBulkCount}개 지문</span>
                </div>
                <p className="text-xs font-black text-yellow-800 ml-6">
                  <span className="text-yellow-900">총 {(conPerPassage * validBulkCount).toLocaleString()} CON</span> 차감 예정
                </p>
                <p className="text-[11px] text-yellow-600 ml-6">⏱ 지문 수에 비례해 시간이 소요됩니다 (순차 생성)</p>
              </div>
            );
          })()}

          {/* 생성 버튼 */}
          <button
            onClick={handleBulkGenerate}
            disabled={
              bulkLoading ||
              validConfigs.length === 0 ||
              bulkTexts.filter(t => t.trim().length >= 50).length === 0
            }
            className="w-full py-4 rounded-2xl font-black text-base bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            {bulkLoading
              ? `순차 생성 중... (${bulkProgress.filter(p => p.status === 'success' || p.status === 'error').length}/${bulkTexts.filter(t => t.trim().length >= 50).length})`
              : `🤖 순차 생성 시작 (${bulkTexts.filter(t => t.trim().length >= 50).length}개 지문)`}
          </button>

          {/* 완료 후 안내 */}
          {!bulkLoading && bulkProgress.some(p => p.status === 'success') && (
            <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm font-bold text-green-700">
              ✅ 생성 완료! <button onClick={() => setActiveMainTab('history')} className="underline ml-1">생성 이력 탭</button>에서 다운로드하세요.
            </div>
          )}
        </div>
      )}

      {/* ── 모의고사 지문 탭 ── */}
      {activeMainTab === 'mock' && (
        <div className="space-y-6">
          {/* STEP 1 — 문제 제목 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-base font-black text-gray-800 mb-4">STEP 1 — 문제 제목</h2>
            <input type="text" value={mockPdfTitle} onChange={e => setMockPdfTitle(e.target.value)} placeholder="예: 2024 수능 18번 변형"
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-300" />
          </div>

          {/* STEP 2 — 기출 지문 선택 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-black text-gray-800">STEP 2 — 기출 지문 선택</h2>
              {autoSampleRequested && (
                <button onClick={startQuickSample} disabled={quickSampleActive || mockGrades.length === 0}
                  className="px-3 py-1.5 rounded-lg text-xs font-black bg-violet-50 text-violet-600 border border-violet-200 hover:bg-violet-100 transition-all disabled:opacity-50">
                  {quickSampleActive ? '⏳ 샘플 불러오는 중...' : '🎲 샘플 지문으로 빠르게 체험하기'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
              {[
                { label: '학년', value: mockSelectedGrade, onChange: setMockSelectedGrade, disabled: false, options: mockGrades.map(g => ({ value: g, label: g })) },
                { label: '년도', value: mockSelectedYear, onChange: setMockSelectedYear, disabled: !mockSelectedGrade, options: mockYears.map(y => ({ value: String(y), label: `${y}년` })) },
                { label: '시험명/기관', value: mockSelectedInstitution, onChange: setMockSelectedInstitution, disabled: !mockSelectedYear, options: mockInstitutions.map(i => ({ value: i, label: i })) },
              ].map(({ label, value, onChange, disabled, options }) => (
                <div key={label}>
                  <label className="block text-xs font-black text-gray-400 mb-1.5">{label}</label>
                  <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-bold bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-50">
                    <option value="">선택</option>
                    {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {mockSelectedInstitution && (
              <div className="mb-4">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-black text-gray-400">문제 번호 <span className="text-gray-300 font-normal">(복수 선택 가능)</span></label>
                  {mockSelectedNumbers.length > 0 && (
                    <button onClick={() => { setMockSelectedNumbers([]); setMockPassageMap({}); }}
                      className="text-xs font-black text-gray-400 hover:text-red-400 transition-all">전체 해제</button>
                  )}
                </div>
                {mockQuestionEntries.length === 0 ? (
                  <p className="text-sm text-gray-400">등록된 문제가 없습니다.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {mockQuestionEntries.map(entry => {
                      const nStr = String(entry.question_number);
                      const key = mockKey(mockSelectedYear, mockSelectedGrade, mockSelectedInstitution, nStr);
                      const isSelected = mockSelectedNumbers.includes(key);
                      const isLoading = mockLoadingNumbers.has(key);
                      const label = (() => {
                        const g = entry.question_group;
                        if (!g) return `${entry.question_number}번`;
                        if (g.includes('-')) {
                          const [s, e] = g.split('-').map(Number);
                          return Array.from({ length: e - s + 1 }, (_, i) => s + i).join('·') + '번';
                        }
                        if (g.includes(',')) return g.split(',').map((x: string) => x.trim()).join('·') + '번';
                        return `${entry.question_number}번`;
                      })();
                      return (
                        <button key={nStr} onClick={() => toggleMockNumber(nStr)} disabled={isLoading}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border-2 transition-all ${
                            isSelected ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:border-indigo-300 hover:text-indigo-600'
                          } ${isLoading ? 'opacity-50 cursor-wait' : ''}`}>
                          {isLoading ? '...' : label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {!mockSelectedYear && <p className="text-sm text-gray-400 font-medium">년도를 선택하면 학년, 시험명/기관, 문제번호를 차례로 선택할 수 있습니다.</p>}
            {mockSortedSelectedNumbers.length > 0 && (
              <div className="mt-2 space-y-3">
                {mockSortedSelectedNumbers.map(key => {
                  const { year, grade, institution, num } = parseMockKey(key);
                  // 문제 그룹(예: 41-42번 묶음) 라벨은 현재 화면에 로드된 시험(mockQuestionEntries)에
                  // 대해서만 조회 가능 — 다른 시험에서 선택한 항목은 우연히 같은 번호와
                  // 혼동되지 않도록 현재 필터와 정확히 일치할 때만 사용한다.
                  const isCurrentExam = year === mockSelectedYear && grade === mockSelectedGrade && institution === mockSelectedInstitution;
                  const entry = isCurrentExam ? mockQuestionEntries.find(e => String(e.question_number) === num) : undefined;
                  const numberLabel = (() => {
                    if (!entry?.question_group) return `${num}번 지문 미리보기`;
                    const g = entry.question_group;
                    if (g.includes('-')) { const [s, e2] = g.split('-').map(Number); return Array.from({ length: e2 - s + 1 }, (_, i) => s + i).join('·') + '번 지문 미리보기'; }
                    if (g.includes(',')) return g.split(',').map((x: string) => x.trim()).join('·') + '번 지문 미리보기';
                    return `${num}번 지문 미리보기`;
                  })();
                  return (
                    <div key={key} className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-black text-slate-400 bg-slate-200 px-1.5 py-0.5 rounded">{mockExamLabel(year, institution)}</span>
                          <p className="text-xs font-black text-slate-500">{numberLabel}</p>
                        </div>
                        <button onClick={() => removeMockSelection(key)} className="text-xs text-gray-400 hover:text-red-400 font-black transition-all">✕</button>
                      </div>
                      {mockLoadingNumbers.has(key) ? (
                        <p className="text-sm text-gray-400 animate-pulse">지문 불러오는 중...</p>
                      ) : mockPassageMap[key] ? (
                        <p className="text-sm text-slate-700 font-medium leading-relaxed select-none" style={{ textAlign: 'justify', wordBreak: 'break-word' }} onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}>{mockPassageMap[key]}</p>
                      ) : (
                        <p className="text-sm text-gray-400">지문 없음</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* STEP 3 — 원문 그대로 / 변형 지문으로 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-base font-black text-gray-800 mb-4">STEP 3 — 지문 사용 방식</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button onClick={() => setMockTransformPassage(false)}
                className={`text-left p-4 rounded-xl border-2 transition-all ${!mockTransformPassage ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-gray-300'}`}>
                <p className="text-sm font-black text-gray-800">원문 그대로</p>
                <p className="text-xs text-gray-500 mt-1">입력하신 지문으로 유형이 생성됩니다. (CON 추가 없음)</p>
              </button>
              <button onClick={() => setMockTransformPassage(true)}
                className={`text-left p-4 rounded-xl border-2 transition-all ${mockTransformPassage ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-gray-300'}`}>
                <p className="text-sm font-black text-gray-800">변형 지문으로</p>
                <p className="text-xs text-gray-500 mt-1">
                  변형된 지문으로 유형이 생성됩니다.
                  {' '}(지문당 {mockTypePricing['passage_transform'] ?? 5}C 사용)
                </p>
              </button>
            </div>
          </div>

          {/* STEP 4 — 문제 유형 설정 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-black text-gray-800">STEP 4 — 문제 유형 설정</h2>
              <div className="flex gap-2">
                <button onClick={() => { const allEnabled = typeConfigs.every(c => c.enabled); setTypeConfigs(prev => prev.map(c => ({ ...c, enabled: !allEnabled }))); }}
                  className="px-3 py-1.5 bg-gray-100 text-gray-600 text-xs font-black rounded-xl hover:bg-gray-200 transition-all">
                  {typeConfigs.every(c => c.enabled) ? '전체 해제' : '전체 선택'}
                </button>
                <button onClick={addCustomConfig} className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-black rounded-xl hover:bg-indigo-700 transition-all">+ 유형 추가</button>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 mb-3 px-3 py-2.5 bg-gray-50 rounded-xl border border-gray-200">
              <span className="text-xs font-black text-gray-500 flex-shrink-0 mr-1">일괄 설정</span>
              <div className="flex gap-1">
                {DIFF_OPTIONS.map(d => (
                  <button key={d.key} onClick={() => setBulkDifficulty(prev => prev === d.key ? '' : d.key)}
                    className={`flex flex-col items-center justify-center w-12 py-1.5 rounded-xl font-black text-[10px] transition-all border-2 ${bulkDifficulty === d.key ? d.active : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}>
                    <span className="text-sm leading-none mb-0.5">{d.icon}</span>
                    <span className="text-[8px] font-bold opacity-60 leading-none mb-0.5">{d.sub}</span>
                    <span>{d.label}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 ml-1">
                {[1, 2, 3].map(n => (
                  <button key={n} onClick={() => setBulkCount(prev => prev === n ? '' : n)}
                    className={`w-8 h-8 rounded-lg text-xs font-black border-2 transition-all ${bulkCount === n ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>{n}</button>
                ))}
              </div>
              <button onClick={applyBulk} disabled={bulkDifficulty === '' && bulkCount === ''}
                className="ml-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-black rounded-xl hover:bg-indigo-700 disabled:opacity-40 transition-all">적용</button>
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={typeConfigs.map(c => c.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-2">
                  {typeConfigs.map(cfg => <SortableTypeCard key={cfg.id} cfg={cfg} onUpdate={updateConfig} onRemove={removeConfig} cost={mockTypePricing[cfg.type] ?? typePricing[cfg.type]} />)}
                </div>
              </SortableContext>
            </DndContext>
          </div>

          {/* STEP 5 — PDF 문제 배치 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-base font-black text-gray-800 mb-4">STEP 5 — PDF 문제 배치</h2>
            <div className="flex gap-2">
              {([
                { key: 'passage', label: '지문별', desc: 'A지문 → B지문 순서' },
                { key: 'type',    label: '유형별', desc: '어법 → 어휘 → 빈칸 순서' },
                { key: 'random',  label: '무작위', desc: '지문·유형 모두 섞기' },
              ] as const).map(({ key, label, desc }) => (
                <button key={key} type="button" onClick={() => setMockPdfLayout(key)}
                  className={`flex-1 py-2.5 px-3 rounded-xl border-2 text-xs font-black transition-all text-center ${
                    mockPdfLayout === key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-500 border-gray-200 hover:border-indigo-300 hover:text-indigo-600'
                  }`}>
                  <div>{label}</div>
                  <div className={`text-[10px] mt-0.5 font-medium ${mockPdfLayout === key ? 'text-indigo-200' : 'text-gray-400'}`}>{desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* CON 안내 + 생성 버튼 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            {(() => {
              const defaultPrice = aiPrice ?? 20;
              const typeCon = validConfigs.reduce((s, c) => s + (mockTypePricing[c.type] ?? typePricing[c.type] ?? defaultPrice) * c.count, 0);
              const transformCon = mockTransformPassage ? (mockTypePricing['passage_transform'] ?? 5) : 0;
              const conPerPassage = typeCon + transformCon;
              const pCount = mockSortedSelectedNumbers.length || 0;
              if (conPerPassage <= 0 || pCount === 0) return null;
              return (
                <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 font-bold text-center space-y-1">
                  {mockTransformPassage && (
                    <p className="text-xs text-amber-700">변형 지문 설정: 지문당 {transformCon}C 사용</p>
                  )}
                  <p>지문당 {conPerPassage} CON · {pCount}지문</p>
                  <p>총 <span className="font-black text-amber-900">{(conPerPassage * pCount).toLocaleString()} CON</span> 차감 예정</p>
                </div>
              );
            })()}
            <button onClick={handleMockGenerate} disabled={mockGenerating || !mockAllPassagesReady || validConfigs.length === 0}
              className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-base rounded-2xl transition-all disabled:opacity-50 disabled:cursor-not-allowed">
              {mockGenerating ? '⏳ 생성 중...' : 'AI 문제 생성하기'}
            </button>
            {!mockAllPassagesReady && mockLoadingNumbers.size === 0 && <p className="text-xs font-bold text-gray-400 mt-2 text-center">STEP 2에서 지문 번호를 선택하세요</p>}
            {mockLoadingNumbers.size > 0 && <p className="text-xs font-bold text-indigo-400 mt-2 text-center animate-pulse">지문 불러오는 중...</p>}
            {mockGenerating && (
              <div className="mt-3">
                <GenerationProgressCard icon="🎯" title="모의고사 실전 변형 문제를 생성하고 있습니다." percent={mockGenProgress.percent} items={mockGenProgressItems} />
              </div>
            )}
            {mockProgress && (
              <p className={`text-sm font-bold mt-2 text-center ${mockGenerating ? 'text-indigo-500 animate-pulse' : 'text-gray-500'}`}>{mockProgress}</p>
            )}
            {mockAutoSaveStatus === 'saving' && <p className="text-xs text-center text-indigo-400 mt-2 animate-pulse">이력 저장 중... (문제가 많으면 PDF 생성에 시간이 걸릴 수 있어요. 창을 닫지 말고 기다려주세요)</p>}
            {mockAutoSaveStatus === 'done' && <p className="text-xs text-center text-green-600 mt-2">✅ 이력 저장 완료</p>}
            {mockAutoSaveStatus === 'error' && (
              <div className="mt-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-center">
                <p className="text-xs font-bold text-red-600">❌ 이력 저장 실패: {mockSaveErrorMsg || '알 수 없는 오류'}</p>
                <p className="text-[11px] text-red-400 mt-0.5">위에 생성된 문제는 그대로 남아있습니다. 다시 저장을 눌러주세요 (CON은 이미 생성된 문제라 재차감되지 않습니다).</p>
                <button
                  onClick={() => autoSaveMockExamHistory(mockQuestions, mockSession, mockDraftIds)}
                  className="mt-1.5 px-3 py-1 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all"
                >
                  🔄 다시 저장
                </button>
              </div>
            )}
          </div>

          {/* 생성된 문제 */}
          {mockQuestions.length > 0 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-gray-900">생성된 문제 ({mockQuestions.length}개)</h2>
              {mockQuestions.map((q, idx) => {
                const typeOpt = QUESTION_TYPE_OPTIONS.find(o => o.key === q.type);
                const isRevealed = mockRevealedAnswers.has(idx);
                const prevQ = mockQuestions[idx - 1];
                const showGroupHeader = q._passageNumber !== undefined && q._passageNumber !== prevQ?._passageNumber;
                const answerDisplay = (q.type === 'grammar' || q.type === 'vocab_paraphrase' || q.type === 'flow')
                  ? CIRCLE_NUMS[q.answer - 1]
                  : (q.type === 'sentence_order' ? ((q.choices ?? [])[q.answer - 1]?.text ?? `${q.answer}번`) : `${q.answer}번`);
                return (
                  <div key={idx}>
                    {showGroupHeader && mockSortedSelectedNumbers.length > 1 && (
                      <div className="flex items-center gap-3 py-2 mb-2">
                        <div className="h-px flex-1 bg-indigo-100" />
                        <span className="text-xs font-black text-indigo-400 bg-indigo-50 border border-indigo-100 px-3 py-1 rounded-full">📄 {q._examLabel ?? `${q._passageNumber}번 지문`}</span>
                        <div className="h-px flex-1 bg-indigo-100" />
                      </div>
                    )}
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
                      <div className="flex items-center gap-3 mb-4">
                        <span className={`text-xs font-black px-3 py-1 rounded-full border ${typeOpt?.color ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>{typeOpt?.label ?? q.type}</span>
                        <span className="text-base font-black text-gray-800">문제 {idx + 1}</span>
                      </div>
                      {q.type === 'vocab_paraphrase' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{renderPassageWithCircles(q.modified_passage, q.choices)}</div>}
                        </>
                      )}
                      {q.type === 'summary' && (() => {
                        const parts = q.question_text.split('\n\n');
                        const instruction = parts[0]?.trim() || '';
                        const summaryText = parts.slice(1).join('\n\n').replace(/^\[요약문\]\s*/i, '').trim();
                        return (
                          <>
                            <p className="text-sm font-bold text-gray-800 mb-3 whitespace-pre-wrap">{instruction}</p>
                            {q._passageText && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{q._passageText}</div>}
                            {summaryText && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4"><p className="text-xs font-black text-slate-400 mb-2">[요약문]</p><p className="text-sm text-slate-700 font-medium whitespace-pre-wrap">{summaryText}</p></div>}
                          </>
                        );
                      })()}
                      {q.type === 'topic_title' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q._passageText && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{q._passageText}</div>}
                        </>
                      )}
                      {(q.type === 'content_match' || q.type === 'content_mismatch') && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q._passageText && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{q._passageText}</div>}
                        </>
                      )}
                      {q.type === 'grammar' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{renderPassageWithCircles(q.modified_passage.replace(/\[([^\]]+)\]/g, '$1'), q.choices, false)}</div>}
                        </>
                      )}
                      {q.type === 'vocab_blank' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-6 leading-relaxed">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6 text-sm text-slate-700 leading-relaxed font-medium whitespace-pre-wrap">{renderVocabBlankPassage(q.modified_passage)}</div>}
                        </>
                      )}
                      {q.type === 'flow' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed font-medium">{renderFlowPassage(q.modified_passage)}</div>}
                        </>
                      )}
                      {q.type === 'phrase_meaning' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed font-medium">{renderWithUnderline(q.modified_passage)}</div>}
                        </>
                      )}
                      {q.type === 'fill_blank' && (
                        <>
                          <div className="text-sm font-bold text-gray-800 mb-4 leading-relaxed whitespace-pre-wrap">{q.question_text}</div>
                          {q.modified_passage && <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-medium">{q.modified_passage}</div>}
                        </>
                      )}
                      {q.type === 'sentence_order' && (() => {
                        const passage = q.modified_passage || q.question_text;
                        const soInstruction = q.question_text.split('[주어진 글]')[0].trim();
                        const givenM = passage.match(/\[주어진 글\]\s*([\s\S]*?)(?=\(A\))/);
                        const aM = passage.match(/\(A\)\s*([\s\S]*?)(?=\(B\))/);
                        const bM = passage.match(/\(B\)\s*([\s\S]*?)(?=\(C\))/);
                        const cM = passage.match(/\(C\)\s*([\s\S]*?)$/);
                        return (
                          <>
                            <div className="text-sm font-bold text-gray-800 mb-4 whitespace-pre-wrap">{soInstruction}</div>
                            {givenM && <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-2"><p className="text-[10px] font-black text-slate-400 mb-1">[주어진 글]</p><p className="text-sm text-slate-700 leading-relaxed">{givenM[1].trim()}</p></div>}
                            {[['A', aM], ['B', bM], ['C', cM]].map(([lbl, m]) => m && <div key={String(lbl)} className="bg-white border border-slate-200 rounded-xl p-3 mb-2"><p className="text-[10px] font-black text-indigo-400 mb-1">({lbl})</p><p className="text-sm text-slate-700 leading-relaxed">{(m as RegExpMatchArray)[1].trim()}</p></div>)}
                          </>
                        );
                      })()}
                      {q.type === 'sentence_insertion' && (() => {
                        const siParts = q.question_text.split('[주어진 문장]');
                        const siInstruction = siParts[0].trim();
                        const siSentence = (siParts[1] ?? '').trim();
                        return (
                          <>
                            <div className="text-sm font-bold text-gray-800 mb-3 whitespace-pre-wrap">{siInstruction}</div>
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-3">
                              <p className="text-[10px] font-black text-slate-400 mb-1">[주어진 문장]</p>
                              <p className="text-sm font-medium text-slate-700 leading-relaxed">{siSentence}</p>
                            </div>
                            {q.modified_passage && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-3 text-sm text-slate-700 leading-relaxed font-medium">
                                {renderSentenceInsertionPassage(q.modified_passage)}
                              </div>
                            )}
                          </>
                        );
                      })()}
                      {q.type !== 'flow' && q.type !== 'grammar' && q.type !== 'sentence_insertion' && q.choices?.length > 0 && (
                        <div className="space-y-2 mt-4">
                          {q.choices.map((c, ci) => (
                            <div key={ci} className="flex items-start gap-2">
                              <span className="font-black text-slate-500 flex-shrink-0 min-w-[18px] text-sm">{CIRCLE_NUMS[ci] ?? (ci + 1)}</span>
                              <span className="text-sm text-slate-700 leading-relaxed">{c.text}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-4">
                        <button onClick={() => { setMockRevealedAnswers(prev => { const next = new Set(prev); if (next.has(idx)) next.delete(idx); else next.add(idx); return next; }); }}
                          className="text-xs font-black text-indigo-600 hover:text-indigo-800 transition-all border border-indigo-200 px-3 py-1.5 rounded-lg hover:bg-indigo-50">
                          {isRevealed ? '🙈 정답/해설 숨기기' : '✅ 정답/해설 보기'}
                        </button>
                        {isRevealed && (
                          <div className="mt-3 bg-indigo-50 border border-indigo-200 rounded-xl p-4 space-y-3">
                            <p className="text-sm font-black text-indigo-700">정답: {answerDisplay}</p>
                            <div className="border-t border-indigo-200 pt-3">
                              <p className="text-xs font-black text-indigo-500 mb-1">해설</p>
                              <p className="text-sm font-medium text-slate-800 leading-relaxed whitespace-pre-wrap">{q.explanation || '해설 데이터가 없습니다.'}</p>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 문제 품질 평가 */}
                      {(() => {
                        const rKey = String(idx);
                        const rated = mockQuestionRatings[rKey];
                        return (
                          <div className="mt-4 pt-3 border-t border-gray-100 flex items-center gap-3">
                            <span className="text-xs font-black text-gray-400">문제 품질</span>
                            <button
                              disabled={!!rated}
                              onClick={() => handleRateQuestion(idx, 'good', q, mockRatingHistoryId, mockQuestionRatings, setMockQuestionRatings, mockTypePricing[q.type] ?? typePricing[q.type] ?? aiPrice ?? 20)}
                              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black transition-all border
                                ${rated === 'good' ? 'bg-emerald-500 text-white border-emerald-500' : 'border-gray-200 text-gray-400 hover:border-emerald-400 hover:text-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed'}`}
                            >
                              👍 좋아요
                            </button>
                            <button
                              disabled={!!rated}
                              onClick={() => handleRateQuestion(idx, 'bad', q, mockRatingHistoryId, mockQuestionRatings, setMockQuestionRatings, mockTypePricing[q.type] ?? typePricing[q.type] ?? aiPrice ?? 20)}
                              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black transition-all border
                                ${rated === 'bad' ? 'bg-rose-500 text-white border-rose-500' : 'border-gray-200 text-gray-400 hover:border-rose-400 hover:text-rose-600 disabled:opacity-40 disabled:cursor-not-allowed'}`}
                            >
                              👎 신고
                            </button>
                            {rated === 'bad' && <span className="text-xs font-bold text-rose-500">신고가 접수되었습니다. 검토 후 CON이 환불됩니다.</span>}
                            {rated === 'good' && <span className="text-xs font-bold text-emerald-600">감사합니다!</span>}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── 생성 이력 탭 ── */}
      {activeMainTab === 'history' && (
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
                {recoverableDrafts.map(d => (
                  <div key={d.id} className="flex items-center justify-between gap-3 bg-white border border-red-100 rounded-xl px-3 py-2">
                    <div className="text-xs font-bold text-slate-600">
                      <span className="font-black text-slate-800">{d.source === 'mock' ? '모의고사' : '직접입력'}</span>
                      {' · '}{d.question_count}문제 · {d.question_types.map(t => TYPE_LABEL_MAP[t] ?? t).join(', ')}
                      {d.source === 'mock' && d.mock_meta && ` · ${d.mock_meta.year}년 ${d.mock_meta.institution} ${d.mock_meta.numbers.join('·')}번`}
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
                ))}
              </div>
            </div>
          )}

          {/* 필터 */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-wrap gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-black text-slate-500">날짜</label>
              <input type="date" value={searchDate} onChange={e => setSearchDate(e.target.value)}
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <div className="flex flex-col gap-1 flex-1 min-w-[180px]">
              <label className="text-xs font-black text-slate-500">키워드 검색</label>
              <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && fetchHistory(searchQuery, searchDate)}
                placeholder="지문 내 단어를 입력하세요..."
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <button onClick={() => fetchHistory(searchQuery, searchDate)} disabled={historyLoading}
              className="px-4 py-2 bg-indigo-600 text-white text-sm font-black rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50">🔍 검색</button>
            {(searchDate || searchQuery) && (
              <button onClick={() => { setSearchQuery(''); setSearchDate(''); fetchHistory('', ''); }}
                className="px-4 py-2 bg-gray-100 text-gray-600 text-sm font-black rounded-xl hover:bg-gray-200 transition-all">초기화</button>
            )}
          </div>

          {selectedIds.size > 0 && (
            <div className="flex items-center gap-3 px-5 py-3 bg-indigo-50 border border-indigo-200 rounded-2xl">
              <span className="font-black text-indigo-700 text-sm">{selectedIds.size}개 선택됨</span>
              <div className="flex gap-2 ml-auto">
                <button onClick={downloadSelected} disabled={bulkDownloading}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-xl font-black text-sm hover:bg-indigo-700 disabled:opacity-50 transition-all">
                  {bulkDownloading ? '다운로드 중...' : '⬇️ PDF 다운로드'}
                </button>
                <button onClick={deleteSelected} disabled={bulkDeleting}
                  className="px-4 py-2 bg-rose-500 text-white rounded-xl font-black text-sm hover:bg-rose-600 disabled:opacity-50 transition-all">
                  {bulkDeleting ? '삭제 중...' : '삭제'}
                </button>
                <button onClick={() => setSelectedIds(new Set())} className="px-4 py-2 bg-slate-100 text-slate-500 rounded-xl font-black text-sm hover:bg-slate-200 transition-all">취소</button>
              </div>
            </div>
          )}

          {historyLoading ? (
            <div className="flex justify-center py-16"><div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" /></div>
          ) : historyError ? (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl"><p className="text-rose-600 font-black">⚠️ {historyError}</p></div>
          ) : filteredHistory.length === 0 ? (
            <div className="bg-white rounded-[2rem] p-16 text-center shadow-lg border border-slate-100">
              <p className="text-5xl mb-4">📭</p>
              <p className="font-black text-slate-500 text-lg">생성된 이력이 없습니다</p>
              <p className="text-slate-400 font-bold text-sm mt-2">문제를 생성하면 자동으로 이곳에 기록돼요</p>
            </div>
          ) : (
            <div className="bg-white rounded-[2rem] shadow-lg border border-slate-100 overflow-hidden">
              <div className="grid grid-cols-[32px_130px_64px_1fr_120px_52px_64px_64px] gap-2 px-4 py-3 bg-slate-50 border-b border-slate-100 text-xs font-black text-slate-500">
                <input type="checkbox" checked={selectedIds.size === filteredHistory.length && filteredHistory.length > 0}
                  onChange={e => { if (e.target.checked) setSelectedIds(new Set(filteredHistory.map(i => i.id))); else setSelectedIds(new Set()); }}
                  className="w-4 h-4 rounded accent-indigo-600 cursor-pointer mt-0.5" />
                {['날짜', '유형', '내용', '문제 유형', '난이도', '문제', '해설'].map((h, i) => (
                  <span key={i} className={i >= 5 ? 'text-center' : ''}>{h}</span>
                ))}
              </div>
              {filteredHistory.map((item, i) => {
                const diffMap: Record<string, string> = { b1: 'bg-sky-100 text-sky-700', b2: 'bg-emerald-100 text-emerald-700', c1: 'bg-orange-100 text-orange-700', c2: 'bg-rose-100 text-rose-700' };
                const diffVal = (item.difficulty ?? '').split(',')[0];
                const qFilename = item._source === 'input' ? `${item.title || '문제'}_문제.pdf` : `${item.year}_${item.institution}_문제.pdf`;
                const aFilename = item._source === 'input' ? `${item.title || '문제'}_해설.pdf` : `${item.year}_${item.institution}_해설.pdf`;
                return (
                  <div key={item.id}
                    className={`grid grid-cols-[32px_130px_64px_1fr_120px_52px_64px_64px] gap-2 px-4 py-3 items-start border-b border-slate-100 last:border-0 hover:bg-indigo-50/40 transition-colors
                      ${selectedIds.has(item.id) ? 'bg-indigo-50' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
                    <input type="checkbox" checked={selectedIds.has(item.id)}
                      onChange={e => { setSelectedIds(prev => { const n = new Set(prev); if (e.target.checked) n.add(item.id); else n.delete(item.id); return n; }); }}
                      className="w-4 h-4 rounded accent-indigo-600 cursor-pointer mt-0.5" />
                    <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                      {new Date(item.created_at).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full self-start mt-0.5 ${item._source === 'input' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'}`}>
                      {item._source === 'input' ? '직접입력' : '모의고사'}
                    </span>
                    {item._source === 'input' ? (
                      <div className="space-y-0.5">
                        {item.title && <p className="text-xs font-bold text-slate-700 truncate">{item.title}</p>}
                        <p className="text-xs text-slate-500 line-clamp-1">
                          {(item.passage_excerpt ?? '').slice(0, 60)}...
                          <button onClick={() => openFullPassageModal(item.id, item.title || '원문 지문')}
                            className="ml-1 text-indigo-400 hover:text-indigo-600 font-black whitespace-nowrap">[전체 보기]</button>
                        </p>
                      </div>
                    ) : (
                      <div>
                        <p className="text-xs font-bold text-slate-700">{item.year}년 {item.grade} {item.institution}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{(item.question_numbers ?? []).join('·')}번</p>
                      </div>
                    )}
                    <div className="relative group inline-block">
                      <div className="flex items-center gap-1 flex-wrap">
                        {(() => {
                          const types = item.question_types || [];
                          const firstOpt = QUESTION_TYPE_OPTIONS.find(o => o.key === types[0]);
                          return types[0] ? (
                            <span className={`text-[10px] font-black px-1.5 py-0.5 rounded border ${firstOpt?.color ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>{firstOpt?.label ?? types[0]}</span>
                          ) : null;
                        })()}
                        {(item.question_types || []).length > 1 && (
                          <span className="text-[10px] font-black px-1.5 py-0.5 rounded border bg-gray-50 text-gray-500 border-gray-200 cursor-default">
                            외 {(item.question_types || []).length - 1}
                          </span>
                        )}
                      </div>
                      {(item.question_types || []).length > 1 && (
                        <div className="hidden group-hover:flex absolute z-10 top-full left-0 mt-1 flex-wrap gap-1 bg-white border border-gray-200 rounded-lg shadow-lg p-2 w-max max-w-xs">
                          {(item.question_types || []).map(type => {
                            const opt = QUESTION_TYPE_OPTIONS.find(o => o.key === type);
                            return <span key={type} className={`text-[10px] font-black px-1.5 py-0.5 rounded border ${opt?.color ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>{opt?.label ?? type}</span>;
                          })}
                        </div>
                      )}
                    </div>
                    <span className={`text-xs font-black px-2 py-1 rounded-full text-center ${diffMap[diffVal] ?? 'bg-slate-100 text-slate-600'}`}>{diffVal || '-'}</span>
                    <div className="flex justify-center">
                      {item.question_pdf_path ? (
                        <button onClick={() => downloadFromHistory(item.question_pdf_path, qFilename)}
                          className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 문제</button>
                      ) : <span className="text-xs text-slate-300 text-center w-full">-</span>}
                    </div>
                    <div className="flex justify-center">
                      {item.answer_pdf_path ? (
                        <button onClick={() => downloadFromHistory(item.answer_pdf_path!, aFilename)}
                          className="px-2 py-1 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 해설</button>
                      ) : <span className="text-xs text-slate-300 text-center w-full">-</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 지문 원문 모달 */}
      {passageModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setPassageModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[80vh] overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="text-base font-black text-gray-900">{passageModal.title}</h3>
              <button onClick={() => setPassageModal(null)} className="text-gray-400 hover:text-gray-600 font-black text-xl">✕</button>
            </div>
            <div className="p-6 overflow-y-auto max-h-[60vh]">
              {passageModal.loading ? (
                <p className="text-sm text-gray-400 text-center py-8">불러오는 중...</p>
              ) : (
                <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">{passageModal.text}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CON 부족 모달 */}
      <ConInsufficientModal
        isOpen={!!conModal}
        onClose={() => setConModal(null)}
        required={conModal?.required ?? 0}
        balance={conModal?.balance ?? 0}
      />

      {/* 샘플 지문 자동 체험 안내 팝업 — 온보딩 "무료 체험하기"로 들어온 경우에만 표시 */}
      {showAutoSampleNotice && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowAutoSampleNotice(false)} />
          <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-sm mx-4 overflow-hidden">
            <div className="px-6 pt-7 pb-5 text-center">
              <div className="text-4xl mb-3">✨</div>
              <p className="text-sm font-bold text-gray-700 leading-relaxed">
                체험하실 수 있도록 샘플 지문을 자동으로 불러오고 있어요.<br />
                아래에서 문제 유형을 고르고 <b className="text-violet-600">생성하기</b>를 눌러보세요!
              </p>
            </div>
            <div className="px-6 pb-6">
              <button onClick={() => setShowAutoSampleNotice(false)}
                className="w-full py-3 bg-violet-600 text-white font-black rounded-2xl hover:bg-violet-700 transition-all text-sm">
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 고정 다운로드 버튼 — 직접 입력 탭 */}
      {activeMainTab === 'input' && questions && questions.length > 0 && (
        <div className="no-print fixed bottom-8 right-8 flex flex-row items-end gap-3 z-50">
          <button onClick={handleDownloadQuestion} disabled={!!pdfLoading}
            className="px-7 py-4 rounded-2xl font-black text-base bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-all shadow-xl">
            {pdfLoading === '문제' ? '⏳ 생성 중...' : '⬇️ 문제 다운로드'}
          </button>
          <button onClick={handleDownloadAnswer} disabled={!!pdfLoading}
            className="px-7 py-4 rounded-2xl font-black text-base bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-50 transition-all shadow-xl">
            {pdfLoading === '답안' ? '⏳ 생성 중...' : '⬇️ 답안지/해설지 다운로드'}
          </button>
        </div>
      )}

      {/* 고정 다운로드 버튼 — 모의고사 탭 */}
      {activeMainTab === 'mock' && mockQuestions.length > 0 && (
        <div className="no-print fixed bottom-8 right-8 flex flex-row items-end gap-3 z-50">
          <button onClick={handleMockDownloadQuestion} disabled={!!mockPdfLoading}
            className="px-7 py-4 rounded-2xl font-black text-base bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-all shadow-xl">
            {mockPdfLoading === '문제' ? '⏳ 생성 중...' : '⬇️ 문제 다운로드'}
          </button>
          <button onClick={handleMockDownloadAnswer} disabled={!!mockPdfLoading}
            className="px-7 py-4 rounded-2xl font-black text-base bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-50 transition-all shadow-xl">
            {mockPdfLoading === '답안' ? '⏳ 생성 중...' : '⬇️ 답안지/해설지 다운로드'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function AiQuestionsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-sm text-gray-400">로딩 중...</div>}>
      <AiQuestionsContent />
    </Suspense>
  );
}

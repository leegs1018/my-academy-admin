'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import type { Session } from '@supabase/supabase-js';
import Image from 'next/image';
import { useProgressSimulator } from '@/lib/useProgressSimulator';
import GenerationProgressCard, { type ProgressCardItem } from '@/components/GenerationProgressCard';
import { trackEvent } from '@/lib/trackEvent';
import { notifyConBalanceChanged, CON_BALANCE_CHANGED_EVENT } from '@/lib/conBalance';
import { generateId } from '@/lib/uuid';
import ConInsufficientModal from '@/components/ConInsufficientModal';

// ─── types ────────────────────────────────────────────────────────────────────

type WorkbookType =
  | 'vocab_choice' | 'vocab_fill'
  | 'grammar_choice' | 'grammar_correct' | 'grammar_correct_adv'
  | 'translation' | 'word_order' | 'english_writing'
  | 'passage_translation' | 'vocab_syn_ant' | 'tf_questions' | 'title_summary' // kept in type for route compatibility
  | 'paragraph_order' | 'sentence_arrange' | 'sentence_insertion' | 'summary_sentence' | 'passage_analysis'
  | 'suneung_vocab_right' | 'suneung_vocab_wrong'
  | 'suneung_grammar_right' | 'suneung_grammar_wrong'
  | 'combo_vocab_grammar' | 'combo_vocab_fill'
  | 'combo_grammar_order' | 'combo_grammar_insert';

type Difficulty = 'a2' | 'b1' | 'b2' | 'c1' | 'c2';

interface PassageCard {
  id: string;
  text: string;
  mode: 'text' | 'image';
  imageFile: File | null;
  imagePreview: string | null;
  ocrText: string;
  ocrDone: boolean;
  ocrLoading: boolean;
  isDragging: boolean;
}

type WorkbookResult = Record<string, unknown> & {
  _original_text?: string;
  error?: string;
};

interface TypeResult {
  type: WorkbookType;
  results: WorkbookResult[];
}

interface HistoryItem {
  id: string;
  title: string | null;
  passage_excerpt: string;
  // 이력 목록 조회 시에는 가져오지 않는다 (검색 필터로만 사용) — 화면 표시에는 쓰이지 않음.
  passage_full?: string;
  source_type: string;
  year: number | null;
  grade: string | null;
  institution: string | null;
  question_number: number | null;
  difficulty: string;
  pdf_path: string | null;
  answer_pdf_path: string | null;
  created_at: string;
}

// ─── constants ────────────────────────────────────────────────────────────────

const CATEGORIES = [
  { key: 'drill',    label: '지문 드릴',   types: [
    { key: 'passage_translation' as WorkbookType, label: '지문 해석지' },
    { key: 'vocab_syn_ant' as WorkbookType,       label: '동반의어표' },
    { key: 'passage_analysis' as WorkbookType,    label: '지문 구문분석' },
    { key: 'translation' as WorkbookType,         label: '문장 해석' },
    { key: 'word_order' as WorkbookType,          label: '단어 배열' },
    { key: 'english_writing' as WorkbookType,     label: '영작 하기' },
  ]},
  { key: 'vocab_grammar', label: '어휘 어법', types: [
    { key: 'vocab_choice' as WorkbookType,        label: '어휘 고르기' },
    { key: 'vocab_fill' as WorkbookType,          label: '어휘 채우기' },
    { key: 'grammar_choice' as WorkbookType,      label: '어법 고르기' },
    { key: 'grammar_correct' as WorkbookType,     label: '어법 고치기' },
    { key: 'grammar_correct_adv' as WorkbookType, label: '어법 고치기(심화)' },
  ]},
  { key: 'essay',    label: '서술형 대비', types: [
    { key: 'sentence_arrange' as WorkbookType,    label: '문장 배열' },
    { key: 'paragraph_order' as WorkbookType,     label: '문단 배열' },
    { key: 'sentence_insertion' as WorkbookType,  label: '문장 삽입' },
    { key: 'combo_grammar_order' as WorkbookType, label: '어법 서술형 + 순서배열' },
    { key: 'combo_vocab_fill' as WorkbookType,    label: '영작 서술형 + 어휘' },
    { key: 'summary_sentence' as WorkbookType,    label: '요약문 서술형' },
  ]},
  { key: 'hold',     label: '보류',        types: [
    { key: 'suneung_vocab_right' as WorkbookType,  label: '적절한 어휘' },
    { key: 'suneung_vocab_wrong' as WorkbookType,  label: '부적절한 어휘' },
    { key: 'suneung_grammar_right' as WorkbookType, label: '맞는 어법' },
    { key: 'suneung_grammar_wrong' as WorkbookType, label: '틀린 어법' },
    { key: 'combo_vocab_grammar' as WorkbookType,  label: '어휘+어법' },
    { key: 'combo_grammar_insert' as WorkbookType, label: '어법+문장삽입' },
  ]},
];

const TYPE_LABELS: Record<WorkbookType, string> = {
  vocab_choice: '어휘 고르기', vocab_fill: '어휘 채우기',
  grammar_choice: '어법 고르기', grammar_correct: '어법 고치기', grammar_correct_adv: '어법 고치기(심화)',
  translation: '문장 해석', word_order: '단어 배열', english_writing: '영작 하기',
  passage_translation: '지문 해석지', vocab_syn_ant: '동반의어표', paragraph_order: '문단 배열', sentence_arrange: '문장 배열', sentence_insertion: '문장 삽입', summary_sentence: '요약문 서술형', passage_analysis: '지문 구문분석',
  tf_questions: 'T/F 문제', title_summary: '제목/요약문',
  suneung_vocab_right: '적절한 어휘', suneung_vocab_wrong: '부적절한 어휘',
  suneung_grammar_right: '맞는 어법', suneung_grammar_wrong: '틀린 어법',
  combo_vocab_grammar: '어휘+어법', combo_vocab_fill: '영작 서술형 + 어휘',
  combo_grammar_order: '어법 서술형 + 순서배열', combo_grammar_insert: '어법+문장삽입',
};

// 채점할 "정답"이 없는 유형 — 정답 보기/정답 PDF/전체 정답 PDF 버튼을 숨긴다.
const NO_ANSWER_TYPES = new Set<WorkbookType>(['passage_translation', 'vocab_syn_ant']);

const DIFF_CARDS = [
  { key: 'a2' as Difficulty, level: 'A2', label: '최하', icon: '🌰', active: 'border-lime-400 bg-lime-50 text-lime-700' },
  { key: 'b1' as Difficulty, level: 'B1', label: '하',   icon: '🌱', active: 'border-sky-400 bg-sky-50 text-sky-700' },
  { key: 'b2' as Difficulty, level: 'B2', label: '중',   icon: '🌳', active: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
  { key: 'c1' as Difficulty, level: 'C1', label: '상',   icon: '🔥', active: 'border-orange-500 bg-orange-50 text-orange-700' },
  { key: 'c2' as Difficulty, level: 'C2', label: '최상', icon: '⚡', active: 'border-rose-500 bg-rose-50 text-rose-700' },
];

const DIFF_COLORS: Record<string, string> = {
  a2: 'bg-lime-100 text-lime-700',
  b1: 'bg-sky-100 text-sky-700',
  b2: 'bg-emerald-100 text-emerald-700',
  c1: 'bg-orange-100 text-orange-700',
  c2: 'bg-rose-100 text-rose-700',
};

// ─── helpers ──────────────────────────────────────────────────────────────────

function newPassageCard(): PassageCard {
  return {
    id: Math.random().toString(36).slice(2),
    text: '', mode: 'text',
    imageFile: null, imagePreview: null,
    ocrText: '', ocrDone: false, ocrLoading: false, isDragging: false,
  };
}

function effectiveText(card: PassageCard): string {
  return card.mode === 'text' ? card.text : card.ocrText;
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

interface VocabChunk {
  type: 'text' | 'choice';
  text?: string;
  num?: number;
  a?: string; b?: string; c?: string;
  correctIdx?: number;
}

function parseVocabPassage(passage: string, answerKey: string): VocabChunk[] {
  const answerMap: Record<number, string> = {};
  const keyParts = answerKey.split(/\d+\.\s*/g).filter(Boolean);
  const nums = [...answerKey.matchAll(/(\d+)\./g)].map(m => parseInt(m[1]));
  nums.forEach((n, i) => { answerMap[n] = (keyParts[i] || '').trim(); });

  const chunks: VocabChunk[] = [];
  // Allow one level of nested brackets (e.g. 19[further[s] / prevents])
  const choiceRegex = /(\d+)\[((?:[^\[\]]|\[[^\]]*\])+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = choiceRegex.exec(passage)) !== null) {
    if (match.index > lastIndex) chunks.push({ type: 'text', text: passage.slice(lastIndex, match.index) });
    const num = parseInt(match[1]);
    const opts = match[2].split(/\s*\/\s*/).map(o => o.trim()).filter(o => o !== '');
    const ans = answerMap[num] || '';
    const correctIdx = opts.findIndex(o => o.toLowerCase() === ans.toLowerCase());
    const [a, b, c] = opts;
    chunks.push({ type: 'choice', num, a, b, c, correctIdx: correctIdx >= 0 ? correctIdx : undefined });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < passage.length) chunks.push({ type: 'text', text: passage.slice(lastIndex) });
  return chunks;
}

// ── 선택형 문항(어휘고르기/어법고르기) 구조화 편집용 ──
type EditChoiceChunk =
  | { type: 'text'; text: string }
  | { type: 'choice'; num: number; options: string[]; correctIdx: number };

function parseChoiceChunksForEdit(passage: string, answerKey: string): EditChoiceChunk[] {
  const answerMap: Record<number, string> = {};
  const keyParts = answerKey.split(/\d+\.\s*/g).filter(Boolean);
  const nums = [...answerKey.matchAll(/(\d+)\./g)].map(m => parseInt(m[1]));
  nums.forEach((n, i) => { answerMap[n] = (keyParts[i] || '').trim(); });

  const chunks: EditChoiceChunk[] = [];
  const choiceRegex = /(\d+)\[((?:[^\[\]]|\[[^\]]*\])+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = choiceRegex.exec(passage)) !== null) {
    if (match.index > lastIndex) chunks.push({ type: 'text', text: passage.slice(lastIndex, match.index) });
    const num = parseInt(match[1]);
    const options = match[2].split(/\s*\/\s*/).map(o => o.trim()).filter(o => o !== '');
    const ans = (answerMap[num] || '').toLowerCase();
    const foundIdx = options.findIndex(o => o.toLowerCase() === ans);
    chunks.push({ type: 'choice', num, options, correctIdx: foundIdx >= 0 ? foundIdx : 0 });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < passage.length) chunks.push({ type: 'text', text: passage.slice(lastIndex) });
  return chunks;
}

function serializeChoiceChunks(chunks: EditChoiceChunk[]): { passage: string; answerKey: string } {
  let passage = '';
  const keyParts: string[] = [];
  let seq = 1;
  for (const c of chunks) {
    if (c.type === 'text') { passage += c.text; continue; }
    passage += `${seq}[${c.options.join(' / ')}]`;
    keyParts.push(`${seq}. ${c.options[c.correctIdx] ?? c.options[0] ?? ''}`);
    seq++;
  }
  return { passage, answerKey: keyParts.join('  ') };
}

interface RenderedPdfElement {
  img: HTMLImageElement;
  url: string;
  contentH: number;
  pixelRatio: number;
  rowBoundaries: { top: number; bottom: number }[];
}

// DOM 요소 → 래스터 이미지 변환(toJpeg)까지만 수행하는 비동기 단계를 분리해둔다.
// 여러 요소를 합쳐 PDF를 만들 때(captureAllToPdf) 이 단계를 Promise.all로 병렬 실행하면,
// html-to-image 내부의 비동기 대기(이미지/폰트 로딩 등)가 겹쳐 돌면서 전체 병합 시간이
// 줄어든다. PDF에 실제로 페이지를 추가하는 동기 작업(addRenderedToPdf)은 페이지 순서를
// 지켜야 하므로 렌더링이 모두 끝난 뒤 순서대로 처리한다.
async function renderElementForPdf(elementId: string, rowSelector: string = '[data-pdf-row="true"]', fontEmbedCSS?: string): Promise<RenderedPdfElement | null> {
  const el = document.getElementById(elementId);
  if (!el) return null;
  const cs = window.getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || el.offsetHeight === 0) return null;
  const { toJpeg } = await import('html-to-image');
  const W = 210, M = 10, cW = W - 2 * M;
  // 문항 수가 많아 요소가 매우 길어지면 pixelRatio 2로 캡처 시 캔버스/문자열 크기가
  // 브라우저 한계(RangeError: Invalid string length)를 넘어설 수 있다.
  // 요소 높이에 비례해 해상도를 낮춰 캡처 결과 크기를 안전한 범위로 유지한다.
  const SAFE_CAPTURE_HEIGHT_PX = 3500;
  const pixelRatio = el.offsetHeight > 0 ? Math.min(2, SAFE_CAPTURE_HEIGHT_PX / el.offsetHeight) : 2;

  // 페이지가 넘어가는 긴 워크북(예: 단어배열 10~12문항)에서 여러 페이지로 나눌 때,
  // 문항 한 줄(row) 중간을 그대로 픽셀 높이로 잘라버려 문장 뒷부분이 잘려 보이는 문제가
  // 있었다. rowSelector로 각 문항 블록의 실제 위치(캡처 전 라이브 DOM 기준)를 미리
  // 측정해두고, 슬라이스 경계가 문항 중간에 걸리면 그 문항 시작 지점으로 당겨서 자른다.
  const containerTop = el.getBoundingClientRect().top;
  const rowBoundaries = rowSelector
    ? Array.from(el.querySelectorAll(rowSelector)).map(r => {
        const rect = (r as HTMLElement).getBoundingClientRect();
        return { top: rect.top - containerTop, bottom: rect.bottom - containerTop };
      })
    : [];

  const url = await toJpeg(el, { pixelRatio, quality: 0.92, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) });
  const img = document.createElement('img') as HTMLImageElement;
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('img load')); img.src = url; });
  const contentH = cW * (img.naturalHeight / img.naturalWidth);
  return { img, url, contentH, pixelRatio, rowBoundaries };
}

function addRenderedToPdf(pdf: import('jspdf').jsPDF, rendered: RenderedPdfElement, isFirst: boolean): void {
  const W = 210, M = 10, cW = W - 2 * M, maxH = 277;
  const { img, url, contentH, pixelRatio, rowBoundaries } = rendered;
  if (!isFirst) pdf.addPage();
  if (contentH <= maxH) {
    pdf.addImage(url, 'JPEG', M, M, cW, contentH);
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!; ctx.drawImage(img, 0, 0);
    const pagePixelH = Math.floor(img.naturalHeight * (maxH / contentH));
    let sliceY = 0; let firstSlice = true;
    while (sliceY < img.naturalHeight) {
      let sliceH = Math.min(pagePixelH, img.naturalHeight - sliceY);
      // 슬라이스 하단 경계(raster px)가 어떤 문항 블록 중간에 걸리면, 그 블록 시작
      // 지점까지만 자르고 해당 블록 전체를 다음 페이지로 넘긴다.
      if (rowBoundaries.length > 0 && sliceY + sliceH < img.naturalHeight) {
        const tentativeCssY = (sliceY + sliceH) / pixelRatio;
        const straddling = rowBoundaries.find(r => r.top < tentativeCssY - 0.5 && r.bottom > tentativeCssY + 0.5);
        if (straddling) {
          const adjustedH = Math.round(straddling.top * pixelRatio) - sliceY;
          if (adjustedH > 0) sliceH = adjustedH; // 블록이 한 페이지보다 크면(드묾) 원래 경계 유지
        }
      }
      const sliceContentH = cW * (sliceH / img.naturalWidth);
      // 마지막 슬라이스가 10mm 미만(= bottom padding만 넘친 경우)이면 빈 페이지 방지
      const isLastSlice = sliceY + sliceH >= img.naturalHeight;
      if (isLastSlice && sliceContentH < 10) break;
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = img.naturalWidth; sliceCanvas.height = sliceH;
      const sliceCtx = sliceCanvas.getContext('2d')!;
      sliceCtx.drawImage(canvas, 0, sliceY, img.naturalWidth, sliceH, 0, 0, img.naturalWidth, sliceH);
      const sliceUrl = sliceCanvas.toDataURL('image/jpeg', 0.92);
      if (!firstSlice) pdf.addPage();
      pdf.addImage(sliceUrl, 'JPEG', M, M, cW, sliceContentH);
      sliceY += sliceH; firstSlice = false;
    }
  }
}

async function addElementToPdf(pdf: import('jspdf').jsPDF, elementId: string, isFirst: boolean, rowSelector: string = '[data-pdf-row="true"]'): Promise<boolean> {
  const fontEmbedCSS = await getSharedFontEmbedCSS();
  const rendered = await renderElementForPdf(elementId, rowSelector, fontEmbedCSS);
  if (!rendered) return false;
  addRenderedToPdf(pdf, rendered, isFirst);
  return true;
}

function pdfErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : '';
  if (msg.includes('Invalid string length')) {
    return '생성된 문항 수가 많아 PDF 변환 중 오류가 발생했습니다. 유형 수를 줄이거나 지문을 나눠서 다시 시도해주세요.';
  }
  return msg || 'PDF 생성 실패';
}

async function capturePdfFromElement(elementId: string): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  await addElementToPdf(pdf, elementId, true);
  return pdf.output('blob');
}

// 여러 요소를 Promise.all로 동시에 캡처하면, html-to-image가 원격 폰트(전역 CSS의 구글
// 폰트 @import)를 각 캡처마다 따로 fetch하려고 경합하면서 "Error loading remote css:
// Failed to fetch"가 나는 경우가 있었다 — html-to-image 내부 캐시는 첫 fetch가 끝난
// *이후*에만 재사용되므로, 동시에 시작되는 여러 캡처는 캐시를 못 타고 전부 따로 요청한다.
// captureAllToPdf 한 번 안의 병렬 캡처뿐 아니라, autoSaveWorkbook처럼 captureAllToPdf를
// 여러 번 동시에(Promise.all) 호출하는 경우까지 모두 커버하기 위해 Promise 자체를 모듈
// 스코프에 캐싱한다 — 여러 호출이 겹쳐도 실제 fetch는 딱 한 번만 나간다.
let _fontEmbedCSSPromise: Promise<string | undefined> | null = null;
async function getSharedFontEmbedCSS(): Promise<string | undefined> {
  if (!_fontEmbedCSSPromise) {
    _fontEmbedCSSPromise = (async () => {
      try {
        const { getFontEmbedCSS } = await import('html-to-image');
        return await getFontEmbedCSS(document.body);
      } catch {
        return undefined; // 실패해도(네트워크 문제 등) 캡처는 시스템 폰트로 계속 진행
      }
    })();
  }
  return _fontEmbedCSSPromise;
}

async function captureAllToPdf(elementIds: string[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  const fontEmbedCSS = await getSharedFontEmbedCSS();
  // 렌더링(toJpeg) 단계를 병렬로 먼저 끝내고, PDF에 순서대로 끼워 넣는 건 그 뒤에 한다 —
  // pdf.addPage()/addImage()는 순서가 중요하지만 렌더링 자체는 서로 독립적이다.
  const rendered = await Promise.all(elementIds.map(id => renderElementForPdf(id, undefined, fontEmbedCSS)));
  let isFirst = true;
  for (const r of rendered) {
    if (!r) continue;
    addRenderedToPdf(pdf, r, isFirst);
    isFirst = false;
  }
  return pdf.output('blob');
}

// ─── result renderers (screen) ────────────────────────────────────────────────

function splitBySentence(passage: string): string[] {
  const parts = passage.split(/\. /);
  return parts.map((p, i) => i < parts.length - 1 ? p + '.' : p).filter(s => s.trim());
}

function VocabChoiceChunks({ chunks, showAnswer }: { chunks: VocabChunk[]; showAnswer: boolean }) {
  return (
    <>
      {chunks.map((c, i) => {
        if (c.type === 'text') return <span key={i}>{c.text}</span>;
        const opts = [c.a, c.b, c.c].filter((o): o is string => o !== undefined);
        return (
          <span key={i} className="inline-flex items-baseline gap-0.5">
            <span className="text-xs font-black text-slate-400 mr-0.5">{c.num}</span>
            {opts.map((opt, j) => (
              <span key={j} className="inline-flex items-baseline gap-0.5">
                {j > 0 && <span className="text-slate-400 text-xs">/</span>}
                <span className={`px-1 py-0.5 rounded text-xs font-bold ${
                  showAnswer
                    ? j === c.correctIdx ? 'bg-yellow-100 text-yellow-800 font-black' : 'bg-red-50 text-red-400 line-through'
                    : 'bg-slate-100 text-slate-700'
                }`}>{opt}</span>
              </span>
            ))}
          </span>
        );
      })}
    </>
  );
}

function RenderVocabChoicePassage({ passage, answerKey, showAnswer }: { passage: string; answerKey: string; showAnswer: boolean }) {
  const sentences = splitBySentence(passage);
  return (
    <div className="space-y-2">
      {sentences.map((sentence, si) => (
        <p key={si} className="text-sm font-medium text-slate-800" style={{ lineHeight: 1.9, marginBottom: 4 }}>
          <VocabChoiceChunks chunks={parseVocabPassage(sentence, answerKey)} showAnswer={showAnswer} />
        </p>
      ))}
    </div>
  );
}

function buildVocabFillAnswerMap(answerKey: string): Record<number, string> {
  const map: Record<number, string> = {};
  const keyParts = answerKey.split(/\d+\.\s*/g).filter(Boolean);
  const nums = [...answerKey.matchAll(/(\d+)\./g)].map(m => parseInt(m[1]));
  nums.forEach((n, i) => { map[n] = (keyParts[i] || '').trim(); });
  return map;
}

// 어휘채우기 한글 번역에 영어 빈칸 마커(_(N:X)_)가 그대로 섞여 나오는 경우가 있어
// (AI가 지시와 달리 한글 번역에도 마커를 포함시키는 경우) 번호만 남기고 정리해서 보여준다.
function renderVocabFillKorean(ko: string): React.ReactNode {
  if (!ko.includes('_(')) return ko;
  const parts = ko.split(/_\((\d+):[a-zA-Z]\)_/);
  return parts.map((part, i) => (i % 2 === 0 ? part : <b key={i}>({part})</b>));
}

function RenderVocabFillSentences({ sentences, answerKey, showAnswer, showKorean, isEditing = false, onUpdate }: {
  sentences: Array<{en: string; ko: string}>; answerKey: string; showAnswer: boolean; showKorean: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const answerMap = buildVocabFillAnswerMap(answerKey);
  const ed = isEditing && !!onUpdate;
  const updateSentence = (i: number, patch: Partial<{en:string;ko:string}>) => onUpdate?.(r => {
    const arr = [...((r.sentences as Array<{en:string;ko:string}>) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, sentences: arr };
  });
  return (
    <div className="space-y-2">
      {(sentences || []).map((s, si) => (
        <div key={si}>
          {ed ? (
            <EText editing value={s.en} onChange={v => updateSentence(si, { en: v })} className="text-sm font-medium leading-relaxed text-slate-800" multiline placeholder="_(1:a)_ 형식 빈칸 마커 포함 영어 문장" />
          ) : (
            <p className="text-sm font-medium leading-8 text-slate-800">
              {s.en.split(/_\((\d+):([a-zA-Z])\)_/).map((part, i) => {
                if (i % 3 === 0) return <span key={i}>{part}</span>;
                if (i % 3 === 2) return null;
                const num = parseInt(part);
                const letter = s.en.split(/_\((\d+):([a-zA-Z])\)_/)[i + 1] ?? '';
                const ans = answerMap[num] ?? '';
                return showAnswer ? (
                  <span key={i} className="inline-flex items-center gap-0.5 mx-0.5">
                    <span className="text-[10px] font-black text-slate-400">({num})</span>
                    <span className="px-1.5 py-0.5 bg-yellow-100 text-yellow-800 font-black text-xs rounded">{ans}</span>
                  </span>
                ) : (
                  <span key={i} className="inline-flex items-center mx-0.5">
                    <span className="text-[10px] font-black text-slate-400">({num})</span>
                    <span className="text-xs font-black text-slate-900">{letter}</span>
                    <span className="border-b-2 border-slate-400 inline-block w-16" />
                  </span>
                );
              })}
            </p>
          )}
          {(showKorean || ed) && (s.ko || ed) && (
            ed ? (
              <EText editing value={s.ko} onChange={v => updateSentence(si, { ko: v })} className="text-xs font-medium text-slate-500 mt-0.5" placeholder="한국어 번역" />
            ) : (
              <p className="text-xs font-medium text-slate-500 mt-0.5 pl-2 border-l-2 border-slate-200">{renderVocabFillKorean(s.ko)}</p>
            )
          )}
        </div>
      ))}
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mt-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <p className="text-sm font-bold text-slate-700 leading-relaxed">{answerKey}</p>
        </div>
      )}
    </div>
  );
}

function RenderVocabFill({ result, showAnswer, showKorean, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; showKorean: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  if (result.sentences) {
    return <RenderVocabFillSentences
      sentences={result.sentences as Array<{en:string;ko:string}>}
      answerKey={result.answer_key as string || ''}
      showAnswer={showAnswer}
      showKorean={showKorean}
      isEditing={isEditing}
      onUpdate={onUpdate}
    />;
  }
  // Legacy format fallback
  const passage = result.passage as string || '';
  const wordBank = result.word_bank as string[] || [];
  const answerKey = result.answer_key as string || '';
  const answerMap = buildVocabFillAnswerMap(answerKey);
  const parts = passage.split(/_\((\d+)\)_/);
  return (
    <div className="space-y-4">
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-3">
        <p className="text-xs font-black text-blue-600 mb-1">보기</p>
        <p className="text-sm font-bold text-slate-700">{wordBank.join('  /  ')}</p>
      </div>
      <p className="text-sm font-medium leading-8 text-slate-800">
        {parts.map((part, i) => {
          if (i % 2 === 0) return <span key={i}>{part}</span>;
          const num = parseInt(part);
          const ans = answerMap[num];
          return (
            <span key={i} className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-xs font-bold min-w-[48px] justify-center
              ${showAnswer ? 'bg-yellow-100 text-yellow-800' : 'bg-slate-100 text-slate-400'}`}>
              {showAnswer ? ans : `(${num})`}
            </span>
          );
        })}
      </p>
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <p className="text-sm font-bold text-slate-700 leading-relaxed">{answerKey}</p>
        </div>
      )}
    </div>
  );
}

function buildGrammarCorrectAnswerMap(answerKey: string): Record<number, string> {
  const map: Record<number, string> = {};
  const matches = [...answerKey.matchAll(/(\d+)\.\s*[^\s→]+\s*→\s*([^\s]+(?:\s+\S+)*?)(?=\s+\d+\.|$)/g)];
  matches.forEach(m => { map[parseInt(m[1])] = m[2].trim(); });
  if (Object.keys(map).length === 0) {
    // fallback: `1. word  2. word` without arrow
    const parts = answerKey.split(/\s+\d+\.\s*/).filter(Boolean);
    const nums = [...answerKey.matchAll(/(\d+)\.\s*/g)].map(m => parseInt(m[1]));
    nums.forEach((n, i) => { map[n] = (parts[i] || '').trim(); });
  }
  return map;
}

function RenderGrammarCorrect({ passage, answerKey, showAnswer, isEditing = false, onUpdate }: {
  passage: string; answerKey: string; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const answerMap = buildGrammarCorrectAnswerMap(answerKey);
  const ed = isEditing && !!onUpdate;
  type Marker = { num: number; word: string; start: number; len: number };
  const markers: Marker[] = [];
  let m: RegExpExecArray | null;
  const scanRegex = /(\d+)\[([^\]]+)\]/g;
  while ((m = scanRegex.exec(passage)) !== null) {
    markers.push({ num: parseInt(m[1]), word: m[2], start: m.index, len: m[0].length });
  }

  // 마커(틀린 단어) 또는 정답(올바른 단어)을 고치면, 지문 속 N[단어] 마커와 answer_key 문자열을
  // 항상 같은 소스(markers 배열)에서 다시 만들어서 둘이 어긋나지 않게 한다.
  const rebuild = (newMarkers: Marker[], newAnswerMap: Record<number, string>) => {
    let newPassage = '';
    let cursor = 0;
    for (const mk of newMarkers) {
      newPassage += passage.slice(cursor, mk.start) + `${mk.num}[${mk.word}]`;
      cursor = mk.start + mk.len;
    }
    newPassage += passage.slice(cursor);
    const newAnswerKey = newMarkers.map(mk => `${mk.num}. ${mk.word} → ${newAnswerMap[mk.num] ?? ''}`).join('  ');
    onUpdate?.(r => ({ ...r, passage: newPassage, answer_key: newAnswerKey }));
  };
  const updateWrongWord = (i: number, v: string) => {
    const next = markers.map((mk, idx) => idx === i ? { ...mk, word: v } : mk);
    rebuild(next, answerMap);
  };
  const updateCorrectWord = (num: number, v: string) => {
    rebuild(markers, { ...answerMap, [num]: v });
  };

  const parts: React.ReactNode[] = [];
  let last = 0;
  markers.forEach((mk, i) => {
    if (mk.start > last) parts.push(<span key={last}>{passage.slice(last, mk.start)}</span>);
    const correct = answerMap[mk.num] ?? '';
    parts.push(
      <span key={mk.start} className={`inline-flex items-center gap-0.5 ${showAnswer && !ed ? 'bg-rose-100 rounded px-1' : ''}`}>
        <span className="text-xs font-black text-slate-400">{mk.num}</span>
        {ed ? (
          <>
            <span className="text-slate-400">[</span>
            <EText editing value={mk.word} onChange={v => updateWrongWord(i, v)} className="px-0.5 py-0.5 text-xs font-bold bg-slate-100 text-slate-700 w-20 inline-block" />
            <span className="text-slate-400">]</span>
            <span className="text-slate-300 mx-0.5">→</span>
            <EText editing value={correct} onChange={v => updateCorrectWord(mk.num, v)} className="px-0.5 py-0.5 text-xs font-black text-emerald-600 w-20 inline-block" placeholder="바른 형태" />
          </>
        ) : (
          <>
            <span className={`px-1 py-0.5 rounded text-xs font-bold ${showAnswer ? 'line-through text-rose-500' : 'bg-slate-100 text-slate-700'}`}>[{mk.word}]</span>
            {showAnswer && correct && <span className="text-xs font-black text-emerald-600">→{correct}</span>}
          </>
        )}
      </span>
    );
    last = mk.start + mk.len;
  });
  if (last < passage.length) parts.push(<span key={last}>{passage.slice(last)}</span>);
  return (
    <div className="space-y-3">
      <p className={`text-sm font-medium text-slate-800 ${ed ? 'leading-9' : 'leading-8'}`}>{parts}</p>
      {showAnswer && !ed && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <p className="text-sm font-bold text-slate-700 whitespace-pre-wrap">{answerKey}</p>
        </div>
      )}
    </div>
  );
}

function updateSentenceArr<T extends Record<string, unknown>>(onUpdate: ResultUpdater | undefined, i: number, patch: Partial<T>) {
  onUpdate?.(r => {
    const arr = [...((r.sentences as T[]) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, sentences: arr };
  });
}

function RenderGrammarCorrectAdv({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const sentences = (result.sentences as Array<{num: number; text: string}>) ?? [];
  const answerKey = (result.answer_key as string) ?? '';
  const ed = isEditing && !!onUpdate;
  const answerMap: Record<number, string> = {};
  if (answerKey) {
    const entries = answerKey.split(/\s{2,}|\n/).filter(Boolean);
    entries.forEach(entry => {
      const m = entry.match(/^(\d+)\.\s*(.+)$/);
      if (m) answerMap[parseInt(m[1])] = m[2].trim();
    });
  }
  return (
    <div className="space-y-2">
      {(sentences || []).map((s, i) => (
        <div key={i} className="border border-slate-100 rounded-xl overflow-hidden">
          <div className="bg-slate-50 px-3 py-2.5 flex gap-2">
            <span className="text-xs font-black text-slate-400 shrink-0 w-5">{s.num}.</span>
            <EText editing={ed} value={s.text} onChange={v => updateSentenceArr(onUpdate, i, { text: v })} className="text-sm font-medium text-slate-800 leading-6 flex-1" />
          </div>
          {showAnswer && (answerMap[s.num] || ed) && (
            <div className="px-3 py-2 bg-rose-50 border-t border-rose-100 flex gap-2">
              <span className="text-xs font-black text-rose-400 shrink-0 w-5"></span>
              <span className="text-xs font-black text-rose-600">{answerMap[s.num]}</span>
            </div>
          )}
          {!showAnswer && (
            <div className="px-3 py-2">
              <div className="h-5 border-b border-dashed border-slate-200"></div>
            </div>
          )}
        </div>
      ))}
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mt-2">
          <p className="text-xs font-black text-yellow-700 mb-1">전체 정답</p>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700 whitespace-pre-wrap" multiline />
        </div>
      )}
    </div>
  );
}

function RenderTranslation({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const sentences = (result.sentences as Array<{num: number; en: string; ko: string}>) ?? [];
  const ed = isEditing && !!onUpdate;
  return (
    <div className="space-y-4">
      {(sentences || []).map((s, i) => (
        <div key={i} className="space-y-1">
          <EText editing={ed} value={s.en} onChange={v => updateSentenceArr(onUpdate, i, { en: v })} className="text-sm font-semibold text-slate-800 leading-relaxed" />
          <div className="border-b border-slate-300 pb-0.5 flex items-end gap-1">
            <span className="text-xs font-black text-slate-400 shrink-0">({s.num})</span>
            {(showAnswer || ed) && <EText editing={ed} value={s.ko} onChange={v => updateSentenceArr(onUpdate, i, { ko: v })} className="text-sm font-bold text-amber-700 pb-0.5 flex-1" />}
          </div>
          {!showAnswer && !ed && <div className="border-b border-slate-200 h-5"></div>}
        </div>
      ))}
    </div>
  );
}

// answer 문장이 바뀌면 scrambled(섞인 단어 목록)도 그 자리에서 다시 섞어, 단어배열 편집 시
// 정답 문장과 단어 목록이 어긋나는 일(이번 세션에서 실제로 고쳤던 버그)이 재발하지 않게 한다.
function reshuffleWords(answer: string): string[] {
  const words = answer.trim().split(/\s+/).filter(Boolean);
  const scrambled = [...words];
  for (let attempt = 0; attempt < 10; attempt++) {
    for (let i = scrambled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [scrambled[i], scrambled[j]] = [scrambled[j], scrambled[i]];
    }
    if (words.length < 2 || scrambled.join(' ') !== words.join(' ')) break;
  }
  return scrambled;
}

function RenderWordOrder({ result, showAnswer, showKorean, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; showKorean: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const sentences = (result.sentences as Array<{num: number; ko: string; scrambled: string[]; answer: string}>) ?? [];
  const ed = isEditing && !!onUpdate;
  return (
    <div className="space-y-5">
      {(sentences || []).map((s, i) => (
        <div key={i} className="space-y-1.5">
          {(showKorean || ed) && (
            <EText editing={ed} value={s.ko} onChange={v => updateSentenceArr(onUpdate, i, { ko: v })} className="text-sm font-bold text-rose-600 leading-relaxed" placeholder="한국어 뜻" />
          )}
          <p className="text-xs font-bold text-slate-500">
            ({(s.scrambled || []).join(' / ')})
          </p>
          <div className="border-b border-slate-300 pb-0.5 flex flex-wrap items-end gap-1 min-h-[22px]">
            <span className="text-xs font-black text-slate-400 shrink-0">({s.num})</span>
            {(showAnswer || ed) && <EText editing={ed} value={s.answer}
              onChange={v => updateSentenceArr(onUpdate, i, { answer: v, scrambled: reshuffleWords(v) })}
              className="text-sm font-bold text-amber-700 pb-0.5 flex-1 min-w-[200px]" placeholder="원문 문장 그대로" />}
          </div>
          {!showAnswer && !ed && <div className="border-b border-slate-200 h-5"></div>}
        </div>
      ))}
    </div>
  );
}

function RenderEnglishWriting({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const sentences = (result.sentences as Array<{num: number; ko: string; hint_start: string; hint_end: string; answer: string}>) ?? [];
  const ed = isEditing && !!onUpdate;
  return (
    <div className="space-y-5">
      {(sentences || []).map((s, i) => (
        <div key={i} className="space-y-1.5">
          <EText editing={ed} value={s.ko} onChange={v => updateSentenceArr(onUpdate, i, { ko: v })} className="text-sm font-bold text-slate-800 leading-relaxed" />
          <div className="border-b border-slate-300 pb-0.5 flex flex-wrap items-end gap-1 min-h-[22px]">
            <span className="text-xs font-black text-slate-400 shrink-0">({s.num})</span>
            {(showAnswer || ed) && <EText editing={ed} value={s.answer} onChange={v => updateSentenceArr(onUpdate, i, { answer: v })} className="text-sm font-bold text-amber-700 pb-0.5 flex-1 min-w-[200px]" />}
          </div>
          {!showAnswer && !ed && <div className="border-b border-slate-200 h-5"></div>}
        </div>
      ))}
    </div>
  );
}

type VocabRow = { word: string; meaning: string; syn1: string; syn1_m: string; syn2: string; syn2_m: string; syn3: string; syn3_m: string; antonym: string; antonym_m: string };
type PassageSentence = { en: string; ko: string; key_words?: string[] };

// 결과 편집에 쓰이는 mutator 콜백 — 지문분석(pdf-editor)처럼 보이는 그대로의 위치에서
// 바로 고칠 수 있게, 각 Render 컴포넌트에 isEditing + onUpdate를 내려보내고 텍스트가
// 나오는 자리에 이 컴포넌트를 대신 꽂는다 (편집 모드만 되면 input/textarea로 바뀜).
type ResultUpdater = (mutator: (r: WorkbookResult) => WorkbookResult) => void;

function EText({ value, onChange, editing, className = '', multiline = false, as = 'p', placeholder }: {
  value: string; onChange: (v: string) => void; editing: boolean; className?: string; multiline?: boolean; as?: 'p' | 'span'; placeholder?: string;
}) {
  if (!editing) {
    const Tag = as;
    return <Tag className={className}>{value}</Tag>;
  }
  const inputCls = `${className} w-full bg-white border border-indigo-300 rounded-lg px-2 py-1 focus:outline-none focus:border-indigo-500`;
  return multiline
    ? <textarea value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} rows={2} className={`${inputCls} resize-y`} />
    : <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className={inputCls} />;
}

function highlightKeyWords(text: string, keyWords: string[]): React.ReactNode {
  if (!keyWords || keyWords.length === 0) return <span>{text}</span>;
  const escaped = keyWords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);
  const colors = ['text-rose-600', 'text-blue-600', 'text-emerald-600', 'text-violet-600', 'text-amber-600'];
  let colorIdx = 0;
  const usedColors: Record<string, string> = {};
  return (
    <>
      {parts.map((part, i) => {
        const matched = keyWords.find(kw => kw.toLowerCase() === part.toLowerCase());
        if (matched) {
          if (!usedColors[matched.toLowerCase()]) {
            usedColors[matched.toLowerCase()] = colors[colorIdx++ % colors.length];
          }
          return <span key={i} className={`font-black ${usedColors[matched.toLowerCase()]}`}>{part}</span>;
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function RenderPassageTranslation({ result, isEditing = false, onUpdate }: { result: WorkbookResult; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const sentences = result.sentences as PassageSentence[] || result.items as PassageSentence[] || [];
  const titleEn = result.title_en as string || '';
  const titleKo = result.title_ko as string || '';
  const koreanSummary = result.korean_summary as string || '';
  const keywordBullets = result.keyword_bullets as string[] || [];
  const ed = isEditing && !!onUpdate;
  const updateSentence = (i: number, patch: Partial<PassageSentence>) => onUpdate?.(r => {
    const key = Array.isArray(r.sentences) ? 'sentences' : 'items';
    const arr = [...((r[key] as PassageSentence[]) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, [key]: arr };
  });
  const updateBullet = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.keyword_bullets as string[]) ?? [])];
    arr[i] = v;
    return { ...r, keyword_bullets: arr };
  });
  return (
    <div className="space-y-3">
      {/* 제목·요약 섹션 */}
      {(titleEn || koreanSummary || ed) && (
        <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
          {(titleEn || ed) && <EText editing={ed} value={titleEn} onChange={v => onUpdate?.(r => ({ ...r, title_en: v }))}
            className="text-sm font-black text-center text-slate-900" placeholder="영어 제목" />}
          {(titleKo || ed) && <EText editing={ed} value={titleKo} onChange={v => onUpdate?.(r => ({ ...r, title_ko: v }))}
            className="text-xs text-center text-slate-500" placeholder="한국어 제목" />}
          {(koreanSummary || ed) && (
            <div className="text-xs text-slate-700 mt-1 leading-relaxed flex gap-1">
              <span className="shrink-0">[요약]</span>
              <EText editing={ed} value={koreanSummary} onChange={v => onUpdate?.(r => ({ ...r, korean_summary: v }))}
                className="flex-1" multiline placeholder="한글 요약" />
            </div>
          )}
        </div>
      )}
      {/* 오른쪽 키워드 불렛 박스 */}
      {keywordBullets.length > 0 && (
        <div className="border border-indigo-200 rounded-xl p-3 bg-indigo-50">
          <p className="text-xs font-black text-indigo-700 mb-1">내용 압축 키워드</p>
          {keywordBullets.map((b, i) => (
            <div key={i} className="flex gap-1 text-xs text-slate-700">
              <span className="shrink-0">→</span>
              <EText editing={ed} value={b} onChange={v => updateBullet(i, v)} className="flex-1" />
            </div>
          ))}
        </div>
      )}
      {/* 본문·해석 */}
      {sentences.map((s, i) => (
        <div key={i} className="py-1 border-b border-slate-100 last:border-0 space-y-0.5">
          <EText editing={ed} value={s.en} onChange={v => updateSentence(i, { en: v })} className="text-sm text-slate-800 leading-relaxed" />
          <EText editing={ed} value={s.ko} onChange={v => updateSentence(i, { ko: v })} className="text-sm font-bold text-slate-600 leading-relaxed mt-0.5" />
        </div>
      ))}
    </div>
  );
}

function RenderVocabSynAnt({ result, isEditing = false, onUpdate }: { result: WorkbookResult; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const vocabTable = result.vocab_table as VocabRow[] || [];
  const ed = isEditing && !!onUpdate;
  const updateVocab = (i: number, patch: Partial<VocabRow>) => onUpdate?.(r => {
    const arr = [...((r.vocab_table as VocabRow[]) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, vocab_table: arr };
  });
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-xs border-collapse table-fixed">
        <thead>
          <tr className="bg-slate-800 text-white">
            {['표제어 (뜻)', '유의어 1 (뜻)', '유의어 2 (뜻)', '유의어 3 (뜻)', '반의어 (뜻)'].map((h, i) => (
              <th key={i} className="px-2 py-1.5 text-left font-black">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {vocabTable.map((row, i) => (
            <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
              <td className="px-2 py-1.5 border-r border-slate-100 align-top">
                {ed ? (
                  <div className="flex flex-col gap-0.5">
                    <EText editing value={row.word} onChange={v => updateVocab(i, { word: v })} className="font-black text-slate-800 text-xs" placeholder="단어" />
                    <EText editing value={row.meaning} onChange={v => updateVocab(i, { meaning: v })} className="text-slate-500 text-xs" placeholder="뜻" />
                  </div>
                ) : (
                  <><span className="font-black text-slate-800">{row.word}</span>{row.meaning && <span className="text-slate-500 ml-1">({row.meaning})</span>}</>
                )}
              </td>
              {([['syn1','syn1_m'],['syn2','syn2_m'],['syn3','syn3_m']] as const).map(([k,m]) => (
                <td key={k} className="px-2 py-1.5 border-r border-slate-100 align-top">
                  {ed ? (
                    <div className="flex flex-col gap-0.5">
                      <EText editing value={(row as Record<string,string>)[k]} onChange={v => updateVocab(i, { [k]: v } as Partial<VocabRow>)} className="font-bold text-blue-700 text-xs" placeholder="유의어" />
                      <EText editing value={(row as Record<string,string>)[m]} onChange={v => updateVocab(i, { [m]: v } as Partial<VocabRow>)} className="text-slate-500 text-xs" placeholder="뜻" />
                    </div>
                  ) : (
                    (row as Record<string,string>)[k] && <>
                      <span className="font-bold text-blue-700">{(row as Record<string,string>)[k]}</span>
                      {(row as Record<string,string>)[m] && <span className="text-slate-500 ml-1">({(row as Record<string,string>)[m]})</span>}
                    </>
                  )}
                </td>
              ))}
              <td className="px-2 py-1.5 align-top">
                {ed ? (
                  <div className="flex flex-col gap-0.5">
                    <EText editing value={row.antonym} onChange={v => updateVocab(i, { antonym: v })} className="font-bold text-rose-600 text-xs" placeholder="반의어" />
                    <EText editing value={row.antonym_m} onChange={v => updateVocab(i, { antonym_m: v })} className="text-slate-500 text-xs" placeholder="뜻" />
                  </div>
                ) : (
                  row.antonym && <>
                    <span className="font-bold text-rose-600">{row.antonym}</span>
                    {row.antonym_m && <span className="text-slate-500 ml-1">({row.antonym_m})</span>}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RenderParagraphOrder({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const fixedParagraph = (result.fixed_paragraph as string) ?? '';
  const shuffled = (result.shuffled_paragraphs as Array<{label: string; text: string}>) ?? [];
  const answerKey = (result.answer_key as string) ?? '';
  const ed = isEditing && !!onUpdate;
  const updateShuffled = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.shuffled_paragraphs as Array<{label:string;text:string}>) ?? [])];
    arr[i] = { ...arr[i], text: v };
    return { ...r, shuffled_paragraphs: arr };
  });
  return (
    <div className="space-y-3">
      <div className="border-2 border-slate-900 rounded-xl p-3 bg-white">
        <p className="text-xs font-black text-slate-900 mb-1">제시 단락 (고정)</p>
        <EText editing={ed} value={fixedParagraph} onChange={v => onUpdate?.(r => ({ ...r, fixed_paragraph: v }))} className="text-sm font-medium text-slate-800" multiline />
      </div>
      {shuffled.map((p, i) => (
        <div key={i} className="border border-slate-200 rounded-xl p-3">
          <p className="text-xs font-black text-slate-500 mb-1">({p.label})</p>
          <EText editing={ed} value={p.text} onChange={v => updateShuffled(i, v)} className="text-sm font-medium text-slate-800" multiline />
        </div>
      ))}
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700" />
        </div>
      )}
    </div>
  );
}

function RenderSentenceArrange({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const fixedSentence = (result.fixed_sentence as string) ?? '';
  const shuffled = (result.shuffled_sentences as Array<{label: string; text: string}>) ?? [];
  const answerKey = (result.answer_key as string) ?? '';
  const ed = isEditing && !!onUpdate;
  const updateShuffled = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.shuffled_sentences as Array<{label:string;text:string}>) ?? [])];
    arr[i] = { ...arr[i], text: v };
    return { ...r, shuffled_sentences: arr };
  });
  return (
    <div className="space-y-3">
      <div className="border-2 border-slate-900 rounded-xl p-3 bg-white">
        <p className="text-xs font-black text-slate-900 mb-1">주어진 문장 (고정)</p>
        <EText editing={ed} value={fixedSentence} onChange={v => onUpdate?.(r => ({ ...r, fixed_sentence: v }))} className="text-sm font-medium text-slate-800" multiline />
      </div>
      {shuffled.map((s, i) => (
        <div key={i} className="border border-slate-200 rounded-xl p-3">
          <p className="text-xs font-black text-slate-500 mb-1">({s.label})</p>
          <EText editing={ed} value={s.text} onChange={v => updateShuffled(i, v)} className="text-sm font-medium text-slate-800" multiline />
        </div>
      ))}
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700" />
        </div>
      )}
    </div>
  );
}

// 문장 삽입 지문은 "①②③④⑤ 기호가 문장 맨 앞에 붙은 채 이어지는 한 단락"이라,
// 문장 끝 부호(.!?) 뒤 공백 기준으로 쪼개면 각 조각이 "(기호)?문장" 형태로 자연스럽게 떨어진다.
const SENTENCE_INSERTION_MARKER_RE = /^([①②③④⑤])\s*/;
function splitSentenceInsertionPassage(passage: string): string[] {
  return passage.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
}

function SentenceInsertionPassageEditor({ passage, insertSentence, onUpdate }: {
  passage: string; insertSentence: string; onUpdate: ResultUpdater;
}) {
  const [movingIdx, setMovingIdx] = useState<number | null>(null);
  const sentences = splitSentenceInsertionPassage(passage);

  const handleMarkerClick = (idx: number) => {
    setMovingIdx(prev => (prev === idx ? null : idx));
  };

  const handleSentenceClick = (idx: number) => {
    const next = [...sentences];
    if (movingIdx !== null) {
      // 번호 이동/교환 — 기존 위치에서 기호를 떼어 클릭한 문장 앞에 붙인다.
      // 대상 문장에 이미 다른 기호가 있었다면 서로 자리를 맞바꾼다.
      const fromMatch = next[movingIdx].match(SENTENCE_INSERTION_MARKER_RE);
      const marker = fromMatch?.[1];
      if (!marker) { setMovingIdx(null); return; }
      const targetMatch = next[idx].match(SENTENCE_INSERTION_MARKER_RE);
      next[movingIdx] = next[movingIdx].replace(SENTENCE_INSERTION_MARKER_RE, '');
      if (targetMatch && idx !== movingIdx) {
        next[idx] = next[idx].replace(SENTENCE_INSERTION_MARKER_RE, `${marker} `);
        next[movingIdx] = `${targetMatch[1]} ${next[movingIdx]}`;
      } else {
        next[idx] = `${marker} ${next[idx].replace(SENTENCE_INSERTION_MARKER_RE, '')}`;
      }
      onUpdate(r => ({ ...r, passage: next.join(' ') }));
      setMovingIdx(null);
    } else {
      // 클릭한 문장과 "삽입할 문장"을 맞바꾼다 — 기호는 그 자리에 그대로 둔다.
      const m = next[idx].match(SENTENCE_INSERTION_MARKER_RE);
      const markerPrefix = m ? `${m[1]} ` : '';
      const current = next[idx].replace(SENTENCE_INSERTION_MARKER_RE, '');
      next[idx] = `${markerPrefix}${insertSentence.trim()}`;
      onUpdate(r => ({ ...r, passage: next.join(' '), insert_sentence: current }));
    }
  };

  return (
    <div className="text-sm font-medium leading-relaxed text-slate-800">
      <div className="mb-2 text-[11px] font-bold text-slate-400">
        문장을 클릭하면 &ldquo;삽입할 문장&rdquo;과 바뀌고, 번호(①~⑤)를 클릭하면 다른 문장 앞으로 옮길 수 있어요.
      </div>
      {movingIdx !== null && (
        <div className="mb-2 text-xs font-bold text-indigo-600 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-1.5 flex items-center justify-between">
          <span>번호 이동 모드 — 옮길 위치의 문장을 클릭하세요</span>
          <button type="button" onClick={() => setMovingIdx(null)} className="underline">취소</button>
        </div>
      )}
      {sentences.map((s, i) => {
        const m = s.match(SENTENCE_INSERTION_MARKER_RE);
        const text = m ? s.replace(SENTENCE_INSERTION_MARKER_RE, '') : s;
        return (
          <span key={i}>
            {m && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); handleMarkerClick(i); }}
                className={`font-black mr-0.5 ${movingIdx === i ? 'text-indigo-600 ring-2 ring-indigo-400 rounded' : 'text-indigo-700 hover:text-indigo-500'}`}
                title="클릭해서 이 번호 이동"
              >
                {m[1]}
              </button>
            )}
            <span
              onClick={() => handleSentenceClick(i)}
              className="cursor-pointer hover:bg-indigo-50 rounded transition"
              title={movingIdx !== null ? '여기로 번호 이동' : '"삽입할 문장"과 치환'}
            >
              {text}
            </span>{' '}
          </span>
        );
      })}
    </div>
  );
}

function RenderSentenceInsertion({ result, showAnswer, isEditing = false, onUpdate }: {
  result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  const insertSentence = (result.insert_sentence as string) ?? '';
  const passage = (result.passage as string) ?? '';
  const answerKey = (result.answer_key as string) ?? '';
  const ed = isEditing && !!onUpdate;
  return (
    <div className="space-y-3">
      <div className="border-2 border-slate-900 rounded-xl p-3 bg-white">
        <p className="text-xs font-black text-slate-900 mb-1">삽입할 문장</p>
        <EText editing={ed} value={insertSentence} onChange={v => onUpdate?.(r => ({ ...r, insert_sentence: v }))} className="text-sm font-bold text-slate-800 italic" />
      </div>
      {ed
        ? <SentenceInsertionPassageEditor passage={passage} insertSentence={insertSentence} onUpdate={onUpdate} />
        : <EText editing={false} value={passage} onChange={() => {}} className="text-sm font-medium leading-relaxed text-slate-800" multiline />
      }
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700" />
        </div>
      )}
    </div>
  );
}

function RenderSuneungPassage({ passage, answerKey, showAnswer }: { passage: string; answerKey: string; showAnswer: boolean }) {
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium leading-8 text-slate-800">{passage}</p>
      {showAnswer && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <p className="text-sm font-bold text-slate-700">{answerKey}</p>
        </div>
      )}
    </div>
  );
}

function RenderSuneungVocabWrong({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const passage = result.passage as string ?? '';
  const answerKey = result.answer_key as string ?? '';
  const ed = isEditing && !!onUpdate;
  const markerRegex = /([①②③④⑤])([a-zA-Z''\-]+)/g;
  type Marker = { circle: string; word: string; start: number; len: number };
  const markers: Marker[] = [];
  let mm: RegExpExecArray | null;
  while ((mm = markerRegex.exec(passage)) !== null) {
    markers.push({ circle: mm[1], word: mm[2], start: mm.index, len: mm[0].length });
  }
  const updateWord = (i: number, v: string) => onUpdate?.(r => {
    let newPassage = '';
    let cursor = 0;
    markers.forEach((mk, idx) => {
      const word = idx === i ? v : mk.word;
      newPassage += passage.slice(cursor, mk.start) + `${mk.circle}${word}`;
      cursor = mk.start + mk.len;
    });
    newPassage += passage.slice(cursor);
    return { ...r, passage: newPassage };
  });
  const parts: React.ReactNode[] = [];
  let last = 0;
  markers.forEach((mk, i) => {
    if (mk.start > last) parts.push(<span key={last}>{passage.slice(last, mk.start)}</span>);
    parts.push(
      <span key={mk.start} className="inline-flex items-baseline">
        <span className="font-black text-slate-700">{mk.circle}</span>
        {ed ? (
          <EText editing value={mk.word} onChange={v => updateWord(i, v)} className="underline font-semibold w-20 inline-block" />
        ) : (
          <span className="underline font-semibold">{mk.word}</span>
        )}
      </span>
    );
    last = mk.start + mk.len;
  });
  if (last < passage.length) parts.push(<span key={last}>{passage.slice(last)}</span>);
  return (
    <div className="space-y-3">
      <p className={`text-sm font-medium text-slate-800 ${ed ? 'leading-9' : 'leading-8'}`}>{parts}</p>
      {(showAnswer || ed) && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
          <p className="text-xs font-black text-yellow-700 mb-1">정답</p>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700" placeholder="③ (scared → pleased)" />
        </div>
      )}
    </div>
  );
}

function RenderSuneungVocabABC({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const passage = result.passage as string ?? '';
  const choices = (result.choices as Array<{label: string; A: string; B: string; C: string}>) || [];
  const answerKey = result.answer_key as string ?? '';
  const ed = isEditing && !!onUpdate;
  const parts = passage.split(/(\([ABC]\)\[[^\]]+\])/g);
  const updateChoice = (i: number, key: 'A'|'B'|'C', v: string) => onUpdate?.(r => {
    const arr = [...((r.choices as Array<{label:string;A:string;B:string;C:string}>) ?? [])];
    arr[i] = { ...arr[i], [key]: v };
    return { ...r, choices: arr };
  });
  return (
    <div className="space-y-4">
      {ed ? (
        <EText editing value={passage} onChange={v => onUpdate?.(r => ({ ...r, passage: v }))} className="text-sm font-medium leading-relaxed text-slate-800" multiline placeholder="(A)[word1 / word2] 형식 마커 포함 지문" />
      ) : (
        <p className="text-sm font-medium leading-8 text-slate-800">
          {parts.map((part, i) => {
            const m = part.match(/\(([ABC])\)\[([^\]]+)\]/);
            if (m) return (
              <span key={i} className="inline-flex items-baseline gap-0.5">
                <span className="font-black text-violet-600">({m[1]})</span>
                <span className="rounded px-1.5 font-bold text-sm">[{m[2]}]</span>
              </span>
            );
            return <span key={i}>{part}</span>;
          })}
        </p>
      )}
      <div className="border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200">
              <th className="py-2 px-3 w-8 text-left"></th>
              <th className="py-2 px-6 text-center font-black text-slate-600">(A)</th>
              <th className="py-2 px-6 text-center font-black text-slate-600">(B)</th>
              <th className="py-2 px-6 text-center font-black text-slate-600">(C)</th>
            </tr>
          </thead>
          <tbody>
            {choices.map((c, i) => {
              const correct = showAnswer && c.label === answerKey;
              return (
                <tr key={i} className={`border-t border-slate-100 ${correct ? 'bg-yellow-50' : ''}`}>
                  <td className="py-2 px-3 font-black text-slate-400">{c.label}</td>
                  {(['A','B','C'] as const).map(k => (
                    <td key={k} className={`py-2 px-6 text-center font-semibold ${correct ? 'text-emerald-600 font-black' : 'text-slate-700'}`}>
                      <EText editing={ed} value={c[k]} onChange={v => updateChoice(i, k, v)} className="text-center" />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(showAnswer || ed) && <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3"><p className="text-xs font-black text-yellow-700 mb-0.5">정답</p><EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-sm font-bold text-slate-700" /></div>}
    </div>
  );
}

function RenderComboGrammarInsert({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const passage = result.passage as string ?? '';
  const insertSentence = result.insert_sentence as string ?? '';
  const insertAnswer = result.insert_answer as string ?? '';
  const grammarWrong = (result.grammar_wrong as string[]) || [];
  const grammarAnswers = (result.grammar_answers as Array<{num:string;wrong:string;correct:string}>) || [];
  const ed = isEditing && !!onUpdate;
  const parts = passage.split(/(\([A-E]\)|[①②③④⑤] ?[a-zA-Z][a-zA-Z0-9''‘’\-]*)/g);
  const renderPassage = () => parts.map((part, i) => {
    const ins = part.match(/^\(([A-E])\)$/);
    if (ins) return (
      <span key={i} className="font-black text-violet-700 mx-0.5 text-xs align-middle">({ins[1]})</span>
    );
    const gm = part.match(/^([①②③④⑤]) ?(.+)$/);
    if (gm) {
      const wrong = grammarWrong.includes(gm[1]);
      return (
        <span key={i}>
          <span className="font-black">{gm[1]}</span>
          <span className={`font-bold underline${wrong && showAnswer ? ' text-rose-600' : ''}`}>{gm[2]}</span>
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
  const choiceNums = ['①','②','③','④','⑤'];
  const choiceLabels = ['A','B','C','D','E'];
  const updateGrammarAnswer = (num: string, v: string) => onUpdate?.(r => {
    const arr = [...((r.grammar_answers as Array<{num:string;wrong:string;correct:string}>) ?? [])];
    const idx = arr.findIndex(a => a.num === num);
    if (idx >= 0) arr[idx] = { ...arr[idx], correct: v };
    else arr.push({ num, wrong: '', correct: v });
    return { ...r, grammar_answers: arr };
  });
  return (
    <div className="text-sm leading-loose">
      {ed ? (
        <EText editing value={passage} onChange={v => onUpdate?.(r => ({ ...r, passage: v }))} className="mb-4" multiline placeholder="(A)~(E) 삽입 위치, ①~⑤ 어법 마커 포함 지문" />
      ) : (
        <p className="mb-4">{renderPassage()}</p>
      )}
      <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">
          1. 위 글의 밑줄 친 {grammarWrong.join(', ')}를 어법에 맞게 바꾸어 쓰시오.
        </p>
        <div className="space-y-1">
          {grammarWrong.map((num, i) => {
            const ans = grammarAnswers.find(a => a.num === num);
            return (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="font-black w-5 shrink-0">{num}</span>
                {(showAnswer || ed)
                  ? <EText editing={ed} value={ans?.correct ?? ''} onChange={v => updateGrammarAnswer(num, v)} className="font-bold text-emerald-600 flex-1" />
                  : <span className="border-b border-slate-400 inline-block min-w-[180px]">&nbsp;</span>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">
          2. 위 글의 흐름상 (A)~(E) 중 주어진 문장이 들어가기에 가장 적절한 곳은 어디인가?
        </p>
        <div className="bg-white border border-slate-200 rounded p-2 mb-3 text-sm text-slate-700 italic">
          <EText editing={ed} value={insertSentence} onChange={v => onUpdate?.(r => ({ ...r, insert_sentence: v }))} />
        </div>
        <div className="flex flex-wrap gap-5 text-sm">
          {choiceLabels.map((l, i) => {
            const hit = showAnswer && insertAnswer === `(${l})`;
            return <span key={i} className={hit ? 'font-black text-rose-600 underline' : ''}>{choiceNums[i]} {l}</span>;
          })}
        </div>
        {(showAnswer || ed) && (
          <div className="mt-2 text-xs font-bold text-amber-700 flex items-center gap-1">
            <span>정답:</span>
            <EText editing={ed} value={insertAnswer} onChange={v => onUpdate?.(r => ({ ...r, insert_answer: v }))} placeholder="(C)" />
          </div>
        )}
      </div>
    </div>
  );
}

function renderWithErrorHighlight(text: string, errors: Array<{wrong: string}>) {
  const sortedErrors = [...errors].sort((a, b) => b.wrong.length - a.wrong.length);
  const escaped = sortedErrors.map(e => e.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return <>{text}</>;
  const regex = new RegExp(`(${escaped.join('|')})`, 'g');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) => {
        const isError = sortedErrors.some(e => e.wrong === part);
        return isError
          ? <span key={i} className="underline decoration-red-500 decoration-2 font-bold">{part}</span>
          : <span key={i}>{part}</span>;
      })}
    </>
  );
}

function RenderComboGrammarOrder({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const paragraphs = (result.paragraphs as Array<{label:string;text:string}>) || [];
  const orderAnswer = result.order_answer as string ?? '';
  const grammarErrors = (result.grammar_errors as Array<{label:string;wrong:string;correct:string}>) || [];
  const ed = isEditing && !!onUpdate;
  const updateParagraph = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.paragraphs as Array<{label:string;text:string}>) ?? [])];
    arr[i] = { ...arr[i], text: v };
    return { ...r, paragraphs: arr };
  });
  const updateError = (i: number, patch: Partial<{wrong:string;correct:string}>) => onUpdate?.(r => {
    const arr = [...((r.grammar_errors as Array<{label:string;wrong:string;correct:string}>) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, grammar_errors: arr };
  });
  return (
    <div className="text-sm leading-loose">
      <div className="space-y-3 mb-4">
        {paragraphs.map((p, i) => (
          <div key={i} className="flex gap-2 items-start">
            <span className="font-black text-amber-700 shrink-0 mt-0.5">{p.label}</span>
            {ed
              ? <EText editing value={p.text} onChange={v => updateParagraph(i, v)} className="text-slate-800 flex-1" multiline />
              : <p className="text-slate-800">{renderWithErrorHighlight(p.text, grammarErrors)}</p>}
          </div>
        ))}
      </div>
      <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">1. 주어진 글 (A)에 이어질 내용을 순서에 맞게 배열하시오.</p>
        <p className="text-sm text-slate-500">정답: (A) - &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</p>
        {(showAnswer || ed) && (
          <div className="mt-1 text-xs font-bold text-amber-700 flex items-center gap-1">
            <span>정답:</span>
            <EText editing={ed} value={orderAnswer} onChange={v => onUpdate?.(r => ({ ...r, order_answer: v }))} placeholder="(A) - (D) - (B) - (C) - (E)" />
          </div>
        )}
      </div>
      <div className="mt-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">2. 위 글에서 어법상 어색한 부분을 각각 바르게 고치시오. (3개)</p>
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-100">
              <th className="py-1 px-2 border border-slate-300 w-8 text-center"></th>
              <th className="py-1 px-2 border border-slate-300 text-center font-black text-slate-600">어색한 부분</th>
              <th className="py-1 px-2 border border-slate-300 w-8"></th>
              <th className="py-1 px-2 border border-slate-300 text-center font-black text-slate-600">고친 부분</th>
            </tr>
          </thead>
          <tbody>
            {(showAnswer || ed) ? grammarErrors.map((e, i) => (
              <tr key={i}>
                <td className="py-2 px-2 border border-slate-200 font-bold text-slate-500 text-center">{e.label}</td>
                <td className="py-2 px-2 border border-slate-200 font-bold text-rose-600 text-center">
                  <EText editing={ed} value={e.wrong} onChange={v => updateError(i, { wrong: v })} className="text-center" />
                </td>
                <td className="py-2 px-2 border border-slate-200 text-slate-400 text-center">→</td>
                <td className="py-2 px-2 border border-slate-200 font-bold text-emerald-600 text-center">
                  <EText editing={ed} value={e.correct} onChange={v => updateError(i, { correct: v })} className="text-center" />
                </td>
              </tr>
            )) : [1,2,3].map((n, i) => (
              <tr key={i}>
                <td className="py-2 px-2 border border-slate-200 font-bold text-slate-500 text-center">({n})</td>
                <td className="py-4 px-2 border border-slate-200"></td>
                <td className="py-2 px-2 border border-slate-200 text-slate-400 text-center">→</td>
                <td className="py-4 px-2 border border-slate-200"></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RenderComboVocabFill({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const passage = result.passage as string ?? '';
  const q1Choices = (result.q1_choices as Array<{label:string;word:string}>) || [];
  const q1Answer = result.q1_answer as string ?? '';
  const q2Items = (result.q2_items as Array<{blank:string;words:string[];answer:string;ko?:string}>) || [];
  const hasKo = q2Items.some(item => item.ko);
  const q2Instruction = hasKo
    ? '주어진 단어를 모두 사용하여 다음 우리말과 같은 뜻이 되도록 배열하시오.'
    : '보기의 단어를 활용하여 빈칸을 완성하시오.';
  const ed = isEditing && !!onUpdate;
  const parts = passage.split(/(\([A-D가나]\)\[_+\])/g);
  const renderPassage = () => parts.map((part, i) => {
    const m = part.match(/^\(([A-D가나])\)(\[_+\])$/);
    if (!m) return <span key={i}>{part}</span>;
    const isLong = /[가나]/.test(m[1]);
    return (
      <span key={i}>
        <span className={`font-black ${isLong ? 'text-violet-700' : 'text-amber-700'}`}>({m[1]})</span>
        <span className={`border-b-2 border-slate-700 inline-block ${isLong ? 'min-w-[200px]' : 'min-w-[52px]'}`}>&nbsp;</span>
      </span>
    );
  });
  const updateQ1Choice = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.q1_choices as Array<{label:string;word:string}>) ?? [])];
    arr[i] = { ...arr[i], word: v };
    return { ...r, q1_choices: arr };
  });
  const updateQ2Item = (i: number, patch: Partial<{words:string[];answer:string;ko:string}>) => onUpdate?.(r => {
    const arr = [...((r.q2_items as Array<{blank:string;words:string[];answer:string;ko?:string}>) ?? [])];
    arr[i] = { ...arr[i], ...patch };
    return { ...r, q2_items: arr };
  });
  return (
    <div className="text-sm leading-loose">
      {ed ? (
        <EText editing value={passage} onChange={v => onUpdate?.(r => ({ ...r, passage: v }))} className="mb-4" multiline placeholder="(A)[____], (가)[________] 형식 빈칸 포함 지문" />
      ) : (
        <p className="mb-4">{renderPassage()}</p>
      )}
      <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">1. 문맥상 위 글의 빈칸 (A)~(D)에 들어갈 수 없는 단어 하나는?</p>
        <div className="flex flex-wrap gap-3 text-sm items-center">
          {q1Choices.map((c, i) => {
            const hit = showAnswer && c.label === q1Answer;
            return (
              <span key={i} className={`inline-flex items-center gap-1 ${hit ? 'font-black text-rose-600 underline' : ''}`}>
                {c.label} <EText editing={ed} value={c.word} onChange={v => updateQ1Choice(i, v)} className="w-20" />
              </span>
            );
          })}
        </div>
        {(showAnswer || ed) && (
          <div className="mt-2 text-xs font-bold text-amber-700 flex items-center gap-1">
            <span>정답:</span><EText editing={ed} value={q1Answer} onChange={v => onUpdate?.(r => ({ ...r, q1_answer: v }))} placeholder="③" />
          </div>
        )}
      </div>
      <div className="mt-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-1">2. 위 글의 빈칸 (가),(나)에 들어갈 말을 &lt;조건&gt;에 맞게 쓰시오.</p>
        <div className="text-xs text-slate-600 bg-white rounded p-2 border mb-3">
          <p className="font-bold mb-0.5">&lt;조건&gt;</p>
          <p>{q2Instruction}</p>
        </div>
        {q2Items.map((item, i) => (
          <div key={i} className="mb-3 last:mb-0">
            {(item.ko || ed) && (
              <EText editing={ed} value={item.ko ?? ''} onChange={v => updateQ2Item(i, { ko: v })} className="text-xs text-slate-600 bg-indigo-50 rounded px-2 py-1 border border-indigo-100 mb-1 italic" placeholder="한국어 번역" />
            )}
            <p className="text-xs font-black text-violet-700 mb-1">{item.blank} &lt;보기&gt;</p>
            <EText editing={ed} value={item.words.join(' / ')} onChange={v => updateQ2Item(i, { words: v.split('/').map(w => w.trim()).filter(Boolean) })}
              className="text-xs text-slate-700 bg-white rounded p-2 border leading-relaxed" />
            {(showAnswer || ed) && (
              <div className="mt-1 text-xs font-bold text-amber-700 flex items-center gap-1">
                <span>정답:</span><EText editing={ed} value={item.answer} onChange={v => updateQ2Item(i, { answer: v })} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function RenderComboVocabGrammar({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const passage = result.passage as string ?? '';
  const q1Choices = (result.q1_choices as Array<{label:string;blank:string;word:string}>) || [];
  const q1Answer = result.q1_answer as string ?? '';
  const q2Choices = (result.q2_choices as Array<{label:string;pair:string}>) || [];
  const q2Answer = result.q2_answer as string ?? '';
  const ed = isEditing && !!onUpdate;
  const parts = passage.split(/(\([A-E]\)_{3,}|[①②③④⑤][a-zA-Z''\-]+)/g);
  const renderPassage = () => parts.map((part, i) => {
    const bm = part.match(/^\(([A-E])\)(_{3,})$/);
    if (bm) return (
      <span key={i}>
        <span className="font-black text-amber-700">({bm[1]})</span>
        <span className="border-b-2 border-slate-700 inline-block" style={{minWidth:52}}>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
      </span>
    );
    const gm = part.match(/^([①②③④⑤])(.+)$/);
    if (gm) return (
      <span key={i}>
        <span className="font-black">{gm[1]}</span>
        <span className="font-bold underline">{gm[2]}</span>
      </span>
    );
    return <span key={i}>{part}</span>;
  });
  const updateQ1Choice = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.q1_choices as Array<{label:string;blank:string;word:string}>) ?? [])];
    arr[i] = { ...arr[i], word: v };
    return { ...r, q1_choices: arr };
  });
  const updateQ2Choice = (i: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.q2_choices as Array<{label:string;pair:string}>) ?? [])];
    arr[i] = { ...arr[i], pair: v };
    return { ...r, q2_choices: arr };
  });
  return (
    <div className="text-sm leading-loose">
      {ed ? (
        <EText editing value={passage} onChange={v => onUpdate?.(r => ({ ...r, passage: v }))} className="mb-4" multiline placeholder="(A)___~(E)___ 빈칸, ①~⑤ 어법 마커 포함 지문" />
      ) : (
        <p className="mb-4">{renderPassage()}</p>
      )}
      <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">1. 위 글의 빈칸 (A)~(E)에 들어갈 말로 적절하지 않은 것은?</p>
        <div className="flex flex-wrap gap-3 text-sm items-center">
          {q1Choices.map((c, i) => {
            const hit = showAnswer && c.label === q1Answer;
            return (
              <span key={i} className={`inline-flex items-center gap-1 ${hit ? 'font-black text-rose-600 underline' : ''}`}>
                {c.label} {c.blank} <EText editing={ed} value={c.word} onChange={v => updateQ1Choice(i, v)} className="w-20" />
              </span>
            );
          })}
        </div>
        {(showAnswer || ed) && (
          <div className="mt-2 text-xs font-bold text-amber-700 flex items-center gap-1">
            <span>정답:</span><EText editing={ed} value={q1Answer} onChange={v => onUpdate?.(r => ({ ...r, q1_answer: v }))} />
          </div>
        )}
      </div>
      <div className="mt-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <p className="text-xs font-black text-slate-700 mb-2">2. 위 글의 ①~⑤ 중 어법상 어색한 것만 고른 것은?</p>
        <div className="flex flex-wrap gap-3 text-sm items-center">
          {q2Choices.map((c, i) => {
            const hit = showAnswer && c.label === q2Answer;
            return (
              <span key={i} className={`inline-flex items-center gap-1 ${hit ? 'font-black text-rose-600 underline' : ''}`}>
                {c.label} <EText editing={ed} value={c.pair} onChange={v => updateQ2Choice(i, v)} className="w-16" />
              </span>
            );
          })}
        </div>
        {(showAnswer || ed) && (
          <div className="mt-2 text-xs font-bold text-amber-700 flex items-center gap-1">
            <span>정답:</span><EText editing={ed} value={q2Answer} onChange={v => onUpdate?.(r => ({ ...r, q2_answer: v }))} />
          </div>
        )}
      </div>
    </div>
  );
}

const ANALYSIS_ROLES: Record<string, { text: string; border: string; bg: string; label: string; paren?: boolean }> = {
  // 필수 문장 성분
  'S':     { text: 'text-blue-700',   border: 'border-blue-500',   bg: 'bg-blue-50',    label: 'S 주어' },
  'V':     { text: 'text-red-600',    border: 'border-red-500',    bg: 'bg-red-50',     label: 'V 동사' },
  'O':     { text: 'text-emerald-700',border: 'border-emerald-500',bg: 'bg-emerald-50', label: 'O 목적어' },
  'SC':    { text: 'text-violet-700', border: 'border-violet-500', bg: 'bg-violet-50',  label: 'SC 주격보어' },
  'OC':    { text: 'text-amber-700',  border: 'border-amber-500',  bg: 'bg-amber-50',   label: 'OC 목적격보어' },
  // 수식어구/절 (괄호 표시)
  '전치사구':  { text: 'text-slate-600',  border: 'border-slate-500',  bg: 'bg-slate-100',  label: '전치사구',  paren: true },
  'to부정사구':{ text: 'text-orange-700', border: 'border-orange-500', bg: 'bg-orange-50',  label: 'to부정사구', paren: true },
  '현재분사구':{ text: 'text-teal-700',   border: 'border-teal-500',   bg: 'bg-teal-50',    label: '현재분사구', paren: true },
  '과거분사구':{ text: 'text-cyan-700',   border: 'border-cyan-500',   bg: 'bg-cyan-50',    label: '과거분사구', paren: true },
  '관계절':   { text: 'text-indigo-700', border: 'border-indigo-500', bg: 'bg-indigo-50',  label: '관계절',   paren: true },
  '부사절':   { text: 'text-rose-700',   border: 'border-rose-500',   bg: 'bg-rose-50',    label: '부사절',   paren: true },
  '명사절':   { text: 'text-purple-700', border: 'border-purple-500', bg: 'bg-purple-50',  label: '명사절',   paren: true },
  // 단순 수식어
  'M':     { text: 'text-gray-500',   border: 'border-gray-300',   bg: 'bg-gray-50',    label: 'M 수식어' },
};
const PHRASE_ROLES = new Set(['전치사구','to부정사구','현재분사구','과거분사구','관계절','부사절','명사절']);
function getAnalysisStyle(role: string) {
  return ANALYSIS_ROLES[role] ?? { text: 'text-gray-500', border: 'border-gray-300', bg: 'bg-gray-50', label: role };
}

function RenderPassageAnalysis({ result, isEditing = false, onUpdate }: { result: WorkbookResult; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  type Chunk = { text: string; role: string };
  type Sentence = { num: number; en: string; ko: string; chunks: Chunk[] };
  const sentences = (result.sentences as Sentence[]) ?? [];
  const isPhrase = (role: string) => PHRASE_ROLES.has(role);
  const ed = isEditing && !!onUpdate;
  const updateChunk = (si: number, ci: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.sentences as Sentence[]) ?? [])];
    const chunks = [...arr[si].chunks];
    chunks[ci] = { ...chunks[ci], text: v };
    arr[si] = { ...arr[si], chunks };
    return { ...r, sentences: arr };
  });
  const updateKo = (si: number, v: string) => onUpdate?.(r => {
    const arr = [...((r.sentences as Sentence[]) ?? [])];
    arr[si] = { ...arr[si], ko: v };
    return { ...r, sentences: arr };
  });

  return (
    <div className="space-y-3">
      {/* 범례 */}
      <div className="flex flex-wrap gap-1.5 p-3 bg-slate-50 rounded-xl border border-slate-200">
        {(['S','V','O','SC','OC'] as const).map(role => {
          const s = getAnalysisStyle(role);
          return <span key={role} className={`px-2 py-0.5 rounded text-[10px] font-black border ${s.text} ${s.border} ${s.bg}`}>{s.label}</span>;
        })}
        <span className="text-[10px] text-slate-300 self-center">|</span>
        {(['전치사구','to부정사구','현재분사구','과거분사구','관계절','부사절','명사절'] as const).map(role => {
          const s = getAnalysisStyle(role);
          return <span key={role} className={`px-2 py-0.5 rounded text-[10px] font-black border ${s.text} ${s.border} ${s.bg}`}>({s.label})</span>;
        })}
        <span className="text-[10px] text-slate-300 self-center">|</span>
        <span className="text-[10px] text-slate-400 self-center">M 수식어</span>
      </div>

      {/* 헤더 */}
      <div className="flex rounded-xl overflow-hidden border border-slate-200 text-xs font-black">
        <div className="w-[70%] bg-slate-800 text-white px-4 py-2">영어 구문분석</div>
        <div className="w-[30%] bg-slate-700 text-white px-4 py-2 border-l border-slate-600">한국어 번역</div>
      </div>

      {/* 문장별 2단 레이아웃 */}
      {sentences.map((sent, si) => (
        <div key={sent.num} className="flex border border-slate-200 rounded-xl overflow-hidden">
          {/* 왼쪽 70%: 구문분석 영어 */}
          <div className="w-[70%] p-4 bg-white border-r border-slate-100">
            <div className="flex flex-wrap gap-x-2 gap-y-3 items-end">
              {sent.chunks.map((chunk, ci) => {
                const s = getAnalysisStyle(chunk.role);
                const phrase = isPhrase(chunk.role);
                return (
                  <div key={ci} className="flex flex-col items-center">
                    {ed ? (
                      <EText editing value={chunk.text} onChange={v => updateChunk(si, ci, v)}
                        className={`text-sm font-bold px-1 py-0.5 ${s.text} ${phrase ? 'italic' : ''}`} />
                    ) : (
                      <span className={`text-sm font-bold px-1.5 py-0.5 border-b-2 ${s.text} ${s.border} ${phrase ? 'italic' : ''}`}>
                        {phrase ? `(${chunk.text})` : chunk.text}
                      </span>
                    )}
                    <span className={`text-[9px] font-black mt-0.5 ${s.text}`}>{s.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {/* 오른쪽 30%: 한국어 번역 */}
          <div className="w-[30%] p-3 bg-slate-50 flex items-start gap-1.5">
            <span className="text-[10px] font-black text-slate-400 mt-0.5 shrink-0">{sent.num}.</span>
            <EText editing={ed} value={sent.ko} onChange={v => updateKo(si, v)} className="text-xs font-bold text-slate-600 leading-relaxed flex-1" multiline />
          </div>
        </div>
      ))}
    </div>
  );
}

function RenderSummarySentence({ result, showAnswer, isEditing = false, onUpdate }: { result: WorkbookResult; showAnswer: boolean; isEditing?: boolean; onUpdate?: ResultUpdater }) {
  const summary = (result.summary as string) ?? '';
  const instruction = (result.instruction as string) ?? '다음 글의 내용을 한 문장으로 요약할 때, 빈칸에 들어갈 알맞은 단어를 본문에서 찾아 쓰시오.';
  const answerKey = (result.answer_key as string) ?? '';
  const originalText = (result._original_text as string) ?? '';
  const ed = isEditing && !!onUpdate;

  const answers: Record<number, string> = {};
  for (const m of answerKey.matchAll(/\((\d+)\)\s+(\S+)/g)) {
    answers[parseInt(m[1])] = m[2];
  }

  const parts = summary.split(/(\(\d+\)_+)/g);

  return (
    <div className="space-y-3">
      {/* 원문 지문 */}
      {originalText && (
        <div className="p-4 bg-white rounded-xl border border-slate-200">
          <p className="text-[10px] font-black text-slate-400 mb-2">원문 지문</p>
          <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{originalText}</p>
        </div>
      )}
      {/* 요약문 문제 */}
      <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
        {ed ? (
          <EText editing value={instruction} onChange={v => onUpdate?.(r => ({ ...r, instruction: v }))} className="text-xs font-black text-slate-400 mb-3 italic" />
        ) : (
          <p className="text-xs font-black text-slate-400 mb-3 italic">{instruction}</p>
        )}
        {ed ? (
          <EText editing value={summary} onChange={v => onUpdate?.(r => ({ ...r, summary: v }))} className="text-sm leading-relaxed text-slate-800 font-medium" multiline placeholder="(1)________ 형식 빈칸 포함 요약문" />
        ) : (
          <p className="text-sm leading-10 text-slate-800 font-medium">
            {parts.map((part, i) => {
              const m = part.match(/\((\d+)\)(_+)/);
              if (m) {
                const n = parseInt(m[1]);
                return (
                  <span key={i} className="inline-flex items-end mx-0.5 align-bottom">
                    {showAnswer
                      ? <span className="border-b-2 border-indigo-500 px-2 text-indigo-700 font-black text-xs leading-snug">{answers[n] ?? '?'}</span>
                      : <span className="border-b-2 border-slate-400 w-16 inline-block">&nbsp;</span>
                    }
                  </span>
                );
              }
              return <span key={i}>{part}</span>;
            })}
          </p>
        )}
      </div>
      {(showAnswer || ed) && (
        <div className="p-2 bg-amber-50 rounded-lg border border-amber-200 flex items-center gap-1">
          <span className="text-xs font-black text-amber-700 shrink-0">정답:</span>
          <EText editing={ed} value={answerKey} onChange={v => onUpdate?.(r => ({ ...r, answer_key: v }))} className="text-xs font-black text-amber-700 flex-1" placeholder="(1) word  (2) word" />
        </div>
      )}
    </div>
  );
}

function RenderResultContent({ result, type, showAnswer, showKorean, isEditing = false, onUpdate }: {
  result: WorkbookResult; type: WorkbookType; showAnswer: boolean; showKorean?: boolean; isEditing?: boolean; onUpdate?: ResultUpdater;
}) {
  if (result.error) return <p className="text-rose-500 font-bold text-sm">{result.error as string}</p>;
  const ed = isEditing && !!onUpdate;

  if (type === 'combo_vocab_grammar') return <RenderComboVocabGrammar result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
  if (type === 'combo_vocab_fill') return <RenderComboVocabFill result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
  if (type === 'combo_grammar_order') return <RenderComboGrammarOrder result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
  if (type === 'combo_grammar_insert') return <RenderComboGrammarInsert result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;

  const isCombo = type.startsWith('combo_');
  if (isCombo) {
    const s1 = (result.section1 ?? {}) as WorkbookResult;
    const s2 = (result.section2 ?? {}) as WorkbookResult;
    const [t1, t2] = ['grammar_choice', 'sentence_insertion'];
    const updateSection = (key: 'section1' | 'section2'): ResultUpdater => (mutator) => onUpdate?.(r => ({
      ...r, [key]: mutator((r[key] ?? {}) as WorkbookResult),
    }));
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-black text-slate-900 mb-2">Section 1 — {TYPE_LABELS[t1 as WorkbookType]}</p>
          <RenderResultContent result={s1} type={t1 as WorkbookType} showAnswer={showAnswer} showKorean={showKorean} isEditing={ed} onUpdate={updateSection('section1')} />
        </div>
        <div className="border-t border-slate-200 pt-4">
          <p className="text-xs font-black text-violet-600 mb-2">Section 2 — {TYPE_LABELS[t2 as WorkbookType]}</p>
          <RenderResultContent result={s2} type={t2 as WorkbookType} showAnswer={showAnswer} showKorean={showKorean} isEditing={ed} onUpdate={updateSection('section2')} />
        </div>
      </div>
    );
  }

  switch (type) {
    case 'vocab_choice':
    case 'grammar_choice':
      return <RenderVocabChoicePassage passage={result.passage as string} answerKey={result.answer_key as string} showAnswer={showAnswer} />;
    case 'vocab_fill':
      return <RenderVocabFill result={result} showAnswer={showAnswer} showKorean={showKorean ?? false} isEditing={ed} onUpdate={onUpdate} />;
    case 'grammar_correct':
      return <RenderGrammarCorrect passage={result.passage as string} answerKey={result.answer_key as string} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'grammar_correct_adv':
      return <RenderGrammarCorrectAdv result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'translation':
      return <RenderTranslation result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'word_order':
      return <RenderWordOrder result={result} showAnswer={showAnswer} showKorean={showKorean ?? false} isEditing={ed} onUpdate={onUpdate} />;
    case 'english_writing':
      return <RenderEnglishWriting result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'passage_translation':
      return <RenderPassageTranslation result={result} isEditing={ed} onUpdate={onUpdate} />;
    case 'vocab_syn_ant':
      return <RenderVocabSynAnt result={result} isEditing={ed} onUpdate={onUpdate} />;
    case 'paragraph_order':
      return <RenderParagraphOrder result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'sentence_arrange':
      return <RenderSentenceArrange result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'sentence_insertion':
      return <RenderSentenceInsertion result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'summary_sentence':
      return <RenderSummarySentence result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'passage_analysis':
      return <RenderPassageAnalysis result={result} isEditing={ed} onUpdate={onUpdate} />;
    case 'tf_questions': {
      const questions = (result.questions as Array<{num:number;statement:string;answer:string;explanation?:string}>) ?? [];
      const updateQ = (i: number, patch: Partial<{statement:string;explanation:string}>) => onUpdate?.(r => {
        const arr = [...((r.questions as Array<Record<string, unknown>>) ?? [])];
        arr[i] = { ...arr[i], ...patch };
        return { ...r, questions: arr };
      });
      return (
        <div className="space-y-3">
          {questions.map((q, i) => (
            <div key={i} className="flex gap-3 items-start pb-3 border-b border-slate-100 last:border-0">
              <span className="shrink-0 text-sm font-black text-slate-500 min-w-5">{q.num}.</span>
              <div className="flex-1">
                <EText editing={ed} value={q.statement} onChange={v => updateQ(i, { statement: v })} className="text-sm leading-relaxed mb-2" />
                {showAnswer ? (
                  <div className="flex items-center gap-2">
                    <span className={`text-xs font-black px-3 py-0.5 rounded ${q.answer === 'T' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>{q.answer}</span>
                    {(q.explanation || ed) && <EText editing={ed} value={q.explanation ?? ''} onChange={v => updateQ(i, { explanation: v })} className="text-xs text-slate-500 flex-1" />}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <span className="text-xs px-3 py-0.5 border border-slate-200 rounded text-slate-400">T</span>
                    <span className="text-xs px-3 py-0.5 border border-slate-200 rounded text-slate-400">F</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }
    case 'title_summary': {
      const titles = (result.titles as string[]) ?? [];
      const summaries = (result.summaries as string[]) ?? [];
      const koreanSummary = (result.korean_summary as string) ?? '';
      const updateTitle = (i: number, v: string) => onUpdate?.(r => {
        const arr = [...((r.titles as string[]) ?? [])];
        arr[i] = v;
        return { ...r, titles: arr };
      });
      const updateSummary = (i: number, v: string) => onUpdate?.(r => {
        const arr = [...((r.summaries as string[]) ?? [])];
        arr[i] = v;
        return { ...r, summaries: arr };
      });
      return (
        <div className="space-y-4">
          <div>
            <p className="text-xs font-black text-slate-500 uppercase tracking-wider mb-2">영어 제목 (3가지)</p>
            {titles.map((t, i) => (
              <div key={i} className="flex gap-2 mb-1">
                <span className="text-slate-400 shrink-0">{i+1}.</span>
                <EText editing={ed} value={t} onChange={v => updateTitle(i, v)} className="text-sm font-bold italic flex-1" />
              </div>
            ))}
          </div>
          <div>
            <p className="text-xs font-black text-slate-500 uppercase tracking-wider mb-2">1문장 영어 요약 (3가지)</p>
            {summaries.map((s, i) => (
              <div key={i} className="flex gap-2 mb-2">
                <span className="text-slate-400 shrink-0">{i+1}.</span>
                <EText editing={ed} value={s} onChange={v => updateSummary(i, v)} className="text-sm leading-relaxed flex-1" />
              </div>
            ))}
          </div>
          <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
            <p className="text-xs font-black text-slate-500 mb-2">한글 요약</p>
            <EText editing={ed} value={koreanSummary} onChange={v => onUpdate?.(r => ({ ...r, korean_summary: v }))} className="text-sm leading-relaxed text-slate-700" multiline />
          </div>
        </div>
      );
    }
    case 'suneung_vocab_right':
      return <RenderSuneungVocabABC result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'suneung_vocab_wrong':
      return <RenderSuneungVocabWrong result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'suneung_grammar_right':
      return <RenderSuneungVocabABC result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    case 'suneung_grammar_wrong':
      return <RenderSuneungVocabWrong result={result} showAnswer={showAnswer} isEditing={ed} onUpdate={onUpdate} />;
    default:
      return <pre className="text-xs text-slate-600 whitespace-pre-wrap">{JSON.stringify(result, null, 2)}</pre>;
  }
}

// ─── PDF render divs ──────────────────────────────────────────────────────────

let _pdfAcademy = '';

const PDF_BASE: React.CSSProperties = {
  position: 'fixed', top: 0, left: 0, width: '800px',
  background: 'white', padding: '20px 48px 40px', boxSizing: 'border-box',
  fontFamily: "'Nanum Gothic', NanumGothic, Arial, Helvetica, sans-serif", zIndex: -9999, pointerEvents: 'none',
};
const PDF_H2: React.CSSProperties = { fontSize: 16, fontWeight: 900, margin: '0 0 16px', borderBottom: '2px solid #333', paddingBottom: 8 };
const PDF_P: React.CSSProperties = { fontSize: 15, lineHeight: 2, wordBreak: 'break-word' };

function PdfPageHeader({ children, mb }: { children: React.ReactNode; mb?: number }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', borderBottom: '2px solid #333', paddingBottom: 8, marginBottom: mb ?? 16 }}>
      <span style={{ fontSize: 14, fontWeight: 900 }}>{children}</span>
      {_pdfAcademy && <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 700 }}>{_pdfAcademy}</span>}
    </div>
  );
}

function PdfVocabChoice({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const sentences = splitBySentence(result.passage as string || '');
  const choiceBase: React.CSSProperties = { borderRadius: 4, padding: '2px 6px', margin: '0 2px', fontWeight: 900, fontSize: 16 };
  const sentStyle: React.CSSProperties = { fontSize: 15, lineHeight: 2.5, wordBreak: 'break-word', margin: 0 };
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}</PdfPageHeader>
      <div>
        {sentences.map((sentence, si) => {
          const chunks = parseVocabPassage(sentence, result.answer_key as string || '');
          return (
            <p key={si} data-pdf-row="true" style={sentStyle}>
              {chunks.map((c, i) => {
                if (c.type === 'text') return <span key={i}>{c.text}</span>;
                const opts = [c.a, c.b, c.c].filter((o): o is string => o !== undefined);
                if (isAnswer) {
                  return (
                    <span key={i} style={choiceBase}>
                      {c.num}[{opts.map((opt, j) => (
                        <span key={j}>
                          {j > 0 && ' / '}
                          {j === c.correctIdx
                            ? <span style={{ fontWeight: 900, color: '#DC2626', textDecoration: 'underline' }}>{opt}</span>
                            : <span style={{ color: '#999' }}>{opt}</span>
                          }
                        </span>
                      ))}]
                    </span>
                  );
                }
                return <span key={i} style={choiceBase}>{c.num}[{opts.join(' / ')}]</span>;
              })}
            </p>
          );
        })}
      </div>
      {isAnswer && (
        <div style={{ marginTop: 16, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 12, lineHeight: 1.8 }}>
          <strong>정답:</strong> {result.answer_key as string}
        </div>
      )}
    </div>
  );
}

function PdfVocabFill({ result, isAnswer, title, id, showKorean }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string; showKorean?: boolean }) {
  const answerKey = result.answer_key as string;

  // New sentences[] format — 좌(영어) / 우(한글) 2컬럼 레이아웃
  if (result.sentences && Array.isArray(result.sentences)) {
    const sentences = result.sentences as Array<{ en: string; ko?: string }>;
    const answerMap = buildVocabFillAnswerMap(answerKey);
    const renderBlank = (rawParts: string[]) => rawParts.map((part, i) => {
      if (i % 3 === 0) return <span key={i}>{part}</span>;
      if (i % 3 === 1) {
        const num = parseInt(part);
        const letter = rawParts[i + 1];
        const ans = answerMap[num];
        if (isAnswer) return <span key={i} style={{ background: '#FFF9C4', borderRadius: 3, padding: '0 4px', fontWeight: 900 }}>{ans}</span>;
        return (
          <span key={i} style={{ whiteSpace: 'nowrap', margin: '0 2px' }}>
            <span style={{ fontWeight: 700, fontSize: 14 }}>{num}.</span>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{letter}</span>
            <span style={{ display: 'inline-block', minWidth: 110, borderBottom: '1.5px solid #333', verticalAlign: 'bottom', marginLeft: 1 }} />
          </span>
        );
      }
      return null;
    });
    return (
      <div id={id} style={PDF_BASE}>
        <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <colgroup><col style={{ width: '70%' }} /><col style={{ width: '30%' }} /></colgroup>
          <tbody>
            {sentences.map((s, si) => {
              const rawParts = s.en.split(/_\((\d+):([a-zA-Z])\)_/);
              return (
                <tr key={si} data-pdf-row="true">
                  <td style={{ padding: '8px 14px 8px 0', fontSize: 15, lineHeight: 2.0, verticalAlign: 'top', textAlign: 'justify' }}>
                    {renderBlank(rawParts)}
                  </td>
                  <td style={{ padding: '8px 0 8px 14px', fontSize: 13, lineHeight: 1.85, verticalAlign: 'top', textAlign: 'justify', borderLeft: '1.5px solid #cbd5e1', color: '#444' }}>
                    {renderVocabFillKorean(s.ko || '')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {isAnswer && (
          <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 14, lineHeight: 1.8 }}>
            <strong>정답:</strong> {answerKey}
          </div>
        )}
      </div>
    );
  }

  // Legacy format (passage + word_bank)
  const passage = result.passage as string;
  const wordBank = result.word_bank as string[];
  const answerMap: Record<number, string> = {};
  const keyParts = answerKey.split(/\d+\.\s*/g).filter(Boolean);
  const nums = [...answerKey.matchAll(/(\d+)\./g)].map(m => parseInt(m[1]));
  nums.forEach((n, i) => { answerMap[n] = (keyParts[i] || '').trim(); });
  const parts = passage.split(/_\((\d+)\)_/);
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}</PdfPageHeader>
      <div style={{ background: '#EEF2FF', borderRadius: 6, padding: '8px 12px', marginBottom: 14, fontSize: 12, lineHeight: 1.8 }}>
        <strong>보기:</strong> {(wordBank || []).join('  /  ')}
      </div>
      <p style={PDF_P}>
        {parts.map((part, i) => {
          if (i % 2 === 0) return <span key={i}>{part}</span>;
          const num = parseInt(part);
          const ans = answerMap[num];
          if (isAnswer) return <span key={i} style={{ background: '#FFF9C4', borderRadius: 3, padding: '0 4px', fontWeight: 900 }}>{ans}</span>;
          return <span key={i} style={{ display: 'inline-block', minWidth: 60, borderBottom: '1.5px solid #333', textAlign: 'center', fontSize: 11, color: '#999' }}>({num})</span>;
        })}
      </p>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 12, lineHeight: 1.8 }}>
          <strong>정답:</strong> {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfGrammarCorrect({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const passage = result.passage as string;
  const answerKey = result.answer_key as string;
  const answerMap = buildGrammarCorrectAnswerMap(answerKey);

  // 문장 단위로 분리: '. ' 기준으로 나누되 마침표 복원
  const rawSentences = passage.split(/(?<=\.)\s+(?=[A-Z①-⑨])/);

  const renderSentence = (sent: string, baseKey: number) => {
    const regex = /(\d+)\[([^\]]+)\]/g;
    const nodes: React.ReactNode[] = [];
    let last = 0; let m: RegExpExecArray | null;
    while ((m = regex.exec(sent)) !== null) {
      if (m.index > last) nodes.push(<span key={`${baseKey}-t${last}`}>{sent.slice(last, m.index)}</span>);
      const num = parseInt(m[1]); const word = m[2];
      const correct = answerMap[num] ?? '';
      if (isAnswer) {
        nodes.push(
          <span key={`${baseKey}-m${m.index}`} style={{ background: '#FEE2E2', borderRadius: 3, padding: '1px 4px', margin: '0 1px' }}>
            <span style={{ fontWeight: 900 }}>{num}</span>
            <span style={{ textDecoration: 'line-through', color: '#EF4444', marginLeft: 1 }}>[{word}]</span>
            {correct && <span style={{ color: '#16A34A', fontWeight: 900 }}>→{correct}</span>}
          </span>
        );
      } else {
        nodes.push(<span key={`${baseKey}-m${m.index}`}><span style={{ fontWeight: 900 }}>{num}</span>[<span style={{ fontWeight: 700 }}>{word}</span>]</span>);
      }
      last = m.index + m[0].length;
    }
    if (last < sent.length) nodes.push(<span key={`${baseKey}-e`}>{sent.slice(last)}</span>);
    return nodes;
  };

  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {rawSentences.map((sent, si) => (
          <p key={si} data-pdf-row="true" style={{ ...PDF_P, lineHeight: 2.5, margin: 0 }}>
            {renderSentence(sent, si)}
          </p>
        ))}
      </div>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 14, lineHeight: 1.8 }}>
          <strong>정답:</strong> {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfGrammarCorrectAdv({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const sentences = result.sentences as Array<{num: number; text: string}>;
  const answerKey = result.answer_key as string;
  const answerMap: Record<number, string> = {};
  if (answerKey) {
    const entries = answerKey.split(/\s{2,}|\n/).filter(Boolean);
    entries.forEach(entry => {
      const m = entry.match(/^(\d+)\.\s*(.+)$/);
      if (m) answerMap[parseInt(m[1])] = m[2].trim();
    });
  }
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(sentences || []).map((s, i) => (
          <div key={i} data-pdf-row="true" style={{ display: 'flex', gap: 6 }}>
            <span style={{ fontSize: 14, fontWeight: 900, color: '#888', minWidth: 20 }}>{s.num}.</span>
            <div style={{ flex: 1 }}>
              <p style={{ margin: 0, fontSize: 15, lineHeight: 1.9 }}>{s.text}</p>
              {isAnswer && answerMap[s.num]
                ? <p style={{ margin: '2px 0 0', fontSize: 13, color: '#DC2626', fontWeight: 700 }}>{answerMap[s.num]}</p>
                : !isAnswer && <div style={{ height: 16, borderBottom: '1px dashed #ccc', marginTop: 4 }}></div>
              }
            </div>
          </div>
        ))}
      </div>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 14, lineHeight: 1.8 }}>
          <strong>전체 정답:</strong> {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfTranslation({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const sentences = result.sentences as Array<{num:number;en:string;ko:string}>;
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {(sentences || []).map((s, i) => (
          <div key={i} data-pdf-row="true">
            <p style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600, color: '#000', lineHeight: 1.9 }}>{s.en}</p>
            <div style={{ borderBottom: '1px solid #94A3B8', paddingBottom: 2, display: 'flex', alignItems: 'flex-end', gap: 6, minHeight: 20 }}>
              <span style={{ fontSize: 13, fontWeight: 900, color: '#94A3B8', whiteSpace: 'nowrap' }}>({s.num})</span>
              {isAnswer && <span style={{ fontSize: 14, fontWeight: 700, color: '#92400E' }}>{s.ko}</span>}
            </div>
            {!isAnswer && <div style={{ borderBottom: '1px solid #CBD5E1', height: 18, marginTop: 6 }}></div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function PdfWordOrder({ result, isAnswer, title, id, showKorean }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string; showKorean?: boolean }) {
  const sentences = result.sentences as Array<{num:number;ko:string;scrambled:string[];answer:string}>;
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {(sentences || []).map((s, i) => (
          <div key={i} data-pdf-row="true">
            <p style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700, color: '#1e293b' }}>{s.ko}</p>
            <p style={{ margin: '0 0 4px', fontSize: 15, color: '#000' }}>
              ({(s.scrambled || []).join(' / ')})
            </p>
            <div style={{ borderBottom: '1px solid #94A3B8', paddingBottom: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 6, minHeight: 20 }}>
              <span style={{ fontSize: 13, fontWeight: 900, color: '#94A3B8', whiteSpace: 'nowrap' }}>({s.num})</span>
              {isAnswer && <span style={{ fontSize: 14, fontWeight: 700, color: '#92400E', flex: 1, minWidth: 200, wordBreak: 'break-word' }}>{s.answer}</span>}
            </div>
            {!isAnswer && <div style={{ borderBottom: '1px solid #CBD5E1', height: 18, marginTop: 6 }}></div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function PdfEnglishWriting({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const sentences = result.sentences as Array<{num:number;ko:string;hint_start:string;hint_end:string;answer:string}>;
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {(sentences || []).map((s, i) => (
          <div key={i} data-pdf-row="true">
            <p style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600, color: '#000', lineHeight: 1.9 }}>{s.ko}</p>
            <div style={{ borderBottom: '1px solid #94A3B8', paddingBottom: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 6, minHeight: 20 }}>
              <span style={{ fontSize: 13, fontWeight: 900, color: '#94A3B8', whiteSpace: 'nowrap' }}>({s.num})</span>
              {isAnswer && <span style={{ fontSize: 14, fontWeight: 700, color: '#92400E', flex: 1, minWidth: 200, wordBreak: 'break-word' }}>{s.answer}</span>}
            </div>
            {!isAnswer && <div style={{ borderBottom: '1px solid #CBD5E1', height: 18, marginTop: 6 }}></div>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 지문 해석지 페이지1: 제목·요약·본문·해석 ──────────────────────────────────
function PdfPassageTranslationP1({ result, id, title }: { result: WorkbookResult; id: string; title?: string }) {
  const sentences = (result.sentences || result.items) as PassageSentence[];
  const titleEn = result.title_en as string || '';
  const titleKo = result.title_ko as string || '';
  const koreanSummary = result.korean_summary as string || '';
  const keywordBullets = result.keyword_bullets as string[] || [];

  return (
    <div id={id} style={{ ...PDF_BASE, minHeight: '1090px', display: 'flex', flexDirection: 'column' }}>
      <PdfPageHeader>{title || '지문 해석지'}</PdfPageHeader>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>

        {/* ── 상단: 제목 + 내용요약(테두리 없음) + 키워드(테두리만) ── */}
        {(titleEn || titleKo || koreanSummary || keywordBullets.length > 0) && (
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 14 }}>
            <colgroup><col style={{ width: '60%' }} /><col style={{ width: '40%' }} /></colgroup>
            <tbody>
              <tr>
                {/* 왼쪽: 제목 + 내용 요약 — 테두리 없음 */}
                <td style={{ padding: '0 20px 0 0', verticalAlign: 'top' }}>
                  {(titleEn || titleKo) && (
                    <div style={{ textAlign: 'center', marginBottom: koreanSummary ? 10 : 0 }}>
                      {titleEn && (
                        <p style={{ fontSize: 15, fontWeight: 900, margin: '0 0 3px', letterSpacing: '0.03em', lineHeight: 1.4 }}>{titleEn}</p>
                      )}
                      {titleKo && (
                        <p style={{ fontSize: 13, color: '#374151', margin: 0 }}>({titleKo})</p>
                      )}
                    </div>
                  )}
                  {koreanSummary && (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 11, lineHeight: 1.75, textAlign: 'justify' }}>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        border: '1.5px solid #374151', borderRadius: '50%',
                        minWidth: 30, height: 17, fontSize: 10, fontWeight: 900, flexShrink: 0,
                        marginTop: 2, padding: '0 3px',
                      }}>내용</span>
                      <span style={{ flex: 1 }}>{koreanSummary}</span>
                    </div>
                  )}
                </td>
                {/* 오른쪽: 키워드 불렛 — 테두리 박스 */}
                {keywordBullets.length > 0 && (
                  <td style={{ verticalAlign: 'middle', paddingLeft: 12 }}>
                    <div style={{
                      border: '1.5px solid #94a3b8', borderRadius: 6,
                      padding: '8px 14px', textAlign: 'center',
                      display: 'inline-block', minWidth: 0, width: '100%',
                    }}>
                      {keywordBullets.slice(0, 2).map((b, bi) => (
                        <React.Fragment key={bi}>
                          <p style={{ margin: 0, fontWeight: 700, fontSize: 12, lineHeight: 1.6 }}>{b}</p>
                          {bi < Math.min(keywordBullets.length, 2) - 1 && (
                            <p style={{ margin: '2px 0', fontSize: 11, color: '#64748b' }}>↓</p>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </td>
                )}
              </tr>
            </tbody>
          </table>
        )}

        {/* ── 본문 / 해석 2단 테이블 ── */}
        <table style={{ width: '100%', borderCollapse: 'collapse', flex: 1 }}>
          <colgroup><col style={{ width: '60%' }} /><col style={{ width: '40%' }} /></colgroup>
          <tbody>
            {(sentences || []).map((s, i) => (
              <tr key={i} data-pdf-row="true">
                <td style={{
                  padding: '8px 14px 8px 0',
                  fontSize: 15.5, lineHeight: 2.0, fontWeight: 700,
                  verticalAlign: 'top', textAlign: 'justify',
                }}>
                  {s.en}
                </td>
                <td style={{
                  padding: '8px 0 8px 14px',
                  fontSize: 13, lineHeight: 1.85,
                  verticalAlign: 'top', textAlign: 'justify',
                  borderLeft: '1.5px solid #cbd5e1',
                  color: '#111',
                }}>
                  {s.ko}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

      </div>
    </div>
  );
}

// ── 지문 해석지 페이지2: 주요 어휘와 뜻 ──────────────────────────────────────
function PdfVocabSynAnt({ result, id, title }: { result: WorkbookResult; id: string; title?: string }) {
  const vocabTable = result.vocab_table as VocabRow[] || [];
  if (!vocabTable.length) return null;
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title || '동반의어표'} — 주요 어휘와 뜻</PdfPageHeader>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
        <thead>
          <tr style={{ background: '#1E293B', color: '#fff' }}>
            {['표제어 (뜻)', '유의어 1 (뜻)', '유의어 2 (뜻)', '유의어 3 (뜻)', '반의어 (뜻)'].map((h, i) => (
              <th key={i} style={{ padding: '4px 6px', textAlign: 'left', fontWeight: 900, borderRight: '1px solid #334155' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {vocabTable.map((row, i) => (
            <tr key={i} data-pdf-row="true" style={{ background: i % 2 === 0 ? '#fff' : '#F8FAFC' }}>
              <td style={{ padding: '3px 6px', borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0' }}>
                <span style={{ fontWeight: 900 }}>{row.word}</span>
                {row.meaning && <span style={{ color: '#64748B', marginLeft: 3 }}>({row.meaning})</span>}
              </td>
              {[['syn1','syn1_m'],['syn2','syn2_m'],['syn3','syn3_m']].map(([k,m]) => (
                <td key={k} style={{ padding: '3px 6px', borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0' }}>
                  {(row as Record<string,string>)[k] && <>
                    <span style={{ color: '#1D4ED8', fontWeight: 700 }}>{(row as Record<string,string>)[k]}</span>
                    {(row as Record<string,string>)[m] && <span style={{ color: '#64748B', marginLeft: 3 }}>({(row as Record<string,string>)[m]})</span>}
                  </>}
                </td>
              ))}
              <td style={{ padding: '3px 6px', borderBottom: '1px solid #E2E8F0' }}>
                {row.antonym && <>
                  <span style={{ color: '#DC2626', fontWeight: 700 }}>{row.antonym}</span>
                  {row.antonym_m && <span style={{ color: '#64748B', marginLeft: 3 }}>({row.antonym_m})</span>}
                </>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PdfParagraphOrder({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const data = result as {fixed_paragraph:string;shuffled_paragraphs:Array<{label:string;text:string}>;answer_key:string};
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ background: '#fff', border: '2px solid #0F172A', borderRadius: 6, padding: '10px 14px', marginBottom: 14, fontSize: 13, lineHeight: 1.9 }}>
        <strong>제시 단락</strong><br />{data.fixed_paragraph}
      </div>
      {(data.shuffled_paragraphs || []).map((p, i) => (
        <div key={i} data-pdf-row="true" style={{ border: '1px solid #E5E7EB', borderRadius: 6, padding: '10px 14px', marginBottom: 10, fontSize: 13, lineHeight: 1.9 }}>
          <strong>({p.label})</strong> {p.text}
        </div>
      ))}
      {isAnswer && (
        <div style={{ background: '#FFF9C4', borderRadius: 6, padding: '10px 14px', marginTop: 10, fontSize: 13, fontWeight: 700 }}>
          {data.answer_key}
        </div>
      )}
    </div>
  );
}

function PdfSentenceArrange({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const data = result as {fixed_sentence:string;shuffled_sentences:Array<{label:string;text:string}>;answer_key:string};
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ background: '#fff', border: '2px solid #0F172A', borderRadius: 6, padding: '10px 14px', marginBottom: 14, fontSize: 13, lineHeight: 1.9 }}>
        <strong>주어진 문장</strong><br />{data.fixed_sentence}
      </div>
      {(data.shuffled_sentences || []).map((s, i) => (
        <div key={i} data-pdf-row="true" style={{ border: '1px solid #E5E7EB', borderRadius: 6, padding: '10px 14px', marginBottom: 10, fontSize: 13, lineHeight: 1.9 }}>
          <strong>({s.label})</strong> {s.text}
        </div>
      ))}
      {isAnswer && (
        <div style={{ background: '#FFF9C4', borderRadius: 6, padding: '10px 14px', marginTop: 10, fontSize: 13, fontWeight: 700 }}>
          {data.answer_key}
        </div>
      )}
    </div>
  );
}

function PdfSentenceInsertion({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const data = result as {insert_sentence:string;passage:string;answer_key:string};
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div data-pdf-row="true" style={{ background: '#F5F3FF', border: '2px solid #A78BFA', borderRadius: 6, padding: '10px 14px', marginBottom: 14, fontSize: 13, fontStyle: 'italic', lineHeight: 1.9 }}>
        {data.insert_sentence}
      </div>
      <p data-pdf-row="true" style={PDF_P}>{data.passage}</p>
      {isAnswer && (
        <div style={{ background: '#FFF9C4', borderRadius: 6, padding: '10px 14px', marginTop: 10, fontSize: 13, fontWeight: 700 }}>
          {data.answer_key}
        </div>
      )}
    </div>
  );
}

function PdfSuneungVocabWrong({ result, isAnswer, title, id, questionText }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string; questionText?: string }) {
  const passage = result.passage as string ?? '';
  const answerKey = result.answer_key as string ?? '';
  const parts = passage.split(/([①②③④⑤][a-zA-Z''\-]+)/g);
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 11, fontWeight: 900, color: '#374151' }}>
        {questionText ?? 'Q. 다음 글의 밑줄 친 부분 중, 문맥상 어휘의 쓰임이 적절하지 않은 것을 고르시오.'}
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      <p data-pdf-row="true" style={PDF_P}>
        {parts.map((part, i) => {
          const m = part.match(/^([①②③④⑤])(.+)$/);
          if (m) return (
            <span key={i}>
              <span style={{ fontWeight: 900 }}>{m[1]}</span>
              <span style={{ textDecoration: 'underline', fontWeight: 700 }}>{m[2]}</span>
            </span>
          );
          return <span key={i}>{part}</span>;
        })}
      </p>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '8px 14px', background: '#FEF9C3', borderRadius: 6, fontSize: 12, fontWeight: 700 }}>
          정답: {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfSuneungVocabABC({ result, isAnswer, title, id, questionText }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string; questionText?: string }) {
  const passage = result.passage as string ?? '';
  const choices = (result.choices as Array<{label: string; A: string; B: string; C: string}>) || [];
  const answerKey = result.answer_key as string ?? '';
  const parts = passage.split(/(\([ABC]\)\[[^\]]+\])/g);
  const renderPassage = () => parts.map((part, i) => {
    const m = part.match(/\(([ABC])\)\[([^\]]+)\]/);
    if (m) return (
      <span key={i}>
        <span style={{ fontWeight: 900, color: '#6D28D9' }}>({m[1]})</span>
        <span style={{ borderRadius: 3, padding: '1px 5px', fontWeight: 700 }}>[{m[2]}]</span>
      </span>
    );
    return <span key={i}>{part}</span>;
  });
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 11, fontWeight: 900, color: '#374151' }}>
        {questionText ?? 'Q. (A), (B), (C)의 각 [ ] 안에서 문맥에 맞는 어휘로 가장 적절한 것을 고르시오.'}
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      <p data-pdf-row="true" style={PDF_P}>{renderPassage()}</p>
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 16, fontSize: 12 }}>
        <thead>
          <tr style={{ background: '#F1F5F9' }}>
            <th style={{ padding: '5px 10px', width: 32, borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #CBD5E1' }}></th>
            {['(A)', '(B)', '(C)'].map((h, i) => (
              <th key={i} style={{ padding: '5px 0', textAlign: 'center', fontWeight: 900, color: '#374151', borderRight: i < 2 ? '1px solid #E2E8F0' : undefined, borderBottom: '1px solid #CBD5E1', width: '31%' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {choices.map((c, i) => {
            const correct = isAnswer && c.label === answerKey;
            return (
              <tr key={i} data-pdf-row="true" style={{ background: correct ? '#FEFCE8' : (i % 2 === 0 ? '#fff' : '#F8FAFC') }}>
                <td style={{ padding: '4px 10px', fontWeight: 900, color: '#64748B', borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #F1F5F9', textAlign: 'center' }}>{c.label}</td>
                {[c.A, c.B, c.C].map((val, j) => (
                  <td key={j} style={{ padding: '4px 0', textAlign: 'center', borderRight: j < 2 ? '1px solid #E2E8F0' : undefined, borderBottom: '1px solid #F1F5F9', fontWeight: correct ? 900 : 400, color: correct ? '#059669' : '#1E293B' }}>{val}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '8px 14px', background: '#FEF9C3', borderRadius: 6, fontSize: 12, fontWeight: 700 }}>
          정답: {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfPassageAnalysis({ result, id, title }: { result: WorkbookResult; id: string; title?: string }) {
  type Chunk = { text: string; role: string };
  type Sentence = { num: number; en: string; ko: string; chunks: Chunk[] };
  const sentences = (result.sentences as Sentence[]) ?? [];
  const ROLE_COLORS: Record<string, string> = {
    'S': '#1D4ED8', 'V': '#DC2626', 'O': '#059669', 'SC': '#7C3AED', 'OC': '#D97706',
    '전치사구': '#475569', 'to부정사구': '#C2410C', '현재분사구': '#0D9488', '과거분사구': '#0369A1',
    '관계절': '#4338CA', '부사절': '#BE123C', '명사절': '#7E22CE',
  };
  const ROLE_LABELS: Record<string, string> = {
    'S': 'S 주어', 'V': 'V 동사', 'O': 'O 목적어', 'SC': 'SC 주격보어', 'OC': 'OC 목적격보어',
    '전치사구': '전치사구', 'to부정사구': 'to부정사구', '현재분사구': '현재분사구', '과거분사구': '과거분사구',
    '관계절': '관계절', '부사절': '부사절', '명사절': '명사절',
  };
  const getColor = (role: string) => ROLE_COLORS[role] ?? '#6B7280';
  const getLabel = (role: string) => ROLE_LABELS[role] ?? 'M 수식어';
  const isPhr = (role: string) => PHRASE_ROLES.has(role);
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title || '지문 구문분석'}</PdfPageHeader>
      {/* 범례 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 6px', marginBottom: 8, alignItems: 'center' }}>
        {([
          { label: 'S 주어',      color: '#1D4ED8', italic: false, paren: false },
          { label: 'V 동사',      color: '#DC2626', italic: false, paren: false },
          { label: 'O 목적어',    color: '#059669', italic: false, paren: false },
          { label: 'SC 주격보어', color: '#7C3AED', italic: false, paren: false },
          { label: 'OC 목적격보어', color: '#D97706', italic: false, paren: false },
          { label: '전치사구',    color: '#475569', italic: true,  paren: true  },
          { label: 'to부정사구',  color: '#C2410C', italic: true,  paren: true  },
          { label: '현재분사구',  color: '#0D9488', italic: true,  paren: true  },
          { label: '과거분사구',  color: '#0369A1', italic: true,  paren: true  },
          { label: '관계절',      color: '#4338CA', italic: true,  paren: true  },
          { label: '부사절',      color: '#BE123C', italic: true,  paren: true  },
          { label: '명사절',      color: '#7E22CE', italic: true,  paren: true  },
          { label: 'M 수식어',    color: '#6B7280', italic: false, paren: false },
        ] as { label: string; color: string; italic: boolean; paren: boolean }[]).map(item => (
          <span key={item.label} style={{
            display: 'inline-block',
            padding: '2px 7px',
            border: `1.5px solid ${item.color}`,
            borderRadius: 99,
            fontSize: 8.5,
            fontWeight: 700,
            color: item.color,
            fontStyle: item.italic ? 'italic' : 'normal',
            lineHeight: 1.4,
          }}>
            {item.paren ? `(${item.label})` : item.label}
          </span>
        ))}
      </div>
      {/* 헤더 */}
      <div style={{ display: 'flex', borderRadius: 6, overflow: 'hidden', border: '1px solid #CBD5E1', marginBottom: 6, fontSize: 12, fontWeight: 900 }}>
        <div style={{ width: '70%', background: '#1E293B', color: '#fff', padding: '5px 12px' }}>영어 구문분석</div>
        <div style={{ width: '30%', background: '#334155', color: '#fff', padding: '5px 12px', borderLeft: '1px solid #4B5563' }}>한국어 번역</div>
      </div>
      {sentences.map((sent, si) => (
        <div key={si} data-pdf-row="true" style={{ display: 'flex', border: '1px solid #E5E7EB', borderRadius: 6, marginBottom: 5, overflow: 'hidden' }}>
          {/* 왼쪽 70%: 구문분석 */}
          <div style={{ width: '70%', padding: '10px 12px', background: '#fff', borderRight: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 6px', alignItems: 'flex-end' }}>
              {sent.chunks.map((chunk, ci) => {
                const color = getColor(chunk.role);
                const phrase = isPhr(chunk.role);
                return (
                  <div key={ci} style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, paddingBottom: 2, borderBottom: `2px solid ${color}`, color, fontStyle: phrase ? 'italic' : 'normal' }}>
                      {phrase ? `(${chunk.text})` : chunk.text}
                    </span>
                    <span style={{ fontSize: 9, fontWeight: 900, color, marginTop: 1 }}>{getLabel(chunk.role)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {/* 오른쪽 30%: 한국어 번역 */}
          <div style={{ width: '30%', padding: '8px 10px', background: '#F8FAFC', display: 'flex', alignItems: 'flex-start', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 900, color: '#9CA3AF', marginTop: 2, flexShrink: 0 }}>{sent.num}.</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#4B5563', lineHeight: 1.6 }}>{sent.ko}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function PdfSummarySentence({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const summary = (result.summary as string) ?? '';
  const instruction = (result.instruction as string) ?? '다음 글의 내용을 한 문장으로 요약할 때, 빈칸에 들어갈 알맞은 단어를 본문에서 찾아 쓰시오.';
  const answerKey = (result.answer_key as string) ?? '';
  const originalText = (result._original_text as string) ?? '';
  const answers: Record<number, string> = {};
  for (const m of answerKey.matchAll(/\((\d+)\)\s+(\S+)/g)) answers[parseInt(m[1])] = m[2];
  const parts = summary.split(/(\(\d+\)_+)/g);
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      {originalText && !isAnswer && (
        <div style={{ marginBottom: 14, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0', fontSize: 14, lineHeight: 1.8 }}>
          {originalText}
        </div>
      )}
      <p style={{ margin: '0 0 10px', fontSize: 13, color: '#6B7280', fontStyle: 'italic' }}>{instruction}</p>
      <p style={{ ...PDF_P, lineHeight: 2.8 }}>
        {parts.map((part, i) => {
          const m = part.match(/\((\d+)\)_+/);
          if (m) {
            const n = parseInt(m[1]);
            return (
              <span key={i} style={{ display: 'inline-flex', alignItems: 'flex-end', margin: '0 2px', verticalAlign: 'bottom' }}>
                {isAnswer
                  ? <span style={{ borderBottom: '2px solid #4338CA', color: '#4338CA', fontWeight: 900, padding: '0 4px', fontSize: 14 }}>{answers[n] ?? '?'}</span>
                  : <span style={{ borderBottom: '2px solid #9CA3AF', display: 'inline-block', width: 128 }}>&nbsp;</span>
                }
              </span>
            );
          }
          return <span key={i}>{part}</span>;
        })}
      </p>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '8px 12px', background: '#FFF9C4', borderRadius: 6, fontSize: 14, fontWeight: 700 }}>
          정답: {answerKey}
        </div>
      )}
    </div>
  );
}

function PdfTfQuestions({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const questions = (result.questions as Array<{num:number;statement:string;answer:string;explanation?:string}>) ?? [];
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {questions.map((q, i) => (
          <div key={i} data-pdf-row="true" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderBottom: '1px solid #F1F5F9' }}>
            <span style={{ flexShrink: 0, minWidth: 24, fontSize: 14, fontWeight: 900, color: '#64748B' }}>{q.num}.</span>
            <div style={{ flex: 1 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.9 }}>{q.statement}</p>
              {isAnswer ? (
                <div style={{ marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 900, padding: '1px 8px', borderRadius: 4, background: q.answer === 'T' ? '#D1FAE5' : '#FEE2E2', color: q.answer === 'T' ? '#065F46' : '#991B1B' }}>{q.answer}</span>
                  {q.explanation && <span style={{ fontSize: 12, color: '#6B7280' }}>{q.explanation}</span>}
                </div>
              ) : (
                <div style={{ marginTop: 4, display: 'flex', gap: 8 }}>
                  <span style={{ fontSize: 13, padding: '1px 10px', border: '1px solid #CBD5E1', borderRadius: 4, color: '#94A3B8' }}>T</span>
                  <span style={{ fontSize: 13, padding: '1px 10px', border: '1px solid #CBD5E1', borderRadius: 4, color: '#94A3B8' }}>F</span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 14, lineHeight: 1.8 }}>
          <strong>정답:</strong> {questions.map(q => `${q.num}.${q.answer}`).join('  ')}
        </div>
      )}
    </div>
  );
}

function PdfTitleSummary({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const titles = (result.titles as string[]) ?? [];
  const summaries = (result.summaries as string[]) ?? [];
  const koreanSummary = (result.korean_summary as string) ?? '';
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 900, color: '#475569', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>영어 제목 (3가지)</div>
          {titles.map((t, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 5 }}>
              <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 900, color: '#94A3B8', minWidth: 18 }}>{i+1}.</span>
              <span style={{ fontSize: 13, fontWeight: 700, fontStyle: 'italic' }}>{t}</span>
            </div>
          ))}
        </div>
        <div>
          <div style={{ fontSize: 10, fontWeight: 900, color: '#475569', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>1문장 영어 요약 (3가지)</div>
          {summaries.map((s, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 900, color: '#94A3B8', minWidth: 18 }}>{i+1}.</span>
              <span style={{ fontSize: 12, lineHeight: 1.9 }}>{s}</span>
            </div>
          ))}
        </div>
        <div style={{ background: '#F8FAFC', borderRadius: 6, padding: '10px 14px', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: 10, fontWeight: 900, color: '#475569', marginBottom: 5 }}>한글 요약</div>
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.8, color: '#374151' }}>{koreanSummary}</p>
        </div>
      </div>
    </div>
  );
}

function PdfSimple({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <p style={PDF_P}>{result.passage as string}</p>
      {isAnswer && (
        <div style={{ marginTop: 14, padding: '10px 14px', background: '#FFF9C4', borderRadius: 6, fontSize: 13, fontWeight: 700 }}>
          {result.answer_key as string}
        </div>
      )}
    </div>
  );
}

function PdfComboGrammarInsert({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const passage = result.passage as string ?? '';
  const insertSentence = result.insert_sentence as string ?? '';
  const insertAnswer = result.insert_answer as string ?? '';
  const grammarWrong = (result.grammar_wrong as string[]) || [];
  const grammarAnswers = (result.grammar_answers as Array<{num:string;wrong:string;correct:string}>) || [];
  const parts = passage.split(/(\([A-E]\)|[①②③④⑤] ?[a-zA-Z][a-zA-Z0-9''''\-]*)/g);
  const renderPassage = () => parts.map((part, i) => {
    const ins = part.match(/^\(([A-E])\)$/);
    if (ins) return (
      <span key={i} style={{ fontWeight: 900, color: '#6D28D9', margin: '0 2px', fontSize: 13 }}>({ins[1]})</span>
    );
    const gm = part.match(/^([①②③④⑤]) ?(.+)$/);
    if (gm) return (
      <span key={i}>
        <span style={{ fontWeight: 900 }}>{gm[1]}</span>
        <span style={{ fontWeight: 700, textDecoration: 'underline' }}>{gm[2]}</span>
      </span>
    );
    return <span key={i}>{part}</span>;
  });
  const choiceNums = ['①','②','③','④','⑤'];
  const choiceLabels = ['A','B','C','D','E'];
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
        Q. 다음 글을 읽고 물음에 답하시오.
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      <p data-pdf-row="true" style={PDF_P}>{renderPassage()}</p>
      <div style={{ marginTop: 18, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          1. 위 글의 밑줄 친 {grammarWrong.join(', ')}를 어법에 맞게 바꾸어 쓰시오.
        </p>
        {grammarWrong.map((num, i) => {
          const ans = grammarAnswers.find(a => a.num === num);
          return (
            <div key={i} data-pdf-row="true" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontWeight: 900, fontSize: 14, width: 20, flexShrink: 0 }}>{num}</span>
              {isAnswer && ans
                ? <span style={{ fontWeight: 700, color: '#059669', fontSize: 14 }}>{ans.correct}</span>
                : <span style={{ borderBottom: '1px solid #94A3B8', display: 'inline-block', minWidth: 180 }}>&nbsp;</span>}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 10, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          2. 위 글의 흐름상 (A)~(E) 중 주어진 문장이 들어가기에 가장 적절한 곳은 어디인가?
        </p>
        <div data-pdf-row="true" style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 4, padding: '6px 10px', marginBottom: 10, fontSize: 14, fontStyle: 'italic', color: '#374151' }}>
          {insertSentence}
        </div>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 14 }}>
          {choiceLabels.map((l, i) => {
            const hit = isAnswer && insertAnswer === `(${l})`;
            return <span key={i} style={{ fontWeight: hit ? 900 : 400, color: hit ? '#DC2626' : '#1E293B', textDecoration: hit ? 'underline' : undefined }}>{choiceNums[i]} {l}</span>;
          })}
        </div>
        {isAnswer && <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700, color: '#92400E' }}>정답: {insertAnswer}</div>}
      </div>
    </div>
  );
}

function PdfComboGrammarOrder({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const paragraphs = (result.paragraphs as Array<{label:string;text:string}>) || [];
  const orderAnswer = result.order_answer as string ?? '';
  const grammarErrors = (result.grammar_errors as Array<{label:string;wrong:string;correct:string}>) || [];
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
        Q. 다음 글을 읽고 물음에 답하시오.
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      {paragraphs.map((p, i) => {
        const sortedErrors = [...grammarErrors].sort((a, b) => b.wrong.length - a.wrong.length);
        const escaped = sortedErrors.map(e => e.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const parts = escaped.length > 0 ? p.text.split(new RegExp(`(${escaped.join('|')})`, 'g')) : [p.text];
        return (
          <div key={i} data-pdf-row="true" style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'flex-start' }}>
            <span style={{ fontWeight: 900, color: '#B45309', flexShrink: 0, fontSize: 15 }}>{p.label}</span>
            <p style={{ ...PDF_P, margin: 0 }}>
              {parts.map((part, j) => {
                const isError = sortedErrors.some(e => e.wrong === part);
                return isError
                  ? <span key={j} style={{ textDecoration: 'underline', textDecorationColor: '#DC2626', textDecorationThickness: 2, fontWeight: 700 }}>{part}</span>
                  : <span key={j}>{part}</span>;
              })}
            </p>
          </div>
        );
      })}
      <div style={{ marginTop: 18, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          1. 주어진 글 (A)에 이어질 내용을 순서에 맞게 배열하시오.
        </p>
        <p style={{ fontSize: 14, color: '#64748B', margin: '0 0 4px' }}>정답: (A) -</p>
        {isAnswer && <div style={{ fontSize: 14, fontWeight: 700, color: '#92400E', marginTop: 6 }}>정답: {orderAnswer}</div>}
      </div>
      <div style={{ marginTop: 10, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          2. 위 글에서 어법상 어색한 부분을 각각 바르게 고치시오. (3개)
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ background: '#F1F5F9' }}>
              <th style={{ padding: '5px 8px', width: 32, border: '1px solid #CBD5E1', textAlign: 'center' }}></th>
              <th style={{ padding: '5px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 900, color: '#374151' }}>어색한 부분</th>
              <th style={{ padding: '5px 8px', width: 24, border: '1px solid #CBD5E1', textAlign: 'center' }}></th>
              <th style={{ padding: '5px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 900, color: '#374151' }}>고친 부분</th>
            </tr>
          </thead>
          <tbody>
            {isAnswer ? grammarErrors.map((e, i) => (
              <tr key={i} data-pdf-row="true" style={{ background: i % 2 === 0 ? '#fff' : '#F8FAFC' }}>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', fontWeight: 700, color: '#64748B', textAlign: 'center' }}>{e.label}</td>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', fontWeight: 700, color: '#DC2626', textAlign: 'center' }}>{e.wrong}</td>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', color: '#94A3B8', textAlign: 'center' }}>→</td>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', fontWeight: 700, color: '#059669', textAlign: 'center' }}>{e.correct}</td>
              </tr>
            )) : [1,2,3].map((n, i) => (
              <tr key={i} data-pdf-row="true" style={{ background: i % 2 === 0 ? '#fff' : '#F8FAFC' }}>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', fontWeight: 700, color: '#64748B', textAlign: 'center' }}>({n})</td>
                <td style={{ padding: '22px 8px', border: '1px solid #E2E8F0' }}></td>
                <td style={{ padding: '6px 8px', border: '1px solid #E2E8F0', color: '#94A3B8', textAlign: 'center' }}>→</td>
                <td style={{ padding: '22px 8px', border: '1px solid #E2E8F0' }}></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PdfComboVocabFill({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const passage = result.passage as string ?? '';
  const q1Choices = (result.q1_choices as Array<{label:string;word:string}>) || [];
  const q1Answer = result.q1_answer as string ?? '';
  const q2Items = (result.q2_items as Array<{blank:string;words:string[];answer:string;ko?:string}>) || [];
  const hasKo = q2Items.some(item => item.ko);
  const q2CondText = hasKo
    ? '주어진 단어를 모두 사용하여 다음 우리말과 같은 뜻이 되도록 배열하시오.'
    : '보기의 단어를 활용하여 빈칸을 완성하시오.';
  const parts = passage.split(/(\([A-D가나]\)\[_+\])/g);
  const renderPassage = () => parts.map((part, i) => {
    const m = part.match(/^\(([A-D가나])\)(\[_+\])$/);
    if (!m) return <span key={i}>{part}</span>;
    const isLong = /[가나]/.test(m[1]);
    return (
      <span key={i}>
        <span style={{ fontWeight: 900, color: isLong ? '#6D28D9' : '#B45309' }}>({m[1]})</span>
        <span style={{ borderBottom: '1.5px solid #374151', display: 'inline-block', minWidth: isLong ? 180 : 48 }}>&nbsp;</span>
      </span>
    );
  });
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
        Q. 다음 글을 읽고 물음에 답하시오.
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      <p style={PDF_P}>{renderPassage()}</p>
      <div style={{ marginTop: 18, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          1. 문맥상 위 글의 빈칸 (A)~(D)에 들어갈 수 없는 단어 하나는?
        </p>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 14 }}>
          {q1Choices.map((c, i) => {
            const hit = isAnswer && c.label === q1Answer;
            return <span key={i} style={{ fontWeight: hit ? 900 : 400, color: hit ? '#DC2626' : '#1E293B', textDecoration: hit ? 'underline' : undefined }}>{c.label} {c.word}</span>;
          })}
        </div>
        {isAnswer && <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700, color: '#92400E' }}>정답: {q1Answer}</div>}
      </div>
      <div style={{ marginTop: 10, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          2. 위 글의 빈칸 (가),(나)에 들어갈 말을 &lt;조건&gt;에 맞게 쓰시오.
        </p>
        <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 4, padding: '6px 10px', marginBottom: 10, fontSize: 13, color: '#475569' }}>
          <p style={{ margin: '0 0 2px', fontWeight: 900 }}>&lt;조건&gt;</p>
          <p style={{ margin: 0 }}>{q2CondText}</p>
        </div>
        {q2Items.map((item, i) => (
          <div key={i} style={{ marginBottom: i < q2Items.length - 1 ? 12 : 0 }}>
            {item.ko && (
              <p style={{ margin: '0 0 4px', fontSize: 13, color: '#4338CA', background: '#EEF2FF', border: '1px solid #C7D2FE', borderRadius: 4, padding: '3px 8px', fontStyle: 'italic' }}>
                {item.ko}
              </p>
            )}
            <p style={{ margin: '0 0 4px', fontSize: 13, fontWeight: 900, color: '#6D28D9' }}>{item.blank} &lt;보기&gt;</p>
            <p style={{ margin: '0 0 4px', fontSize: 13, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 4, padding: '4px 8px', lineHeight: 1.9 }}>
              {item.words.join(' / ')}
            </p>
            {isAnswer && <div style={{ fontSize: 14, fontWeight: 700, color: '#92400E' }}>정답: {item.answer}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function PdfComboVocabGrammar({ result, isAnswer, title, id }: { result: WorkbookResult; isAnswer: boolean; title: string; id: string }) {
  const passage = result.passage as string ?? '';
  const q1Choices = (result.q1_choices as Array<{label:string;blank:string;word:string}>) || [];
  const q1Answer = result.q1_answer as string ?? '';
  const q2Choices = (result.q2_choices as Array<{label:string;pair:string}>) || [];
  const q2Answer = result.q2_answer as string ?? '';
  const parts = passage.split(/(\([A-E]\)_{3,}|[①②③④⑤][a-zA-Z''\-]+)/g);
  const renderPassage = () => parts.map((part, i) => {
    const bm = part.match(/^\(([A-E])\)(_{3,})$/);
    if (bm) return (
      <span key={i}>
        <span style={{ fontWeight: 900, color: '#B45309' }}>({bm[1]})</span>
        <span style={{ borderBottom: '1.5px solid #374151', display: 'inline-block', minWidth: 48 }}>&nbsp;&nbsp;&nbsp;</span>
      </span>
    );
    const gm = part.match(/^([①②③④⑤])(.+)$/);
    if (gm) return (
      <span key={i}>
        <span style={{ fontWeight: 900 }}>{gm[1]}</span>
        <span style={{ fontWeight: 700, textDecoration: 'underline' }}>{gm[2]}</span>
      </span>
    );
    return <span key={i}>{part}</span>;
  });
  return (
    <div id={id} style={PDF_BASE}>
      <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
        Q. 다음 글을 읽고 물음에 답하시오.
      </p>
      <PdfPageHeader mb={10}>{title}</PdfPageHeader>
      <p data-pdf-row="true" style={PDF_P}>{renderPassage()}</p>
      <div data-pdf-row="true" style={{ marginTop: 18, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          1. 위 글의 빈칸 (A)~(E)에 들어갈 말로 적절하지 않은 것은?
        </p>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 14 }}>
          {q1Choices.map((c, i) => {
            const hit = isAnswer && c.label === q1Answer;
            return <span key={i} style={{ fontWeight: hit ? 900 : 400, color: hit ? '#DC2626' : '#1E293B', textDecoration: hit ? 'underline' : undefined }}>{c.label} {c.blank} {c.word}</span>;
          })}
        </div>
        {isAnswer && <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700, color: '#92400E' }}>정답: {q1Answer}</div>}
      </div>
      <div data-pdf-row="true" style={{ marginTop: 10, padding: '10px 14px', background: '#F8FAFC', borderRadius: 6, border: '1px solid #E2E8F0' }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 900, color: '#374151' }}>
          2. 위 글의 ①~⑤ 중 어법상 어색한 것만 고른 것은?
        </p>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 14 }}>
          {q2Choices.map((c, i) => {
            const hit = isAnswer && c.label === q2Answer;
            return <span key={i} style={{ fontWeight: hit ? 900 : 400, color: hit ? '#DC2626' : '#1E293B', textDecoration: hit ? 'underline' : undefined }}>{c.label} {c.pair}</span>;
          })}
        </div>
        {isAnswer && <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700, color: '#92400E' }}>정답: {q2Answer}</div>}
      </div>
    </div>
  );
}

function PdfCombo({ result, type, isAnswer, title, id }: { result: WorkbookResult; type: WorkbookType; isAnswer: boolean; title: string; id: string }) {
  const s1 = (result.section1 ?? {}) as WorkbookResult;
  const s2 = (result.section2 ?? {}) as WorkbookResult;
  const [t1, t2] = ['grammar_choice', 'sentence_insertion'];
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title} — {TYPE_LABELS[type]}{isAnswer ? ' (정답)' : ''}</PdfPageHeader>
      <div style={{ marginBottom: 20 }}>
        <p style={{ fontWeight: 900, fontSize: 14, color: '#4F46E5', marginBottom: 8 }}>Section 1 — {TYPE_LABELS[t1 as WorkbookType]}</p>
        <PdfResultContent result={s1} type={t1 as WorkbookType} isAnswer={isAnswer} title="" id="" embedded />
      </div>
      <div style={{ borderTop: '2px solid #E5E7EB', paddingTop: 16 }}>
        <p style={{ fontWeight: 900, fontSize: 14, color: '#7C3AED', marginBottom: 8 }}>Section 2 — {TYPE_LABELS[t2 as WorkbookType]}</p>
        <PdfResultContent result={s2} type={t2 as WorkbookType} isAnswer={isAnswer} title="" id="" embedded />
      </div>
    </div>
  );
}

function PdfResultContent({ result, type, isAnswer, title, id, embedded }: {
  result: WorkbookResult; type: WorkbookType; isAnswer: boolean; title: string; id: string; embedded?: boolean;
}) {
  const style = embedded ? {} : PDF_BASE;
  const wrap = (content: React.ReactNode) =>
    embedded ? <div style={style}>{content}</div> : <div id={id} style={style}>{content}</div>;

  const h2 = !embedded ? <PdfPageHeader>{title}{isAnswer ? ' (정답)' : ''}</PdfPageHeader> : null;

  switch (type) {
    case 'vocab_choice':
    case 'grammar_choice': {
      const cb: React.CSSProperties = { background: '#FFF9C4', borderRadius: 3, padding: '1px 4px', margin: '0 1px' };
      const sStyle: React.CSSProperties = { fontSize: 13, lineHeight: 2.5, wordBreak: 'break-word', margin: 0 };
      const sentences2 = splitBySentence(result.passage as string || '');
      return wrap(<>{h2}
        <div>{sentences2.map((sentence, si) => {
          const chunks = parseVocabPassage(sentence, result.answer_key as string || '');
          return <p key={si} style={sStyle}>{chunks.map((c, i) => {
            if (c.type === 'text') return <span key={i}>{c.text}</span>;
            const opts = [c.a, c.b, c.c].filter((o): o is string => o !== undefined);
            if (isAnswer) return <span key={i} style={cb}>{c.num}[{opts.map((opt, j) => (
              <span key={j}>{j > 0 && ' / '}{j === c.correctIdx
                ? <span style={{ fontWeight: 900, color: '#DC2626', textDecoration: 'underline' }}>{opt}</span>
                : <span style={{ color: '#999' }}>{opt}</span>}
              </span>
            ))}]</span>;
            return <span key={i} style={cb}>{c.num}[{opts.join(' / ')}]</span>;
          })}</p>;
        })}</div>
        {isAnswer && <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8f8f8', borderRadius: 6, fontSize: 12, lineHeight: 1.8 }}><strong>정답:</strong> {result.answer_key as string}</div>}
      </>);
    }
    case 'word_order': {
      const sentences = (result.sentences ?? []) as Array<{num:number;ko:string;scrambled:string[];answer:string}>;
      return wrap(<>{h2}<div style={{ display:'flex',flexDirection:'column',gap:10 }}>{sentences.map((s,i)=>(
        <div key={i}><p style={{margin:'0 0 4px',fontSize:12,fontWeight:700}}>{s.num}. {s.ko}</p>
        <div style={{display:'flex',flexWrap:'wrap',gap:4,marginBottom:4}}>{(s.scrambled||[]).map((w,j)=>(
          <span key={j} style={{background:'#EEF2FF',border:'1px solid #A5B4FC',borderRadius:4,padding:'2px 8px',fontSize:12,fontWeight:700}}>{w}</span>
        ))}</div>
        {isAnswer&&<p style={{margin:'2px 0 0',fontSize:12,fontWeight:900,color:'#92400E'}}>→ {s.answer}</p>}
        </div>
      ))}</div></>);
    }
    case 'sentence_insertion': {
      const data = result as {insert_sentence:string;passage:string;answer_key:string};
      return wrap(<>{h2}
        <div style={{background:'#fff',border:'2px solid #0F172A',borderRadius:6,padding:'10px 14px',marginBottom:14,fontSize:13,fontStyle:'italic',lineHeight:1.7}}>{data.insert_sentence}</div>
        <p style={PDF_P}>{data.passage}</p>
        {isAnswer&&<div style={{background:'#FFF9C4',borderRadius:6,padding:'10px 14px',marginTop:10,fontSize:13,fontWeight:700}}>{data.answer_key}</div>}
      </>);
    }
    case 'grammar_correct':
    case 'grammar_correct_adv': {
      const passage = result.passage as string || '';
      const answerKey = result.answer_key as string || '';
      const regex2 = /([①②③④⑤⑥⑦⑧⑨⑩⑪⑫])\[([^\]]+)\]/g;
      const parts2: React.ReactNode[] = [];
      let last2 = 0; let m2: RegExpExecArray | null;
      while ((m2 = regex2.exec(passage)) !== null) {
        if (m2.index > last2) parts2.push(<span key={last2}>{passage.slice(last2, m2.index)}</span>);
        const circle = m2[1]; const word = m2[2];
        const ansLine = answerKey.split('\n').find(l => l.startsWith(circle));
        const correct = ansLine?.split('→')[1]?.trim() ?? '';
        if (isAnswer) parts2.push(<span key={m2.index} style={{background:'#FEE2E2',borderRadius:3,padding:'0 3px'}}>{circle}<span style={{textDecoration:'line-through',color:'#EF4444'}}>{word}</span>{correct&&<span style={{color:'#16A34A',fontWeight:900}}>→{correct}</span>}</span>);
        else parts2.push(<span key={m2.index} style={{background:'#FFF9C4',borderRadius:3,padding:'0 3px'}}>{circle}[{word}]</span>);
        last2 = m2.index + m2[0].length;
      }
      if (last2 < passage.length) parts2.push(<span key={last2}>{passage.slice(last2)}</span>);
      return wrap(<>{h2}<p style={PDF_P}>{parts2}</p>{isAnswer&&<div style={{marginTop:14,padding:'10px 14px',background:'#f8f8f8',borderRadius:6,fontSize:12,lineHeight:1.8}}><strong>정답:</strong><br/><pre style={{margin:0,fontFamily:'inherit'}}>{answerKey}</pre></div>}</>);
    }
    default:
      return wrap(<>{h2}<p style={PDF_P}>{result.passage as string}</p>{isAnswer&&<div style={{marginTop:14,padding:'10px 14px',background:'#FFF9C4',borderRadius:6,fontSize:13,fontWeight:700}}>{result.answer_key as string}</div>}</>);
  }
}

function getSimpleAnswerSections(result: WorkbookResult, type: WorkbookType): { label?: string; lines: string[] }[] {
  const flat = (lines: string[]): { label?: string; lines: string[] }[] => [{ lines }];
  switch (type) {
    case 'vocab_choice': case 'grammar_choice': case 'grammar_correct':
    case 'grammar_correct_adv': case 'sentence_insertion': case 'paragraph_order': case 'sentence_arrange':
    case 'summary_sentence': case 'suneung_vocab_wrong': case 'suneung_grammar_wrong':
    case 'suneung_vocab_right': case 'suneung_grammar_right': case 'vocab_fill':
      return flat([(result.answer_key as string || '—').trim()]);
    case 'word_order': {
      const sents = (result.sentences ?? []) as Array<{num:number;answer:string}>;
      return flat(sents.map(s => `${s.num}. ${s.answer}`));
    }
    case 'translation': {
      const sents = (result.sentences ?? []) as Array<{num:number;ko:string}>;
      return flat(sents.map(s => `${s.num}. ${s.ko}`));
    }
    case 'english_writing':
      return flat([((result.model_answer || result.answer_key || '—') as string).trim()]);
    case 'passage_translation':
      return flat(['(지문 해석지 참조)']);
    case 'vocab_syn_ant':
      return flat(['(동반의어표 참조)']);
    case 'passage_analysis':
      return flat(['(구문분석 참조)']);
    case 'tf_questions': {
      const qs = (result.questions as Array<{num:number;answer:string}>) || [];
      return flat([qs.map(q => `${q.num}.${q.answer}`).join('  ')]);
    }
    case 'title_summary':
      return flat(['(제목/요약문 참조)']);
    case 'combo_vocab_grammar': {
      const s1 = (result.section1 ?? {}) as WorkbookResult;
      const s2 = (result.section2 ?? {}) as WorkbookResult;
      return [
        { label: 'Section 1 (어휘)', lines: [(s1.answer_key as string || '—').trim()] },
        { label: 'Section 2 (어법)', lines: [(s2.answer_key as string || '—').trim()] },
      ];
    }
    case 'combo_vocab_fill': {
      const q2Items = (result.q2_items as Array<{answer:string}>) || [];
      return [
        { label: '문제 1 정답', lines: [(result.q1_answer as string || '—').trim()] },
        { label: '문제 2 정답', lines: q2Items.map((item, i) => `${i + 1}. ${item.answer}`) },
      ];
    }
    case 'combo_grammar_order': {
      const grammarErrors = (result.grammar_errors as Array<{wrong:string;correct:string}>) || [];
      return [
        { label: '어법 오류 수정', lines: grammarErrors.map(e => `${e.wrong} → ${e.correct}`) },
        { label: '어순 배열 정답', lines: [(result.order_answer as string || '—').trim()] },
      ];
    }
    case 'combo_grammar_insert': {
      const s1 = (result.section1 ?? {}) as WorkbookResult;
      const s2 = (result.section2 ?? {}) as WorkbookResult;
      return [
        { label: 'Section 1 (어법)', lines: [(s1.answer_key as string || '—').trim()] },
        { label: 'Section 2 (문장삽입)', lines: [(s2.answer_key as string || '—').trim()] },
      ];
    }
    default:
      return flat([(result.answer_key as string || '(정답 참조)').trim()]);
  }
}

function PdfSimpleAnswerAll({ allResults, passageIndex, title, id }: {
  allResults: TypeResult[];
  passageIndex: number;
  title: string;
  id: string;
}) {
  const items = allResults.filter(({ results }) => passageIndex < results.length && !results[passageIndex].error);
  return (
    <div id={id} style={PDF_BASE}>
      <PdfPageHeader>{title} — 심플 답지</PdfPageHeader>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map(({ type, results }, i) => {
          const result = results[passageIndex];
          const sections = getSimpleAnswerSections(result, type);
          return (
            <div key={i} style={{ padding: '10px 14px', background: i % 2 === 0 ? '#F8FAFC' : '#FFFFFF', borderRadius: 8, border: '1px solid #E5E7EB' }}>
              <p style={{ fontWeight: 900, fontSize: 12, color: '#4F46E5', marginBottom: 6 }}>{TYPE_LABELS[type]}</p>
              {sections.map((sec, si) => (
                <div key={si} style={{ marginBottom: si < sections.length - 1 ? 8 : 0 }}>
                  {sec.label && <p style={{ fontSize: 11, fontWeight: 700, color: '#6B7280', marginBottom: 3 }}>{sec.label}</p>}
                  {sec.lines.map((line, li) => (
                    <p key={li} style={{ fontSize: 12, lineHeight: 1.9, color: '#374151', margin: '0 0 2px', whiteSpace: 'pre-wrap' }}>{line || '—'}</p>
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── main component ───────────────────────────────────────────────────────────

export default function WorkbookPage() {
  const [activeTab, setActiveTab] = useState<'input' | 'mock' | 'history'>('input');
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => { trackEvent('ai_page_viewed', { page: 'vocab-choice' }); }, []);
  const passageEnteredLoggedRef = React.useRef(false);
  const logPassageEnteredOnce = useCallback((source: 'manual' | 'exam_selection') => {
    if (passageEnteredLoggedRef.current) return;
    passageEnteredLoggedRef.current = true;
    trackEvent('passage_entered', { page: 'vocab-choice', source });
  }, []);

  // Input tab: multi-passage
  const [passages, setPassages] = useState<PassageCard[]>([newPassageCard()]);
  const [inputTitle, setInputTitle] = useState('');

  // Mock tab
  const [mockTitle, setMockTitle] = useState('');
  const [years, setYears] = useState<number[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  const [institutions, setInstitutions] = useState<string[]>([]);
  const [questionEntries, setQuestionEntries] = useState<{ question_number: number; question_group: string | null }[]>([]);
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedGrade, setSelectedGrade] = useState('');
  const [selectedInstitution, setSelectedInstitution] = useState('');
  const [selectedNumbers, setSelectedNumbers] = useState<string[]>([]);
  const [passageMap, setPassageMap] = useState<Record<string, string>>({});
  const [loadingNumbers, setLoadingNumbers] = useState<Set<string>>(new Set());

  // Shared: type, difficulty, generation
  const [selectedTypes, setSelectedTypes] = useState<Set<WorkbookType>>(new Set());
  const [difficulty, setDifficulty] = useState<Difficulty>('b2');
  const [generating, setGenerating] = useState(false);
  const genProgress = useProgressSimulator(25);
  const [genProgressItems, setGenProgressItems] = useState<ProgressCardItem[]>([]);
  const [generateError, setGenerateError] = useState('');
  const [allResults, setAllResults] = useState<TypeResult[]>([]);
  const [activeTypeTab, setActiveTypeTab] = useState(0);
  const [activeResultTab, setActiveResultTab] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  // 한글 번역은 토글 없이 항상 포함해서 보여준다.
  const [showKorean] = useState(true);
  const [pricePerUse, setPricePerUse] = useState(0);
  const [wbDirectPricing, setWbDirectPricing] = useState<Record<string, number>>({});
  const [wbMockPricing, setWbMockPricing] = useState<Record<string, number>>({});
  const [pricingLoaded, setPricingLoaded] = useState(false);
  const [wbPdfLayout, setWbPdfLayout] = useState<'passage' | 'type'>('type');
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingAnswerPdf, setDownloadingAnswerPdf] = useState(false);
  // 'saving' 상태가 헤더 안의 작은 글씨로만 보여서 멈춘 것처럼 느껴진다는 피드백 —
  // 눈에 잘 띄는 플로팅 배지로 옮기고, 완료/실패도 잠깐 보여준다(실패는 기존엔 콘솔에만
  // 찍히고 화면에 전혀 안 보였음).
  const [historySaveStatus, setHistorySaveStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [academyName, setAcademyName] = useState('');

  // History tab
  const [historyList, setHistoryList] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [searchDate, setSearchDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // 생성은 됐지만 이력 저장까지 끝나지 못하고 서버에 남아있는 임시 백업(복구 가능 목록)
  interface RecoverableWorkbookDraft {
    batch_id: string; source: string; mock_meta: unknown;
    question_types: string[]; passage_count: number; difficulty: string | null; created_at: string; ids: string[];
  }
  const [recoverableWorkbookDrafts, setRecoverableWorkbookDrafts] = useState<RecoverableWorkbookDraft[]>([]);
  const [recoveringBatchId, setRecoveringBatchId] = useState<string | null>(null);

  // 인라인 편집 (결과 화면에서 바로 수정)
  const [isEditingResult, setIsEditingResult] = useState(false);
  const [editRawMode, setEditRawMode] = useState(false);
  useEffect(() => { setIsEditingResult(false); setEditRawMode(false); }, [activeTypeTab, activeResultTab]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      if (s) {
        setSession(s);
        supabase.from('academy_config').select('academy_name').eq('user_id', s.user.id).single()
          .then(({ data }) => { if (data?.academy_name) setAcademyName(data.academy_name); });
      }
    });
  }, []);

  useEffect(() => {
    fetch('/api/credits/pricing', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(data => {
      const items: { feature_key: string; cost_per_use: number }[] = data?.pricing ?? [];
      const directP: Record<string, number> = {};
      const mockP: Record<string, number> = {};
      items.forEach(p => {
        if (p.feature_key.startsWith('wb_direct_')) directP[p.feature_key.replace('wb_direct_', '')] = p.cost_per_use;
        else if (p.feature_key.startsWith('wb_mock_')) mockP[p.feature_key.replace('wb_mock_', '')] = p.cost_per_use;
        else if (p.feature_key === 'vocab_choice') setPricePerUse(p.cost_per_use);
      });
      setWbDirectPricing(directP);
      setWbMockPricing(mockP);
      setPricingLoaded(true);
    }).catch(() => { setPricingLoaded(true); });
  }, []);

  // 생성 요청 전에 예상 비용과 잔액을 비교하기 위한 CON 잔액 조회.
  const [conBalance, setConBalance] = useState<number | null>(null);
  const [conModal, setConModal] = useState<{ required: number; balance: number } | null>(null);
  const fetchConBalance = useCallback(async () => {
    const { data: { session: s } } = await supabase.auth.getSession();
    if (!s) return;
    const { data } = await supabase.from('academy_config').select('points').eq('user_id', s.user.id).single();
    setConBalance(data?.points ?? 0);
  }, []);
  useEffect(() => {
    fetchConBalance();
    window.addEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
    return () => window.removeEventListener(CON_BALANCE_CHANGED_EVENT, fetchConBalance);
  }, [fetchConBalance]);

  // Mock cascade selectors (학년 → 년도 → 시험명)
  useEffect(() => {
    supabase.from('mock_exam_passages').select('grade').order('grade', { ascending: true })
      .then(({ data }) => { setGrades([...new Set((data ?? []).map((r: { grade: string }) => r.grade))]); });
  }, []);
  useEffect(() => {
    if (!selectedGrade) return;
    // 학년/년도/시험명을 바꿔 다른 시험을 둘러보는 것뿐이므로, 이미 선택해둔 문항(다른
    // 시험 것 포함)은 그대로 유지한다 — 여러 시험을 섞어 선택할 수 있게 하기 위함.
    setSelectedYear(''); setSelectedInstitution('');
    supabase.from('mock_exam_passages').select('year').eq('grade', selectedGrade).order('year', { ascending: false })
      .then(({ data }) => { setYears([...new Set((data ?? []).map((r: { year: number }) => r.year))]); });
  }, [selectedGrade]);
  useEffect(() => {
    if (!selectedGrade || !selectedYear) return;
    setSelectedInstitution('');
    supabase.from('mock_exam_passages').select('institution').eq('year', parseInt(selectedYear)).eq('grade', selectedGrade)
      .then(({ data }) => {
        const unique = [...new Set((data ?? []).map((r: { institution: string }) => r.institution))];
        unique.sort((a, b) => (parseInt(a.match(/^(\d+)/)?.[1] ?? '99')) - (parseInt(b.match(/^(\d+)/)?.[1] ?? '99')));
        setInstitutions(unique);
      });
  }, [selectedGrade, selectedYear]);
  useEffect(() => {
    if (!selectedYear || !selectedGrade || !selectedInstitution) return;
    supabase.from('mock_exam_passages').select('question_number, question_group')
      .eq('year', parseInt(selectedYear)).eq('grade', selectedGrade).eq('institution', selectedInstitution)
      .order('question_number')
      .then(({ data }) => {
        setQuestionEntries((data ?? []).map((r: { question_number: number; question_group: string | null }) => ({
          question_number: r.question_number,
          question_group: r.question_group ?? null,
        })));
      });
  }, [selectedYear, selectedGrade, selectedInstitution]);

  const toggleNumber = async (num: string) => {
    // 선택 항목은 "년도__학년__시험명__번호" 키로 저장해, 서로 다른 시험의 같은 번호를
    // 서로 다른 항목으로 구분한다 (현재 화면에 보이는 시험 기준으로 토글).
    const key = mockKey(selectedYear, selectedGrade, selectedInstitution, num);
    if (selectedNumbers.includes(key)) {
      setSelectedNumbers(prev => prev.filter(k => k !== key));
      setPassageMap(prev => { const next = { ...prev }; delete next[key]; return next; });
    } else {
      setSelectedNumbers(prev => [...prev, key]);
      setLoadingNumbers(prev => new Set([...prev, key]));
      // 같은 (연도/학년/시험명/번호)로 지문이 중복 저장돼 있어도 조회가 실패하지
      // 않도록 .single() 대신 최신 1건만 가져온다.
      const { data } = await supabase.from('mock_exam_passages').select('passage_text')
        .eq('year', parseInt(selectedYear)).eq('grade', selectedGrade).eq('institution', selectedInstitution)
        .eq('question_number', parseInt(num)).order('created_at', { ascending: false }).limit(1);
      setPassageMap(prev => ({ ...prev, [key]: data?.[0]?.passage_text ?? '' }));
      setLoadingNumbers(prev => { const next = new Set(prev); next.delete(key); return next; });
      if (data?.[0]?.passage_text) logPassageEnteredOnce('exam_selection');
    }
  };

  // Passage card handlers
  const updatePassage = (id: string, updates: Partial<PassageCard>) => {
    if (typeof updates.text === 'string' && updates.text.trim()) logPassageEnteredOnce('manual');
    setPassages(prev => prev.map(p => p.id === id ? { ...p, ...updates } : p));
  };
  const addPassage = () => {
    if (passages.length >= 10) return;
    setPassages(prev => [...prev, newPassageCard()]);
  };
  const removePassage = (id: string) => {
    if (passages.length <= 1) return;
    setPassages(prev => prev.filter(p => p.id !== id));
  };

  const handleImageSelect = (id: string, file: File) => {
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
      setGenerateError('JPG, PNG, GIF, WebP 형식만 지원합니다.'); return;
    }
    if (file.size > 10 * 1024 * 1024) { setGenerateError('이미지 파일이 너무 큽니다. (최대 10MB)'); return; }
    const card = passages.find(p => p.id === id);
    if (card?.imagePreview) URL.revokeObjectURL(card.imagePreview);
    updatePassage(id, { imageFile: file, imagePreview: URL.createObjectURL(file), ocrText: '', ocrDone: false });
  };

  const handleOCR = async (id: string) => {
    const card = passages.find(p => p.id === id);
    if (!card?.imageFile) return;
    updatePassage(id, { ocrLoading: true });
    setGenerateError('');
    try {
      const fd = new FormData();
      fd.append('image', card.imageFile);
      const res = await fetch('/api/ocr', { method: 'POST', body: fd });
      const json = await res.json() as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'OCR 오류');
      updatePassage(id, { ocrText: json.text ?? '', ocrDone: true, ocrLoading: false });
    } catch (e) {
      setGenerateError(e instanceof Error ? e.message : 'OCR 오류');
      updatePassage(id, { ocrLoading: false });
    }
  };

  const handleGenerate = async () => {
    if (!session) { setGenerateError('로그인이 필요합니다.'); return; }
    if (selectedTypes.size === 0) { setGenerateError('유형을 하나 이상 선택해주세요.'); return; }
    setGenerateError('');

    let passageTexts: string[] = [];
    if (activeTab === 'input') {
      passageTexts = passages.map(p => effectiveText(p).trim()).filter(t => t.length >= 50);
      if (passageTexts.length === 0) { setGenerateError('지문을 입력해주세요. (최소 50자)'); return; }
    } else {
      const sortedNums = [...selectedNumbers].sort(compareMockKeys);
      if (sortedNums.length === 0) { setGenerateError('문제번호를 선택해주세요.'); return; }
      passageTexts = sortedNums.map(n => passageMap[n]).filter(Boolean);
      if (passageTexts.length === 0) { setGenerateError('지문을 불러오는 중입니다.'); return; }
    }

    const typesArray = [...selectedTypes];

    // 유형 × 지문 수 조합의 예상 비용을 미리 계산해 잔액보다 비싸면 아예 요청을 보내지 않는다
    // — 그래야 여러 지문/유형을 한꺼번에 돌리다 중간에 CON이 모자라 혼란스러워지는 상황을 막는다.
    const pricingForTab = activeTab === 'input' ? wbDirectPricing : wbMockPricing;
    const estimatedTotalCost = typesArray.reduce((sum, t) => sum + (pricingForTab[t] ?? 0), 0) * passageTexts.length;
    if (conBalance !== null && estimatedTotalCost > conBalance) {
      setConModal({ required: estimatedTotalCost, balance: conBalance });
      return;
    }

    const genStartedAt = Date.now();
    // 한 번의 "생성" 클릭에서 유형별로 나가는 여러 API 호출(서버측 임시 백업)을 하나의
    // 묶음으로 추적하기 위한 id — 복구 목록에 한 건으로 표시하고 한 번에 정리하는 데 쓴다.
    const batchId = generateId();
    trackEvent('generation_clicked', { page: 'vocab-choice', types: typesArray.length, passages: passageTexts.length });
    setGenerating(true);
    setAllResults([]);
    setActiveTypeTab(0);
    setActiveResultTab(0);
    setShowAnswer(false);
    genProgress.start(typesArray.length);
    setGenProgressItems(typesArray.map(type => ({ label: TYPE_LABELS[type], status: 'active' as const })));

    const resultSlots = new Array<TypeResult | null>(typesArray.length).fill(null);
    try {
      const settled = await Promise.allSettled(
        typesArray.map(async (type, ti) => {
          try {
            const res = await fetch('/api/generate-workbook', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                passages: passageTexts, type, tab: activeTab, difficulty, academy_id: session.user.id, batchId,
                // items: 지문별 "연도+시험명 번호" 라벨 — 여러 시험을 섞어 선택해도 CON
                // 차감 내역에 각 지문이 어느 시험 것인지 정확히 남도록 함.
                ...(activeTab === 'mock' ? { mockMeta: { items: sortedSelectedNumbers.map(k => { const p = parseMockKey(k); return `${mockExamLabel(p.year, p.institution)} ${p.num}번`; }) } } : {}),
              }),
            });
            const json = await res.json() as { success?: boolean; results?: WorkbookResult[]; error?: string; required?: number; balance?: number };
            if (!res.ok || !json.success) {
              if (json.error === 'INSUFFICIENT_CON') {
                throw new Error(`CON이 부족합니다. (필요: ${json.required}C, 보유: ${json.balance}C)`);
              }
              throw new Error(json.error || '생성 실패');
            }
            resultSlots[ti] = { type, results: json.results ?? [] };
            genProgress.complete();
            setGenProgressItems(prev => prev.map((it, j) => j === ti ? { ...it, status: 'done' } : it));
            setAllResults(resultSlots.filter((r): r is TypeResult => r !== null));
          } catch (e) {
            setGenProgressItems(prev => prev.map((it, j) => j === ti ? { ...it, status: 'error' } : it));
            throw e;
          }
        })
      );
      const firstFailed = settled.find(r => r.status === 'rejected');
      if (firstFailed) {
        const msg = (firstFailed as PromiseRejectedResult).reason?.message;
        setGenerateError(msg || '일부 유형 생성에 실패했습니다.');
        trackEvent('generation_failed', { page: 'vocab-choice', reason: msg ?? 'unknown' });
      }
      genProgress.finish();
      // Auto-save: all types combined into one PDF per passage
      // Use the same array/indices that were passed to setAllResults to ensure DOM ID alignment
      const savedResults = resultSlots.filter((r): r is TypeResult => r !== null);
      if (savedResults.some(r => r.results.length > 0)) {
        trackEvent('generation_completed', { page: 'vocab-choice', types: savedResults.length, durationMs: Date.now() - genStartedAt });
        notifyConBalanceChanged();
        const title = activeTab === 'input' ? inputTitle : mockTitle;
        setTimeout(() => autoSaveWorkbook(passageTexts, title, savedResults, batchId), 3000);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '오류가 발생했습니다.';
      setGenerateError(msg);
      trackEvent('generation_failed', { page: 'vocab-choice', reason: msg });
      genProgress.stop();
    } finally {
      setGenerating(false);
    }
  };

  const autoSaveWorkbook = async (
    passageTexts: string[], title: string, savedResults: TypeResult[], batchId?: string,
    sourceOverride?: 'input' | 'mock', mockKeysOverride?: string[], attempt = 1
  ): Promise<boolean> => {
    if (!session) return false;
    setHistorySaveStatus('saving');
    const source = sourceOverride ?? (activeTab === 'input' ? 'input' : 'mock');
    const mockKeys = mockKeysOverride ?? sortedSelectedNumbers;
    // 일시적 오류(네트워크 끊김 등)는 사용자가 알아채기 전에 자동으로 한 번 더 재시도한다.
    // 그래도 실패하면 서버측 백업(batchId)이 남아있으므로 "생성 이력" 탭에서 복구 가능하다.
    const fail = async (): Promise<boolean> => {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1500));
        return autoSaveWorkbook(passageTexts, title, savedResults, batchId, source, mockKeys, attempt + 1);
      }
      setHistorySaveStatus('error');
      setTimeout(() => setHistorySaveStatus(s => s === 'error' ? 'idle' : s), 5000);
      return false;
    };
    const toBase64 = (b: Blob) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(b);
    });
    // 캡처(PDF 렌더링, CPU 작업)는 지문마다 순서대로 한다 — 동시에 여러 개 돌리면
    // 메인 스레드를 서로 두고 경쟁해서 총 시간이 오히려 늘어난다. 대신 업로드(네트워크
    // I/O)는 끝날 때까지 기다리지 않고 바로 다음 지문 캡처로 넘어간다 — 업로드가 진행되는
    // 동안 다음 지문을 캡처해서 "캡처 ‖ 업로드"가 겹치는 파이프라인 구조로 전체 시간을 줄인다.
    const uploadPromises: Promise<void>[] = [];
    try {
      const passageCount = passageTexts.length;
      for (let pi = 0; pi < passageCount; pi++) {
        const problemIds: string[] = [];
        const answerIds: string[] = [];
        savedResults.forEach(({ results }, ti) => {
          if (pi < results.length && !results[pi].error) {
            problemIds.push(`wb-pdf-problem-${ti}-${pi}`);
            answerIds.push(`wb-pdf-answer-${ti}-${pi}`);
          }
        });
        if (problemIds.length === 0) continue;
        const [problemBlob, answerBlob] = await Promise.all([
          captureAllToPdf(problemIds),
          captureAllToPdf(answerIds),
        ]);
        const [pdfBase64, answerPdfBase64] = await Promise.all([toBase64(problemBlob), toBase64(answerBlob)]);
        const passageFull = passageTexts[pi] || '';
        uploadPromises.push(
          fetch('/api/save-vocab-choice-history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({
              pdfBase64, answerPdfBase64,
              title: title || null,
              passageExcerpt: passageFull.slice(0, 100),
              passageFull,
              sourceType: source,
              year: source === 'mock' && mockKeys[pi] ? parseInt(parseMockKey(mockKeys[pi]).year) || null : null,
              grade: source === 'mock' ? parseMockKey(mockKeys[pi] || '').grade || null : null,
              institution: source === 'mock' ? parseMockKey(mockKeys[pi] || '').institution || null : null,
              questionNumber: source === 'mock' ? parseInt(parseMockKey(mockKeys[pi] || '').num || '0') || null : null,
              difficulty,
            }),
          }).then(async saveRes => {
            if (!saveRes.ok) {
              const errJson = await saveRes.json().catch(() => ({}));
              throw new Error(errJson.error || `저장 실패 (${saveRes.status})`);
            }
          })
        );
      }
      // 캡처는 이미 전부 끝났고, 백그라운드에서 돌던 업로드들이 다 끝날 때까지만 기다린다.
      const settled = await Promise.allSettled(uploadPromises);
      const firstFailed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (firstFailed) { console.error('[workbook] auto-save failed:', firstFailed.reason); return fail(); }
      setHistorySaveStatus('done');
      setTimeout(() => setHistorySaveStatus(s => s === 'done' ? 'idle' : s), 3000);
      // 이력 저장이 전부 끝났으니 서버측 임시 백업은 더 이상 필요 없다 —
      // 실패해도 치명적이지 않으므로(30일 뒤 자동 정리됨) await하지 않는다.
      if (batchId) {
        void fetch(`/api/workbook-drafts?batchId=${encodeURIComponent(batchId)}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` },
        });
      }
      return true;
    } catch (e) {
      console.error('[workbook] auto-save failed:', e);
      return fail();
    }
  };

  // ── 인라인 편집 헬퍼 (결과 데이터를 직접 즉시 수정) ────────────────────────
  const updateActiveResult = (mutator: (r: WorkbookResult) => WorkbookResult) => {
    setAllResults(prev => {
      const next = [...prev];
      const tr = { ...next[activeTypeTab] };
      const results = [...tr.results];
      const current = results[activeResultTab];
      if (!current) return prev;
      results[activeResultTab] = mutator({ ...current });
      tr.results = results;
      next[activeTypeTab] = tr;
      return next;
    });
  };

  const getFieldValue = (result: WorkbookResult, key: string): string => {
    const parts = key.split('.');
    if (parts.length === 1) return (result[parts[0]] as string) ?? '';
    if (parts.length === 3) {
      const arr = result[parts[0]] as Array<Record<string, unknown>> | undefined;
      const v = arr?.[parseInt(parts[1])]?.[parts[2]];
      if (parts[2] === 'words' && Array.isArray(v)) return (v as string[]).join(' / ');
      return (v as string) ?? '';
    }
    if (parts.length === 2) {
      const section = result[parts[0]] as Record<string, unknown> | undefined;
      return (section?.[parts[1]] as string) ?? '';
    }
    return '';
  };

  const updateField = (key: string, value: string) => {
    updateActiveResult(r => {
      const parts = key.split('.');
      if (parts.length === 1) {
        r[parts[0]] = value;
      } else if (parts.length === 3) {
        const arr = [...(r[parts[0]] as Array<Record<string,unknown>>)];
        const val = parts[2] === 'words'
          ? value.split('/').map((w: string) => w.trim()).filter(Boolean)
          : value;
        arr[parseInt(parts[1])] = { ...arr[parseInt(parts[1])], [parts[2]]: val };
        r[parts[0]] = arr;
      } else if (parts.length === 2) {
        const section = { ...(r[parts[0]] as Record<string,unknown>) };
        section[parts[1]] = value;
        r[parts[0]] = section;
      }
      return r;
    });
  };

  const getActiveChoiceChunks = (): EditChoiceChunk[] | null => {
    const result = allResults[activeTypeTab]?.results[activeResultTab];
    if (!result || typeof result.passage !== 'string' || typeof result.answer_key !== 'string') return null;
    return parseChoiceChunksForEdit(result.passage, result.answer_key);
  };

  const updateChoiceOption = (chunkIdx: number, optIdx: number, value: string) => {
    const chunks = getActiveChoiceChunks();
    const c = chunks?.[chunkIdx];
    if (!chunks || !c || c.type !== 'choice') return;
    const options = [...c.options];
    options[optIdx] = value;
    chunks[chunkIdx] = { ...c, options };
    const { passage, answerKey } = serializeChoiceChunks(chunks);
    updateActiveResult(r => ({ ...r, passage, answer_key: answerKey }));
  };

  const setChoiceAnswer = (chunkIdx: number, optIdx: number) => {
    const chunks = getActiveChoiceChunks();
    const c = chunks?.[chunkIdx];
    if (!chunks || !c || c.type !== 'choice') return;
    chunks[chunkIdx] = { ...c, correctIdx: optIdx };
    const { passage, answerKey } = serializeChoiceChunks(chunks);
    updateActiveResult(r => ({ ...r, passage, answer_key: answerKey }));
  };

  const removeChoiceItem = (chunkIdx: number) => {
    const chunks = getActiveChoiceChunks();
    const c = chunks?.[chunkIdx];
    if (!chunks || !c || c.type !== 'choice') return;
    chunks[chunkIdx] = { type: 'text', text: c.options[c.correctIdx] ?? c.options[0] ?? '' };
    const { passage, answerKey } = serializeChoiceChunks(chunks);
    updateActiveResult(r => ({ ...r, passage, answer_key: answerKey }));
  };

  const handleDownloadPdf = async (withAnswer: boolean) => {
    const typeResult = allResults[activeTypeTab];
    if (!typeResult) return;
    const r = typeResult.results[activeResultTab];
    if (!r) return;
    const suffix = withAnswer ? 'answer' : 'problem';
    const id = `wb-pdf-${suffix}-${activeTypeTab}-${activeResultTab}`;
    if (withAnswer) setDownloadingAnswerPdf(true);
    else setDownloadingPdf(true);
    try {
      const blob = await capturePdfFromElement(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const title = activeTab === 'input' ? inputTitle : mockTitle;
      const typeLabel = TYPE_LABELS[typeResult.type];
      const passageLabel = typeResult.results.length > 1 ? `_지문${activeResultTab + 1}` : '';
      a.download = `${typeLabel}${title ? `_${title}` : ''}${passageLabel}${withAnswer ? '_정답' : '_문제'}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(pdfErrorMessage(e));
    } finally {
      if (withAnswer) setDownloadingAnswerPdf(false);
      else setDownloadingPdf(false);
    }
  };

  const [downloadingAllPdf, setDownloadingAllPdf] = useState(false);
  const [downloadingSimplePdf, setDownloadingSimplePdf] = useState(false);

  const handleDownloadSimplePdf = async () => {
    if (!allResults.length) return;
    setDownloadingSimplePdf(true);
    try {
      const maxPassages = Math.max(...allResults.map(r => r.results.length));
      const ids = Array.from({ length: maxPassages }, (_, pi) => `wb-pdf-simple-${pi}`);
      const blob = await captureAllToPdf(ids);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const title = activeTab === 'input' ? inputTitle : mockTitle;
      a.download = `심플답지_${title || '워크북'}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(pdfErrorMessage(e));
    } finally {
      setDownloadingSimplePdf(false);
    }
  };

  const handleDownloadAllPdf = async (withAnswer: boolean) => {
    if (!allResults.length) return;
    setDownloadingAllPdf(true);
    try {
      const suffix = withAnswer ? 'answer' : 'problem';
      const maxPassages = Math.max(...allResults.map(r => r.results.length));
      let ids: string[] = [];
      if (wbPdfLayout === 'passage') {
        for (let pi = 0; pi < maxPassages; pi++) {
          allResults.forEach(({ results }, ti) => {
            if (pi < results.length && !results[pi].error) {
              ids.push(`wb-pdf-${suffix}-${ti}-${pi}`);
            }
          });
        }
      } else if (wbPdfLayout === 'type') {
        allResults.forEach(({ results }, ti) => {
          results.forEach((r, pi) => {
            if (!r.error) {
              ids.push(`wb-pdf-${suffix}-${ti}-${pi}`);
            }
          });
        });
      }
      const blob = await captureAllToPdf(ids);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const title = activeTab === 'input' ? inputTitle : mockTitle;
      a.download = `전체_${title || '워크북'}${withAnswer ? '_정답' : '_문제'}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(pdfErrorMessage(e));
    } finally {
      setDownloadingAllPdf(false);
    }
  };

  // History
  const fetchHistory = useCallback(async (date = searchDate, query = searchQuery) => {
    if (!session) return;
    setHistoryLoading(true); setHistoryError('');
    try {
      // passage_full(원문 전체)은 목록 표시에 쓰이지 않으므로 조회에서 제외한다.
      // 이력이 많아질수록 select('*')로 매번 원문 전체를 내려받는 것이 화면 로딩이
      // 느려지는 주요 원인이었음 — 검색(ilike)은 select에 없는 컬럼도 필터로 사용 가능하다.
      let q = supabase.from('vocab_choice_history')
        .select('id, title, passage_excerpt, source_type, year, grade, institution, question_number, difficulty, pdf_path, answer_pdf_path, created_at')
        .eq('academy_id', session.user.id).order('created_at', { ascending: false });
      if (date) q = q.gte('created_at', date).lt('created_at', new Date(new Date(date).getTime() + 86400000).toISOString());
      if (query) q = q.ilike('passage_full', `%${query}%`);
      const { data, error } = await q.limit(100);
      if (error) { setHistoryError(error.message); return; }
      setHistoryList((data || []) as HistoryItem[]);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : '오류');
    } finally {
      setHistoryLoading(false);
    }
  }, [session, searchDate, searchQuery]);

  // 생성은 됐지만 저장되지 못하고 남은 백업을 조회 — "다시 저장"으로 AI 재호출 없이 복구 가능.
  const fetchRecoverableWorkbookDrafts = useCallback(async () => {
    if (!session) return;
    try {
      const res = await fetch('/api/workbook-drafts', { headers: { Authorization: `Bearer ${session.access_token}` } });
      const json = await res.json() as { drafts?: RecoverableWorkbookDraft[] };
      if (res.ok) setRecoverableWorkbookDrafts(json.drafts ?? []);
    } catch { /* 복구 목록은 조회 실패해도 이력 조회 자체에는 영향 없음 */ }
  }, [session]);

  const dismissRecoverableWorkbookDraft = useCallback(async (batch: RecoverableWorkbookDraft) => {
    if (!session) return;
    if (!confirm('이 미저장 문제를 삭제할까요? 삭제하면 복구할 수 없습니다.')) return;
    try {
      await fetch(`/api/workbook-drafts?ids=${batch.ids.join(',')}`, { method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` } });
      setRecoverableWorkbookDrafts(prev => prev.filter(d => d.batch_id !== batch.batch_id));
    } catch { /* ignore */ }
  }, [session]);

  const recoverWorkbookDraft = useCallback(async (batch: RecoverableWorkbookDraft) => {
    if (!session) return;
    setRecoveringBatchId(batch.batch_id);
    try {
      const detailRes = await fetch('/api/workbook-drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ ids: batch.ids }),
      });
      const detailJson = await detailRes.json() as {
        drafts?: Array<{ id: string; type: WorkbookType; passages: string[]; results: WorkbookResult[]; mock_meta: { items?: string[] } | null }>;
        error?: string;
      };
      if (!detailRes.ok || !detailJson.drafts || detailJson.drafts.length === 0) {
        alert(detailJson.error || '백업을 불러오지 못했습니다.');
        return;
      }
      const rows = detailJson.drafts;
      const recoveredResults: TypeResult[] = rows.map(r => ({ type: r.type, results: r.results }));
      const passageTexts = rows[0].passages ?? [];
      const mockKeys = batch.source === 'mock' ? (rows[0].mock_meta?.items ?? []) : [];

      // 복구용 PDF를 그릴 수 있도록 숨김 렌더 영역에 결과를 반영 — 실제 DOM에 그려진 뒤에야
      // captureAllToPdf로 캡처할 수 있으므로 약간의 렌더 대기 시간을 둔다.
      setAllResults(recoveredResults);
      await new Promise(r => setTimeout(r, 800));
      const ok = await autoSaveWorkbook(passageTexts, '', recoveredResults, batch.batch_id, batch.source as 'input' | 'mock', mockKeys);
      if (!ok) { alert('저장에 실패했습니다. 잠시 후 다시 시도해주세요.'); return; }

      alert('✅ 저장 완료! 생성 이력에서 확인하실 수 있습니다.');
      setRecoverableWorkbookDrafts(prev => prev.filter(d => d.batch_id !== batch.batch_id));
      fetchHistory();
    } catch (e) {
      alert(e instanceof Error ? e.message : '복구 중 오류가 발생했습니다.');
    } finally {
      setRecoveringBatchId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, fetchHistory]);

  useEffect(() => {
    if (activeTab === 'history' && session) { fetchHistory(); fetchRecoverableWorkbookDrafts(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, session, fetchHistory]);

  const downloadFromHistory = async (pdfPath: string, filename: string) => {
    if (!session) return;
    const res = await fetch('/api/get-signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ path: pdfPath, bucket: 'pdf-history' }),
    });
    const data = await res.json() as { signedUrl?: string };
    if (!data.signedUrl) { alert('다운로드 링크 생성 실패'); return; }
    const blob = await fetch(data.signedUrl).then(r => r.blob());
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const deleteSelected = async () => {
    if (!session || selectedIds.size === 0) return;
    if (!confirm(`${selectedIds.size}개 항목을 삭제하시겠습니까?`)) return;
    setBulkDeleting(true);
    try {
      await fetch('/api/delete-vocab-choice-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      setSelectedIds(new Set()); fetchHistory();
    } finally { setBulkDeleting(false); }
  };

  const toggleSelect = (id: string) => setSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleSelectAll = () => setSelectedIds(prev => prev.size === historyList.length ? new Set() : new Set(historyList.map(h => h.id)));

  // Derived
  const sortedSelectedNumbers = [...selectedNumbers].sort(compareMockKeys);
  const validInputPassages = passages.filter(p => effectiveText(p).trim().length >= 50);
  const validMockPassages = sortedSelectedNumbers.filter(n => passageMap[n]);
  const passageCount = activeTab === 'input' ? validInputPassages.length : validMockPassages.length;
  const typeCount = selectedTypes.size;
  const currentPricing = activeTab === 'input' ? wbDirectPricing : wbMockPricing;
  const totalCost = selectedTypes.size > 0
    ? [...selectedTypes].reduce((sum, key) => sum + (currentPricing[key] ?? pricePerUse) * Math.max(passageCount, 1), 0)
    : 0;
  const canGenerate = !generating && selectedTypes.size > 0 && (
    activeTab === 'input' ? validInputPassages.length > 0 :
    validMockPassages.length > 0 && loadingNumbers.size === 0
  );
  const currentTypeResult = allResults[activeTypeTab];
  const currentType = currentTypeResult?.type;
  // "전체 문제/정답 PDF" 버튼 표시 기준: 지문이 여러 개거나(유형 1개), 유형이 여러 개면(지문 1개)
  // 병합할 PDF가 2개 이상이라는 뜻이므로 둘 중 하나만 1개를 넘어도 보여준다.
  const maxResultPassages = allResults.length ? Math.max(...allResults.map(r => r.results.length)) : 0;
  const hasMultipleResults = allResults.length > 1 || maxResultPassages > 1;

  // 인라인 편집: 선택형 문항(어휘고르기/어법고르기)의 구조화 편집용 청크
  const activeResultForEdit = currentTypeResult?.results[activeResultTab];
  const isActiveChoiceType = currentType === 'vocab_choice' || currentType === 'grammar_choice';
  const activeChoiceChunks: EditChoiceChunk[] | null =
    isActiveChoiceType && !editRawMode && activeResultForEdit
      && typeof activeResultForEdit.passage === 'string' && typeof activeResultForEdit.answer_key === 'string'
      ? parseChoiceChunksForEdit(activeResultForEdit.passage, activeResultForEdit.answer_key)
      : null;
  const editChunkNumbers: number[] = [];
  if (activeChoiceChunks) {
    let seq = 0;
    for (const c of activeChoiceChunks) editChunkNumbers.push(c.type === 'choice' ? ++seq : 0);
  }

  // ─── render ────────────────────────────────────────────────────────────────

  const toggleType = (key: WorkbookType) => {
    setSelectedTypes(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const allTypeKeys: WorkbookType[] = CATEGORIES.flatMap(c => c.types.map(t => t.key).filter(k => k in currentPricing));

  return (
    <div className="min-h-screen bg-gray-50 pb-16">
      <ConInsufficientModal
        isOpen={!!conModal}
        onClose={() => setConModal(null)}
        required={conModal?.required ?? 0}
        balance={conModal?.balance ?? 0}
      />
      <div className="max-w-5xl mx-auto px-4 py-6 space-y-5">

        {/* Header */}
        <div>
          <h1 className="text-3xl font-black text-slate-800">📌 워크북</h1>
          <p className="text-sm text-slate-500 mt-1">영어 지문으로 다양한 유형의 워크북 문제를 AI가 자동 생성합니다</p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-white rounded-2xl shadow-sm border border-gray-100 p-1.5">
          {([
            { key: 'input',   label: '✏️ 직접 입력' },
            { key: 'mock',    label: '📚 모의고사 지문' },
            { key: 'history', label: '📋 생성 이력' },
          ] as const).map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              className={`flex-1 py-2.5 text-sm font-black rounded-xl transition-all ${activeTab === t.key ? 'bg-slate-900 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}>
              {t.label}
            </button>
          ))}
        </div>

        {/* ── 직접 입력 탭 ── */}
        {activeTab === 'input' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <div>
                <label className="block text-xs font-black text-slate-500 mb-1.5">제목 (선택)</label>
                <input type="text" placeholder="예: 2024 수능 18번" value={inputTitle}
                  onChange={e => setInputTitle(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300" />
              </div>

              {/* Passage cards */}
              <div className="space-y-4">
                {passages.map((card, cardIdx) => (
                  <div key={card.id} className="border border-gray-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900">지문 {cardIdx + 1}</span>
                      {passages.length > 1 && (
                        <button onClick={() => removePassage(card.id)}
                          className="text-xs font-black text-slate-400 hover:text-rose-500 transition-colors px-2 py-1 hover:bg-rose-50 rounded-lg">
                          × 삭제
                        </button>
                      )}
                    </div>

                    {/* Mode toggle */}
                    <div className="flex gap-2 bg-slate-100 p-1 rounded-xl w-fit">
                      {([['text', '✏️ 텍스트'], ['image', '📷 사진']] as const).map(([mode, label]) => (
                        <button key={mode} onClick={() => updatePassage(card.id, { mode })}
                          className={`px-4 py-2 rounded-lg font-black text-xs transition-all ${card.mode === mode ? 'bg-white text-slate-900 shadow-md' : 'text-slate-500 hover:text-slate-700'}`}>
                          {label}
                        </button>
                      ))}
                    </div>

                    {card.mode === 'text' && (
                      <div>
                        <textarea rows={7} placeholder="영어 지문을 붙여넣으세요..."
                          value={card.text}
                          onChange={e => updatePassage(card.id, { text: e.target.value })}
                          className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300 resize-y" />
                        <p className="text-xs text-slate-400 font-bold text-right mt-1">{card.text.trim().length}자</p>
                      </div>
                    )}

                    {card.mode === 'image' && (
                      <div className="space-y-3">
                        <label
                          onDragOver={e => { e.preventDefault(); updatePassage(card.id, { isDragging: true }); }}
                          onDragLeave={() => updatePassage(card.id, { isDragging: false })}
                          onDrop={e => { e.preventDefault(); updatePassage(card.id, { isDragging: false }); const f = e.dataTransfer.files[0]; if (f) handleImageSelect(card.id, f); }}
                          className={`block w-full border-4 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all
                            ${card.isDragging ? 'border-indigo-500 bg-slate-50' : card.imageFile ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200 hover:border-slate-400 hover:bg-slate-50/50'}`}>
                          <div className="text-4xl mb-2">{card.imageFile ? '🖼️' : '📷'}</div>
                          {card.imageFile
                            ? <><p className="font-black text-emerald-700">{card.imageFile.name}</p><p className="text-xs text-slate-400 mt-1">다른 사진으로 변경하려면 클릭</p></>
                            : <><p className="font-black text-slate-600">사진 클릭 또는 드래그</p><p className="text-xs text-slate-400 mt-1">JPG · PNG · WebP · 최대 10MB</p></>
                          }
                          <input type="file" accept="image/*" className="hidden"
                            onChange={e => { const f = e.target.files?.[0]; if (f) handleImageSelect(card.id, f); }} />
                        </label>

                        {card.imageFile && card.imagePreview && (
                          <div className="flex flex-col md:flex-row gap-4">
                            <div className="md:w-1/2 rounded-2xl overflow-hidden border-2 border-slate-100 bg-slate-50 flex items-center justify-center min-h-[160px]">
                              <Image src={card.imagePreview} alt="업로드 이미지" width={500} height={300} className="max-h-64 object-contain w-full" unoptimized />
                            </div>
                            <div className="md:w-1/2 flex flex-col gap-2">
                              {!card.ocrDone ? (
                                <div className="flex-1 flex flex-col items-center justify-center p-6 bg-slate-50 rounded-2xl border-2 border-dashed border-slate-200">
                                  <p className="font-black text-slate-600 text-center mb-3 text-sm">AI가 텍스트를 자동 추출해드려요</p>
                                  <button onClick={() => handleOCR(card.id)} disabled={card.ocrLoading}
                                    className="bg-slate-900 text-white px-6 py-2.5 rounded-2xl font-black text-sm hover:bg-black transition-all disabled:opacity-50">
                                    {card.ocrLoading ? '⏳ 추출 중...' : '🔍 텍스트 추출'}
                                  </button>
                                </div>
                              ) : (
                                <div className="flex flex-col gap-2">
                                  <div className="flex items-center justify-between">
                                    <p className="font-black text-emerald-600 text-xs">✅ 추출 완료 — 수정 후 생성하세요</p>
                                    <button onClick={() => updatePassage(card.id, { ocrDone: false, ocrText: '' })}
                                      className="text-xs font-black text-slate-400 hover:text-rose-500">다시 추출</button>
                                  </div>
                                  <textarea value={card.ocrText} onChange={e => updatePassage(card.id, { ocrText: e.target.value })} rows={8}
                                    className="w-full p-3 border-2 border-emerald-200 rounded-2xl font-mono text-sm text-slate-700 resize-y focus:outline-none focus:border-indigo-400 bg-emerald-50/30" />
                                  <p className="text-xs text-slate-400 font-bold text-right">{card.ocrText.trim().length}자</p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {passages.length < 10 && (
                  <button onClick={addPassage}
                    className="w-full py-3 border-2 border-dashed border-slate-200 rounded-2xl text-sm font-black text-slate-600 hover:border-slate-400 hover:bg-slate-50 transition-all">
                    + 지문 추가 ({passages.length}/10)
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── 모의고사 지문 탭 ── */}
        {activeTab === 'mock' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <div>
                <label className="block text-xs font-black text-slate-500 mb-1.5">제목 (선택)</label>
                <input type="text" placeholder="예: 2024년 고1 3월 18번" value={mockTitle}
                  onChange={e => setMockTitle(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300" />
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: '학년', value: selectedGrade, onChange: setSelectedGrade, disabled: false, options: grades.map(g => ({ value: g, label: g })) },
                  { label: '년도', value: selectedYear, onChange: setSelectedYear, disabled: !selectedGrade, options: years.map(y => ({ value: String(y), label: `${y}년` })) },
                  { label: '시험명/기관', value: selectedInstitution, onChange: setSelectedInstitution, disabled: !selectedYear, options: institutions.map(i => ({ value: i, label: i })) },
                ].map(({ label, value, onChange, disabled, options }) => (
                  <div key={label}>
                    <label className="block text-xs font-black text-slate-500 mb-1">{label}</label>
                    <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
                      className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300 bg-white disabled:bg-gray-50 disabled:text-slate-300">
                      <option value="">선택</option>
                      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              {questionEntries.length > 0 && (
                <div>
                  <label className="block text-xs font-black text-slate-500 mb-2">문제번호 (여러 개 선택 가능)</label>
                  <div className="flex flex-wrap gap-2">
                    {questionEntries.map(entry => {
                      const num = String(entry.question_number);
                      const key = mockKey(selectedYear, selectedGrade, selectedInstitution, num);
                      const isSelected = selectedNumbers.includes(key);
                      const isLoading = loadingNumbers.has(key);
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
                        <button key={num} onClick={() => toggleNumber(num)} disabled={isLoading}
                          className={`px-3 py-1.5 rounded-xl text-sm font-black border-2 transition-all ${
                            isSelected ? 'bg-slate-900 border-slate-900 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                          } ${isLoading ? 'opacity-50 cursor-wait' : ''}`}>
                          {isLoading ? '...' : label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {sortedSelectedNumbers.length > 0 && (
                <div className="space-y-2">
                  {sortedSelectedNumbers.map(key => passageMap[key] && (() => {
                    const { year, grade, institution, num } = parseMockKey(key);
                    // 문제 그룹(예: 41-42번 묶음) 라벨은 현재 화면에 로드된 시험(questionEntries)에
                    // 대해서만 조회 가능 — 다른 시험에서 선택한 항목은 우연히 같은 번호와
                    // 혼동되지 않도록 현재 필터와 정확히 일치할 때만 사용한다.
                    const isCurrentExam = year === selectedYear && grade === selectedGrade && institution === selectedInstitution;
                    const entry = isCurrentExam ? questionEntries.find(e => String(e.question_number) === num) : undefined;
                    const numberLabel = (() => {
                      if (!entry?.question_group) return `${num}번 지문`;
                      const g = entry.question_group;
                      if (g.includes('-')) { const [s, e2] = g.split('-').map(Number); return Array.from({ length: e2 - s + 1 }, (_, i) => s + i).join('·') + '번 지문'; }
                      if (g.includes(',')) return g.split(',').map((x: string) => x.trim()).join('·') + '번 지문';
                      return `${num}번 지문`;
                    })();
                    return (
                      <div key={key} className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-black text-slate-400 bg-slate-200 px-1.5 py-0.5 rounded">{mockExamLabel(year, institution)}</span>
                            <p className="text-xs font-black text-slate-900">{numberLabel}</p>
                          </div>
                          <p className="text-xs text-slate-400 font-bold">{passageMap[key].trim().length}자</p>
                        </div>
                        <p className="text-sm text-slate-600 font-medium leading-relaxed select-none"
                          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as React.CSSProperties}
                          onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}>
                          {passageMap[key]}
                        </p>
                      </div>
                    );
                  })())}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── 유형 선택 (입력/모의고사 탭 공통) ── */}
        {activeTab !== 'history' && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
            {/* Type selector header */}
            <div className="flex items-center justify-between">
              <label className="text-xs font-black text-slate-500">
                유형 선택 <span className="text-slate-900">({selectedTypes.size}개 선택)</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => setSelectedTypes(new Set(allTypeKeys))}
                  className="text-xs font-black text-slate-900 hover:underline">전체 선택</button>
                <button onClick={() => setSelectedTypes(new Set())}
                  className="text-xs font-black text-slate-400 hover:underline">전체 해제</button>
              </div>
            </div>

            {/* All categories with checkboxes */}
            <div className="space-y-3">
              {(!pricingLoaded ? [] : CATEGORIES.map(cat => ({
                ...cat,
                types: cat.types.filter(t => t.key in currentPricing),
              })).filter(cat => cat.types.length > 0)).map(cat => (
                <div key={cat.key}>
                  <p className="text-[11px] font-black text-slate-400 uppercase tracking-wide mb-1.5">{cat.label}</p>
                  <div className="flex flex-wrap gap-2">
                    {cat.types.map(t => {
                      const isSelected = selectedTypes.has(t.key);
                      const typePrice = currentPricing[t.key] ?? pricePerUse;
                      return (
                        <button key={t.key} onClick={() => toggleType(t.key)}
                          className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-sm font-black border-2 transition-all ${
                            isSelected
                              ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                          }`}>
                          <div className="flex items-center gap-1.5">
                            <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] flex-shrink-0 ${
                              isSelected ? 'bg-white border-white text-slate-900' : 'border-slate-300'
                            }`}>{isSelected && '✓'}</span>
                            {t.label}
                          </div>
                          {typePrice > 0 && (
                            <span className={`text-[10px] font-black ${isSelected ? 'text-amber-300' : 'text-amber-500'}`}>{typePrice}C</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Difficulty */}
            <div>
              <label className="block text-xs font-black text-slate-500 mb-2">난이도</label>
              <div className="flex gap-2">
                {DIFF_CARDS.map(d => (
                  <button key={d.key} onClick={() => setDifficulty(d.key)}
                    className={`flex-1 py-3 rounded-xl font-black border-2 text-center transition-all ${difficulty === d.key ? d.active : 'border-gray-200 bg-white text-slate-500 hover:bg-gray-50'}`}>
                    <div className="text-xl mb-0.5">{d.icon}</div>
                    <div className="text-xs font-bold opacity-70">{d.level}</div>
                    <div className="text-xs">{d.label}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Cost info */}
            <p className="text-center text-sm font-bold text-slate-400">
              지문 {Math.max(passageCount, 1)}개
              {typeCount > 0 && <> × 유형 <span className="text-slate-600 font-black">{typeCount}개</span> = <span className="text-yellow-500 font-black">{totalCost}C</span> 차감 예정</>}
            </p>

            <button onClick={handleGenerate} disabled={!canGenerate}
              className="w-full py-4 text-base font-black bg-slate-900 hover:bg-black text-white rounded-2xl transition-all disabled:opacity-50 shadow-lg shadow-slate-200">
              {generating
                ? `⏳ AI가 생성 중... (유형 ${allResults.length}/${typeCount} 완료)`
                : selectedTypes.size === 0
                  ? '유형을 선택해주세요'
                  : `✨ ${typeCount}개 유형 생성하기 (${totalCost}C)`}
            </button>
            {generating && (
              <GenerationProgressCard icon="📒" title="워크북을 생성하고 있습니다." percent={genProgress.percent} items={genProgressItems} />
            )}
          </div>
        )}

        {/* Error */}
        {generateError && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl px-5 py-4">
            <p className="text-rose-600 font-black text-sm">⚠️ {generateError}</p>
          </div>
        )}

        {/* ── Results ── */}
        {allResults.length > 0 && activeTab !== 'history' && (
          <div className="space-y-3">
            {/* PDF 배치 */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
              <p className="text-xs font-black text-slate-500 mb-2">📐 PDF 문제 배치</p>
              <div className="flex gap-2">
                {([
                  { key: 'type',    label: '기본 배치', desc: '유형 순서대로' },
                  { key: 'passage', label: '지문별',   desc: 'A지문 → B지문' },
                ] as const).map(({ key, label, desc }) => (
                  <button key={key} type="button" onClick={() => setWbPdfLayout(key)}
                    className={`flex-1 py-2 px-3 rounded-xl border-2 text-xs font-black transition-all text-center ${
                      wbPdfLayout === key ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-700'
                    }`}>
                    <div>{label}</div>
                    <div className={`text-[10px] mt-0.5 font-medium ${wbPdfLayout === key ? 'text-slate-300' : 'text-slate-400'}`}>{desc}</div>
                  </button>
                ))}
              </div>
            </div>
            {/* Type tabs */}
            {allResults.length > 1 && (
              <div className="flex gap-1 bg-white rounded-2xl shadow-sm border border-gray-100 p-1.5 flex-wrap">
                {allResults.map(({ type }, ti) => (
                  <button key={ti} onClick={() => { setActiveTypeTab(ti); setActiveResultTab(0); setShowAnswer(false); }}
                    className={`flex-1 min-w-[90px] py-2 text-xs font-black rounded-xl transition-all ${activeTypeTab === ti ? 'bg-slate-900 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}>
                    {TYPE_LABELS[type]}
                  </button>
                ))}
              </div>
            )}
            {/* Passage tabs */}
            {currentTypeResult && currentTypeResult.results.length > 1 && (
              <div className="flex gap-1 bg-white rounded-2xl shadow-sm border border-gray-100 p-1.5">
                {currentTypeResult.results.map((_, pi) => (
                  <button key={pi} onClick={() => setActiveResultTab(pi)}
                    className={`flex-1 py-2 text-sm font-black rounded-xl transition-all ${activeResultTab === pi ? 'bg-slate-900 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}>
                    지문 {pi + 1}
                  </button>
                ))}
              </div>
            )}
            {currentTypeResult && (
              <>
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between flex-wrap gap-3">
                  <div className="flex items-center gap-3">
                    <span className="font-black text-slate-800">
                      {TYPE_LABELS[currentType]}
                      {currentTypeResult.results.length > 1 ? ` — 지문 ${activeResultTab + 1}` : ''} 생성 완료
                    </span>
                  </div>
                </div>
                <div className="px-5 py-5">
                  {currentTypeResult.results[activeResultTab] && (
                    isEditingResult && isActiveChoiceType ? (
                      <div className="space-y-6">
                        {activeChoiceChunks && (
                          <>
                            <div>
                              <p className="text-xs font-black text-gray-400 mb-2 uppercase tracking-wide">미리보기</p>
                              <div className="text-sm leading-8 text-gray-700 bg-gray-50 rounded-2xl p-4 border border-gray-100">
                                {activeChoiceChunks.map((c, i) => c.type === 'text' ? (
                                  <span key={i}>{c.text}</span>
                                ) : (
                                  <span key={i} className="inline whitespace-nowrap mx-0.5">
                                    <sup className="text-[10px] font-black text-violet-500">{editChunkNumbers[i]}</sup>
                                    <span className="font-black text-gray-400">[</span>
                                    {c.options.map((o, oi) => (
                                      <span key={oi}>
                                        {oi > 0 && <span className="text-gray-300 mx-0.5">/</span>}
                                        <span className={oi === c.correctIdx ? 'font-black text-emerald-600' : 'text-gray-400'}>{o || '　'}</span>
                                      </span>
                                    ))}
                                    <span className="font-black text-gray-400">]</span>
                                  </span>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="flex items-center justify-between mb-2.5">
                                <p className="text-xs font-black text-gray-400 uppercase tracking-wide">
                                  선택지 편집 ({activeChoiceChunks.filter(c => c.type === 'choice').length}개)
                                </p>
                                <button onClick={() => setEditRawMode(true)} className="text-[11px] font-bold text-gray-400 hover:text-violet-600 transition-colors">
                                  원문 직접 수정 →
                                </button>
                              </div>
                              <div className="space-y-2.5">
                                {activeChoiceChunks.map((c, i) => {
                                  if (c.type !== 'choice') return null;
                                  return (
                                    <div key={i} className="border-2 border-gray-100 rounded-2xl p-3 hover:border-violet-100 transition-colors">
                                      <div className="flex items-center justify-between mb-2">
                                        <span className="text-[11px] font-black text-violet-500">{editChunkNumbers[i]}번</span>
                                        <button onClick={() => removeChoiceItem(i)}
                                          className="text-[11px] font-bold text-gray-300 hover:text-red-500 transition-colors">
                                          문항에서 제외
                                        </button>
                                      </div>
                                      <div className="flex gap-2">
                                        {c.options.map((o, oi) => (
                                          <div key={oi}
                                            className={`flex-1 rounded-xl border-2 px-3 py-2 transition-colors ${oi === c.correctIdx ? 'border-emerald-400 bg-emerald-50' : 'border-gray-200'}`}>
                                            <button
                                              type="button"
                                              onClick={() => setChoiceAnswer(i, oi)}
                                              className={`text-[10px] font-black mb-1 cursor-pointer hover:underline ${oi === c.correctIdx ? 'text-emerald-600' : 'text-gray-400'}`}>
                                              {oi === c.correctIdx ? '✓ 정답' : '오답으로 표시'}
                                            </button>
                                            <input
                                              value={o}
                                              onChange={e => updateChoiceOption(i, oi, e.target.value)}
                                              className="w-full bg-transparent text-sm font-bold text-gray-800 focus:outline-none block"
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                                {activeChoiceChunks.filter(c => c.type === 'choice').length === 0 && (
                                  <p className="text-sm text-gray-400 font-bold py-6 text-center">편집 가능한 선택지가 없습니다.</p>
                                )}
                              </div>
                            </div>
                          </>
                        )}

                        {isActiveChoiceType && editRawMode && (
                          <div>
                            <button onClick={() => setEditRawMode(false)} className="text-[11px] font-bold text-gray-400 hover:text-violet-600 mb-3 transition-colors">
                              ← 선택지 편집으로 돌아가기
                            </button>
                            <div className="mb-4">
                              <label className="text-xs font-black text-gray-500 mb-1.5 block">지문 원문</label>
                              <textarea
                                value={getFieldValue(currentTypeResult.results[activeResultTab], 'passage')}
                                onChange={e => updateField('passage', e.target.value)}
                                rows={12}
                                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-medium focus:border-violet-400 focus:outline-none resize-y leading-relaxed"
                              />
                            </div>
                            <div>
                              <label className="text-xs font-black text-gray-500 mb-1.5 block">정답</label>
                              <textarea
                                value={getFieldValue(currentTypeResult.results[activeResultTab], 'answer_key')}
                                onChange={e => updateField('answer_key', e.target.value)}
                                rows={4}
                                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-medium focus:border-violet-400 focus:outline-none resize-y leading-relaxed"
                              />
                            </div>
                          </div>
                        )}

                      </div>
                    ) : (
                      <RenderResultContent result={currentTypeResult.results[activeResultTab]} type={currentType} showAnswer={showAnswer} showKorean={showKorean}
                        isEditing={isEditingResult} onUpdate={updateActiveResult} />
                    )
                  )}
                </div>
              </div>
              {/* 이력 저장 상태 — 사이드 배지는 눈에 안 띈다는 피드백으로 화면 정중앙 팝업으로 변경.
                  배경을 막지 않아(pointer-events-none) 저장 중에도 다른 조작은 그대로 가능하다. */}
              {historySaveStatus !== 'idle' && (
                <div className="no-print fixed inset-0 z-[200] flex items-center justify-center pointer-events-none">
                  {historySaveStatus === 'saving' && (
                    <div className="flex items-center gap-3 bg-white shadow-2xl border border-slate-200 px-7 py-5 rounded-3xl text-base font-black text-slate-700">
                      <div className="w-6 h-6 border-[3px] border-indigo-400 border-t-transparent rounded-full animate-spin" />
                      이력에 저장 중...
                    </div>
                  )}
                  {historySaveStatus === 'done' && (
                    <div className="flex items-center gap-3 bg-emerald-50 shadow-2xl border border-emerald-200 px-7 py-5 rounded-3xl text-base font-black text-emerald-600">
                      ✅ 이력에 저장됨
                    </div>
                  )}
                  {historySaveStatus === 'error' && (
                    <div className="flex items-center gap-3 bg-rose-50 shadow-2xl border border-rose-200 px-7 py-5 rounded-3xl text-base font-black text-rose-600">
                      ⚠️ 이력 저장 실패
                    </div>
                  )}
                </div>
              )}
              {/* 플로팅 액션 레일 — 지문분석(pdf-editor)처럼 화면 우측 하단에 고정 */}
              <div className="no-print fixed bottom-8 right-8 flex flex-col items-end gap-2.5 z-50">
                {currentType && !NO_ANSWER_TYPES.has(currentType) && (
                  <button onClick={() => setShowAnswer(!showAnswer)}
                    className={`px-4 py-2 text-xs font-black rounded-xl shadow-lg transition-all ${showAnswer ? 'bg-yellow-500 text-white' : 'bg-white text-slate-600 hover:bg-slate-50 border border-slate-200'}`}>
                    {showAnswer ? '✅ 정답 표시 중' : '정답 보기'}
                  </button>
                )}
                <div className="flex gap-2">
                  <button onClick={() => setIsEditingResult(v => !v)}
                    className={`px-4 py-2.5 text-sm font-black rounded-xl shadow-lg transition-all ${isEditingResult ? 'bg-blue-600 text-white' : 'bg-white hover:bg-blue-50 text-blue-700 border border-blue-200'}`}>
                    {isEditingResult ? '✏️ 편집 종료' : '✏️ 편집'}
                  </button>
                  <button onClick={() => handleDownloadPdf(false)} disabled={downloadingPdf}
                    className="px-4 py-2.5 text-sm font-black bg-slate-700 hover:bg-slate-900 text-white rounded-xl shadow-lg transition-all disabled:opacity-50">
                    {downloadingPdf ? '생성 중...' : '⬇️ 문제 PDF'}
                  </button>
                  {currentType && !NO_ANSWER_TYPES.has(currentType) && (
                    <button onClick={() => handleDownloadPdf(true)} disabled={downloadingAnswerPdf}
                      className="px-4 py-2.5 text-sm font-black bg-slate-500 hover:bg-slate-700 text-white rounded-xl shadow-lg transition-all disabled:opacity-50">
                      {downloadingAnswerPdf ? '생성 중...' : '⬇️ 정답 PDF'}
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  {hasMultipleResults && (
                    <button onClick={() => handleDownloadAllPdf(false)} disabled={downloadingAllPdf}
                      className="px-4 py-2.5 text-sm font-black bg-slate-900 hover:bg-black text-white rounded-xl shadow-lg transition-all disabled:opacity-50">
                      {downloadingAllPdf ? '병합 중...' : '⬇️ 전체 문제 PDF'}
                    </button>
                  )}
                  {hasMultipleResults && currentType && !NO_ANSWER_TYPES.has(currentType) && (
                    <button onClick={() => handleDownloadAllPdf(true)} disabled={downloadingAllPdf}
                      className="px-4 py-2.5 text-sm font-black border-2 border-slate-900 bg-white text-slate-900 hover:bg-slate-900 hover:text-white rounded-xl shadow-lg transition-all disabled:opacity-50">
                      {downloadingAllPdf ? '병합 중...' : '⬇️ 전체 정답 PDF'}
                    </button>
                  )}
                  <button onClick={handleDownloadSimplePdf} disabled={downloadingSimplePdf || !allResults.length}
                    className="px-4 py-2.5 text-sm font-black bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-lg transition-all disabled:opacity-50">
                    {downloadingSimplePdf ? '생성 중...' : '⬇️ 심플 답지 PDF'}
                  </button>
                </div>
              </div>
              </>
            )}
          </div>
        )}

        {/* ── 생성 이력 탭 ── */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-bold text-amber-700">
              생성 이력은 생성일로부터 30일 후 자동 삭제됩니다.
            </div>

            {/* 복구 가능한 미저장 문제 */}
            {recoverableWorkbookDrafts.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-4 space-y-3">
                <p className="text-sm font-black text-red-700">
                  ⚠️ 생성은 됐지만 이력에 저장되지 못한 문제가 {recoverableWorkbookDrafts.length}건 있습니다
                </p>
                <p className="text-xs font-bold text-red-500">
                  생성 도중 저장이 실패했던 결과입니다. AI를 다시 호출하지 않으니 CON 재차감 없이 그대로 저장할 수 있습니다.
                </p>
                <div className="space-y-2">
                  {recoverableWorkbookDrafts.map(d => (
                    <div key={d.batch_id} className="flex items-center justify-between gap-3 bg-white border border-red-100 rounded-xl px-3 py-2">
                      <div className="text-xs font-bold text-slate-600">
                        <span className="font-black text-slate-800">{d.source === 'mock' ? '모의고사' : '직접입력'}</span>
                        {' · '}{d.passage_count}지문 · {d.question_types.map(t => TYPE_LABELS[t as WorkbookType] ?? t).join(', ')}
                        <span className="text-slate-400"> · {new Date(d.created_at).toLocaleString('ko-KR')}</span>
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button
                          onClick={() => recoverWorkbookDraft(d)}
                          disabled={recoveringBatchId === d.batch_id}
                          className="px-3 py-1.5 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all disabled:opacity-50"
                        >
                          {recoveringBatchId === d.batch_id ? '저장 중...' : '💾 지금 저장'}
                        </button>
                        <button
                          onClick={() => dismissRecoverableWorkbookDraft(d)}
                          disabled={recoveringBatchId === d.batch_id}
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

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-wrap gap-3 items-end">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-black text-slate-500">날짜</label>
                <input type="date" value={searchDate} onChange={e => setSearchDate(e.target.value)}
                  className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300" />
              </div>
              <div className="flex flex-col gap-1 flex-1 min-w-[180px]">
                <label className="text-xs font-black text-slate-500">키워드 검색</label>
                <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && fetchHistory()}
                  placeholder="지문 내 단어를 입력하세요..."
                  className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-300" />
              </div>
              <button onClick={() => fetchHistory()} disabled={historyLoading}
                className="px-4 py-2 bg-slate-900 text-white text-sm font-black rounded-xl hover:bg-black disabled:opacity-50">
                🔍 검색
              </button>
              {(searchDate || searchQuery) && (
                <button onClick={() => { setSearchDate(''); setSearchQuery(''); fetchHistory('', ''); }}
                  className="px-4 py-2 bg-gray-100 text-gray-600 text-sm font-black rounded-xl hover:bg-gray-200">
                  초기화
                </button>
              )}
            </div>
            {historyError && <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl"><p className="text-rose-600 font-black">⚠️ {historyError}</p></div>}
            {selectedIds.size > 0 && (
              <div className="flex items-center gap-3 px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl">
                <span className="font-black text-slate-800 text-sm">{selectedIds.size}개 선택됨</span>
                <div className="flex gap-2 ml-auto">
                  <button onClick={deleteSelected} disabled={bulkDeleting}
                    className="px-4 py-2 bg-rose-500 text-white rounded-xl font-black text-sm hover:bg-rose-600 disabled:opacity-50">
                    {bulkDeleting ? '삭제 중...' : '삭제'}
                  </button>
                  <button onClick={() => setSelectedIds(new Set())} className="px-4 py-2 bg-slate-100 text-slate-500 rounded-xl font-black text-sm">취소</button>
                </div>
              </div>
            )}
            {historyLoading ? (
              <div className="flex justify-center py-16"><div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" /></div>
            ) : historyList.length === 0 ? (
              <div className="bg-white rounded-[2rem] p-16 text-center shadow-lg border border-slate-100">
                <p className="text-5xl mb-4">📭</p>
                <p className="font-black text-slate-500 text-lg">생성된 이력이 없습니다</p>
              </div>
            ) : (
              <div className="bg-white rounded-[2rem] shadow-lg border border-slate-100 overflow-hidden">
                <div className="grid grid-cols-[32px_140px_160px_1fr_52px_64px_64px] gap-2 px-4 py-3 bg-slate-50 border-b border-slate-100 text-xs font-black text-slate-500">
                  <input type="checkbox" checked={selectedIds.size === historyList.length && historyList.length > 0} onChange={toggleSelectAll}
                    className="w-4 h-4 rounded accent-slate-900 cursor-pointer mt-0.5" />
                  {['날짜', '제목', '지문 요약', '난이도', '문제', '정답'].map((h, i) => <span key={i} className={i >= 4 ? 'text-center' : ''}>{h}</span>)}
                </div>
                {historyList.map((item, i) => (
                  <div key={item.id}
                    className={`grid grid-cols-[32px_140px_160px_1fr_52px_64px_64px] gap-2 px-4 py-3 items-center border-b border-slate-100 last:border-0 hover:bg-slate-50/40
                      ${selectedIds.has(item.id) ? 'bg-slate-50' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
                    <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelect(item.id)}
                      className="w-4 h-4 rounded accent-slate-900 cursor-pointer" />
                    <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                      {new Date(item.created_at).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className="text-sm font-bold text-slate-700 truncate">{item.title || <span className="text-slate-300">-</span>}</span>
                    <span className="text-xs text-slate-500 font-bold truncate">{item.passage_excerpt}</span>
                    <span className={`text-xs font-black px-2 py-1 rounded-full text-center ${DIFF_COLORS[item.difficulty] ?? 'bg-slate-100 text-slate-600'}`}>
                      {item.difficulty?.toUpperCase() || '-'}
                    </span>
                    <div className="flex justify-center">
                      {item.pdf_path
                        ? <button onClick={() => downloadFromHistory(item.pdf_path!, `워크북_${item.title || ''}_문제.pdf`)}
                            className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-slate-800 rounded-lg text-xs font-black w-full text-center">⬇️ 문제</button>
                        : <span className="text-xs text-slate-300 font-bold text-center w-full">저장중</span>}
                    </div>
                    <div className="flex justify-center">
                      {item.answer_pdf_path
                        ? <button onClick={() => downloadFromHistory(item.answer_pdf_path!, `워크북_${item.title || ''}_정답.pdf`)}
                            className="px-2 py-1 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-black w-full text-center">⬇️ 정답</button>
                        : <span className="text-xs text-slate-300 font-bold text-center w-full">-</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── PDF 렌더 영역 (hidden, html-to-image 캡처용) ── */}
        {(_pdfAcademy = academyName, null)}
        {allResults.map(({ type, results: typeResults }, ti) =>
          typeResults.map((result, pi) => {
            if (result.error) return null;
            const rawTitle = (activeTab === 'input' ? inputTitle : mockTitle) || '';
            const baseTitle = rawTitle || TYPE_LABELS[type];
            const passageLabel = typeResults.length > 1 ? ` (지문 ${pi + 1})` : '';
            const fullTitle = rawTitle
              ? `${rawTitle}_${TYPE_LABELS[type]}${passageLabel}`
              : `${TYPE_LABELS[type]}${passageLabel}`;
            const problemId = `wb-pdf-problem-${ti}-${pi}`;
            const answerId = `wb-pdf-answer-${ti}-${pi}`;
            const key = `${ti}-${pi}`;

            if (type === 'combo_vocab_grammar') {
              return (
                <React.Fragment key={key}>
                  <PdfComboVocabGrammar result={result} isAnswer={false} title={fullTitle} id={problemId} />
                  <PdfComboVocabGrammar result={result} isAnswer={true} title={fullTitle} id={answerId} />
                </React.Fragment>
              );
            }
            if (type === 'combo_vocab_fill') {
              return (
                <React.Fragment key={key}>
                  <PdfComboVocabFill result={result} isAnswer={false} title={fullTitle} id={problemId} />
                  <PdfComboVocabFill result={result} isAnswer={true} title={fullTitle} id={answerId} />
                </React.Fragment>
              );
            }
            if (type === 'combo_grammar_order') {
              return (
                <React.Fragment key={key}>
                  <PdfComboGrammarOrder result={result} isAnswer={false} title={fullTitle} id={problemId} />
                  <PdfComboGrammarOrder result={result} isAnswer={true} title={fullTitle} id={answerId} />
                </React.Fragment>
              );
            }
            if (type === 'combo_grammar_insert') {
              return (
                <React.Fragment key={key}>
                  <PdfComboGrammarInsert result={result} isAnswer={false} title={fullTitle} id={problemId} />
                  <PdfComboGrammarInsert result={result} isAnswer={true} title={fullTitle} id={answerId} />
                </React.Fragment>
              );
            }
            if (type.startsWith('combo_')) {
              return (
                <React.Fragment key={key}>
                  <PdfCombo result={result} type={type} isAnswer={false} title={fullTitle} id={problemId} />
                  <PdfCombo result={result} type={type} isAnswer={true} title={fullTitle} id={answerId} />
                </React.Fragment>
              );
            }
            switch (type) {
              case 'vocab_choice':
              case 'grammar_choice':
                return (
                  <React.Fragment key={key}>
                    <PdfVocabChoice result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfVocabChoice result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'vocab_fill':
                return (
                  <React.Fragment key={key}>
                    <PdfVocabFill result={result} isAnswer={false} title={fullTitle} id={problemId} showKorean={showKorean} />
                    <PdfVocabFill result={result} isAnswer={true} title={fullTitle} id={answerId} showKorean={showKorean} />
                  </React.Fragment>
                );
              case 'grammar_correct':
                return (
                  <React.Fragment key={key}>
                    <PdfGrammarCorrect result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfGrammarCorrect result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'grammar_correct_adv':
                return (
                  <React.Fragment key={key}>
                    <PdfGrammarCorrectAdv result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfGrammarCorrectAdv result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'translation':
                return (
                  <React.Fragment key={key}>
                    <PdfTranslation result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfTranslation result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'word_order':
                return (
                  <React.Fragment key={key}>
                    <PdfWordOrder result={result} isAnswer={false} title={fullTitle} id={problemId} showKorean={showKorean} />
                    <PdfWordOrder result={result} isAnswer={true} title={fullTitle} id={answerId} showKorean={showKorean} />
                  </React.Fragment>
                );
              case 'english_writing':
                return (
                  <React.Fragment key={key}>
                    <PdfEnglishWriting result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfEnglishWriting result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'suneung_vocab_wrong':
                return (
                  <React.Fragment key={key}>
                    <PdfSuneungVocabWrong result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSuneungVocabWrong result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'suneung_grammar_wrong':
                return (
                  <React.Fragment key={key}>
                    <PdfSuneungVocabWrong result={result} isAnswer={false} title={fullTitle} id={problemId} questionText="Q. 다음 글의 밑줄 친 부분 중, 어법상 틀린 것을 고르시오." />
                    <PdfSuneungVocabWrong result={result} isAnswer={true} title={fullTitle} id={answerId} questionText="Q. 다음 글의 밑줄 친 부분 중, 어법상 틀린 것을 고르시오." />
                  </React.Fragment>
                );
              case 'suneung_vocab_right':
                return (
                  <React.Fragment key={key}>
                    <PdfSuneungVocabABC result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSuneungVocabABC result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'suneung_grammar_right':
                return (
                  <React.Fragment key={key}>
                    <PdfSuneungVocabABC result={result} isAnswer={false} title={fullTitle} id={problemId} questionText="Q. (A), (B), (C)의 각 [ ] 안에서 어법에 맞는 표현으로 가장 적절한 것을 고르시오." />
                    <PdfSuneungVocabABC result={result} isAnswer={true} title={fullTitle} id={answerId} questionText="Q. (A), (B), (C)의 각 [ ] 안에서 어법에 맞는 표현으로 가장 적절한 것을 고르시오." />
                  </React.Fragment>
                );
              case 'passage_translation':
                return <PdfPassageTranslationP1 key={key} result={result} id={problemId} title={fullTitle} />;
              case 'vocab_syn_ant':
                return <PdfVocabSynAnt key={key} result={result} id={problemId} title={fullTitle} />;
              case 'paragraph_order':
                return (
                  <React.Fragment key={key}>
                    <PdfParagraphOrder result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfParagraphOrder result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'sentence_arrange':
                return (
                  <React.Fragment key={key}>
                    <PdfSentenceArrange result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSentenceArrange result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'sentence_insertion':
                return (
                  <React.Fragment key={key}>
                    <PdfSentenceInsertion result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSentenceInsertion result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'passage_analysis':
                return <PdfPassageAnalysis key={key} result={result} id={problemId} title={fullTitle} />;
              case 'summary_sentence':
                return (
                  <React.Fragment key={key}>
                    <PdfSummarySentence result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSummarySentence result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'tf_questions':
                return (
                  <React.Fragment key={key}>
                    <PdfTfQuestions result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfTfQuestions result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
              case 'title_summary':
                return <PdfTitleSummary key={key} result={result} isAnswer={false} title={fullTitle} id={problemId} />;
              default:
                return (
                  <React.Fragment key={key}>
                    <PdfSimple result={result} isAnswer={false} title={fullTitle} id={problemId} />
                    <PdfSimple result={result} isAnswer={true} title={fullTitle} id={answerId} />
                  </React.Fragment>
                );
            }
          })
        )}

        {allResults.length > 0 && (() => {
          const maxPassages = Math.max(...allResults.map(r => r.results.length));
          const baseTitle = (activeTab === 'input' ? inputTitle : mockTitle) || '워크북';
          return Array.from({ length: maxPassages }, (_, pi) => {
            const passageLabel = maxPassages > 1 ? ` (지문 ${pi + 1})` : '';
            return (
              <PdfSimpleAnswerAll
                key={`simple-${pi}`}
                allResults={allResults}
                passageIndex={pi}
                title={`${baseTitle}${passageLabel}`}
                id={`wb-pdf-simple-${pi}`}
              />
            );
          });
        })()}

      </div>
    </div>
  );
}

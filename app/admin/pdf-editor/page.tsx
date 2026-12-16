'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { flushSync } from 'react-dom';
import Image from 'next/image';
import { supabase } from '@/lib/supabase';
import { useProgressSimulator } from '@/lib/useProgressSimulator';
import GenerationProgressCard, { type ProgressCardItem } from '@/components/GenerationProgressCard';
import { trackEvent } from '@/lib/trackEvent';
import { notifyConBalanceChanged, CON_BALANCE_CHANGED_EVENT } from '@/lib/conBalance';
import ConInsufficientModal from '@/components/ConInsufficientModal';

function pdfErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : '';
  if (msg.includes('Invalid string length')) {
    return '생성된 내용이 많아 PDF 변환 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
  }
  return msg || '오류가 발생했습니다.';
}

interface TFQuestion {
  number: number;
  statement: string;
  answer: 'T' | 'F';
  explanation?: string;
}

interface VocabRow {
  word: string; meaning: string;
  syn1: string; syn1_m: string;
  syn2: string; syn2_m: string;
  syn3: string; syn3_m: string;
  antonym: string; antonym_m: string;
}

interface KoreanSummary {
  type: '일반' | '논쟁' | '문제';
  rows: { label: string; content: string }[];
}

interface GeneratedMaterials {
  paraphrased_passage?: string;
  tf_questions: TFQuestion[];
  answer_key: string;
  korean_summary: KoreanSummary;
  english_titles: string[];
  one_sentence_summaries: { english: string; korean: string }[];
  vocabulary_table: VocabRow[];
}

interface PdfHistoryItem {
  id: string;
  created_at: string;
  title?: string;
  passage_excerpt: string;
  // 이력 목록 조회 시에는 용량이 큰 원문 전체를 가져오지 않는다 (Fetch history speed 참고).
  // "[전체]" 클릭 시 해당 id만 별도로 lazy fetch 한다.
  passage_full?: string;
  passage_type: string;
  difficulty: string;
  pdf_path: string;
  answer_pdf_path?: string;
}

interface MockWorkbookHistoryItem {
  id: string; created_at: string;
  year: number; grade: string; institution: string; question_number: number;
  difficulty: string; pdf_path: string; answer_pdf_path?: string;
}

type UnifiedHistoryItem =
  | (PdfHistoryItem & { _source: 'input' })
  | (MockWorkbookHistoryItem & { _source: 'mock' });

interface PassageCard {
  id: string; text: string; mode: 'text' | 'image';
  imageFile: File | null; imagePreview: string | null;
  ocrText: string; ocrDone: boolean; ocrLoading: boolean; isDragging: boolean;
}
function newPassageCard(): PassageCard {
  return { id: Math.random().toString(36).slice(2), text: '', mode: 'text', imageFile: null, imagePreview: null, ocrText: '', ocrDone: false, ocrLoading: false, isDragging: false };
}
function effectiveText(card: PassageCard): string { return card.mode === 'text' ? card.text : card.ocrText; }

interface WorkbookResult {
  number: string; passageText: string; materials: GeneratedMaterials;
  // 모의고사 탭 결과에서만 사용 — 서로 다른 시험을 섞어 선택했을 때 결과마다 자신의
  // 시험 정보를 갖고 있어야 저장/표시 시 올바른 시험으로 기록된다.
  year?: string; grade?: string; institution?: string;
}


// ── 클라이언트 사이드 PDF 생성 (Puppeteer 불필요) ──
async function generatePdfBlob(hideAnswerArea = false): Promise<Blob | null> {
  const page1El = document.getElementById('pdf-page-1');
  const page2El = document.getElementById('pdf-page-2');
  if (!page1El || !page2El) return null;

  const noPrintEls = document.querySelectorAll('#print-area .no-print');
  noPrintEls.forEach(el => (el as HTMLElement).style.setProperty('display', 'none', 'important'));
  const answerAreaEls = hideAnswerArea ? document.querySelectorAll('.pdf-answer-area') : null;
  answerAreaEls?.forEach(el => (el as HTMLElement).style.setProperty('display', 'none', 'important'));

  try {
    const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
    const { jsPDF } = await import('jspdf');

    const W = 210, M = 5, cW = W - 2 * M;
    const maxRatio = (297 - 2 * M) / cW; // A4 콘텐츠 최대 비율 (287/200 = 1.435)

    // 어휘표·구문분석 항목이 많아 페이지가 매우 길어지면 pixelRatio 2 캡처 시
    // 캔버스/문자열 크기가 브라우저 한계(Invalid string length)를 넘을 수 있다.
    // 요소 높이에 비례해 해상도를 낮춰 안전한 범위로 유지한다.
    const SAFE_CAPTURE_HEIGHT_PX = 3500;
    const tallestPx = Math.max(page1El.offsetHeight, page2El.offsetHeight);
    const pixelRatio = tallestPx > 0 ? Math.min(2, SAFE_CAPTURE_HEIGHT_PX / tallestPx) : 2;
    // 두 페이지를 Promise.all로 동시에 캡처하면 원격 폰트(구글 폰트) CSS를 각자 따로
    // fetch하려다 경합해 "Error loading remote css: Failed to fetch"가 날 수 있다 —
    // 캡처 전에 한 번만 fetch해서 둘 다 재사용하게 한다.
    let fontEmbedCSS: string | undefined;
    try { fontEmbedCSS = await getFontEmbedCSS(page1El); } catch { /* 실패해도 캡처는 시스템 폰트로 계속 진행 */ }
    const opts = { pixelRatio, quality: 0.9, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) };
    const [url1, url2] = await Promise.all([
      toJpeg(page1El, opts),
      toJpeg(page2El, opts),
    ]);

    const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

    // 이미지가 A4를 초과하면 Canvas로 슬라이싱해 여러 페이지에 나눠 삽입
    const addPaged = async (url: string, newPage: boolean) => {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = document.createElement('img') as HTMLImageElement;
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('Image load failed in addPaged'));
        i.src = url;
      });
      const iW = img.naturalWidth, iH = img.naturalHeight;
      if (iH / iW <= maxRatio) {
        if (newPage) pdf.addPage();
        pdf.addImage(url, 'JPEG', M, M, cW, cW * (iH / iW));
        return;
      }
      const sliceHpx = Math.floor(iW * maxRatio);
      let y = 0, first = true;
      while (y < iH) {
        const h = Math.min(sliceHpx, iH - y);
        const cv = document.createElement('canvas');
        cv.width = iW; cv.height = h;
        const ctx = cv.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, iW, h);
        ctx.drawImage(img, 0, -y);
        const sliceUrl = cv.toDataURL('image/jpeg', 0.92);
        if (newPage || !first) pdf.addPage();
        first = false;
        pdf.addImage(sliceUrl, 'JPEG', M, M, cW, cW * (h / iW));
        y += sliceHpx;
      }
    };

    await addPaged(url1, false);
    await addPaged(url2, true);

    return pdf.output('blob');
  } finally {
    noPrintEls.forEach(el => (el as HTMLElement).style.removeProperty('display'));
    answerAreaEls?.forEach(el => (el as HTMLElement).style.removeProperty('display'));
  }
}

async function generateMockPdfBlob(hideAnswerArea = false, suffix = ''): Promise<Blob | null> {
  const page1El = document.getElementById(`mw-pdf-page-1${suffix}`);
  const page2El = document.getElementById(`mw-pdf-page-2${suffix}`);
  if (!page1El || !page2El) return null;
  const noPrintEls = document.querySelectorAll(`#mw-print-area${suffix} .no-print`);
  noPrintEls.forEach(el => (el as HTMLElement).style.setProperty('display', 'none', 'important'));
  const answerAreaEls = hideAnswerArea ? document.querySelectorAll('.mw-answer-area') : null;
  answerAreaEls?.forEach(el => (el as HTMLElement).style.setProperty('display', 'none', 'important'));
  // no-print/정답 영역을 막 숨긴 직후라 레이아웃이 아직 재계산/폰트 교체 중일 수 있다 —
  // 바로 offsetHeight를 재고 캡처하면 간헐적으로 실제 렌더링보다 더 큰 높이로 측정되어
  // 캡처된 이미지 하단에 빈 공간이 생기는 경우가 있었다. 두 프레임을 기다려 레이아웃이
  // 완전히 안정된 뒤에 측정·캡처한다.
  await new Promise(r => requestAnimationFrame(r));
  await new Promise(r => requestAnimationFrame(r));
  try {
    const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
    const { jsPDF } = await import('jspdf');
    const W = 210, M = 5, cW = W - 2 * M;
    const maxRatio = (297 - 2 * M) / cW;
    // 요소 높이에 비례해 해상도를 낮춰 캡처 결과 크기를 안전한 범위로 유지한다 (Invalid string length 방지)
    const SAFE_CAPTURE_HEIGHT_PX = 3500;
    const tallestPx = Math.max(page1El.offsetHeight, page2El.offsetHeight);
    const pixelRatio = tallestPx > 0 ? Math.min(2, SAFE_CAPTURE_HEIGHT_PX / tallestPx) : 2;
    // 두 페이지를 Promise.all로 동시에 캡처할 때 원격 폰트 fetch 경합을 막기 위해 미리 1회만 fetch
    let fontEmbedCSS: string | undefined;
    try { fontEmbedCSS = await getFontEmbedCSS(page1El); } catch { /* 실패해도 캡처는 시스템 폰트로 계속 진행 */ }
    const opts = { pixelRatio, quality: 0.9, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) };
    const [url1, url2] = await Promise.all([toJpeg(page1El, opts), toJpeg(page2El, opts)]);
    const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
    const addPaged = async (url: string, newPage: boolean) => {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = document.createElement('img') as HTMLImageElement;
        i.onload = () => resolve(i); i.onerror = () => reject(new Error('img load fail')); i.src = url;
      });
      const iW = img.naturalWidth, iH = img.naturalHeight;
      if (iH / iW <= maxRatio) {
        if (newPage) pdf.addPage();
        pdf.addImage(url, 'JPEG', M, M, cW, cW * (iH / iW)); return;
      }
      const sliceHpx = Math.floor(iW * maxRatio);
      let y = 0, first = true;
      while (y < iH) {
        const h = Math.min(sliceHpx, iH - y);
        const cv = document.createElement('canvas'); cv.width = iW; cv.height = h;
        const ctx = cv.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, iW, h); ctx.drawImage(img, 0, -y);
        if (newPage || !first) pdf.addPage(); first = false;
        pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', M, M, cW, cW * (h / iW));
        y += sliceHpx;
      }
    };
    await addPaged(url1, false); await addPaged(url2, true);
    return pdf.output('blob');
  } finally {
    noPrintEls.forEach(el => (el as HTMLElement).style.removeProperty('display'));
    answerAreaEls?.forEach(el => (el as HTMLElement).style.removeProperty('display'));
  }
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

async function buildAnswerPdfBlob(result: GeneratedMaterials, title: string): Promise<Blob> {
  const { toJpeg, getFontEmbedCSS } = await import('html-to-image');
  const { jsPDF } = await import('jspdf');

  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;top:0;left:0;z-index:-9999;width:800px;background:white;padding:40px;box-sizing:border-box;font-family:Arial,Helvetica,sans-serif;';

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let html = '';
  if (title) html += `<h1 style="font-size:22px;font-weight:900;color:#1e293b;margin:0 0 24px;">${esc(title)}</h1>`;
  html += `<div style="margin-bottom:24px;"><h2 style="font-size:16px;font-weight:900;color:#7c3aed;margin:0 0 8px;">T/F 정답</h2>`;
  html += `<p style="font-size:15px;font-weight:700;color:#334155;letter-spacing:0.05em;margin:0;">${esc(result.answer_key)}</p></div>`;
  if (result.tf_questions.some(q => q.explanation)) {
    html += `<div><h2 style="font-size:16px;font-weight:900;color:#7c3aed;margin:0 0 12px;">해설</h2><div style="display:flex;flex-direction:column;gap:10px;">`;
    for (const q of result.tf_questions) {
      if (!q.explanation) continue;
      html += `<div style="display:flex;gap:12px;"><span style="font-weight:900;color:#7c3aed;min-width:52px;flex-shrink:0;font-size:14px;">${q.number}. ${q.answer}</span><p style="font-weight:700;color:#475569;line-height:1.6;font-size:14px;flex:1;margin:0;">${esc(q.explanation)}</p></div>`;
    }
    html += `</div></div>`;
  }
  el.innerHTML = html;
  document.body.appendChild(el);

  await new Promise(r => requestAnimationFrame(r));
  await new Promise(r => requestAnimationFrame(r));

  try {
    const W = 210, M = 5, cW = W - 2 * M;
    const ratio = el.offsetHeight / el.offsetWidth;
    let fontEmbedCSS: string | undefined;
    try { fontEmbedCSS = await getFontEmbedCSS(el); } catch { /* 실패해도 캡처는 시스템 폰트로 계속 진행 */ }
    const url = await toJpeg(el, { pixelRatio: 2, quality: 0.9, backgroundColor: '#ffffff', cacheBust: true, ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}) });
    const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
    pdf.addImage(url, 'JPEG', M, M, cW, cW * ratio);
    return pdf.output('blob');
  } finally {
    if (document.body.contains(el)) document.body.removeChild(el);
  }
}

function renderBold(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**')
      ? <strong key={i} className="font-black text-indigo-700">{part.slice(2, -2)}</strong>
      : <span key={i}>{part}</span>
  );
}

function cleanKorean(s: string) {
  return s.replace(/^\(\(|\)\)$/g, '').replace(/\*\*/g, '*').trim();
}

function parseTitleKorean(title: string): { english: string; korean: string } {
  const match = title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (match) return { english: match[1].trim(), korean: match[2].trim() };
  return { english: title, korean: '' };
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

function renderSingleBold(text: string) {
  return text.split(/(\*[^*]+\*)/g).map((part, i) =>
    part.startsWith('*') && part.endsWith('*') && part.length > 2
      ? <em key={i} className="not-italic font-black text-rose-600">{part.slice(1, -1)}</em>
      : <span key={i}>{part}</span>
  );
}

const TYPE_COLORS: Record<string, string> = {
  '일반': 'bg-indigo-100 text-indigo-700',
  '논쟁': 'bg-amber-100 text-amber-700',
  '문제': 'bg-rose-100 text-rose-700',
};
const DIFF_COLORS: Record<string, string> = {
  'a2': 'bg-lime-100 text-lime-700',
  'b1': 'bg-sky-100 text-sky-700',
  'b2': 'bg-emerald-100 text-emerald-700',
  'c1': 'bg-orange-100 text-orange-700',
  'c2': 'bg-rose-100 text-rose-700',
  '하': 'bg-green-100 text-green-700',
  '중': 'bg-yellow-100 text-yellow-700',
  '상': 'bg-red-100 text-red-700',
};

export default function PdfEditorPage() {
  const [activeMainTab, setActiveMainTab] = useState<'input' | 'mock' | 'history'>('input');

  useEffect(() => { trackEvent('ai_page_viewed', { page: 'pdf-editor' }); }, []);
  const passageEnteredLoggedRef = useRef(false);
  const logPassageEnteredOnce = useCallback((source: 'manual' | 'exam_selection') => {
    if (passageEnteredLoggedRef.current) return;
    passageEnteredLoggedRef.current = true;
    trackEvent('passage_entered', { page: 'pdf-editor', source });
  }, []);

  // ── 직접 입력 탭 state ──
  const [passages, setPassages] = useState<PassageCard[]>([newPassageCard()]);
  const [difficulty, setDifficulty] = useState<'a2' | 'b1' | 'b2' | 'c1' | 'c2'>('b2');
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState('');
  const genProgress = useProgressSimulator(20);
  const [inputProgressItems, setInputProgressItems] = useState<ProgressCardItem[]>([]);
  const [inputResults, setInputResults] = useState<WorkbookResult[]>([]);
  const [activeInputResultTab, setActiveInputResultTab] = useState(0);
  const [inputSaveStatusMap, setInputSaveStatusMap] = useState<Record<number, 'idle' | 'saving' | 'done' | 'error'>>({});
  const [inputSaveErrorMsgMap, setInputSaveErrorMsgMap] = useState<Record<number, string>>({});
  const [inputSavedSet, setInputSavedSet] = useState<Set<number>>(new Set());
  const [inputEditModeIdx, setInputEditModeIdx] = useState<number | null>(null);
  const [inputEditedResults, setInputEditedResults] = useState<Record<number, GeneratedMaterials>>({});
  const [inputEditSaveStatusMap, setInputEditSaveStatusMap] = useState<Record<number, 'idle' | 'saving' | 'done' | 'error'>>({});
  const [inputShowAnswerKeyMap, setInputShowAnswerKeyMap] = useState<Record<number, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [copiedSection, setCopiedSection] = useState<string | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfLoading, setPdfLoading] = useState<false | '문제' | '답안'>(false);
  const msgIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [academyName, setAcademyName] = useState('');

  // ── Mock 탭 state ──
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
  const [mockDifficulty, setMockDifficulty] = useState<'a2' | 'b1' | 'b2' | 'c1' | 'c2'>('b2');
  const [mockLoading, setMockLoading] = useState(false);
  const [mockLoadingMsg, setMockLoadingMsg] = useState('');
  const mockGenProgress = useProgressSimulator(20);
  const [mockProgressItems, setMockProgressItems] = useState<ProgressCardItem[]>([]);
  const [mockError, setMockError] = useState<string | null>(null);
  const [mockResults, setMockResults] = useState<WorkbookResult[]>([]);
  const [activeMockResultTab, setActiveMockResultTab] = useState(0);
  const [mockShowAnswerKeyMap, setMockShowAnswerKeyMap] = useState<Record<number, boolean>>({});
  const [mockCopiedSection, setMockCopiedSection] = useState<string | null>(null);
  const [mockEditModeIdx, setMockEditModeIdx] = useState<number | null>(null);
  const [mockEditedResults, setMockEditedResults] = useState<Record<number, GeneratedMaterials>>({});
  const [mockEditSaveStatusMap, setMockEditSaveStatusMap] = useState<Record<number, 'idle' | 'saving' | 'done' | 'error'>>({});
  const [mockPdfTitle, setMockPdfTitle] = useState('');
  const [mockPdfLoading, setMockPdfLoading] = useState<false | '문제' | '답안'>(false);
  const [mockPrintTheme, setMockPrintTheme] = useState<'color' | 'mono'>('mono');
  const [mockSaveStatusMap, setMockSaveStatusMap] = useState<Record<number, 'idle' | 'saving' | 'done' | 'error'>>({});
  const [mockSavedSet, setMockSavedSet] = useState<Set<number>>(new Set());
  const [mockWorkbookPrice, setMockWorkbookPrice] = useState<number | null>(null);
  const [session, setSession] = useState<{ access_token: string; user: { id: string } } | null>(null);

  const [historyList, setHistoryList] = useState<UnifiedHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDate, setSearchDate] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [passageModal, setPassageModal] = useState<{ title: string; text: string; loading?: boolean } | null>(null);
  const [pdfAnalysisPrice, setPdfAnalysisPrice] = useState<number | null>(null);
  const [printTheme, setPrintTheme] = useState<'color' | 'mono'>('mono');

  // ── 세션 로드 ──
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      if (s) setSession(s as typeof session);
    });
  }, []);

  // ── CON 단가 로드 ──
  useEffect(() => {
    fetch('/api/credits/pricing')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const pricing = data?.pricing ?? [];
        const directItem = pricing.find((p: { feature_key: string; cost_per_use: number }) => p.feature_key === 'pdf_analysis_direct')
          ?? pricing.find((p: { feature_key: string; cost_per_use: number }) => p.feature_key === 'pdf_analysis');
        if (directItem) setPdfAnalysisPrice(directItem.cost_per_use);
        const mockItem = pricing.find((p: { feature_key: string; cost_per_use: number }) => p.feature_key === 'pdf_analysis_mock')
          ?? pricing.find((p: { feature_key: string; cost_per_use: number }) => p.feature_key === 'pdf_analysis');
        if (mockItem) setMockWorkbookPrice(mockItem.cost_per_use);
      })
      .catch(() => {});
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

  // ── Mock 캐스케이드 fetch (학년 → 년도 → 시험명) ──
  useEffect(() => {
    supabase.from('mock_exam_passages').select('grade').order('grade', { ascending: true })
      .then(({ data }) => setMockGrades([...new Set((data ?? []).map((r: { grade: string }) => r.grade))]));
  }, []);

  useEffect(() => {
    if (!mockSelectedGrade) return;
    // 학년/년도/시험명을 바꿔 다른 시험을 둘러보는 것뿐이므로, 이미 선택해둔 문항(다른
    // 시험 것 포함)은 그대로 유지한다 — 예전에는 여기서 선택이 초기화돼 "23년 9월 +
    // 24년 9월"처럼 서로 다른 시험을 섞어 선택하는 게 불가능했다.
    setMockSelectedYear(''); setMockSelectedInstitution('');
    supabase.from('mock_exam_passages').select('year').eq('grade', mockSelectedGrade).order('year', { ascending: false })
      .then(({ data }) => setMockYears([...new Set((data ?? []).map((r: { year: number }) => r.year))]));
  }, [mockSelectedGrade]);

  useEffect(() => {
    if (!mockSelectedGrade || !mockSelectedYear) return;
    setMockSelectedInstitution('');
    supabase.from('mock_exam_passages').select('institution').eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade)
      .then(({ data }) => {
        const unique = [...new Set((data ?? []).map((r: { institution: string }) => r.institution))];
        unique.sort((a, b) => (parseInt(a.match(/^(\d+)/)?.[1] ?? '99') - parseInt(b.match(/^(\d+)/)?.[1] ?? '99')));
        setMockInstitutions(unique);
      });
  }, [mockSelectedGrade, mockSelectedYear]);

  useEffect(() => {
    if (!mockSelectedYear || !mockSelectedGrade || !mockSelectedInstitution) return;
    supabase.from('mock_exam_passages').select('question_number, question_group')
      .eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade).eq('institution', mockSelectedInstitution)
      .order('question_number')
      .then(({ data }) => setMockQuestionEntries((data ?? []).map((r: { question_number: number; question_group: string | null }) => ({
        question_number: r.question_number,
        question_group: r.question_group ?? null,
      }))));
  }, [mockSelectedYear, mockSelectedGrade, mockSelectedInstitution]);

  // ── Mock 탭 자동저장 트리거 ──
  useEffect(() => {
    if (!mockResults[activeMockResultTab] || mockSavedSet.has(activeMockResultTab) || !session) return;
    const timer = setTimeout(() => autoSaveMock(activeMockResultTab), 800);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMockResultTab, mockResults]);

  // ── 직접 입력 탭 자동저장 트리거 ──
  useEffect(() => {
    const r = inputResults[activeInputResultTab];
    if (!r || inputSavedSet.has(activeInputResultTab)) return;
    const timer = setTimeout(() => autoSaveInputPdf(activeInputResultTab), 800);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeInputResultTab, inputResults]);

  // ── 로고 로드 ──
  useEffect(() => {
    const loadLogo = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data } = await supabase
          .from('academy_config')
          .select('logo_url, academy_name')
          .eq('user_id', user.id)
          .single();
        if (data?.academy_name) setAcademyName(data.academy_name);
        if (!data?.logo_url) return;
        const { data: signed } = await supabase.storage
          .from('academy-logos')
          .createSignedUrl(data.logo_url, 3600);
        if (!signed?.signedUrl) return;
        const res = await fetch(signed.signedUrl);
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onloadend = () => setLogoDataUrl(reader.result as string);
        reader.readAsDataURL(blob);
      } catch { /* non-critical */ }
    };
    loadLogo();
  }, []);

  // ── 이력 조회 (직접입력 + 모의고사 통합) ──
  const fetchHistory = useCallback(async (query = searchQuery, date = searchDate) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      await fetch('/api/cleanup-old-history', { method: 'POST' });
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setHistoryError('로그인 정보를 확인할 수 없습니다.'); return; }

      // 이력 목록에는 passage_full(원문 전체)처럼 용량이 큰 컬럼을 가져오지 않는다.
      // 이력이 많아질수록 select('*') 전체 다운로드가 느려지는 원인이었음 — 필요한 항목만 조회하고,
      // 원문 전체는 "[전체]" 클릭 시 해당 행만 lazy fetch 한다. 검색은 서버 필터(ilike)만으로 충분하다.
      const HISTORY_PAGE_SIZE = 100;
      let qInput = supabase.from('pdf_history')
        .select('id, created_at, title, passage_excerpt, passage_type, difficulty, pdf_path, answer_pdf_path')
        .eq('academy_id', user.id).order('created_at', { ascending: false }).limit(HISTORY_PAGE_SIZE);
      let qMock = supabase.from('mock_workbook_history')
        .select('id, created_at, year, grade, institution, question_number, difficulty, pdf_path, answer_pdf_path')
        .eq('academy_id', user.id).order('created_at', { ascending: false }).limit(HISTORY_PAGE_SIZE);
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
      const [{ data: inputData, error: e1 }, { data: mockData, error: e2 }] = await Promise.all([qInput, qMock]);
      if (e1) { setHistoryError(`조회 오류: ${e1.message}`); return; }
      if (e2) { setHistoryError(`조회 오류: ${e2.message}`); return; }
      const combined: UnifiedHistoryItem[] = [
        ...(inputData ?? []).map((r: PdfHistoryItem) => ({ ...r, _source: 'input' as const })),
        ...(mockData ?? []).map((r: MockWorkbookHistoryItem) => ({ ...r, _source: 'mock' as const })),
      ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setHistoryList(combined);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : '알 수 없는 오류');
    } finally {
      setHistoryLoading(false);
    }
  }, [searchQuery, searchDate]);

  const openFullPassageModal = useCallback(async (historyId: string) => {
    setPassageModal({ title: '원문 지문', text: '', loading: true });
    const { data, error } = await supabase.from('pdf_history').select('passage_full').eq('id', historyId).single();
    if (error || !data) {
      setPassageModal({ title: '원문 지문', text: '지문을 불러오지 못했습니다.', loading: false });
      return;
    }
    setPassageModal({ title: '원문 지문', text: data.passage_full ?? '', loading: false });
  }, []);

  useEffect(() => {
    if (activeMainTab === 'history') fetchHistory();
  }, [activeMainTab]);

  // ── 자동 저장 (클라이언트 PDF → 서버 저장) ──
  const autoSaveInputPdf = useCallback(async (idx: number) => {
    if (inputSavedSet.has(idx)) return;
    const r = inputResults[idx];
    if (!r) return;
    setInputSavedSet(prev => new Set([...prev, idx]));
    setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'saving' }));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); return; }
      const [pdfBlob, answerBlob] = await Promise.all([
        generatePdfBlob(true),
        buildAnswerPdfBlob(r.materials, pdfTitle.trim()),
      ]);
      if (!pdfBlob) { setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); setInputSaveErrorMsgMap(prev => ({ ...prev, [idx]: 'PDF 요소를 찾을 수 없음' })); return; }
      const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const [pdfBase64, answerPdfBase64] = await Promise.all([toBase64(pdfBlob), toBase64(answerBlob)]);
      const res = await fetch('/api/save-pdf-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({
          pdfBase64, answerPdfBase64,
          title: pdfTitle.trim() || null,
          passageExcerpt: r.passageText.slice(0, 150),
          passageFull: r.passageText,
          passageType: r.materials.korean_summary.type,
          difficulty,
        }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      if (res.ok && json.success) {
        setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'done' }));
      } else {
        setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'error' }));
        setInputSaveErrorMsgMap(prev => ({ ...prev, [idx]: json.error || '알 수 없는 오류' }));
      }
    } catch (e) {
      setInputSaveStatusMap(prev => ({ ...prev, [idx]: 'error' }));
      setInputSaveErrorMsgMap(prev => ({ ...prev, [idx]: e instanceof Error ? e.message : '네트워크 오류' }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputResults, inputSavedSet, pdfTitle, difficulty]);

  // ── 이력에서 단건 다운로드 ──
  const downloadFromHistory = async (pdfPath: string, filename: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { alert('로그인이 필요합니다.'); return; }
    const res = await fetch('/api/get-signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ path: pdfPath }),
    });
    const json = await res.json() as { signedUrl?: string; error?: string };
    if (!res.ok || !json.signedUrl) { alert('다운로드 링크 생성에 실패했습니다.'); return; }
    const blob = await fetch(json.signedUrl).then(r => r.blob());
    triggerDownload(blob, filename);
  };

  // ── 선택 항목 일괄 다운로드 ──
  const downloadSelected = async () => {
    setBulkDownloading(true);
    const items = historyList.filter(i => selectedIds.has(i.id));
    for (const item of items) {
      const base = item._source === 'input' ? `지문분석_${item.title || academyName || '학원'}` : `${item.year}_${item.institution}_${item.question_number}번`;
      if (item.pdf_path) {
        await downloadFromHistory(item.pdf_path, `${base}_문제.pdf`);
        await new Promise(r => setTimeout(r, 600));
      }
      if (item.answer_pdf_path) {
        await downloadFromHistory(item.answer_pdf_path, `${base}_답안해설.pdf`);
        await new Promise(r => setTimeout(r, 600));
      }
    }
    setBulkDownloading(false);
  };

  // ── 선택 항목 삭제 (소스별 분기) ──
  const deleteSelected = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      const { data: { session: sess } } = await supabase.auth.getSession();
      if (!sess) { setBulkDeleting(false); alert('로그인이 필요합니다.'); return; }
      const inputIds = historyList.filter(i => selectedIds.has(i.id) && i._source === 'input').map(i => i.id);
      const mockIds = historyList.filter(i => selectedIds.has(i.id) && i._source === 'mock').map(i => i.id);
      const calls: Promise<Response>[] = [];
      if (inputIds.length) calls.push(fetch('/api/delete-pdf-history', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess.access_token}` },
        body: JSON.stringify({ ids: inputIds }),
      }));
      if (mockIds.length) calls.push(fetch('/api/delete-mock-workbook-history', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess.access_token}` },
        body: JSON.stringify({ ids: mockIds }),
      }));
      await Promise.all(calls);
      const deleted = new Set(selectedIds);
      setHistoryList(prev => prev.filter(i => !deleted.has(i.id)));
      setSelectedIds(new Set());
    } catch (e) {
      alert(`삭제 중 오류: ${e instanceof Error ? e.message : '알 수 없는 오류'}`);
    } finally {
      setBulkDeleting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === historyList.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(historyList.map(i => i.id)));
  };

  // ── Mock 탭 함수 ──
  const toggleMockNumber = async (num: string) => {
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
        .eq('year', parseInt(mockSelectedYear)).eq('grade', mockSelectedGrade)
        .eq('institution', mockSelectedInstitution).eq('question_number', parseInt(num))
        .order('created_at', { ascending: false }).limit(1);
      const text = (data?.[0]?.passage_text ?? '').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
      setMockPassageMap(prev => ({ ...prev, [key]: text }));
      setMockLoadingNumbers(prev => { const next = new Set(prev); next.delete(key); return next; });
      if (text) logPassageEnteredOnce('exam_selection');
    }
  };

  const autoSaveMock = useCallback(async (idx: number) => {
    if (!session || mockSavedSet.has(idx)) return;
    const r = mockResults[idx];
    if (!r) return;
    setMockSaveStatusMap(prev => ({ ...prev, [idx]: 'saving' }));
    setMockSavedSet(prev => new Set([...prev, idx]));
    try {
      const suffix = `-${idx}`;
      const [pdfBlob, answerBlob] = await Promise.all([
        generateMockPdfBlob(true, suffix),
        buildAnswerPdfBlob(mockEditedResults[idx] ?? r.materials, mockPdfTitle.trim()),
      ]);
      if (!pdfBlob) { setMockSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); return; }
      const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const [pdfBase64, answerPdfBase64] = await Promise.all([toBase64(pdfBlob), toBase64(answerBlob)]);
      // 결과 자신이 어느 시험(연도/학년/시험명) 소속인지 저장해둔 값을 사용한다 — 여러
      // 시험을 섞어 선택한 경우 현재 화면에 보이는 드롭다운 값과 다를 수 있기 때문이다.
      const res = await fetch('/api/save-mock-workbook-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          pdfBase64, answerPdfBase64,
          year: parseInt(r.year ?? mockSelectedYear), grade: r.grade ?? mockSelectedGrade, institution: r.institution ?? mockSelectedInstitution,
          questionNumber: parseInt(r.number), difficulty: mockDifficulty,
        }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      setMockSaveStatusMap(prev => ({ ...prev, [idx]: res.ok && json.success ? 'done' : 'error' }));
    } catch { setMockSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); }
  }, [session, mockResults, mockSavedSet, mockPdfTitle, mockSelectedYear, mockSelectedGrade, mockSelectedInstitution, mockDifficulty, mockEditedResults]);

  const handleMockGenerate = async () => {
    const sortedKeys = [...mockSelectedNumbers].sort(compareMockKeys);
    if (sortedKeys.length === 0 || mockLoading || !session) return;
    const validKeys = sortedKeys.filter(k => mockPassageMap[k]);
    const estimatedTotalCost = (mockWorkbookPrice ?? 0) * validKeys.length;
    if (conBalance !== null && estimatedTotalCost > conBalance) {
      setConModal({ required: estimatedTotalCost, balance: conBalance });
      return;
    }
    setMockLoading(true); setMockError(null); setMockResults([]); setActiveMockResultTab(0);
    setMockSaveStatusMap({}); setMockSavedSet(new Set()); setMockEditModeIdx(null); setMockEditedResults({});
    const resultSlots = new Array<WorkbookResult | null>(validKeys.length).fill(null);
    let completedCount = 0;
    setMockLoadingMsg(`0/${validKeys.length}개 지문 생성 중...`);
    mockGenProgress.start(validKeys.length);
    setMockProgressItems(validKeys.map(key => ({ label: `${parseMockKey(key).num}번 지문`, status: 'active' as const })));
    try {
      const settled = await Promise.allSettled(
        validKeys.map(async (key, i) => {
          const { year, grade, institution, num } = parseMockKey(key);
          const text = mockPassageMap[key];
          try {
            // mockMeta는 CON 차감 내역에 표시되는 안내문 용도이므로, 여러 시험을 섞어
            // 선택했더라도 각 문항 자신의 시험 정보(연도/학년/시험명)를 그대로 전달한다.
            const res = await fetch('/api/process-pdf', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text, difficulty: mockDifficulty, academy_id: session.user.id, feature_key: 'mock_workbook', mockMeta: { year, grade, institution, numbers: [num] } }),
            });
            const json = JSON.parse(await res.text()) as { data?: GeneratedMaterials; error?: string };
            if (!res.ok) throw new Error(json.error || `${num}번 생성 오류`);
            resultSlots[i] = { number: num, year, grade, institution, passageText: text, materials: json.data as GeneratedMaterials };
            completedCount++;
            setMockLoadingMsg(`${completedCount}/${validKeys.length}개 지문 생성 완료...`);
            mockGenProgress.complete();
            setMockProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'done' } : it));
            setMockResults(resultSlots.filter((r): r is WorkbookResult => r !== null));
          } catch (e) {
            setMockProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'error' } : it));
            throw e;
          }
        })
      );
      const firstFailed = settled.find(r => r.status === 'rejected');
      if (firstFailed) {
        setMockError((firstFailed as PromiseRejectedResult).reason?.message || '일부 지문 생성에 실패했습니다.');
      }
      mockGenProgress.finish();
    } catch (e) { setMockError(e instanceof Error ? e.message : '오류가 발생했습니다.'); mockGenProgress.stop(); }
    finally { setMockLoading(false); }
  };

  const handleMockDownloadProblem = async () => {
    setMockPdfLoading('문제');
    const isEditing = mockEditModeIdx === activeMockResultTab;
    try {
      if (isEditing) { setMockEditModeIdx(null); await new Promise(r => requestAnimationFrame(r)); await new Promise(r => requestAnimationFrame(r)); }
      const blob = await generateMockPdfBlob(true, `-${activeMockResultTab}`);
      if (isEditing) setMockEditModeIdx(activeMockResultTab);
      if (!blob) throw new Error('PDF 요소를 찾을 수 없습니다.');
      triggerDownload(blob, `지문분석_${mockPdfTitle.trim() || academyName || '학원'}_문제.pdf`);
    } catch (e) {
      if (isEditing) setMockEditModeIdx(activeMockResultTab);
      alert(`PDF 저장 실패: ${pdfErrorMessage(e)}`);
    } finally { setMockPdfLoading(false); }
  };

  const handleMockDownloadAnswer = async () => {
    const r = mockResults[activeMockResultTab];
    if (!r) return;
    const d = mockEditedResults[activeMockResultTab] ?? r.materials;
    setMockPdfLoading('답안');
    try {
      const blob = await buildAnswerPdfBlob(d, mockPdfTitle.trim() || academyName || '학원');
      triggerDownload(blob, `지문분석_${mockPdfTitle.trim() || academyName || '학원'}_답안해설.pdf`);
    } catch (e) { alert(`PDF 저장 실패: ${pdfErrorMessage(e)}`); }
    finally { setMockPdfLoading(false); }
  };

  const handleMockEditSave = async (idx: number) => {
    const edited = mockEditedResults[idx];
    const r = mockResults[idx];
    if (!edited || !r || !session) return;
    setMockEditSaveStatusMap(prev => ({ ...prev, [idx]: 'saving' }));
    const isEditing = mockEditModeIdx === idx;
    try {
      if (isEditing) { setMockEditModeIdx(null); await new Promise(r => requestAnimationFrame(r)); await new Promise(r => requestAnimationFrame(r)); }
      const [pdfBlob, answerBlob] = await Promise.all([generateMockPdfBlob(true, `-${idx}`), buildAnswerPdfBlob(edited, mockPdfTitle.trim())]);
      if (isEditing) setMockEditModeIdx(idx);
      if (!pdfBlob) { setMockEditSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); return; }
      const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onloadend = () => resolve((reader.result as string).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(blob);
      });
      const [pdfBase64, answerPdfBase64] = await Promise.all([toBase64(pdfBlob), toBase64(answerBlob)]);
      const res = await fetch('/api/save-mock-workbook-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ pdfBase64, answerPdfBase64, year: parseInt(mockSelectedYear), grade: mockSelectedGrade, institution: mockSelectedInstitution, questionNumber: parseInt(r.number), difficulty: mockDifficulty }),
      });
      const json = await res.json() as { success?: boolean };
      setMockEditSaveStatusMap(prev => ({ ...prev, [idx]: res.ok && json.success ? 'done' : 'error' }));
    } catch { if (isEditing) setMockEditModeIdx(idx); setMockEditSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); }
  };

  const mockCopy = async (text: string, id: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    setMockCopiedSection(id); setTimeout(() => setMockCopiedSection(null), 2000);
  };

  const mockSortedSelectedNumbers = [...mockSelectedNumbers].sort(compareMockKeys);
  const mockAllPassagesReady = mockSelectedNumbers.length > 0 && mockSelectedNumbers.every(n => mockPassageMap[n]) && mockLoadingNumbers.size === 0;
  const canMockGenerate = mockAllPassagesReady && !mockLoading && !!session;

  // ── 패시지 카드 helpers ──
  const updatePassage = (id: string, updates: Partial<PassageCard>) => {
    if (typeof updates.text === 'string' && updates.text.trim()) logPassageEnteredOnce('manual');
    setPassages(prev => prev.map(p => p.id === id ? { ...p, ...updates } : p));
  };
  const addPassage = () => { if (passages.length >= 10) return; setPassages(prev => [...prev, newPassageCard()]); };
  const removePassage = (id: string) => { if (passages.length <= 1) return; setPassages(prev => prev.filter(p => p.id !== id)); };

  const handlePassageImageSelect = (id: string, file: File) => {
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
      setError('JPG, PNG, GIF, WebP 형식만 지원합니다.'); return;
    }
    if (file.size > 10 * 1024 * 1024) { setError('이미지 파일이 너무 큽니다. (최대 10MB)'); return; }
    const card = passages.find(p => p.id === id);
    if (card?.imagePreview) URL.revokeObjectURL(card.imagePreview);
    updatePassage(id, { imageFile: file, imagePreview: URL.createObjectURL(file), ocrText: '', ocrDone: false });
    setError(null);
  };

  const handlePassageOCR = async (id: string) => {
    const card = passages.find(p => p.id === id);
    if (!card?.imageFile) return;
    updatePassage(id, { ocrLoading: true });
    setError(null);
    try {
      const fd = new FormData();
      fd.append('image', card.imageFile);
      const res = await fetch('/api/ocr', { method: 'POST', body: fd });
      const json = await res.json() as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'OCR 오류');
      updatePassage(id, { ocrText: json.text ?? '', ocrDone: true, ocrLoading: false });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'OCR 오류가 발생했습니다.');
      updatePassage(id, { ocrLoading: false });
    }
  };

  // ── 문제 생성 ──
  const canGenerate = passages.some(p => effectiveText(p).trim().length >= 50) && !loading;

  const handleGenerate = async () => {
    const validPassages = passages.filter(p => effectiveText(p).trim().length >= 50);
    if (validPassages.length === 0 || loading) return;

    const estimatedTotalCost = (pdfAnalysisPrice ?? 0) * validPassages.length;
    if (conBalance !== null && estimatedTotalCost > conBalance) {
      setConModal({ required: estimatedTotalCost, balance: conBalance });
      return;
    }

    const genStartedAt = Date.now();
    trackEvent('generation_clicked', { page: 'pdf-editor', passages: validPassages.length });

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true); setError(null); setInputResults([]); setActiveInputResultTab(0);
    setInputSaveStatusMap({}); setInputSavedSet(new Set()); setInputEditModeIdx(null);
    setInputEditedResults({}); setInputEditSaveStatusMap({}); setInputShowAnswerKeyMap({});

    const msgs = ['AI가 지문을 읽고 있어요... 🤖', '문제를 생성하고 있어요... ✍️', '어휘 표를 만들고 있어요... 📚', '거의 완성됐어요! 잠시만요... ✨'];
    let msgIdx = 0;
    if (validPassages.length === 1) {
      setLoadingMsg(msgs[0]);
      msgIntervalRef.current = setInterval(() => { msgIdx = (msgIdx + 1) % msgs.length; setLoadingMsg(msgs[msgIdx]); }, 8000);
    } else {
      setLoadingMsg(`0/${validPassages.length}개 지문 생성 중...`);
    }

    genProgress.start(validPassages.length);
    setInputProgressItems(validPassages.map((_, i) => ({ label: `지문 ${i + 1}`, status: 'active' as const })));
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const resultSlots = new Array<WorkbookResult | null>(validPassages.length).fill(null);
      let completedCount = 0;
      const settled = await Promise.allSettled(
        validPassages.map(async (card, i) => {
          const text = effectiveText(card).trim();
          try {
            const res = await fetch('/api/process-pdf', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text, difficulty, academy_id: user?.id }),
              signal: controller.signal,
            });
            const rawText = await res.text();
            let json: { data?: GeneratedMaterials; error?: string };
            try { json = JSON.parse(rawText); } catch { throw new Error('AI 응답을 처리할 수 없습니다. 다시 시도해주세요.'); }
            if (!res.ok) throw new Error(json.error || '오류가 발생했습니다.');
            resultSlots[i] = { number: String(i + 1), passageText: text, materials: json.data as GeneratedMaterials };
            completedCount++;
            genProgress.complete();
            setInputProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'done' } : it));
            if (validPassages.length > 1) setLoadingMsg(`${completedCount}/${validPassages.length}개 지문 생성 완료...`);
            setInputResults(resultSlots.filter((r): r is WorkbookResult => r !== null));
          } catch (e) {
            setInputProgressItems(prev => prev.map((it, j) => j === i ? { ...it, status: 'error' } : it));
            throw e;
          }
        })
      );
      const firstFailed = settled.find(r => r.status === 'rejected');
      if (firstFailed) {
        const msg = (firstFailed as PromiseRejectedResult).reason?.message;
        setError(msg || '일부 지문 생성에 실패했습니다.');
        trackEvent('generation_failed', { page: 'pdf-editor', reason: msg ?? 'unknown' });
      } else {
        trackEvent('generation_completed', { page: 'pdf-editor', passages: validPassages.length, durationMs: Date.now() - genStartedAt });
        notifyConBalanceChanged();
      }
      genProgress.finish();
    } catch (e: unknown) {
      if (e instanceof Error && e.name === 'AbortError') return;
      const msg = e instanceof Error ? e.message : '오류가 발생했습니다.';
      setError(msg);
      trackEvent('generation_failed', { page: 'pdf-editor', reason: msg });
      genProgress.stop();
    } finally {
      if (msgIntervalRef.current) clearInterval(msgIntervalRef.current);
      setLoading(false);
    }
  };

  // ── 클립보드 ──
  const copy = async (text: string, id: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    setCopiedSection(id);
    setTimeout(() => setCopiedSection(null), 2000);
  };

  const activeInputResult = inputResults[activeInputResultTab] ?? null;
  const activeInputD = (inputEditedResults[activeInputResultTab] ?? activeInputResult?.materials) ?? null;
  const isInputEditMode = inputEditModeIdx === activeInputResultTab;

  const buildTFText = () => activeInputD?.tf_questions.map(q => `${q.number}. ${q.statement}`).join('\n') ?? '';
  const buildOneSentenceText = () =>
    activeInputD?.one_sentence_summaries.map((s, i) => `${i + 1}. ${s.english.replace(/\*\*/g, '')}\n   (${s.korean})`).join('\n\n') ?? '';
  const buildVocabText = () =>
    activeInputD?.vocabulary_table.map(r => `${r.word} (${r.meaning}) | ${r.syn1} (${r.syn1_m}) | ${r.syn2} (${r.syn2_m}) | ${r.syn3} (${r.syn3_m}) | ${r.antonym} (${r.antonym_m})`).join('\n') ?? '';

  const baseName = `지문분석_${pdfTitle.trim() || academyName || '학원'}`;

  // ── 문제 PDF 다운로드 ──
  const handleDownloadProblemPDF = async () => {
    if (!activeInputResult) return;
    setPdfLoading('문제');
    const wasEditing = isInputEditMode;
    try {
      if (wasEditing) {
        setInputEditModeIdx(null);
        await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(r));
      }
      const blob = await generatePdfBlob(true);
      if (!blob) throw new Error('PDF 요소를 찾을 수 없습니다.');
      triggerDownload(blob, `${baseName}_문제.pdf`);
    } catch (e) {
      alert(`PDF 저장 실패: ${pdfErrorMessage(e)}`);
    } finally {
      if (wasEditing) setInputEditModeIdx(activeInputResultTab);
      setPdfLoading(false);
    }
  };

  // ── 답안·해설 PDF 다운로드 ──
  const handleDownloadAnswerPDF = async () => {
    if (!activeInputResult || !activeInputD) return;
    setPdfLoading('답안');
    try {
      const blob = await buildAnswerPdfBlob(activeInputD, pdfTitle.trim());
      triggerDownload(blob, `${baseName}_답안해설.pdf`);
    } catch (e) {
      alert(`PDF 저장 실패: ${pdfErrorMessage(e)}`);
    } finally {
      setPdfLoading(false);
    }
  };

  // ── 편집본 PDF 저장 ──
  const handleEditSave = async () => {
    const idx = activeInputResultTab;
    const edited = inputEditedResults[idx];
    const r = inputResults[idx];
    if (!edited || !r) return;
    setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: 'saving' }));
    const wasEditing = inputEditModeIdx === idx;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); return; }
      if (wasEditing) {
        flushSync(() => setInputEditModeIdx(null));
        await new Promise(r => requestAnimationFrame(r));
      }
      const [pdfBlob, answerBlob] = await Promise.all([
        generatePdfBlob(true),
        buildAnswerPdfBlob(edited, pdfTitle.trim()),
      ]);
      if (wasEditing) setInputEditModeIdx(idx);
      if (!pdfBlob) { setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: 'error' })); return; }
      const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const [pdfBase64, answerPdfBase64] = await Promise.all([toBase64(pdfBlob), toBase64(answerBlob)]);
      const res = await fetch('/api/save-pdf-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({
          pdfBase64, answerPdfBase64,
          title: (pdfTitle.trim() ? '[편집본] ' + pdfTitle.trim() : '[편집본]'),
          passageExcerpt: r.passageText.slice(0, 150),
          passageFull: r.passageText,
          passageType: edited.korean_summary.type,
          difficulty,
        }),
      });
      const json = await res.json() as { success?: boolean };
      setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: res.ok && json.success ? 'done' : 'error' }));
    } catch {
      if (wasEditing) setInputEditModeIdx(idx);
      setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: 'error' }));
    }
  };

  return (
    <div className="pb-32">
      <ConInsufficientModal isOpen={!!conModal} onClose={() => setConModal(null)} required={conModal?.required ?? 0} balance={conModal?.balance ?? 0} />

      {(loading || passages.some(p => p.ocrLoading)) && (
        <div className="no-print fixed inset-0 bg-indigo-900/60 backdrop-blur-md z-[200] flex items-center justify-center">
          <div className="bg-white rounded-[2.5rem] p-12 text-center shadow-2xl max-w-sm mx-4 w-full">
            <div className="w-16 h-16 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto mb-6" />
            <p className="font-black text-indigo-600 text-xl animate-pulse">
              {passages.some(p => p.ocrLoading) ? '이미지에서 텍스트를 추출하고 있어요... 🔍' : loadingMsg}
            </p>
            {loading && (
              <>
                <div className="mt-5">
                  <GenerationProgressCard icon="📝" title="지문을 분석하고 있습니다." percent={genProgress.percent} items={inputProgressItems} />
                </div>
                <p className="text-slate-400 font-bold text-sm mt-3">30~60초 정도 소요될 수 있어요</p>
              </>
            )}
          </div>
        </div>
      )}

      <div className="no-print mb-6">
        <h1 className="text-4xl font-black text-slate-900 tracking-tighter">📝 지문분석</h1>
        <p className="text-slate-500 font-bold mt-2">지문을 입력하거나 사진을 등록하면 AI가 변형 지문, T/F문제 10개, 한글 요약, 영어 제목 3가지, 1문장 영어 요약 3가지, 핵심 어휘 동반의어표(10개) 총 6가지 교육 자료를 만들어드려요</p>
      </div>

      <div className="no-print flex gap-2 mb-6 border-b-2 border-slate-100">
        {([['input', '✏️ 직접 입력'], ['mock', '📖 모의고사 지문'], ['history', '📋 생성 이력']] as const).map(([tab, label]) => (
          <button key={tab} onClick={() => setActiveMainTab(tab)}
            className={`px-6 py-3 font-black text-base rounded-t-xl transition-all
              ${activeMainTab === tab ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-600'}`}>
            {label}
          </button>
        ))}
      </div>

      {/* ══ 직접 입력 탭 ══ */}
      {activeMainTab === 'input' && (
        <>
          <div className="no-print bg-white p-8 rounded-[2.5rem] shadow-xl border border-slate-100 mb-8">
            <div className="mb-6">
              <label className="text-sm font-black text-slate-600 mb-2 block">제목 (PDF 파일명)</label>
              <input
                type="text"
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                placeholder="예: 수능 2025 6월 모의고사"
                className="w-full px-5 py-3 border-2 border-slate-200 rounded-2xl font-bold text-slate-700 focus:outline-none focus:border-indigo-400 transition-colors placeholder:text-slate-300"
              />
            </div>
            <p className="text-sm font-bold text-slate-500 mb-4">영어 지문을 붙여넣거나 사진을 등록하세요. 지문 추가 버튼으로 최대 10개까지 한 번에 생성할 수 있어요.</p>

            <div className="space-y-4">
              {passages.map((card, cardIdx) => (
                <div key={card.id} className="border-2 border-slate-100 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-600">지문 {cardIdx + 1}</span>
                    {passages.length > 1 && (
                      <button onClick={() => removePassage(card.id)}
                        className="text-xs font-black text-slate-400 hover:text-rose-500 transition-colors px-2 py-1 hover:bg-rose-50 rounded-lg">
                        × 삭제
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2 bg-slate-100 p-1 rounded-xl w-fit">
                    {([['text', '✏️ 텍스트'], ['image', '📷 사진']] as const).map(([mode, label]) => (
                      <button key={mode} onClick={() => updatePassage(card.id, { mode })}
                        className={`px-4 py-2 rounded-lg font-black text-xs transition-all ${card.mode === mode ? 'bg-white text-indigo-600 shadow-md' : 'text-slate-500 hover:text-slate-700'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {card.mode === 'text' ? (
                    <div>
                      <textarea rows={7} placeholder="여기에 영어 지문을 붙여넣어 주세요..."
                        value={card.text}
                        onChange={e => updatePassage(card.id, { text: e.target.value })}
                        className="w-full p-4 border-2 border-slate-200 rounded-2xl font-mono text-sm text-slate-700 resize-y focus:outline-none focus:border-indigo-400 transition-colors placeholder:text-slate-300" />
                      <p className="text-xs text-slate-400 font-bold mt-1 text-right">
                        {card.text.trim().length}자{card.text.trim().length > 0 && card.text.trim().length < 50 && ' (최소 50자 이상)'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <label
                        onDragOver={e => { e.preventDefault(); updatePassage(card.id, { isDragging: true }); }}
                        onDragLeave={() => updatePassage(card.id, { isDragging: false })}
                        onDrop={e => { e.preventDefault(); updatePassage(card.id, { isDragging: false }); const f = e.dataTransfer.files[0]; if (f) handlePassageImageSelect(card.id, f); }}
                        className={`block w-full border-4 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all
                          ${card.isDragging ? 'border-indigo-500 bg-indigo-50' : card.imageFile ? 'border-emerald-300 bg-emerald-50/50' : 'border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/50'}`}>
                        <div className="text-4xl mb-2">{card.imageFile ? '🖼️' : '📷'}</div>
                        {card.imageFile ? (
                          <><p className="font-black text-emerald-700">{card.imageFile.name}</p><p className="text-xs text-slate-400 mt-1">다른 사진으로 변경하려면 클릭하세요</p></>
                        ) : (
                          <><p className="font-black text-slate-600">사진을 클릭하거나 드래그하여 등록</p><p className="text-sm text-slate-400 font-bold mt-1">JPG · PNG · WebP · GIF · 최대 10MB</p></>
                        )}
                        <input type="file" accept="image/*" className="hidden"
                          onChange={e => { const f = e.target.files?.[0]; if (f) handlePassageImageSelect(card.id, f); }} />
                      </label>
                      {card.imageFile && card.imagePreview && (
                        <div className="flex flex-col md:flex-row gap-4">
                          <div className="md:w-1/2 rounded-2xl overflow-hidden border-2 border-slate-100 bg-slate-50 flex items-center justify-center min-h-[160px]">
                            <Image src={card.imagePreview} alt="업로드된 이미지" width={600} height={400} className="max-h-72 object-contain w-full" unoptimized />
                          </div>
                          <div className="md:w-1/2 flex flex-col gap-3">
                            {!card.ocrDone ? (
                              <div className="flex-1 flex flex-col items-center justify-center p-6 bg-indigo-50 rounded-2xl border-2 border-dashed border-indigo-200">
                                <p className="font-black text-indigo-500 text-center mb-4 text-sm">사진에서 영어 텍스트를<br />AI가 자동으로 추출해드려요</p>
                                <button onClick={() => handlePassageOCR(card.id)} disabled={card.ocrLoading}
                                  className="bg-indigo-600 text-white px-6 py-2.5 rounded-2xl font-black text-sm hover:bg-indigo-700 active:scale-95 transition-all shadow-lg disabled:opacity-50">
                                  {card.ocrLoading ? '⏳ 추출 중...' : '🔍 텍스트 추출하기'}
                                </button>
                              </div>
                            ) : (
                              <div className="flex-1 flex flex-col gap-2">
                                <div className="flex items-center justify-between">
                                  <p className="font-black text-emerald-600 text-xs">✅ 추출 완료 — 수정 후 생성하세요</p>
                                  <button onClick={() => updatePassage(card.id, { ocrDone: false, ocrText: '' })}
                                    className="no-print text-xs font-black text-slate-400 hover:text-rose-500 transition-colors">다시 추출</button>
                                </div>
                                <textarea value={card.ocrText} onChange={e => updatePassage(card.id, { ocrText: e.target.value })} rows={8}
                                  className="flex-1 w-full p-3 border-2 border-emerald-200 rounded-2xl font-mono text-sm text-slate-700 resize-y focus:outline-none focus:border-indigo-400 transition-colors bg-emerald-50/30" />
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
                  className="w-full py-3 border-2 border-dashed border-slate-200 rounded-2xl text-sm font-black text-slate-600 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-600 transition-all">
                  + 지문 추가 ({passages.length}/10)
                </button>
              )}
            </div>

            {error && (
              <div className="mt-4 p-4 bg-rose-50 border border-rose-200 rounded-2xl">
                <p className="text-rose-600 font-black whitespace-pre-line">⚠️ {error}</p>
              </div>
            )}

            <div className="mt-6">
              <span className="font-black text-slate-700 text-lg block mb-3">난이도 선택:</span>
              <div className="flex gap-2">
                {([
                  { key: 'a2', level: 'A2', label: '최하', icon: '🌰', active: 'border-lime-400 bg-lime-50 text-lime-700' },
                  { key: 'b1', level: 'B1', label: '하',   icon: '🌱', active: 'border-sky-400 bg-sky-50 text-sky-700' },
                  { key: 'b2', level: 'B2', label: '중',   icon: '🌳', active: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
                  { key: 'c1', level: 'C1', label: '상',   icon: '🔥', active: 'border-orange-500 bg-orange-50 text-orange-700' },
                  { key: 'c2', level: 'C2', label: '최상', icon: '⚡', active: 'border-rose-500 bg-rose-50 text-rose-700' },
                ] as const).map(d => (
                  <button key={d.key} onClick={() => setDifficulty(d.key)}
                    className={`flex-1 py-4 rounded-xl font-black transition-all border-2
                      ${difficulty === d.key ? d.active : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}>
                    <div className="text-2xl mb-1">{d.icon}</div>
                    <div className="text-xs font-bold opacity-70 mb-0.5">{d.level}</div>
                    <div className="text-sm">{d.label}</div>
                  </button>
                ))}
              </div>
            </div>

            {pdfAnalysisPrice !== null && pdfAnalysisPrice > 0 && (
              <p className="mt-4 mb-1 text-center text-sm font-black text-amber-600">
                <span className="text-yellow-500">{pdfAnalysisPrice} CON</span> 차감 예정
              </p>
            )}
            <button onClick={handleGenerate} disabled={!canGenerate}
              className="mt-3 w-full bg-indigo-600 text-white py-5 rounded-2xl font-black text-xl shadow-xl hover:bg-indigo-700 active:scale-[0.98] transition-all disabled:opacity-40 disabled:cursor-not-allowed">
              {passages.filter(p => effectiveText(p).trim().length >= 50).length > 1
                ? `AI로 문제 생성하기 (${passages.filter(p => effectiveText(p).trim().length >= 50).length}개 지문) 🚀`
                : 'AI로 문제 생성하기 🚀'}
            </button>
          </div>

          {/* ── 결과 영역 ── */}
          {inputResults.length > 0 && (
            <>
            {inputResults.length > 1 && (
              <div className="no-print flex gap-2 mb-4 overflow-x-auto pb-1">
                {inputResults.map((r, idx) => (
                  <button key={idx} onClick={() => setActiveInputResultTab(idx)}
                    className={`px-4 py-2 rounded-xl font-black text-sm whitespace-nowrap transition-all ${activeInputResultTab === idx ? 'bg-indigo-600 text-white' : 'bg-white border-2 border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600'}`}>
                    지문 {r.number}
                  </button>
                ))}
              </div>
            )}
            <div id="print-area" className="space-y-0">
              {(() => {
                const r = activeInputResult;
                if (!r) return null;
                const d = activeInputD!;
                return (
                  <>
              {/* ── 1페이지: 00 원문 + 01 변형지문 + 02 T/F 문제 ── */}
              <div id="pdf-page-1" className="space-y-3 mb-4">

                {/* 제목 */}
                {pdfTitle.trim() && (
                  <div className="mb-3 pb-2 border-b-2 border-slate-200">
                    <h1 className="text-2xl font-black text-slate-900">{pdfTitle.trim()}</h1>
                  </div>
                )}

                {/* 00 원문 */}
                <div className="bg-white rounded-2xl border border-slate-100 shadow-lg overflow-hidden">
                  <div className="bg-slate-700 px-5 py-2.5 flex items-center gap-3">
                    <span className="font-black text-2xl leading-none text-white/70">00</span>
                    <div>
                      <h2 className="font-black text-lg leading-tight text-white">원문 지문</h2>
                    </div>
                  </div>
                  <div className="p-4">
                    {/* 원장님이 PDF/워드에서 복사해 붙여넣을 때 줄마다 강제 개행이 섞여 들어오는 경우가 많다 —
                        그대로 whitespace-pre-wrap으로 보여주면 문장 중간에 줄이 끊기고 PDF 캡처 시 빈 공간이
                        생겨서, 줄바꿈을 공백으로 풀어 변형 지문처럼 자연스럽게 흐르도록 표시한다. */}
                    <p className="text-slate-700 font-bold leading-relaxed text-xl" style={{ wordBreak: 'break-word' }}>
                      {r.passageText.replace(/\s+/g, ' ').trim()}
                    </p>
                  </div>
                </div>

                {/* 01 변형 지문 */}
                <SectionCard number="01" title="변형 지문"
                  color="bg-teal-600" theme={printTheme}
                  onCopy={() => copy(d.paraphrased_passage ?? '', 'paraphrase')}
                  copied={copiedSection === 'paraphrase'}>
                  {isInputEditMode ? (
                    <textarea
                      className="w-full p-3 border-2 border-teal-200 rounded-xl font-bold text-slate-700 text-base leading-relaxed resize-y focus:outline-none focus:border-teal-400 min-h-[120px]"
                      value={inputEditedResults[activeInputResultTab]?.paraphrased_passage ?? ''}
                      onChange={(e) => setInputEditedResults(prev => ({ ...prev, [activeInputResultTab]: { ...prev[activeInputResultTab], paraphrased_passage: e.target.value } }))}
                    />
                  ) : (
                    <p className="text-slate-700 font-bold leading-relaxed whitespace-pre-wrap text-xl">{d.paraphrased_passage}</p>
                  )}
                </SectionCard>

                {/* 02 T/F 문제 */}
                <SectionCard number="02" title="T/F 문제 10개"
                  color="bg-violet-500" theme={printTheme} onCopy={() => copy(d.tf_questions.map(q => `${q.number}. ${q.statement}`).join('\n'), 'tf')} copied={copiedSection === 'tf'}>
                  <div className="space-y-0.5 mb-2">
                    {d.tf_questions.map((q) => (
                      <div key={q.number} className={`flex items-start gap-2 px-2 py-0.5 rounded-lg transition-colors ${printTheme === 'color' ? 'hover:bg-violet-50' : ''}`}>
                        <span className={`font-black w-7 shrink-0 text-lg ${printTheme === 'color' ? 'text-violet-600' : 'text-slate-600'}`}>{q.number}.</span>
                        {isInputEditMode ? (
                          <textarea
                            className="flex-1 border border-slate-200 rounded p-1 font-bold text-slate-700 text-xl resize-none focus:outline-none focus:border-slate-400 min-h-[36px]"
                            value={q.statement}
                            onChange={(e) => setInputEditedResults(prev => {
                              const cur = prev[activeInputResultTab] ?? r.materials;
                              const tf = [...cur.tf_questions];
                              tf[q.number - 1] = { ...tf[q.number - 1], statement: e.target.value };
                              return { ...prev, [activeInputResultTab]: { ...cur, tf_questions: tf } };
                            })}
                          />
                        ) : (
                          <p className="text-slate-700 font-bold leading-snug flex-1 text-2xl">{q.statement}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className={`pdf-answer-area border-t pt-3 ${printTheme === 'color' ? 'border-violet-100' : 'border-slate-200'}`}>
                    <button onClick={() => setInputShowAnswerKeyMap(prev => ({ ...prev, [activeInputResultTab]: !prev[activeInputResultTab] }))}
                      className={`no-print flex items-center gap-2 font-black hover:transition-colors text-sm ${printTheme === 'color' ? 'text-violet-600 hover:text-violet-800' : 'text-slate-600 hover:text-slate-800'}`}>
                      <span className={`transition-transform ${inputShowAnswerKeyMap[activeInputResultTab] ? 'rotate-90' : ''}`}>▶</span>
                      해설지 {inputShowAnswerKeyMap[activeInputResultTab] ? '닫기' : '보기'}
                    </button>
                    {inputShowAnswerKeyMap[activeInputResultTab] && (
                      <div className="mt-3 space-y-3">
                        <div className={`p-3 rounded-2xl border ${printTheme === 'color' ? 'bg-violet-50 border-violet-100' : 'bg-white border-slate-200'}`}>
                          <div className="flex justify-between mb-2">
                            <span className={`font-black text-sm ${printTheme === 'color' ? 'text-violet-700' : 'text-slate-700'}`}>정답</span>
                            <button onClick={() => copy(d.answer_key, 'answer_key')}
                              className={`no-print text-xs font-black ${printTheme === 'color' ? 'text-violet-500 hover:text-violet-700' : 'text-slate-500 hover:text-slate-700'}`}>
                              {copiedSection === 'answer_key' ? '✅ 복사됨' : '📋 복사'}
                            </button>
                          </div>
                          <p className="font-black text-slate-700 tracking-wide text-sm">{d.answer_key}</p>
                        </div>
                        {d.tf_questions.some(q => q.explanation) && (
                          <div className={`p-3 rounded-2xl border ${printTheme === 'color' ? 'bg-violet-50 border-violet-100' : 'bg-white border-slate-200'}`}>
                            <span className={`font-black block mb-2 text-sm ${printTheme === 'color' ? 'text-violet-700' : 'text-slate-700'}`}>해설</span>
                            <div className="space-y-2">
                              {d.tf_questions.map(q => q.explanation && (
                                <div key={q.number} className="flex gap-2 text-sm">
                                  <span className={`font-black shrink-0 w-12 ${printTheme === 'color' ? 'text-violet-600' : 'text-slate-600'}`}>{q.number}. {q.answer}</span>
                                  <p className="text-slate-600 font-bold leading-relaxed flex-1 min-w-0">{q.explanation}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </SectionCard>

              </div>

              {/* ── 2페이지: 03 한글요약 + 04 영어제목 + 05 1문장요약 + 06 어휘 + 로고 ── */}
              <div id="pdf-page-2" className="space-y-3">

                {/* 03 한글 요약 */}
                <SectionCard number="03" title="한글 요약"
                  color="bg-indigo-500" theme={printTheme}
                  onCopy={() => copy(d.korean_summary.rows.map(r => `[${r.label}] ${r.content}`).join('\n'), 'korean')}
                  copied={copiedSection === 'korean'}>
                  <div>
                    <span className={`inline-block mb-3 text-base font-black px-3 py-1 rounded-full ${printTheme === 'color' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-700'}`}>
                      {d.korean_summary.type === '일반' ? '일반 지문' : d.korean_summary.type === '논쟁' ? '논쟁 지문' : '문제 지문'}
                    </span>
                    <table className="w-full border-collapse">
                      <tbody>
                        {d.korean_summary.rows.map((row, i) => (
                          <tr key={i} className={printTheme === 'color' && i % 2 === 0 ? 'bg-indigo-50' : 'bg-white'}>
                            <td className={`w-28 p-2.5 font-black text-base border whitespace-nowrap align-top ${printTheme === 'color' ? 'text-indigo-700 border-indigo-100' : 'text-slate-700 border-slate-200'}`}>{row.label}</td>
                            <td className={`p-2.5 border ${printTheme === 'color' ? 'border-indigo-100' : 'border-slate-200'}`}>
                              {isInputEditMode ? (
                                <textarea
                                  className="w-full border border-indigo-200 rounded p-1 font-bold text-slate-700 text-base resize-none focus:outline-none focus:border-indigo-400 min-h-[40px]"
                                  value={row.content}
                                  onChange={(e) => setInputEditedResults(prev => {
                                    const cur = prev[activeInputResultTab] ?? r.materials;
                                    const rows = [...cur.korean_summary.rows];
                                    rows[i] = { ...rows[i], content: e.target.value };
                                    return { ...prev, [activeInputResultTab]: { ...cur, korean_summary: { ...cur.korean_summary, rows } } };
                                  })}
                                />
                              ) : (
                                <span className="text-slate-700 font-bold text-lg leading-relaxed">{row.content}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>

                {/* 04 영어 제목 */}
                <SectionCard number="04" title="영어 제목 3가지"
                  color="bg-amber-500" theme={printTheme}
                  onCopy={() => copy(d.english_titles.map((t, i) => `${i + 1}. ${t}`).join('\n'), 'titles')}
                  copied={copiedSection === 'titles'}>
                  <div className="space-y-2">
                    {d.english_titles.map((title, i) => (
                      <div key={i} className={`flex items-start gap-2 px-3 py-2.5 rounded-xl border ${printTheme === 'color' ? 'bg-amber-50 border-amber-100' : 'bg-white border-slate-200'}`}>
                        <span className={`font-black w-8 shrink-0 text-lg ${printTheme === 'color' ? 'text-amber-600' : 'text-slate-600'}`}>{i + 1}.</span>
                        {isInputEditMode ? (
                          <input
                            className="flex-1 border border-amber-200 rounded p-1 font-bold text-slate-700 text-base focus:outline-none focus:border-amber-400"
                            value={title}
                            onChange={(e) => setInputEditedResults(prev => {
                              const cur = prev[activeInputResultTab] ?? r.materials;
                              const titles = [...cur.english_titles];
                              titles[i] = e.target.value;
                              return { ...prev, [activeInputResultTab]: { ...cur, english_titles: titles } };
                            })}
                          />
                        ) : (() => {
                          const { english, korean } = parseTitleKorean(title);
                          return (
                            <div className="flex-1">
                              <p className="text-slate-700 font-bold leading-relaxed text-lg">{english}</p>
                              {korean && <p className="text-slate-500 font-bold text-base mt-1">({korean})</p>}
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                </SectionCard>

                {/* 05 1문장 영어 요약 */}
                <SectionCard number="05" title="1문장 영어 요약 3가지"
                  color="bg-rose-500" theme={printTheme} onCopy={() => copy(d.one_sentence_summaries.map((s, i) => `${i + 1}. ${s.english.replace(/\*\*/g, '')}\n   (${cleanKorean(s.korean)})`).join('\n\n'), 'one_sentence')} copied={copiedSection === 'one_sentence'}>
                  <div className="space-y-2">
                    {d.one_sentence_summaries.map((s, i) => (
                      <div key={i} className={`px-3 py-2.5 rounded-xl border ${printTheme === 'color' ? 'bg-rose-50 border-rose-100' : 'bg-white border-slate-200'}`}>
                        <div className="flex items-start gap-2">
                          <span className={`font-black w-8 shrink-0 text-lg ${printTheme === 'color' ? 'text-rose-600' : 'text-slate-600'}`}>{i + 1}.</span>
                          <div className="flex-1">
                            {isInputEditMode ? (
                              <>
                                <input
                                  className="w-full border border-rose-200 rounded p-1 font-bold text-slate-700 text-base focus:outline-none focus:border-rose-400 mb-1"
                                  value={s.english}
                                  onChange={(e) => setInputEditedResults(prev => {
                                    const cur = prev[activeInputResultTab] ?? r.materials;
                                    const sums = [...cur.one_sentence_summaries];
                                    sums[i] = { ...sums[i], english: e.target.value };
                                    return { ...prev, [activeInputResultTab]: { ...cur, one_sentence_summaries: sums } };
                                  })}
                                />
                                <input
                                  className="w-full border border-rose-200 rounded p-1 font-bold text-slate-500 text-sm focus:outline-none focus:border-rose-400"
                                  value={s.korean}
                                  onChange={(e) => setInputEditedResults(prev => {
                                    const cur = prev[activeInputResultTab] ?? r.materials;
                                    const sums = [...cur.one_sentence_summaries];
                                    sums[i] = { ...sums[i], korean: e.target.value };
                                    return { ...prev, [activeInputResultTab]: { ...cur, one_sentence_summaries: sums } };
                                  })}
                                />
                              </>
                            ) : (
                              <>
                                <p className="text-slate-700 font-bold leading-relaxed text-lg mb-1">{renderBold(s.english)}</p>
                                <p className="text-slate-500 font-bold text-base">{renderSingleBold('(' + cleanKorean(s.korean) + ')')}</p>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </SectionCard>

                {/* 06 관련 어휘 */}
                <SectionCard number="06" title="관련 어휘 10개"
                  color="bg-slate-700" theme={printTheme} onCopy={() => copy(d.vocabulary_table.map(r => `${r.word} (${r.meaning}) | ${r.syn1} (${r.syn1_m}) | ${r.syn2} (${r.syn2_m}) | ${r.syn3} (${r.syn3_m}) | ${r.antonym} (${r.antonym_m})`).join('\n'), 'vocab')} copied={copiedSection === 'vocab'}>
                  <div>
                    <table id="vocab-table" className="w-full text-lg border-collapse table-fixed">
                      <colgroup>
                        <col style={{width:'22%'}} />
                        <col style={{width:'19%'}} />
                        <col style={{width:'19%'}} />
                        <col style={{width:'19%'}} />
                        <col style={{width:'21%'}} />
                      </colgroup>
                      <thead>
                        <tr className="bg-slate-800 text-white">
                          {['표제어 (뜻)', '유의어 1 (뜻)', '유의어 2 (뜻)', '유의어 3 (뜻)', '반의어 (뜻)'].map((h, i) => (
                            <th key={i} className={`px-2 py-1 text-left font-black ${i === 0 ? 'rounded-tl-lg' : ''} ${i === 4 ? 'rounded-tr-lg' : ''}`}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {d.vocabulary_table.map((row, i) => {
                          const updateVocab = (patch: Partial<VocabRow>) => setInputEditedResults(prev => {
                            const cur = prev[activeInputResultTab] ?? r.materials;
                            const vocab = [...cur.vocabulary_table];
                            vocab[i] = { ...vocab[i], ...patch };
                            return { ...prev, [activeInputResultTab]: { ...cur, vocabulary_table: vocab } };
                          });
                          return (
                          <tr key={i} className={printTheme === 'color' && i % 2 !== 0 ? 'bg-slate-50' : 'bg-white'}>
                            <td className="px-2 py-1 border-b border-slate-100">
                              {isInputEditMode ? (
                                <div className="flex flex-col gap-0.5">
                                  <input className="w-full border border-indigo-200 rounded px-1 py-0.5 font-black text-indigo-700 text-sm focus:outline-none focus:border-indigo-400" value={row.word} onChange={e => updateVocab({ word: e.target.value })} />
                                  <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row.meaning} onChange={e => updateVocab({ meaning: e.target.value })} />
                                </div>
                              ) : (
                                <><span className="font-black text-indigo-700">{row.word}</span><span className="text-slate-900 text-base ml-1">({row.meaning})</span></>
                              )}
                            </td>
                            {([['syn1','syn1_m'], ['syn2','syn2_m'], ['syn3','syn3_m']] as const).map(([wk, mk], j) => (
                              <td key={j} className="px-2 py-1 border-b border-slate-100">
                                {isInputEditMode ? (
                                  <div className="flex flex-col gap-0.5">
                                    <input className="w-full border border-slate-200 rounded px-1 py-0.5 font-bold text-slate-700 text-sm focus:outline-none focus:border-slate-400" value={row[wk]} onChange={e => updateVocab({ [wk]: e.target.value })} />
                                    <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row[mk]} onChange={e => updateVocab({ [mk]: e.target.value })} />
                                  </div>
                                ) : (
                                  <><span className="font-bold text-slate-700">{row[wk]}</span><span className="text-slate-900 text-base ml-1">({row[mk]})</span></>
                                )}
                              </td>
                            ))}
                            <td className="px-2 py-1 border-b border-slate-100">
                              {isInputEditMode ? (
                                <div className="flex flex-col gap-0.5">
                                  <input className="w-full border border-rose-200 rounded px-1 py-0.5 font-black text-rose-600 text-sm focus:outline-none focus:border-rose-400" value={row.antonym} onChange={e => updateVocab({ antonym: e.target.value })} />
                                  <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row.antonym_m} onChange={e => updateVocab({ antonym_m: e.target.value })} />
                                </div>
                              ) : (
                                <><span className="font-black text-rose-600">{row.antonym}</span><span className="text-slate-900 text-base ml-1">({row.antonym_m})</span></>
                              )}
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>

                {/* 학원 로고 */}
                {logoDataUrl && (
                  <div className="flex justify-end pt-2 pb-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={logoDataUrl} alt="학원 로고" style={{ maxHeight: '60px', maxWidth: '180px', objectFit: 'contain' }} />
                  </div>
                )}
              </div>
                  </>
                );
              })()}
            </div>
            </>
          )}

          {inputResults.length > 0 && (
            <div className="no-print fixed bottom-8 right-8 flex flex-col items-end gap-3 z-50">
              {/* 테마 토글 */}
              <div className="flex items-center gap-1 bg-white border border-slate-200 shadow-lg px-3 py-2 rounded-2xl">
                <span className="text-slate-400 text-xs font-bold mr-1">테마</span>
                <button onClick={() => setPrintTheme('color')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all ${printTheme === 'color' ? 'bg-teal-500 text-white' : 'text-slate-400 hover:text-slate-600'}`}>
                  컬러
                </button>
                <button onClick={() => setPrintTheme('mono')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all ${printTheme === 'mono' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-600'}`}>
                  흑백
                </button>
              </div>
              {inputSaveStatusMap[activeInputResultTab] === 'saving' && (
                <div className="flex items-center gap-2 bg-white border border-slate-200 shadow-lg px-4 py-2.5 rounded-2xl text-sm font-bold text-slate-500">
                  <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />
                  이력 자동 저장 중...
                </div>
              )}
              {inputSaveStatusMap[activeInputResultTab] === 'done' && (
                <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 shadow-lg px-4 py-2.5 rounded-2xl text-sm font-bold text-emerald-600">
                  ✅ 이력에 저장됨
                </div>
              )}
              {inputSaveStatusMap[activeInputResultTab] === 'error' && (
                <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 shadow-lg px-4 py-2.5 rounded-2xl text-sm font-bold text-rose-600 max-w-xs">
                  ⚠️ 이력 저장 실패: {inputSaveErrorMsgMap[activeInputResultTab]}
                </div>
              )}
              {isInputEditMode && (inputEditSaveStatusMap[activeInputResultTab] ?? 'idle') !== 'idle' && (
                <div className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-bold shadow-lg border
                  ${inputEditSaveStatusMap[activeInputResultTab] === 'saving' ? 'bg-white border-slate-200 text-slate-500' : inputEditSaveStatusMap[activeInputResultTab] === 'done' ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-rose-50 border-rose-200 text-rose-600'}`}>
                  {inputEditSaveStatusMap[activeInputResultTab] === 'saving' ? <><div className="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />편집본 저장 중...</> : inputEditSaveStatusMap[activeInputResultTab] === 'done' ? '✅ 편집본 저장됨' : '⚠️ 편집본 저장 실패'}
                </div>
              )}
              <div className="flex gap-3">
                <button
                  onClick={() => {
                    const idx = activeInputResultTab;
                    if (!isInputEditMode) {
                      if (!inputEditedResults[idx]) setInputEditedResults(prev => ({ ...prev, [idx]: JSON.parse(JSON.stringify(inputResults[idx]?.materials)) }));
                      setInputEditSaveStatusMap(prev => ({ ...prev, [idx]: 'idle' }));
                      setInputEditModeIdx(idx);
                    } else {
                      setInputEditModeIdx(null);
                    }
                  }}
                  className={`px-6 py-4 rounded-2xl font-black text-lg shadow-2xl transition-all active:scale-95
                    ${isInputEditMode ? 'bg-amber-500 text-white hover:bg-amber-600' : 'bg-slate-600 text-white hover:bg-slate-700'}`}>
                  {isInputEditMode ? '✏️ 편집 종료' : '✏️ 편집'}
                </button>
                {isInputEditMode && (
                  <button onClick={handleEditSave} disabled={inputEditSaveStatusMap[activeInputResultTab] === 'saving'}
                    className="bg-emerald-600 text-white px-6 py-4 rounded-2xl font-black text-lg shadow-2xl hover:bg-emerald-700 active:scale-95 transition-all disabled:opacity-50">
                    {inputEditSaveStatusMap[activeInputResultTab] === 'saving' ? '⏳ 저장 중...' : '📥 편집본 저장'}
                  </button>
                )}
                <button onClick={handleDownloadProblemPDF} disabled={pdfLoading !== false}
                  className="bg-indigo-600 text-white px-6 py-4 rounded-2xl font-black text-lg shadow-2xl hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50">
                  {pdfLoading === '문제' ? '⏳ 생성 중...' : '⬇️ 문제 PDF'}
                </button>
                <button onClick={handleDownloadAnswerPDF} disabled={pdfLoading !== false}
                  className="bg-violet-600 text-white px-6 py-4 rounded-2xl font-black text-lg shadow-2xl hover:bg-violet-700 active:scale-95 transition-all disabled:opacity-50">
                  {pdfLoading === '답안' ? '⏳ 생성 중...' : '⬇️ 답안·해설 PDF'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ══ 모의고사 지문 탭 ══ */}
      {activeMainTab === 'mock' && (
        <>
          {mockLoading && (
            <div className="no-print fixed inset-0 bg-indigo-900/60 backdrop-blur-md z-[200] flex items-center justify-center">
              <div className="bg-white rounded-[2.5rem] p-12 text-center shadow-2xl max-w-sm mx-4 w-full">
                <div className="w-16 h-16 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto mb-6" />
                <p className="font-black text-indigo-600 text-xl animate-pulse">{mockLoadingMsg}</p>
                <div className="mt-5">
                  <GenerationProgressCard icon="📝" title="모의고사 지문을 분석하고 있습니다." percent={mockGenProgress.percent} items={mockProgressItems} />
                </div>
                <p className="text-slate-400 font-bold text-sm mt-3">지문당 30~60초 소요됩니다</p>
              </div>
            </div>
          )}
          <div className="no-print bg-white p-8 rounded-[2.5rem] shadow-xl border border-slate-100 mb-8">
            <div className="mb-6">
              <label className="text-sm font-black text-slate-600 mb-2 block">제목 (PDF 파일명)</label>
              <input type="text" value={mockPdfTitle} onChange={e => setMockPdfTitle(e.target.value)}
                placeholder="예: 2024 수능 워크북"
                className="w-full px-5 py-3 border-2 border-slate-200 rounded-2xl font-bold text-slate-700 focus:outline-none focus:border-indigo-400 transition-colors placeholder:text-slate-300" />
            </div>
            <div className="mb-6">
              <p className="text-base font-black text-slate-700 mb-3">STEP 1 — 기출 지문 선택</p>
              <div className="grid grid-cols-3 gap-3 mb-4">
                {[
                  { label: '학년', value: mockSelectedGrade, onChange: setMockSelectedGrade, disabled: false, options: mockGrades.map(g => ({ value: g, label: g })) },
                  { label: '년도', value: mockSelectedYear, onChange: setMockSelectedYear, disabled: !mockSelectedGrade, options: mockYears.map(y => ({ value: String(y), label: `${y}년` })) },
                  { label: '시험명/기관', value: mockSelectedInstitution, onChange: setMockSelectedInstitution, disabled: !mockSelectedYear, options: mockInstitutions.map(inst => ({ value: inst, label: inst })) },
                ].map(({ label, value, onChange, disabled, options }) => (
                  <div key={label}>
                    <label className="block text-xs font-black text-slate-400 mb-1.5">{label}</label>
                    <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-50">
                      <option value="">선택</option>
                      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              {mockQuestionEntries.length > 0 && (
                <div>
                  <label className="block text-xs font-black text-slate-400 mb-2">문제번호 (여러 개 선택 가능)</label>
                  <div className="flex flex-wrap gap-2">
                    {mockQuestionEntries.map(entry => {
                      const num = String(entry.question_number);
                      const key = mockKey(mockSelectedYear, mockSelectedGrade, mockSelectedInstitution, num);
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
                        <button key={num} onClick={() => toggleMockNumber(num)} disabled={isLoading}
                          className={`px-3 py-1.5 rounded-xl text-sm font-black border-2 transition-all ${
                            isSelected ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600'
                          } ${isLoading ? 'opacity-50 cursor-wait' : ''}`}>
                          {isLoading ? '...' : label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {mockSortedSelectedNumbers.length > 0 && (
                <div className="mt-4 space-y-2">
                  {mockSortedSelectedNumbers.map(key => mockPassageMap[key] && (() => {
                    const { year, grade, institution, num } = parseMockKey(key);
                    // 문제 그룹(예: 41-42번 묶음) 라벨은 현재 화면에 로드된 시험(mockQuestionEntries)에
                    // 대해서만 조회 가능 — 다른 시험에서 선택한 항목은 우연히 같은 번호와
                    // 혼동되지 않도록 현재 필터와 정확히 일치할 때만 사용한다.
                    const isCurrentExam = year === mockSelectedYear && grade === mockSelectedGrade && institution === mockSelectedInstitution;
                    const entry = isCurrentExam ? mockQuestionEntries.find(e => String(e.question_number) === num) : undefined;
                    const numberLabel = (() => {
                      if (!entry?.question_group) return `${num}번 지문`;
                      const g = entry.question_group;
                      if (g.includes('-')) { const [s, e2] = g.split('-').map(Number); return Array.from({ length: e2 - s + 1 }, (_, i) => s + i).join('·') + '번 지문'; }
                      if (g.includes(',')) return g.split(',').map((x: string) => x.trim()).join('·') + '번 지문';
                      return `${num}번 지문`;
                    })();
                    return (
                      <div key={key} className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-[10px] font-black text-slate-400 bg-slate-200 px-1.5 py-0.5 rounded">{mockExamLabel(year, institution)}</span>
                          <p className="text-xs font-black text-indigo-600">{numberLabel}</p>
                        </div>
                        <p className="text-sm text-slate-600 font-medium leading-relaxed line-clamp-2 select-none"
                          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                          onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}>
                          {mockPassageMap[key]}
                        </p>
                      </div>
                    );
                  })())}
                </div>
              )}
            </div>
            <div className="mb-6">
              <p className="text-base font-black text-slate-700 mb-3">STEP 2 — 난이도 선택 (전체 적용)</p>
              <div className="flex gap-2">
                {([
                  { key: 'a2', level: 'A2', label: '최하', icon: '🌰', active: 'border-lime-400 bg-lime-50 text-lime-700' },
                  { key: 'b1', level: 'B1', label: '하',   icon: '🌱', active: 'border-sky-400 bg-sky-50 text-sky-700' },
                  { key: 'b2', level: 'B2', label: '중',   icon: '🌳', active: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
                  { key: 'c1', level: 'C1', label: '상',   icon: '🔥', active: 'border-orange-500 bg-orange-50 text-orange-700' },
                  { key: 'c2', level: 'C2', label: '최상', icon: '⚡', active: 'border-rose-500 bg-rose-50 text-rose-700' },
                ] as const).map(d => (
                  <button key={d.key} onClick={() => setMockDifficulty(d.key)}
                    className={`flex-1 py-4 rounded-xl font-black transition-all border-2 ${mockDifficulty === d.key ? d.active : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'}`}>
                    <div className="text-2xl mb-1">{d.icon}</div>
                    <div className="text-xs font-bold opacity-70 mb-0.5">{d.level}</div>
                    <div className="text-sm">{d.label}</div>
                  </button>
                ))}
              </div>
            </div>
            {mockWorkbookPrice !== null && mockWorkbookPrice > 0 && (
              <p className="text-center text-sm font-black text-amber-600 mb-3">
                {mockSelectedNumbers.length > 1
                  ? <><span className="text-yellow-500">{mockWorkbookPrice} CON</span> × {mockSelectedNumbers.length}지문 = 총 <span className="text-yellow-500">{mockWorkbookPrice * mockSelectedNumbers.length} CON</span> 차감 예정</>
                  : <><span className="text-yellow-500">{mockWorkbookPrice} CON</span> 차감 예정</>
                }
              </p>
            )}
            {mockError && <div className="mb-4 p-4 bg-rose-50 border border-rose-200 rounded-2xl"><p className="text-rose-600 font-black">⚠️ {mockError}</p></div>}
            <button onClick={handleMockGenerate} disabled={!canMockGenerate}
              className="w-full bg-indigo-600 text-white py-5 rounded-2xl font-black text-xl shadow-xl hover:bg-indigo-700 active:scale-[0.98] transition-all disabled:opacity-40 disabled:cursor-not-allowed">
              {mockSelectedNumbers.length > 1 ? `AI로 워크북 ${mockSelectedNumbers.length}개 생성하기 🚀` : 'AI로 워크북 생성하기 🚀'}
            </button>
          </div>

          {mockResults.length > 0 && (() => {
            const activeResult = mockResults[activeMockResultTab];
            const activeD = mockEditedResults[activeMockResultTab] ?? activeResult?.materials;
            return (
              <>
                {mockResults.length > 1 && (
                  <div className="no-print flex gap-2 mb-4 flex-wrap">
                    {mockResults.map((r, i) => (
                      <button key={i} onClick={() => setActiveMockResultTab(i)}
                        className={`px-4 py-2 rounded-xl font-black text-sm transition-all border-2 ${
                          activeMockResultTab === i ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                        }`}>
                        {r.year && r.institution ? `${mockExamLabel(r.year, r.institution)} ${r.number}번` : `${r.number}번`}
                        {mockSaveStatusMap[i] === 'done' && <span className="ml-1 text-xs">✅</span>}
                        {mockSaveStatusMap[i] === 'saving' && <span className="ml-1 text-xs animate-pulse">💾</span>}
                      </button>
                    ))}
                  </div>
                )}
                {activeResult && activeD && (
                  <div id={`mw-print-area-${activeMockResultTab}`} className="space-y-0">
                    <div id={`mw-pdf-page-1-${activeMockResultTab}`} className="space-y-3 mb-4">
                      {mockPdfTitle.trim() && (
                        <div className="mb-3 pb-2 border-b-2 border-slate-200">
                          <h1 className="text-2xl font-black text-slate-900">{mockPdfTitle.trim()} — {activeResult.number}번</h1>
                        </div>
                      )}
                      <div className="bg-white rounded-2xl border border-slate-100 shadow-lg overflow-hidden">
                        <div className="bg-slate-700 px-5 py-2.5 flex items-center gap-3">
                          <span className="font-black text-2xl leading-none text-white/70">00</span>
                          <h2 className="font-black text-lg leading-tight text-white">원문 지문</h2>
                        </div>
                        <div className="p-4">
                          <p className="text-slate-700 font-bold leading-relaxed text-xl select-none" style={{ wordBreak: 'break-word' }}
                            onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}>{activeResult.passageText}</p>
                        </div>
                      </div>
                      <SectionCard number="01" title="변형 지문" color="bg-teal-600" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.paraphrased_passage ?? '', 'paraphrase')} copied={mockCopiedSection === 'paraphrase'}>
                        {mockEditModeIdx === activeMockResultTab ? (
                          <textarea className="w-full p-3 border-2 border-teal-200 rounded-xl font-bold text-slate-700 text-base leading-relaxed resize-y focus:outline-none focus:border-teal-400 min-h-[120px]"
                            value={mockEditedResults[activeMockResultTab]?.paraphrased_passage ?? ''}
                            onChange={e => setMockEditedResults(prev => ({ ...prev, [activeMockResultTab]: { ...prev[activeMockResultTab], paraphrased_passage: e.target.value } }))} />
                        ) : (
                          <p className="text-slate-700 font-bold leading-relaxed whitespace-pre-wrap text-xl">{activeD.paraphrased_passage}</p>
                        )}
                      </SectionCard>
                      <SectionCard number="02" title="T/F 문제 10개" color="bg-violet-500" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.tf_questions.map(q => `${q.number}. ${q.statement}`).join('\n'), 'tf')} copied={mockCopiedSection === 'tf'}>
                        <div className="space-y-0.5 mb-2">
                          {activeD.tf_questions.map((q, qi) => (
                            <div key={q.number} className={`flex items-start gap-2 px-2 py-0.5 rounded-lg ${mockPrintTheme === 'color' ? 'hover:bg-violet-50' : ''}`}>
                              <span className={`font-black w-7 shrink-0 text-lg ${mockPrintTheme === 'color' ? 'text-violet-600' : 'text-slate-600'}`}>{q.number}.</span>
                              {mockEditModeIdx === activeMockResultTab ? (
                                <textarea className="flex-1 border border-slate-200 rounded p-1 font-bold text-slate-700 text-base resize-none focus:outline-none focus:border-slate-400 min-h-[36px]"
                                  value={q.statement}
                                  onChange={e => setMockEditedResults(prev => {
                                    const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                    const tf = [...cur.tf_questions]; tf[qi] = { ...tf[qi], statement: e.target.value };
                                    return { ...prev, [activeMockResultTab]: { ...cur, tf_questions: tf } };
                                  })} />
                              ) : (
                                <p className="text-slate-700 font-bold leading-snug flex-1 text-2xl">{q.statement}</p>
                              )}
                            </div>
                          ))}
                        </div>
                        <div className={`mw-answer-area border-t pt-3 ${mockPrintTheme === 'color' ? 'border-violet-100' : 'border-slate-200'}`}>
                          <button onClick={() => setMockShowAnswerKeyMap(prev => ({ ...prev, [activeMockResultTab]: !prev[activeMockResultTab] }))}
                            className={`no-print flex items-center gap-2 font-black text-sm ${mockPrintTheme === 'color' ? 'text-violet-600' : 'text-slate-600'}`}>
                            <span className={`transition-transform ${mockShowAnswerKeyMap[activeMockResultTab] ? 'rotate-90' : ''}`}>▶</span>
                            해설지 {mockShowAnswerKeyMap[activeMockResultTab] ? '닫기' : '보기'}
                          </button>
                          {mockShowAnswerKeyMap[activeMockResultTab] && (
                            <div className="mt-3">
                              <div className={`p-3 rounded-2xl border ${mockPrintTheme === 'color' ? 'bg-violet-50 border-violet-100' : 'bg-white border-slate-200'}`}>
                                <p className={`font-black text-sm mb-1 ${mockPrintTheme === 'color' ? 'text-violet-700' : 'text-slate-700'}`}>정답</p>
                                <p className="font-black text-slate-700 tracking-wide text-sm">{activeD.answer_key}</p>
                              </div>
                            </div>
                          )}
                        </div>
                      </SectionCard>
                    </div>
                    <div id={`mw-pdf-page-2-${activeMockResultTab}`} className="space-y-3">
                      <SectionCard number="03" title="한글 요약" color="bg-indigo-500" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.korean_summary.rows.map(r => `[${r.label}] ${r.content}`).join('\n'), 'korean')} copied={mockCopiedSection === 'korean'}>
                        <div>
                          <span className={`inline-block mb-3 text-base font-black px-3 py-1 rounded-full ${mockPrintTheme === 'color' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-700'}`}>
                            {activeD.korean_summary.type === '일반' ? '일반 지문' : activeD.korean_summary.type === '논쟁' ? '논쟁 지문' : '문제 지문'}
                          </span>
                          <table className="w-full border-collapse">
                            <tbody>
                              {activeD.korean_summary.rows.map((row, i) => (
                                <tr key={i} className={mockPrintTheme === 'color' && i % 2 === 0 ? 'bg-indigo-50' : 'bg-white'}>
                                  <td className={`w-28 p-2.5 font-black text-base border whitespace-nowrap align-top ${mockPrintTheme === 'color' ? 'text-indigo-700 border-indigo-100' : 'text-slate-700 border-slate-200'}`}>{row.label}</td>
                                  <td className={`p-2.5 border ${mockPrintTheme === 'color' ? 'border-indigo-100' : 'border-slate-200'}`}>
                                    {mockEditModeIdx === activeMockResultTab ? (
                                      <textarea className="w-full border border-indigo-200 rounded p-1 font-bold text-slate-700 text-base resize-none focus:outline-none focus:border-indigo-400 min-h-[40px]"
                                        value={row.content}
                                        onChange={e => setMockEditedResults(prev => {
                                          const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                          const rows = [...cur.korean_summary.rows]; rows[i] = { ...rows[i], content: e.target.value };
                                          return { ...prev, [activeMockResultTab]: { ...cur, korean_summary: { ...cur.korean_summary, rows } } };
                                        })} />
                                    ) : (
                                      <span className="text-slate-700 font-bold text-lg leading-relaxed">{row.content}</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </SectionCard>
                      <SectionCard number="04" title="영어 제목 3가지" color="bg-amber-500" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.english_titles.map((t, i) => `${i + 1}. ${t}`).join('\n'), 'titles')} copied={mockCopiedSection === 'titles'}>
                        <div className="space-y-2">
                          {activeD.english_titles.map((title, i) => {
                            const { english, korean } = parseTitleKorean(title);
                            return (
                              <div key={i} className={`flex items-start gap-2 px-3 py-2.5 rounded-xl border ${mockPrintTheme === 'color' ? 'bg-amber-50 border-amber-100' : 'bg-white border-slate-200'}`}>
                                <span className={`font-black w-8 shrink-0 text-lg ${mockPrintTheme === 'color' ? 'text-amber-600' : 'text-slate-600'}`}>{i + 1}.</span>
                                {mockEditModeIdx === activeMockResultTab ? (
                                  <input className="flex-1 border border-amber-200 rounded p-1 font-bold text-slate-700 text-base focus:outline-none focus:border-amber-400"
                                    value={title}
                                    onChange={e => setMockEditedResults(prev => {
                                      const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                      const titles = [...cur.english_titles]; titles[i] = e.target.value;
                                      return { ...prev, [activeMockResultTab]: { ...cur, english_titles: titles } };
                                    })} />
                                ) : (
                                  <div className="flex-1">
                                    <p className="text-slate-700 font-bold leading-relaxed text-lg">{english}</p>
                                    {korean && <p className="text-slate-500 font-bold text-base mt-1">({korean})</p>}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </SectionCard>
                      <SectionCard number="05" title="1문장 영어 요약 3가지" color="bg-rose-500" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.one_sentence_summaries.map((s, i) => `${i + 1}. ${s.english.replace(/\*\*/g, '')}\n   (${cleanKorean(s.korean)})`).join('\n\n'), 'one_sentence')} copied={mockCopiedSection === 'one_sentence'}>
                        <div className="space-y-2">
                          {activeD.one_sentence_summaries.map((s, i) => (
                            <div key={i} className={`px-3 py-2.5 rounded-xl border ${mockPrintTheme === 'color' ? 'bg-rose-50 border-rose-100' : 'bg-white border-slate-200'}`}>
                              <div className="flex items-start gap-2">
                                <span className={`font-black w-8 shrink-0 text-lg ${mockPrintTheme === 'color' ? 'text-rose-600' : 'text-slate-600'}`}>{i + 1}.</span>
                                {mockEditModeIdx === activeMockResultTab ? (
                                  <div className="flex-1 flex flex-col gap-1">
                                    <input className="w-full border border-rose-200 rounded p-1 font-bold text-slate-700 text-base focus:outline-none focus:border-rose-400"
                                      value={s.english}
                                      onChange={e => setMockEditedResults(prev => {
                                        const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                        const sums = [...cur.one_sentence_summaries]; sums[i] = { ...sums[i], english: e.target.value };
                                        return { ...prev, [activeMockResultTab]: { ...cur, one_sentence_summaries: sums } };
                                      })} />
                                    <input className="w-full border border-rose-200 rounded p-1 font-bold text-slate-500 text-sm focus:outline-none focus:border-rose-400"
                                      value={s.korean}
                                      onChange={e => setMockEditedResults(prev => {
                                        const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                        const sums = [...cur.one_sentence_summaries]; sums[i] = { ...sums[i], korean: e.target.value };
                                        return { ...prev, [activeMockResultTab]: { ...cur, one_sentence_summaries: sums } };
                                      })} />
                                  </div>
                                ) : (
                                  <div className="flex-1">
                                    <p className="text-slate-700 font-bold leading-relaxed text-lg mb-1">{renderBold(s.english)}</p>
                                    <p className="text-slate-500 font-bold text-base">{renderSingleBold('(' + cleanKorean(s.korean) + ')')}</p>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </SectionCard>
                      <SectionCard number="06" title="관련 어휘 10개" color="bg-slate-700" theme={mockPrintTheme}
                        onCopy={() => mockCopy(activeD.vocabulary_table.map(r => `${r.word} (${r.meaning}) | ${r.syn1} (${r.syn1_m}) | ${r.syn2} (${r.syn2_m}) | ${r.syn3} (${r.syn3_m}) | ${r.antonym} (${r.antonym_m})`).join('\n'), 'vocab')} copied={mockCopiedSection === 'vocab'}>
                        <table className="w-full text-lg border-collapse table-fixed">
                          <colgroup><col style={{ width: '22%' }} /><col style={{ width: '19%' }} /><col style={{ width: '19%' }} /><col style={{ width: '19%' }} /><col style={{ width: '21%' }} /></colgroup>
                          <thead>
                            <tr className="bg-slate-800 text-white">
                              {['표제어 (뜻)', '유의어 1 (뜻)', '유의어 2 (뜻)', '유의어 3 (뜻)', '반의어 (뜻)'].map((h, i) => (
                                <th key={i} className={`px-2 py-1 text-left font-black ${i === 0 ? 'rounded-tl-lg' : ''} ${i === 4 ? 'rounded-tr-lg' : ''}`}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {activeD.vocabulary_table.map((row, i) => {
                              const updateVocab = (patch: Partial<VocabRow>) => setMockEditedResults(prev => {
                                const cur = prev[activeMockResultTab] ?? activeResult.materials;
                                const vocab = [...cur.vocabulary_table]; vocab[i] = { ...vocab[i], ...patch };
                                return { ...prev, [activeMockResultTab]: { ...cur, vocabulary_table: vocab } };
                              });
                              return (
                                <tr key={i} className={mockPrintTheme === 'color' && i % 2 !== 0 ? 'bg-slate-50' : 'bg-white'}>
                                  <td className="px-2 py-1 border-b border-slate-100">
                                    {mockEditModeIdx === activeMockResultTab ? (
                                      <div className="flex flex-col gap-0.5">
                                        <input className="w-full border border-indigo-200 rounded px-1 py-0.5 font-black text-indigo-700 text-sm focus:outline-none focus:border-indigo-400" value={row.word} onChange={e => updateVocab({ word: e.target.value })} />
                                        <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row.meaning} onChange={e => updateVocab({ meaning: e.target.value })} />
                                      </div>
                                    ) : (<><span className="font-black text-indigo-700">{row.word}</span><span className="text-slate-900 text-base ml-1">({row.meaning})</span></>)}
                                  </td>
                                  {([['syn1', 'syn1_m'], ['syn2', 'syn2_m'], ['syn3', 'syn3_m']] as const).map(([wk, mk], j) => (
                                    <td key={j} className="px-2 py-1 border-b border-slate-100">
                                      {mockEditModeIdx === activeMockResultTab ? (
                                        <div className="flex flex-col gap-0.5">
                                          <input className="w-full border border-slate-200 rounded px-1 py-0.5 font-bold text-slate-700 text-sm focus:outline-none focus:border-slate-400" value={row[wk]} onChange={e => updateVocab({ [wk]: e.target.value })} />
                                          <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row[mk]} onChange={e => updateVocab({ [mk]: e.target.value })} />
                                        </div>
                                      ) : (<><span className="font-bold text-slate-700">{row[wk]}</span><span className="text-slate-900 text-base ml-1">({row[mk]})</span></>)}
                                    </td>
                                  ))}
                                  <td className="px-2 py-1 border-b border-slate-100">
                                    {mockEditModeIdx === activeMockResultTab ? (
                                      <div className="flex flex-col gap-0.5">
                                        <input className="w-full border border-rose-200 rounded px-1 py-0.5 font-black text-rose-600 text-sm focus:outline-none focus:border-rose-400" value={row.antonym} onChange={e => updateVocab({ antonym: e.target.value })} />
                                        <input className="w-full border border-slate-200 rounded px-1 py-0.5 text-slate-500 text-xs focus:outline-none focus:border-slate-400" value={row.antonym_m} onChange={e => updateVocab({ antonym_m: e.target.value })} />
                                      </div>
                                    ) : (<><span className="font-black text-rose-600">{row.antonym}</span><span className="text-slate-900 text-base ml-1">({row.antonym_m})</span></>)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </SectionCard>
                    </div>
                  </div>
                )}
                <div className="no-print fixed bottom-8 right-8 flex flex-col items-end gap-3 z-50">
                  <div className="flex items-center gap-1 bg-white border border-slate-200 shadow-lg px-3 py-2 rounded-2xl">
                    <span className="text-slate-400 text-xs font-bold mr-1">테마</span>
                    <button onClick={() => setMockPrintTheme('color')} className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all ${mockPrintTheme === 'color' ? 'bg-teal-500 text-white' : 'text-slate-400 hover:text-slate-600'}`}>컬러</button>
                    <button onClick={() => setMockPrintTheme('mono')} className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all ${mockPrintTheme === 'mono' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-600'}`}>흑백</button>
                  </div>
                  {mockSaveStatusMap[activeMockResultTab] === 'saving' && (
                    <div className="flex items-center gap-2 bg-white border border-slate-200 shadow-lg px-4 py-2.5 rounded-2xl text-sm font-bold text-slate-500">
                      <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />이력 저장 중...
                    </div>
                  )}
                  {mockSaveStatusMap[activeMockResultTab] === 'done' && (
                    <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 shadow-lg px-4 py-2.5 rounded-2xl text-sm font-bold text-emerald-600">✅ 이력에 저장됨</div>
                  )}
                  {mockEditSaveStatusMap[activeMockResultTab] && mockEditSaveStatusMap[activeMockResultTab] !== 'idle' && (
                    <div className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-bold shadow-lg border
                      ${mockEditSaveStatusMap[activeMockResultTab] === 'saving' ? 'bg-white border-slate-200 text-slate-500' : mockEditSaveStatusMap[activeMockResultTab] === 'done' ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-rose-50 border-rose-200 text-rose-600'}`}>
                      {mockEditSaveStatusMap[activeMockResultTab] === 'saving' ? <><div className="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />편집본 저장 중...</> : mockEditSaveStatusMap[activeMockResultTab] === 'done' ? '✅ 편집본 저장됨' : '⚠️ 편집본 저장 실패'}
                    </div>
                  )}
                  <div className="flex gap-3 flex-wrap justify-end">
                    <button
                      onClick={() => {
                        if (mockEditModeIdx !== activeMockResultTab) {
                          if (!mockEditedResults[activeMockResultTab]) setMockEditedResults(prev => ({ ...prev, [activeMockResultTab]: JSON.parse(JSON.stringify(activeResult.materials)) }));
                          setMockEditSaveStatusMap(prev => ({ ...prev, [activeMockResultTab]: 'idle' }));
                          setMockEditModeIdx(activeMockResultTab);
                        } else { setMockEditModeIdx(null); }
                      }}
                      className={`px-5 py-3 rounded-2xl font-black text-sm shadow-lg transition-all active:scale-95 ${mockEditModeIdx === activeMockResultTab ? 'bg-amber-500 text-white hover:bg-amber-600' : 'bg-slate-600 text-white hover:bg-slate-700'}`}>
                      {mockEditModeIdx === activeMockResultTab ? '✏️ 편집 종료' : '✏️ 편집'}
                    </button>
                    {mockEditModeIdx === activeMockResultTab && (
                      <button onClick={() => handleMockEditSave(activeMockResultTab)} disabled={mockEditSaveStatusMap[activeMockResultTab] === 'saving'}
                        className="px-5 py-3 bg-green-600 hover:bg-green-700 text-white font-black text-sm rounded-2xl shadow-lg transition-all active:scale-95 disabled:opacity-50">
                        {mockEditSaveStatusMap[activeMockResultTab] === 'saving' ? '⏳ 저장 중...' : '📥 편집본 저장'}
                      </button>
                    )}
                    <button onClick={handleMockDownloadProblem} disabled={!!mockPdfLoading}
                      className="bg-indigo-600 text-white px-6 py-4 rounded-2xl font-black text-lg shadow-2xl hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50">
                      {mockPdfLoading === '문제' ? '⏳ 생성 중...' : '⬇️ 문제 PDF'}
                    </button>
                    <button onClick={handleMockDownloadAnswer} disabled={!!mockPdfLoading}
                      className="bg-violet-600 text-white px-6 py-4 rounded-2xl font-black text-lg shadow-2xl hover:bg-violet-700 active:scale-95 transition-all disabled:opacity-50">
                      {mockPdfLoading === '답안' ? '⏳ 생성 중...' : '⬇️ 답안·해설 PDF'}
                    </button>
                  </div>
                </div>
              </>
            );
          })()}
        </>
      )}

      {/* ══ 생성 이력 탭 ══ */}
      {activeMainTab === 'history' && (
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-bold text-amber-700">
            생성 이력은 생성일로부터 30일 후 자동 삭제됩니다. (직접 입력 + 모의고사 통합 이력)
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-wrap gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-black text-slate-500">날짜</label>
              <input type="date" value={searchDate} onChange={e => setSearchDate(e.target.value)}
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <div className="flex flex-col gap-1 flex-1 min-w-[180px]">
              <label className="text-xs font-black text-slate-500">키워드 검색</label>
              <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && fetchHistory()}
                placeholder="지문 단어 또는 시험명 검색..."
                className="px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-300" />
            </div>
            <button onClick={() => fetchHistory()} disabled={historyLoading}
              className="px-4 py-2 bg-indigo-600 text-white text-sm font-black rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50">🔍 검색</button>
            {(searchDate || searchQuery) && (
              <button onClick={() => { setSearchDate(''); setSearchQuery(''); fetchHistory('', ''); }}
                className="px-4 py-2 bg-gray-100 text-gray-600 text-sm font-black rounded-xl hover:bg-gray-200 transition-all">초기화</button>
            )}
          </div>
          {historyError && <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl"><p className="text-rose-600 font-black">⚠️ {historyError}</p></div>}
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
          ) : historyList.length === 0 ? (
            <div className="bg-white rounded-[2rem] p-16 text-center shadow-lg border border-slate-100">
              <p className="text-5xl mb-4">📭</p>
              <p className="font-black text-slate-500 text-lg">생성된 이력이 없습니다</p>
              <p className="text-slate-400 font-bold text-sm mt-2">문제를 생성하면 자동으로 이곳에 기록돼요</p>
            </div>
          ) : (
            <div className="bg-white rounded-[2rem] shadow-lg border border-slate-100 overflow-hidden">
              <div className="grid grid-cols-[32px_130px_72px_1fr_52px_60px_60px] gap-2 px-4 py-3 bg-slate-50 border-b border-slate-100 text-xs font-black text-slate-500">
                <input type="checkbox" checked={selectedIds.size === historyList.length && historyList.length > 0}
                  onChange={toggleSelectAll} className="w-4 h-4 rounded accent-indigo-600 cursor-pointer mt-0.5" />
                {['날짜', '유형', '내용', '난이도', '문제', '해설'].map((h, i) => (
                  <span key={i} className={i >= 4 ? 'text-center' : ''}>{h}</span>
                ))}
              </div>
              {historyList.map((item, i) => (
                <div key={item.id}
                  className={`grid grid-cols-[32px_130px_72px_1fr_52px_60px_60px] gap-2 px-4 py-3 items-center border-b border-slate-100 last:border-0 hover:bg-indigo-50/40 transition-colors
                    ${selectedIds.has(item.id) ? 'bg-indigo-50' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
                  <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelect(item.id)}
                    className="w-4 h-4 rounded accent-indigo-600 cursor-pointer" />
                  <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                    {new Date(item.created_at).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className={`text-xs font-black px-2 py-1 rounded-full text-center ${item._source === 'input' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}>
                    {item._source === 'input' ? '직접입력' : '모의고사'}
                  </span>
                  {item._source === 'input' ? (
                    <button onClick={() => openFullPassageModal(item.id)}
                      className="text-xs text-slate-600 font-bold truncate text-left hover:text-indigo-600 hover:underline transition-colors w-full">
                      {item.title ? <span className="font-black">{item.title} — </span> : null}
                      {item.passage_excerpt}
                      <span className="ml-1 text-indigo-400 font-black whitespace-nowrap">[전체]</span>
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-slate-700 truncate">
                      {item.year}년 {item.institution} {item.question_number}번
                    </span>
                  )}
                  <span className={`text-xs font-black px-2 py-1 rounded-full text-center ${DIFF_COLORS[item.difficulty] ?? 'bg-slate-100 text-slate-600'}`}>
                    {item.difficulty || '-'}
                  </span>
                  <div className="flex justify-center">
                    {item.pdf_path ? (
                      <button onClick={() => {
                        const name = item._source === 'input' ? `지문분석_${item.title || academyName || '학원'}` : `${item.year}_${item.institution}_${item.question_number}번`;
                        downloadFromHistory(item.pdf_path, `${name}_문제.pdf`);
                      }} className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 문제</button>
                    ) : <span className="text-xs text-slate-300 font-bold text-center w-full">저장중</span>}
                  </div>
                  <div className="flex justify-center">
                    {item.answer_pdf_path ? (
                      <button onClick={() => {
                        const name = item._source === 'input' ? `지문분석_${item.title || academyName || '학원'}` : `${item.year}_${item.institution}_${item.question_number}번`;
                        downloadFromHistory(item.answer_pdf_path!, `${name}_답안해설.pdf`);
                      }} className="px-2 py-1 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-black transition-all w-full text-center">⬇️ 해설</button>
                    ) : <span className="text-xs text-slate-300 font-bold text-center w-full">-</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── 지문 전체 보기 모달 ── */}
      {passageModal && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setPassageModal(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h3 className="text-base font-black text-slate-900">{passageModal.title}</h3>
              <button onClick={() => setPassageModal(null)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors font-black text-lg">✕</button>
            </div>
            <div className="overflow-y-auto p-6">
              {passageModal.loading ? (
                <p className="text-slate-400 font-bold text-sm text-center py-8">불러오는 중...</p>
              ) : (
                <p className="text-slate-700 font-bold leading-relaxed whitespace-pre-wrap text-sm">{passageModal.text}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionCard({ number, title, subtitle, color, onCopy, copied, children, theme = 'mono' }: {
  number: string; title: string; subtitle?: string; color: string;
  onCopy: () => void; copied: boolean; children: React.ReactNode; theme?: 'color' | 'mono';
}) {
  const isColor = theme === 'color';
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-lg overflow-hidden">
      <div className={`${isColor ? color : 'bg-slate-700'} px-5 py-2.5 flex items-center justify-between`}>
        <div className="flex items-center gap-3">
          <span className="font-black text-2xl leading-none text-white/70">{number}</span>
          <div>
            <h2 className="font-black text-lg leading-tight text-white">{title}</h2>
            {subtitle && <p className="font-bold text-sm mt-0.5 text-white/80">{subtitle}</p>}
          </div>
        </div>
        <button onClick={onCopy}
          className="no-print font-black text-xs px-3 py-1.5 rounded-xl transition-all active:scale-95 bg-white/20 hover:bg-white/30 text-white">
          {copied ? '✅ 복사됨' : '📋 복사'}
        </button>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

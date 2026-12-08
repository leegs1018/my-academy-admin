'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';

interface Academy {
  user_id: string;
  academy_name: string;
  email: string;
  academy_phone: string;
  mobile: string;
}

interface HistoryItem {
  id: string;
  category: 'exam' | 'mock_exam' | 'vocab_choice' | 'mock_workbook' | 'pdf' | 'draft';
  categoryLabel: string;
  created_at: string;
  title: string;
  subtitle: string;
  difficulty: string | null;
  questionPath: string | null;
  answerPath: string | null;
  isDraft?: boolean;
}

const CATEGORY_FILTERS: { key: HistoryItem['category'] | 'all'; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'exam', label: '실전변형(직접입력)' },
  { key: 'mock_exam', label: '실전변형(모의고사)' },
  { key: 'vocab_choice', label: '워크북(단어/문법)' },
  { key: 'mock_workbook', label: '워크북(모의고사)' },
  { key: 'pdf', label: '지문분석' },
  { key: 'draft', label: '미저장(복구대기)' },
];

const DIFF_LABELS: Record<string, string> = { a2: '최하', b1: '하', b2: '중', c1: '상', c2: '최상' };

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

export default function QuestionHistoryPage() {
  const [academies, setAcademies] = useState<Academy[]>([]);
  const [loadingAcademies, setLoadingAcademies] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Academy | null>(null);
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<HistoryItem['category'] | 'all'>('all');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [bulkDownloading, setBulkDownloading] = useState(false);

  useEffect(() => {
    fetch('/api/superadmin/academies')
      .then(r => r.json())
      .then(d => { setAcademies(d.academies || []); setLoadingAcademies(false); })
      .catch(() => setLoadingAcademies(false));
  }, []);

  const filteredAcademies = useMemo(() => {
    if (!search.trim()) return [];
    const q = search.trim();
    return academies.filter(a =>
      a.academy_name?.includes(q) || a.email?.includes(q) || a.academy_phone?.includes(q) || a.mobile?.includes(q)
    ).slice(0, 20);
  }, [academies, search]);

  const loadHistory = useCallback(async (academy: Academy) => {
    setSelected(academy);
    setLoadingHistory(true);
    setItems([]);
    try {
      const res = await fetch(`/api/superadmin/academy-history?academy_id=${academy.user_id}`);
      const data = await res.json() as { items?: HistoryItem[]; error?: string };
      setItems(data.items || []);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const filteredItems = useMemo(() =>
    categoryFilter === 'all' ? items : items.filter(i => i.category === categoryFilter),
    [items, categoryFilter]
  );

  const downloadPath = async (path: string, filename: string) => {
    const res = await fetch('/api/superadmin/history-download-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const json = await res.json() as { signedUrl?: string; error?: string };
    if (!res.ok || !json.signedUrl) throw new Error(json.error || '다운로드 링크 생성 실패');
    const blob = await fetch(json.signedUrl).then(r => r.blob());
    triggerDownload(blob, filename);
  };

  const downloadDraftPdf = async (draftId: string, kind: 'question' | 'answer', filename: string) => {
    const res = await fetch('/api/superadmin/draft-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftId, kind }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json.error || 'PDF 생성 실패');
    }
    const blob = await res.blob();
    triggerDownload(blob, filename);
  };

  const handleDownloadOne = async (item: HistoryItem, kind: 'question' | 'answer') => {
    setDownloadingId(`${item.id}_${kind}`);
    try {
      const suffix = kind === 'question' ? '문제' : '답안';
      const filename = `${selected?.academy_name || '이력'}_${item.title}_${suffix}.pdf`;
      if (item.isDraft) {
        await downloadDraftPdf(item.id, kind, filename);
      } else {
        const path = kind === 'question' ? item.questionPath : item.answerPath;
        if (!path) return;
        await downloadPath(path, filename);
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : '다운로드 실패');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    if (filteredItems.length === 0) return;
    setBulkDownloading(true);
    try {
      for (const item of filteredItems) {
        if (item.isDraft) {
          await downloadDraftPdf(item.id, 'question', `${selected?.academy_name || '이력'}_${item.title}_문제.pdf`);
          await new Promise(r => setTimeout(r, 500));
          await downloadDraftPdf(item.id, 'answer', `${selected?.academy_name || '이력'}_${item.title}_답안.pdf`);
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
        if (item.questionPath) {
          await downloadPath(item.questionPath, `${selected?.academy_name || '이력'}_${item.title}_문제.pdf`);
          await new Promise(r => setTimeout(r, 500));
        }
        if (item.answerPath) {
          await downloadPath(item.answerPath, `${selected?.academy_name || '이력'}_${item.title}_답안.pdf`);
          await new Promise(r => setTimeout(r, 500));
        }
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : '다운로드 중 오류가 발생했습니다.');
    } finally {
      setBulkDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-black text-white">📥 선생님 생성 이력 다운로드</h1>
        <p className="text-sm text-slate-500 mt-1 font-bold">팝업 차단·느린 PC 등으로 선생님이 직접 다운로드하지 못했을 때, 대신 받아서 전달하세요.</p>
      </div>

      {/* 학원 검색 */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-3">
        <input
          type="text"
          placeholder="학원명 / 이메일 / 전화번호로 검색..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          disabled={loadingAcademies}
          className="w-full bg-slate-800 border-2 border-slate-700 rounded-xl px-4 py-2.5 text-sm font-bold text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
        />
        {search.trim() && (
          <div className="border border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-800">
            {filteredAcademies.length === 0 && (
              <p className="px-4 py-3 text-sm font-bold text-slate-600">검색 결과 없음</p>
            )}
            {filteredAcademies.map(a => (
              <button
                key={a.user_id}
                onClick={() => { loadHistory(a); setSearch(''); }}
                className="w-full text-left px-4 py-2.5 hover:bg-slate-800/60 transition-all flex items-center justify-between"
              >
                <span className="font-black text-white text-sm">{a.academy_name || '(미설정)'}</span>
                <span className="text-xs text-slate-500 font-bold">{a.email} · {a.academy_phone || a.mobile || '-'}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <p className="text-lg font-black text-white">{selected.academy_name || '(미설정)'}</p>
              <p className="text-xs text-slate-500 font-bold">{selected.email} · {selected.academy_phone || selected.mobile || '-'}</p>
            </div>
            <button
              onClick={handleDownloadAll}
              disabled={bulkDownloading || filteredItems.length === 0}
              className="px-4 py-2 bg-indigo-600 text-white rounded-xl font-black text-sm hover:bg-indigo-700 disabled:opacity-50 transition-all"
            >
              {bulkDownloading ? '다운로드 중...' : `⬇️ 보이는 ${filteredItems.length}건 전체 다운로드`}
            </button>
          </div>

          <div className="flex gap-2 flex-wrap">
            {CATEGORY_FILTERS.map(f => (
              <button
                key={f.key}
                onClick={() => setCategoryFilter(f.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all ${
                  categoryFilter === f.key ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {loadingHistory ? (
            <p className="text-center py-10 text-slate-500 font-bold">불러오는 중...</p>
          ) : filteredItems.length === 0 ? (
            <p className="text-center py-10 text-slate-600 font-bold">생성 이력이 없습니다.</p>
          ) : (
            <div className="border border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-800/50">
                  <tr>
                    <th className="py-2 px-3 text-left font-black text-slate-500">유형</th>
                    <th className="py-2 px-3 text-left font-black text-slate-500">내용</th>
                    <th className="py-2 px-3 text-center font-black text-slate-500">난이도</th>
                    <th className="py-2 px-3 text-center font-black text-slate-500">생성일시</th>
                    <th className="py-2 px-3 text-center font-black text-slate-500">다운로드</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map(item => {
                    const d = new Date(item.created_at);
                    const dateStr = `${d.getFullYear().toString().slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                    return (
                      <tr key={item.id} className="border-t border-slate-800">
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded border ${item.isDraft ? 'bg-amber-900/40 text-amber-300 border-amber-700' : 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                            {item.isDraft ? '⚠️ ' : ''}{item.categoryLabel}
                          </span>
                        </td>
                        <td className="py-2 px-3">
                          <p className="font-black text-white">{item.title}</p>
                          {item.subtitle && <p className="text-xs text-slate-500 font-bold mt-0.5">{item.subtitle}</p>}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-slate-400 whitespace-nowrap">
                          {item.difficulty ? (DIFF_LABELS[item.difficulty] ?? item.difficulty) : '-'}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-slate-500 whitespace-nowrap">{dateStr}</td>
                        <td className="py-2 px-3">
                          <div className="flex gap-1.5 justify-center">
                            {(item.questionPath || item.isDraft) && (
                              <button
                                onClick={() => handleDownloadOne(item, 'question')}
                                disabled={downloadingId === `${item.id}_question`}
                                className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-700 rounded-lg text-xs font-black transition-all disabled:opacity-50"
                              >
                                {item.isDraft ? (downloadingId === `${item.id}_question` ? '생성 중...' : '🛠️ 문제 PDF 생성') : '⬇️ 문제'}
                              </button>
                            )}
                            {(item.answerPath || item.isDraft) && (
                              <button
                                onClick={() => handleDownloadOne(item, 'answer')}
                                disabled={downloadingId === `${item.id}_answer`}
                                className="px-2 py-1 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-black transition-all disabled:opacity-50"
                              >
                                {item.isDraft ? (downloadingId === `${item.id}_answer` ? '생성 중...' : '🛠️ 답안 PDF 생성') : '⬇️ 답안'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

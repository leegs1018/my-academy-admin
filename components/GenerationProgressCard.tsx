'use client';

import { Loader2 } from 'lucide-react';

export interface ProgressCardItem {
  label: string;
  status: 'pending' | 'active' | 'done' | 'error';
  rightText?: string;
}

interface GenerationProgressCardProps {
  icon?: string;
  title: string;
  subtitle?: string;
  percent: number;
  items?: ProgressCardItem[];
  footerNote?: string;
}

// AI 생성 작업의 진행 상황을 "전체 진행률 + 실제로 측정 가능한 단계별 상태"로 보여주는 카드.
// items는 페이지마다 실제 아키텍처에 맞는 단위로 넘긴다(예: 지문분석은 지문 1개당 1행,
// 문법 문제 생성은 생성/검증 단계당 1행) — 실제로 추적되지 않는 단계를 지어내지 않는다.
export default function GenerationProgressCard({ icon = '📄', title, subtitle, percent, items = [], footerNote }: GenerationProgressCardProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="bg-slate-900 text-white rounded-3xl p-5 text-left space-y-4 w-full">
      <div className="flex items-start gap-3">
        <span className="flex-shrink-0 w-9 h-9 rounded-xl bg-indigo-500/20 flex items-center justify-center text-lg">{icon}</span>
        <div className="min-w-0">
          <p className="font-black text-sm text-white">{title}</p>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5 truncate">{subtitle}</p>}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between text-xs font-black mb-1.5">
          <span className="text-slate-400">전체 진행률</span>
          <span className="text-indigo-400">{clamped}%</span>
        </div>
        <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
          <div className="h-full bg-indigo-500 rounded-full transition-all duration-300 ease-out" style={{ width: `${clamped}%` }} />
        </div>
      </div>

      {items.length > 0 && (
        <div className="space-y-2 pt-1 border-t border-slate-700/70 max-h-40 overflow-y-auto">
          {items.map((item, i) => (
            <div key={i} className="flex items-center justify-between gap-2 text-xs font-bold pt-2 first:pt-2">
              <span className="flex items-center gap-2 min-w-0">
                {item.status === 'done' && <span className="text-emerald-400 flex-shrink-0">✓</span>}
                {item.status === 'active' && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400 flex-shrink-0" />}
                {item.status === 'error' && <span className="text-rose-400 flex-shrink-0">✕</span>}
                {item.status === 'pending' && <span className="w-2 h-2 rounded-full bg-slate-600 inline-block flex-shrink-0" />}
                <span className={`truncate ${item.status === 'pending' ? 'text-slate-500' : 'text-slate-200'}`}>{item.label}</span>
              </span>
              {item.rightText && <span className="text-slate-400 flex-shrink-0">{item.rightText}</span>}
            </div>
          ))}
        </div>
      )}

      {footerNote && <p className="text-[11px] text-slate-500 text-center pt-1">{footerNote}</p>}
    </div>
  );
}

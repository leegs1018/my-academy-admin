'use client';

import { useEffect, useState, useRef } from 'react';
import { createClient } from '@supabase/supabase-js';
import Image from 'next/image';

const SECTIONS = [
  {
    title: '사업자 정보 / 문의처',
    fields: [
      { key: 'business_name',          label: '사업자명' },
      { key: 'business_number',        label: '사업자 등록번호' },
      { key: 'ceo_name',               label: '대표자명' },
      { key: 'company_address',        label: '사업장 소재지' },
      { key: 'customer_service_phone', label: '고객센터번호' },
      { key: 'privacy_manager_name',   label: '개인정보 보호 책임자' },
      { key: 'privacy_manager_phone',  label: '책임자 연락처' },
      { key: 'privacy_manager_email',  label: '책임자 이메일' },
    ],
  },
  {
    title: '무통장 입금 계좌 정보',
    fields: [
      { key: 'bank_name',     label: '은행명' },
      { key: 'bank_account',  label: '계좌번호' },
      { key: 'bank_holder',   label: '예금주' },
    ],
  },
  {
    title: '🔔 관리자 알림 설정',
    fields: [
      { key: 'admin_notify_phone', label: '알림 수신 번호 (예: 01012345678)' },
    ],
  },
  {
    title: '💬 카카오 알림톡 설정 (뿌리오)',
    fields: [
      { key: 'PPURIO_ACCOUNT',               label: '뿌리오 계정 아이디' },
      { key: 'PPURIO_API_KEY',               label: '뿌리오 API Key' },
      { key: 'PPURIO_SENDER_NUMBER',         label: 'SMS 발신번호 (뿌리오 등록번호)' },
      { key: 'KAKAO_SENDER_KEY',             label: '카카오 발신프로파일 키 (senderKey)' },
      { key: 'KAKAO_TEMPLATE_ARRIVAL_ID',   label: '등원 알림 템플릿 코드 (tplCode)' },
      { key: 'KAKAO_TEMPLATE_DEPARTURE_ID', label: '하원 알림 템플릿 코드 (tplCode)' },
      { key: 'KAKAO_TEMPLATE_GRADE_ID',     label: '성적 알림 템플릿 코드 (tplCode)' },
    ],
  },
  {
    title: '💬 카카오 알림톡 설정 (플랫폼 알림 — CON EDU 공식 채널)',
    fields: [
      { key: 'KAKAO_TEMPLATE_SIGNUP_ID',  label: '회원가입 완료 템플릿 코드 (tplCode)' },
      { key: 'KAKAO_TEMPLATE_CHARGE_ID',  label: 'CON 충전 완료 템플릿 코드 (tplCode)' },
      { key: 'KAKAO_TEMPLATE_INQUIRY_ID', label: '문의 답변 완료 템플릿 코드 (tplCode)' },
      { key: 'KAKAO_TEMPLATE_REPORT_ID',  label: '문제 신고 처리결과 템플릿 코드 (tplCode)' },
    ],
  },
];

export default function SiteSettingsPage() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoMsg, setLogoMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);


  useEffect(() => {
    const load = async () => {
      const client = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
      );
      const { data } = await client.from('site_settings').select('key, value');
      if (data) {
        const map: Record<string, string> = {};
        data.forEach((r: { key: string; value: string }) => { map[r.key] = r.value; });
        setValues(map);
      }
    };
    load();
  }, []);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = ['image/png', 'image/jpeg', 'image/ico', 'image/x-icon', 'image/svg+xml', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setLogoMsg('PNG, JPG, ICO, SVG, WEBP 파일만 업로드 가능합니다.');
      return;
    }

    setLogoUploading(true);
    setLogoMsg('');

    const form = new FormData();
    form.append('file', file);

    const res = await fetch('/api/superadmin/upload-logo', { method: 'POST', body: form });
    const data = await res.json();

    if (!res.ok || data.error) {
      setLogoMsg(`업로드 실패: ${data.error || '오류'}`);
      setLogoUploading(false);
      return;
    }

    setValues(prev => ({ ...prev, site_logo_url: data.url }));
    setLogoMsg('✅ 업로드 완료! 배포 후 반영됩니다.');
    setLogoUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch('/api/superadmin/site-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: values }),
      });
      if (res.ok) setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div className="mb-2">
        <h1 className="text-2xl font-black text-white mb-1">사이트 설정</h1>
        <p className="text-slate-400 font-medium text-sm">개인정보처리방침 및 CON 충전 안내에 표시될 정보를 관리합니다.</p>
      </div>

      {/* 사이트 파비콘 */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800">
          <h2 className="text-base font-black text-white">🖼️ 사이트 파비콘 (탭 아이콘)</h2>
          <p className="text-xs text-slate-400 mt-1">브라우저 탭, 즐겨찾기에 표시되는 아이콘입니다. PNG 32×32 권장</p>
        </div>
        <div className="p-6 flex items-center gap-6">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 border-2 border-slate-700 flex items-center justify-center overflow-hidden flex-shrink-0">
            {values.site_logo_url ? (
              <Image src={values.site_logo_url} alt="파비콘 미리보기" width={48} height={48} className="object-contain" unoptimized />
            ) : (
              <span className="text-2xl text-slate-600">🖼️</span>
            )}
          </div>
          <div className="flex-1">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/x-icon,image/svg+xml,image/webp"
              onChange={handleLogoUpload}
              className="hidden"
              id="logo-upload"
            />
            <label
              htmlFor="logo-upload"
              className={`inline-block px-5 py-2.5 rounded-xl font-black text-sm cursor-pointer transition-all ${
                logoUploading
                  ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {logoUploading ? '업로드 중...' : '파일 선택 및 업로드'}
            </label>
            {logoMsg && (
              <p className={`text-xs font-bold mt-2 ${logoMsg.startsWith('✅') ? 'text-green-400' : 'text-red-400'}`}>
                {logoMsg}
              </p>
            )}
            {values.site_logo_url && !logoMsg && (
              <p className="text-xs text-slate-500 mt-2 font-bold truncate max-w-sm">{values.site_logo_url}</p>
            )}
          </div>
        </div>
      </div>

      {SECTIONS.map(section => (
        <div key={section.title} className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800">
            <h2 className="text-base font-black text-white">{section.title}</h2>
          </div>
          <div className="p-6 space-y-5">
            {section.fields.map(f => (
              <div key={f.key}>
                <label className="block text-xs font-black text-slate-400 mb-1.5 uppercase tracking-wider">{f.label}</label>
                <input
                  type="text"
                  value={values[f.key] ?? ''}
                  onChange={e => setValues(prev => ({ ...prev, [f.key]: e.target.value }))}
                  className="w-full bg-slate-800 border border-slate-700 text-white font-medium text-sm px-4 py-3 rounded-xl focus:outline-none focus:border-indigo-500 placeholder-slate-600"
                />
              </div>
            ))}
            {section.title === '🔔 관리자 알림 설정' && (
              <div className="pt-2 space-y-3 border-t border-slate-800">
                {[
                  { key: 'notify_signup_sms', label: '가입 SMS 관리자 발송' },
                  { key: 'notify_inquiry_sms', label: '문의 SMS 관리자 발송' },
                ].map(toggle => {
                  const isOn = (values[toggle.key] ?? 'true') !== 'false';
                  return (
                    <div key={toggle.key} className="flex items-center justify-between">
                      <span className="text-sm font-black text-slate-300">{toggle.label}</span>
                      <button
                        type="button"
                        onClick={() => setValues(prev => ({ ...prev, [toggle.key]: isOn ? 'false' : 'true' }))}
                        className={`relative w-12 h-6 rounded-full transition-colors duration-200 ${isOn ? 'bg-indigo-600' : 'bg-slate-700'}`}
                      >
                        <span className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-all duration-200 ${isOn ? 'left-7' : 'left-1'}`} />
                      </button>
                    </div>
                  );
                })}
                <p className="text-xs text-slate-600 font-bold">※ OFF 시 수신 번호가 설정되어 있어도 문자가 발송되지 않습니다</p>
              </div>
            )}
          </div>
        </div>
      ))}

      <div className="flex items-center gap-4 pt-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-sm rounded-xl transition-all disabled:opacity-50"
        >
          {saving ? '저장 중...' : '저장'}
        </button>
        {saved && <p className="text-sm font-bold text-green-400">✅ 저장되었습니다</p>}
      </div>
    </div>
  );
}

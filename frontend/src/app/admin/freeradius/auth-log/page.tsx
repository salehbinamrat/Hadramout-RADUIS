'use client';

import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatWIB } from '@/lib/timezone';
import {
  ShieldCheck, ShieldX, Search, RefreshCw, Loader2, Activity,
} from 'lucide-react';
import { Pagination } from '@/components/Pagination';
import { useApiQuery } from '@/lib/api/hooks';

interface AuthLogEntry {
  id: number;
  username: string;
  reply: string;
  authdate: string;
}

interface AuthLogResponse {
  success: boolean;
  entries: AuthLogEntry[];
  total: number;
  stats: {
    acceptToday: number;
    rejectToday: number;
    totalAll: number;
  };
}

const PAGE_SIZE = 25;

export default function RadiusAuthLogPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [replyFilter, setReplyFilter] = useState('all');
  const [offset, setOffset] = useState(0);

  const { data, isLoading: loading, refetch, error: queryError } = useApiQuery<AuthLogResponse>(
    '/api/freeradius/auth-log',
    {
      params: { limit: PAGE_SIZE, offset, search, reply: replyFilter },
      staleTime: 30000,
    }
  );

  const entries = data?.entries || [];
  const total = data?.total || 0;
  const stats = data?.stats || { acceptToday: 0, rejectToday: 0, totalAll: 0 };
  const error = queryError || (data && !data.success) ? 'تعذر تحميل سجل المصادقة. أعد المحاولة.' : null;

  const handleSearch = () => {
    setOffset(0);
    setSearch(searchInput.trim());
  };

  const handleReplyChange = (value: string) => {
    setOffset(0);
    setReplyFilter(value);
  };

  const handleRefresh = () => {
    refetch();
  };

  return (
    <div dir="rtl" className="p-4 md:p-6 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><ShieldCheck className="h-5 w-5" /></span>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">
              {t('dashboard.radiusAuthLog') || 'سجل مصادقة راديوس'}
            </h1>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">
            يعرض السجل المصادقة التي يعالجها FreeRADIUS فقط. لا تظهر هنا مصادقة حسابات الهوتسبوت وPPPoE المحلية على الراوتر؛ تظهر جلساتها في قائمة الجلسات. يحتفظ النظام بالسجل لمدة 30 يوماً.
          </p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 text-muted-foreground transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          تحديث
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-card rounded-lg border border-gray-200 dark:border-white/10 p-3">
          <div className="flex items-center gap-2 mb-1">
            <ShieldCheck className="w-4 h-4 text-green-500" />
            <span className="text-xs text-muted-foreground">المقبولة اليوم</span>
          </div>
          <p className="text-lg font-bold text-green-500 dark:text-green-400">{error || !data?.success ? '—' : stats.acceptToday.toLocaleString('en-US')}</p>
        </div>
        <div className="bg-card rounded-lg border border-gray-200 dark:border-white/10 p-3">
          <div className="flex items-center gap-2 mb-1">
            <ShieldX className="w-4 h-4 text-red-500" />
            <span className="text-xs text-muted-foreground">المرفوضة اليوم</span>
          </div>
          <p className="text-lg font-bold text-red-500 dark:text-red-400">{error || !data?.success ? '—' : stats.rejectToday.toLocaleString('en-US')}</p>
        </div>
        <div className="bg-card rounded-lg border border-gray-200 dark:border-white/10 p-3">
          <div className="flex items-center gap-2 mb-1">
            <Activity className="w-4 h-4 text-brand-500" />
            <span className="text-xs text-muted-foreground">إجمالي المحاولات</span>
          </div>
          <p className="text-lg font-bold text-foreground">{error || !data?.success ? '—' : stats.totalAll.toLocaleString('en-US')}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={replyFilter}
          onChange={(e) => handleReplyChange(e.target.value)}
          className="px-3 py-1.5 text-xs rounded-md border border-gray-200 dark:border-white/10 bg-card text-muted-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
        >
          <option value="all">الكل</option>
          <option value="accept">مقبولة (Access-Accept)</option>
          <option value="reject">مرفوضة (Access-Reject)</option>
        </select>
        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="absolute start-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              placeholder="البحث باسم المستخدم..."
              className="ps-7 pe-3 py-1.5 text-xs rounded-md border border-gray-200 dark:border-white/10 bg-card text-muted-foreground placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-brand-500 w-64"
            />
          </div>
          <button
            onClick={handleSearch}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-brand-500 hover:brightness-110 text-white transition-colors"
          >
            بحث
          </button>
        </div>
        <div className="ms-auto text-xs text-muted-foreground">
          {loading ? 'جارٍ التحميل...' : error ? 'العدد غير متاح' : `${total.toLocaleString('en-US')} سجل`}
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-md p-3 text-xs text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-card rounded-lg border border-gray-200 dark:border-white/10 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ao-table w-full text-xs">
            <thead className="bg-gray-50 dark:bg-white/5 text-muted-foreground uppercase tracking-wide">
              <tr>
                <th className="px-3 py-2 text-start font-medium">الوقت</th>
                <th className="px-3 py-2 text-start font-medium">اسم المستخدم</th>
                <th className="px-3 py-2 text-start font-medium">النتيجة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-white/5">
              {loading ? (
                <tr>
                  <td colSpan={3} className="px-3 py-8 text-center text-gray-400">
                    <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                  </td>
                </tr>
              ) : error ? (
                <tr><td colSpan={3} className="px-3 py-8 text-center">تعذر عرض السجلات.</td></tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-3 py-8 text-center text-gray-400">
                    لا توجد سجلات مصادقة
                  </td>
                </tr>
              ) : (
                entries.map((entry) => {
                  const isAccepted = entry.reply === 'Access-Accept';
                  const isRejected = entry.reply === 'Access-Reject';
                  return (
                    <tr key={entry.id} className="hover:bg-gray-50 dark:hover:bg-white/5">
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {formatWIB(entry.authdate, 'dd/MM/yyyy, HH:mm:ss')}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-foreground">
                        <bdi dir="ltr">{entry.username}</bdi>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium ${
                          isAccepted
                            ? 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-400'
                            : isRejected ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400' : 'bg-muted text-muted-foreground'
                        }`}>
                          {isAccepted ? <ShieldCheck className="w-3 h-3" /> : isRejected ? <ShieldX className="w-3 h-3" /> : <Activity className="w-3 h-3" />}
                          {isAccepted ? 'مقبولة' : isRejected ? 'مرفوضة' : 'نتيجة غير معروفة'} <bdi dir="ltr">{entry.reply}</bdi>
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-3 py-2 border-t border-gray-100 dark:border-white/5">
          <Pagination
            page={Math.floor(offset / PAGE_SIZE) + 1}
            totalPages={Math.ceil(total / PAGE_SIZE)}
            total={total}
            limit={PAGE_SIZE}
            onPageChange={(p) => setOffset((p - 1) * PAGE_SIZE)}
            disabled={loading}
            alwaysVisible
          />
        </div>
      </div>
    </div>
  );
}

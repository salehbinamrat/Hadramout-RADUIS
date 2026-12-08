'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle, RefreshCw, Wifi, ArrowLeft, ShieldCheck } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { formatWIB } from '@/lib/timezone';
import { showError } from '@/lib/sweetalert';

interface Alert {
  id: string;
  oltId: string | null;
  onuId: string | null;
  alertType: string;
  severity: string;
  message: string;
  isResolved: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
  olt: { id: string; name: string; ipAddress: string } | null;
  onu: {
    id: string; serialNumber: string | null; macAddress: string | null;
    frame: number; slot: number; port: number; onuId: number;
    customer: { username: string; name: string; phone: string } | null;
  } | null;
}

const ALERT_TYPE_LABEL: Record<string, string> = {
  olt_offline:      'OLT غير متصل',
  olt_high_temp:    'ارتفاع الحرارة',
  onu_offline:      'ONU غير متصل',
  low_signal:       'ضعف الإشارة',
  high_errors:      'ارتفاع الأخطاء',
  dying_gasp:       'انقطاع تغذية الجهاز',
  unauthorized_onu: 'ONU غير مصرح به',
};

function relativeTime(dateStr: string): string {
  const diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (!Number.isFinite(diff)) return '—';
  if (diff < 0) return formatWIB(dateStr, 'dd/MM/yyyy HH:mm');
  if (diff < 60) return `${diff} ثانية مضت`;
  if (diff < 3600) return `${Math.floor(diff / 60)} دقيقة مضت`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ساعة مضت`;
  return formatWIB(dateStr, 'dd/MM HH:mm');
}

export default function OLTAlertsPage() {
  const queryClient = useQueryClient();
  const [severityFilter, setSeverityFilter] = useState('all');
  const [resolvedFilter, setResolvedFilter] = useState('false');
  const [typeFilter, setTypeFilter] = useState('all');
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolvingAll, setResolvingAll] = useState(false);

  // ─── React Query: Alerts (filters) ───────────────────────────────────────────
  const alertParams: Record<string, unknown> = {
    resolved: resolvedFilter !== 'all' ? resolvedFilter : undefined,
    severity: severityFilter !== 'all' ? severityFilter : undefined,
    type: typeFilter !== 'all' ? typeFilter : undefined,
    limit: 100,
  };
  const { data: alertsData, isLoading: loading, error: loadError, refetch: refetchAlerts } = useApiQuery<{ alerts?: Alert[] }>(
    '/api/olt/alerts',
    { params: alertParams, staleTime: 30000 }
  );
  const validList = Array.isArray(alertsData?.alerts);
  const alerts = validList && !loadError ? alertsData?.alerts ?? [] : [];

  const invalidateAlerts = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/olt/alerts') });
  };

  const handleResolve = async (alertId: string) => {
    setResolving(alertId);
    try {
      await apiAdmin(`/api/olt/alerts/${alertId}`, { method: 'PUT' });
      invalidateAlerts();
    } catch (e) {
      console.error('Failed to resolve alert', e);
      showError(e instanceof Error ? e.message : 'تعذر معالجة التنبيه');
    } finally {
      setResolving(null);
    }
  };

  const handleResolveAll = async () => {
    const unresolved = alerts.filter((a) => !a.isResolved);
    if (!unresolved.length) return;
    setResolvingAll(true);
    const outcomes = await Promise.allSettled(
      unresolved.map((a) => apiAdmin(`/api/olt/alerts/${a.id}`, { method: 'PUT' }))
    );
    invalidateAlerts();
    const failures = outcomes.filter(r => r.status === 'rejected').length;
    if (failures) showError('تعذر تأكيد معالجة ' + failures + ' تنبيه. راجع القائمة بعد التحديث.');
    setResolvingAll(false);
  };

  const unresolvedCount = alerts.filter((a) => !a.isResolved).length;
  const criticalCount = alerts.filter((a) => a.severity === 'critical' && !a.isResolved).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-6 w-6 animate-spin text-brand-500" />
      </div>
    );
  }

  if (loadError || !validList) return <div dir="rtl" role="alert" className="ao-card p-4 space-y-2"><p>تعذر تحميل تنبيهات OLT؛ لا يمكن تأكيد حالة الأجهزة.</p><button type="button" onClick={() => void refetchAlerts()} className="underline">إعادة المحاولة</button></div>;

  const warningCount = alerts.filter((a) => a.severity === 'warning' && !a.isResolved).length;
  const resolvedCount = alerts.filter((a) => a.isResolved).length;

  return (
    <div dir="rtl" className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/admin/olt/monitoring">
            <button className="inline-flex items-center px-2 py-1.5 text-xs border border-border bg-card hover:bg-accent rounded text-muted-foreground">
              <ArrowLeft className="h-3 w-3 me-1" />
              المراقبة
            </button>
          </Link>
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><AlertCircle className="h-5 w-5" /></span>
              تنبيهات OLT
            </h1>
            <p className="text-xs text-muted-foreground">
              {unresolvedCount > 0
                ? <>{unresolvedCount} تنبيه نشط{criticalCount > 0 && <span className="text-red-600 font-semibold"> - {criticalCount} حرج</span>}</>
                : 'لا توجد تنبيهات غير معالجة ضمن النتائج الحالية'}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          {unresolvedCount > 1 && (
            <button
              onClick={handleResolveAll}
              disabled={resolving !== null || resolvingAll}
              className="inline-flex items-center px-3 py-1.5 text-xs bg-brand-500 hover:brightness-110 text-white rounded disabled:opacity-60"
            >
              <ShieldCheck className={`h-3 w-3 me-1 ${resolvingAll ? 'animate-pulse' : ''}`} />
              معالجة التنبيهات المعروضة ({unresolvedCount})
            </button>
          )}
          <button
            onClick={() => refetchAlerts()}
            className="inline-flex items-center px-3 py-1.5 text-xs border border-border bg-card hover:bg-accent rounded text-muted-foreground"
          >
            <RefreshCw className="h-3 w-3 me-1" />
            تحديث
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className={`rounded-lg border p-3 ${
          criticalCount > 0 ? 'bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-800' : 'bg-card border-border'
        }`}>
          <p className="text-xs font-medium text-muted-foreground">حرج</p>
          <p className={`text-2xl font-bold ${criticalCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>{criticalCount}</p>
          <p className="text-[11px] text-slate-400">نشط</p>
        </div>
        <div className={`rounded-lg border p-3 ${
          warningCount > 0 ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800' : 'bg-card border-border'
        }`}>
          <p className="text-xs font-medium text-muted-foreground">تحذير</p>
          <p className={`text-2xl font-bold ${warningCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'}`}>{warningCount}</p>
          <p className="text-[11px] text-slate-400">نشط</p>
        </div>
        <div className="bg-card rounded-lg border border-border p-3">
          <p className="text-xs font-medium text-muted-foreground">إجمالي المعروض</p>
          <p className="text-2xl font-bold text-foreground">{alerts.length}</p>
          <p className="text-[11px] text-slate-400">حسب التصفية (حتى 100)</p>
        </div>
        <div className="bg-card rounded-lg border border-border p-3">
          <p className="text-xs font-medium text-muted-foreground">تمت المعالجة</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{resolvedCount}</p>
          <p className="text-[11px] text-slate-400">تمت المعالجة</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-card rounded-lg border border-border p-3">
        <div className="flex flex-wrap gap-2">
          <select
            value={resolvedFilter}
            onChange={(e) => setResolvedFilter(e.target.value)}
            className="px-2 py-1.5 text-xs border border-border rounded bg-white dark:bg-slate-950 text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            <option value="all">جميع التنبيهات</option>
            <option value="false">غير معالجة</option>
            <option value="true">تمت المعالجة</option>
          </select>
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="px-2 py-1.5 text-xs border border-border rounded bg-white dark:bg-slate-950 text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            <option value="all">جميع درجات الخطورة</option>
            <option value="critical">حرج</option>
            <option value="warning">تحذير</option>
            <option value="info">معلومة</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-2 py-1.5 text-xs border border-border rounded bg-white dark:bg-slate-950 text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            <option value="all">جميع الأنواع</option>
            <option value="olt_offline">OLT غير متصل</option>
            <option value="olt_high_temp">ارتفاع الحرارة</option>
            <option value="onu_offline">ONU غير متصل</option>
            <option value="low_signal">ضعف الإشارة</option>
            <option value="high_errors">ارتفاع الأخطاء</option>
            <option value="dying_gasp">انقطاع تغذية الجهاز</option>
            <option value="unauthorized_onu">ONU غير مصرح به</option>
          </select>
        </div>
      </div>

      {/* Alert List */}
      <div className="space-y-2">
        {alerts.length === 0 ? (
          <div className="bg-card rounded-lg border border-border p-6 sm:p-12 text-center">
            <CheckCircle className="h-10 w-10 sm:h-12 sm:w-12 text-emerald-400 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground font-medium">لا توجد تنبيهات مطابقة</p>
            <p className="text-xs text-muted-foreground/70">لا تعني هذه النتيجة أن جميع الأجهزة تعمل بصورة طبيعية.</p>
          </div>
        ) : (
          alerts.map((alert) => {
            const borderAccent = alert.isResolved
              ? 'border-l-slate-300 dark:border-l-slate-700'
              : alert.severity === 'critical'
                ? 'border-l-red-500'
                : alert.severity === 'warning'
                  ? 'border-l-amber-400'
                  : 'border-l-blue-400';

            return (
              <div
                key={alert.id}
                className={`bg-card rounded-lg border border-border border-l-4 ${borderAccent} p-3 ${alert.isResolved ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 flex-1 min-w-0">
                    <div className="mt-0.5 flex-shrink-0">
                      {alert.isResolved
                        ? <CheckCircle className="h-4 w-4 text-emerald-500" />
                        : alert.severity === 'critical'
                          ? <AlertCircle className="h-4 w-4 text-red-500" />
                          : <AlertCircle className="h-4 w-4 text-amber-500" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                        <span className="text-xs font-semibold text-foreground">
                          {ALERT_TYPE_LABEL[alert.alertType] ?? alert.alertType}
                        </span>
                        <span className={`px-1.5 py-0.5 text-[11px] rounded font-bold uppercase ${
                          alert.severity === 'critical'
                            ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400'
                            : alert.severity === 'warning'
                              ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400'
                              : 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                        }`}>
                          {({ critical: 'حرج', warning: 'تحذير', info: 'معلومة' } as Record<string, string>)[alert.severity] ?? alert.severity}
                        </span>
                        {alert.isResolved && (
                          <span className="px-1.5 py-0.5 text-[11px] rounded bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400">
                            ✓ تمت المعالجة
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{alert.message}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[11px] text-muted-foreground">
                        {alert.olt && (
                          <span className="flex items-center gap-0.5">
                            <Wifi className="h-2.5 w-2.5" />
                            <Link href={`/admin/olt/${alert.olt.id}`} className="hover:text-brand-500 dark:hover:text-brand-400">
                              {alert.olt.name}
                            </Link>
                            <span className="font-mono">({alert.olt.ipAddress})</span>
                          </span>
                        )}
                        {alert.onu && (
                          <span>
                            ONU: {alert.onu.serialNumber ?? `${alert.onu.frame}/${alert.onu.slot}/${alert.onu.port}:${alert.onu.onuId}`}
                            {alert.onu.customer && (
                              <span className="ms-1 text-blue-600 dark:text-blue-400 font-medium">({alert.onu.customer.name})</span>
                            )}
                          </span>
                        )}
                        <span title={new Date(alert.createdAt).toLocaleString('ar-YE-u-nu-latn')}>{relativeTime(alert.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  {!alert.isResolved && (
                    <button
                      onClick={() => handleResolve(alert.id)}
                      disabled={resolving !== null || resolvingAll}
                      className="inline-flex items-center px-2 py-1 text-[11px] border border-border bg-card hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-700 rounded text-muted-foreground hover:text-emerald-700 dark:hover:text-emerald-400 disabled:opacity-50 flex-shrink-0 transition-colors"
                    >
                      {resolving === alert.id
                        ? <RefreshCw className="h-3 w-3 animate-spin" />
                        : <><CheckCircle className="h-3 w-3 me-1" />تمت المعالجة</>}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

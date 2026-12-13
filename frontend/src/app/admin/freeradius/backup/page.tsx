'use client';

import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { formatWIB } from '@/lib/timezone';
import {
    Archive, RefreshCw, Play, CheckCircle, XCircle,
    Loader2, Terminal, HardDrive, Clock, Download, RotateCcw,
    Upload, Server,
} from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { apiAdmin, ApiError } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface BackupFile {
    name: string;
    size: number;
    createdAt: string;
}

interface BackupDataResponse {
    log?: string;
    backups?: BackupFile[];
}

interface RestoreResponse {
    success: boolean;
    log?: string;
    error?: string;
    restored?: number;
    safetyBackup?: string;
}

/** The server's restore result, also when it answered with an error status. */
function restoreResultOf(e: unknown): RestoreResponse | null {
    if (e instanceof ApiError && e.body && typeof e.body === 'object' && 'log' in e.body) return e.body as RestoreResponse;
    return null;
}

interface UploadResponse {
    savedAs: string;
}

function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string) {
    return formatWIB(iso, 'dd/MM/yyyy HH:mm');
}

export default function FreeRADIUSBackupPage() {
    const { addToast, confirm } = useToast();
    const queryClient = useQueryClient();
    const backupQueryKey = buildQueryKey('/api/admin/system/freeradius-backup');

    const [running, setRunning] = useState(false);
    const operationLock = useRef(false);
    const [log, setLog] = useState('');
    const [restoring, setRestoring] = useState<string | null>(null);
    const [restoreLog, setRestoreLog] = useState<{ file: string; log: string; ok: boolean } | null>(null);
    const [uploading, setUploading] = useState(false);
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const fileInputId = useId();
    const logRef = useRef<HTMLPreElement>(null);

    // ─── React Query: Backup data (log + backup list) ────────────────────────────
    const { data: backupData, refetch, error: backupError, isLoading: loadingBackups } = useApiQuery<BackupDataResponse>('/api/admin/system/freeradius-backup', {
        staleTime: 0, // always refetch for live log
    });

    const backups = backupData?.backups || [];

    // Sync log and scroll to bottom when data changes
    useEffect(() => {
        if (backupData?.log !== undefined) setLog(backupData.log);
        requestAnimationFrame(() => {
            if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
        });
    }, [backupData]);

    const fetchData = useCallback(async () => {
        try {
            await refetch();
        } catch (e: unknown) { /* the list stays as it was */ console.warn('Failed to fetch backup data:', e); }
    }, [refetch]);

    const handleBackup = async () => {
        if (operationLock.current) return;
        operationLock.current = true;
        try {
        if (!await confirm({
            title: 'إنشاء نسخة احتياطية للإعدادات؟',
            message: 'ستحفظ إعدادات FreeRADIUS في أرشيف tar.gz محلي على الخادم دون إرسالها إلى GitHub.',
            confirmText: 'إنشاء نسخة احتياطية',
            cancelText: 'إلغاء',
            variant: 'warning',
        })) return;

        setRunning(true);
        setLog('');
        try {
            const res = await apiAdmin<{ success: boolean; file?: string; log?: string }>('/api/admin/system/freeradius-backup', { method: 'POST' });
            if (res?.log) setLog(res.log);
            if (res?.success !== true || !res.file) throw new Error('لم يؤكد الخادم إنشاء النسخة الاحتياطية.');
            addToast({ type: 'success', title: 'اكتمل النسخ الاحتياطي', description: res?.file, duration: 3000 });
        } catch (e: unknown) {
            const body = e instanceof ApiError ? (e.body as { log?: string; error?: string } | undefined) : undefined;
            if (body?.log) setLog(body.log);
            addToast({ type: 'error', title: 'تعذر النسخ الاحتياطي', description: body?.error || (e instanceof Error ? e.message : String(e)) });
        } finally {
            setRunning(false);
            fetchData();
        }
        } finally { operationLock.current = false; }
    };

    const handleDownload = (file: string) => {
        window.location.href = `/api/admin/system/freeradius-backup/download?file=${encodeURIComponent(file)}`;
    };

    const handleRestore = async (file: string) => {
        if (operationLock.current) return;
        operationLock.current = true;
        try {
        if (!await confirm({
            title: `استعادة النسخة ${file}؟`,
            message: 'تُحفظ الإعدادات الحالية أولاً، ثم تُستعاد النسخة المحددة. عند رفض الإعدادات يُعاد الملف السابق. تبقى بيانات اتصال قاعدة البيانات وعنوان API المحلي. قد تتأثر المصادقة مؤقتاً أثناء إعادة تشغيل الخدمة.',
            confirmText: 'استعادة',
            cancelText: 'إلغاء',
            variant: 'danger',
        })) return;

        setRestoring(file);
        setRestoreLog(null);
        try {
            const data = await apiAdmin<RestoreResponse>('/api/admin/system/freeradius-backup/restore', {
                method: 'POST',
                body: JSON.stringify({ file }),
            });
            setRestoreLog({ file, log: data.log || data.error || '-', ok: data.success });
            if (data.success) {
                addToast({ type: 'success', title: 'نجحت الاستعادة', description: `عدد الملفات المستعادة: ${data.restored ?? 'غير متاح'}`, duration: 4000 });
            } else {
                addToast({ type: 'error', title: 'تعذرت الاستعادة', description: data.error || 'راجع سجل العملية أدناه' });
            }
        } catch (e: unknown) {
            const data = restoreResultOf(e);
            const msg = data?.error || (e instanceof Error ? e.message : String(e));
            setRestoreLog({ file, log: data?.log || msg, ok: false });
            addToast({ type: 'error', title: 'تعذرت الاستعادة', description: msg });
        } finally {
            setRestoring(null);
            fetchData();
        }
        } finally { operationLock.current = false; }
    };

    const handleUploadRestore = async () => {
        if (!uploadFile || uploadFile.size === 0 || uploadFile.size > 10 * 1024 * 1024 || !uploadFile.name.toLowerCase().endsWith('.tar.gz') || operationLock.current) return;
        operationLock.current = true;
        try {
        if (!await confirm({
            title: 'رفع واستعادة إعدادات من خادم آخر؟',
            message: `سيُرفع الملف "${uploadFile.name}" لاستعادة إعدادات FreeRADIUS فقط. تحفظ الإعدادات الحالية أولاً وتُعاد عند رفض النسخة. تبقى بيانات اتصال الخادم الحالي. قد تتوقف المصادقة مؤقتاً أثناء إعادة التشغيل.`,
            confirmText: 'رفع واستعادة',
            cancelText: 'إلغاء',
            variant: 'danger',
        })) return;

        setUploading(true);
        setRestoreLog(null);
        try {
            // Step 1: upload
            const form = new FormData();
            form.append('file', uploadFile);
            const upData = await apiAdmin<UploadResponse>('/api/admin/system/freeradius-backup/upload', {
                method: 'POST',
                body: form,
            });
            const savedAs: string = upData.savedAs;
            if (typeof savedAs !== 'string' || !savedAs) throw new Error('لم يؤكد الخادم اسم الملف المرفوع.');
            addToast({ type: 'info', title: 'اكتمل الرفع', description: `حُفظ باسم ${savedAs}`, duration: 2000 });

            // Step 2: restore
            const restData = await apiAdmin<RestoreResponse>('/api/admin/system/freeradius-backup/restore', {
                method: 'POST',
                body: JSON.stringify({ file: savedAs }),
            });
            setRestoreLog({ file: savedAs, log: restData.log || restData.error || '-', ok: restData.success });
            if (restData.success) {
                addToast({ type: 'success', title: 'نجحت الاستعادة', description: `عدد الملفات المستعادة: ${restData.restored ?? 'غير متاح'}`, duration: 4000 });
                setUploadFile(null);
                queryClient.invalidateQueries({ queryKey: backupQueryKey });
            } else {
                addToast({ type: 'error', title: 'تعذرت الاستعادة', description: restData.error || 'راجع سجل العملية أدناه' });
            }
        } catch (e: unknown) {
            const data = restoreResultOf(e);
            const msg = data?.error || (e instanceof Error ? e.message : String(e));
            if (data?.log) setRestoreLog({ file: uploadFile.name, log: data.log, ok: false });
            addToast({ type: 'error', title: 'تعذرت العملية', description: msg });
        } finally {
            setUploading(false);
            fetchData();
        }
        } finally { operationLock.current = false; }
    };

    const isDone = log.includes('BACKUP_FILE:') || log.includes('not found') || log.includes('ERROR') || log.includes('✘');
    const isSuccess = log.includes('BACKUP_FILE:');

    return (
        <div dir="rtl" className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
                        <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Archive className="h-5 w-5" /></span>
                        النسخ الاحتياطي واستعادة إعدادات FreeRADIUS
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1">
                        أرشيف إعدادات FreeRADIUS للاستعادة أو النقل بين الخوادم. هذه الوظائف مخصصة للمدير العام، وليست لتحديث البرنامج أو استعادة قاعدة البيانات.
                    </p>
                </div>
                <button
                    onClick={handleBackup}
                    disabled={running || !!restoring || uploading}
                    className="flex items-center gap-2 px-4 py-2 ao-gradient-primary text-white rounded-xl hover:brightness-110 transition-colors disabled:opacity-50 disabled:cursor-not-allowed font-medium whitespace-nowrap truncate overflow-hidden"
                >
                    {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                    {running ? 'جارٍ إنشاء النسخة...' : 'إنشاء نسخة احتياطية'}
                </button>
            </div>

            {/* Info Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-card rounded-xl border border-border p-4 flex items-center gap-3">
                    <div className="p-2 bg-blue-500/10 rounded-lg"><Terminal className="w-5 h-5 text-blue-500" /></div>
                    <div>
                        <p className="text-xs text-muted-foreground">المصدر</p>
                        <p className="text-xs font-mono font-medium text-foreground">/etc/freeradius/3.0/</p>
                    </div>
                </div>
                <div className="bg-card rounded-xl border border-border p-4 flex items-center gap-3">
                    <div className="p-2 bg-primary/10 rounded-lg"><HardDrive className="w-5 h-5 text-primary" /></div>
                    <div>
                        <p className="text-xs text-muted-foreground">مكان الحفظ</p>
                        <p className="text-xs font-mono font-medium text-foreground break-all">/var/data/salfanet/backups/freeradius/</p>
                    </div>
                </div>
                <div className="bg-card rounded-xl border border-border p-4 flex items-center gap-3">
                    <div className="p-2 bg-amber-500/10 rounded-lg"><Clock className="w-5 h-5 text-amber-500" /></div>
                    <div>
                        <p className="text-xs text-muted-foreground">عدد النسخ</p>
                        <p className="text-sm font-bold text-foreground">{backupError || loadingBackups ? '—' : backups.length} ملف</p>
                    </div>
                </div>
            </div>

            {/* Backup List */}
            <div className="ao-card overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-muted/20 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <Archive className="w-4 h-4 text-primary" />
                        قائمة النسخ الاحتياطية
                    </h2>
                    <button onClick={fetchData} className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors" title="تحديث البيانات">
                        <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                </div>

                {backupError ? (
                    <div role="alert" className="p-4 text-destructive">تعذر تحميل قائمة النسخ الاحتياطية. أعد تحديث البيانات.</div>
                ) : loadingBackups ? (
                    <div className="p-4 text-muted-foreground">جارٍ تحميل النسخ الاحتياطية...</div>
                ) : backups.length === 0 ? (
                    <div className="p-4 sm:p-8 text-center text-muted-foreground text-sm">
                        لا توجد نسخ احتياطية. اضغط على إنشاء نسخة احتياطية للبدء.
                    </div>
                ) : (
                    <div className="divide-y divide-border">
                        {backups.map(b => (
                            <div key={b.name} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-muted/30 transition-colors">
                                <div className="flex items-center gap-3 min-w-0">
                                    <Archive className="w-4 h-4 text-primary flex-shrink-0" />
                                    <div className="min-w-0">
                                        <p className="text-sm font-mono text-foreground truncate">{b.name}</p>
                                        <p className="text-xs text-muted-foreground">{formatDate(b.createdAt)} · {formatBytes(b.size)}</p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0 ms-7 sm:ms-0">
                                    <button
                                        onClick={() => handleDownload(b.name)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 rounded-lg transition-colors"
                                    >
                                        <Download className="w-3.5 h-3.5" />
                                        تنزيل
                                    </button>
                                    <button
                                        onClick={() => handleRestore(b.name)}
                                        disabled={running || !!restoring || uploading || !!backupError}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 rounded-lg transition-colors disabled:opacity-50"
                                    >
                                        {restoring === b.name
                                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            : <RotateCcw className="w-3.5 h-3.5" />
                                        }
                                        استعادة
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Restore Result */}
            {restoreLog && (
                <div className={`bg-card rounded-xl border overflow-hidden ${restoreLog.ok ? 'border-green-500/30' : 'border-red-500/30'}`}>
                    <div className={`px-4 py-3 border-b flex items-center gap-2 ${restoreLog.ok ? 'border-green-500/30 bg-green-500/5' : 'border-red-500/30 bg-red-500/5'}`}>
                        {restoreLog.ok
                            ? <><CheckCircle className="w-4 h-4 text-green-500" /><span className="text-sm font-semibold text-green-600">نجحت الاستعادة</span></>
                            : <><XCircle className="w-4 h-4 text-red-500" /><span className="text-sm font-semibold text-red-600">تعذرت الاستعادة</span></>
                        }
                        <span className="text-xs text-muted-foreground ms-auto font-mono">{restoreLog.file}</span>
                    </div>
                    <pre dir="ltr" className="p-4 text-xs font-mono text-foreground bg-background/50 max-h-[200px] overflow-y-auto whitespace-pre-wrap leading-relaxed custom-scrollbar">
                        {restoreLog.log}
                    </pre>
                </div>
            )}

            {/* Restore from other VPS - Upload section */}
            <div className="ao-card overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-muted/20 flex items-center gap-2">
                    <Server className="w-4 h-4 text-primary" />
                    <h2 className="text-sm font-semibold text-foreground">استعادة إعدادات من خادم آخر</h2>
                </div>
                <div className="p-4 space-y-3">
                    <p className="text-xs text-muted-foreground">
                        ارفع نسخة إعدادات موثوقة بصيغة <span dir="ltr" className="font-mono bg-muted px-1 rounded">.tar.gz</span> من تثبيت آخر. هذا ليس مسار تحديث البرنامج.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                        <label
                            htmlFor={fileInputId}
                            className="flex-1 flex items-center gap-2 px-3 py-2 border border-dashed border-border rounded-lg cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors"
                        >
                            <Upload className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                            <span className="text-sm text-muted-foreground truncate">
                                {uploadFile ? uploadFile.name : 'اختر نسخة الإعدادات (.tar.gz)…'}
                            </span>
                        </label>
                        <input
                            id={fileInputId}
                            type="file"
                            accept=".tar.gz,application/gzip,application/x-gzip"
                            className="hidden"
                            onChange={e => setUploadFile(e.target.files?.[0] ?? null)}
                            disabled={uploading}
                        />
                        <button
                            onClick={handleUploadRestore}
                            disabled={!uploadFile || uploadFile.size === 0 || uploadFile.size > 10 * 1024 * 1024 || !uploadFile.name.toLowerCase().endsWith('.tar.gz') || uploading || running || !!restoring}
                            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
                        >
                            {uploading
                                ? <Loader2 className="w-4 h-4 animate-spin" />
                                : <RotateCcw className="w-4 h-4" />
                            }
                            {uploading ? 'جارٍ التنفيذ…' : 'رفع واستعادة'}
                        </button>
                    </div>
                    {uploadFile && (
                        <p className="text-xs text-muted-foreground">
                            الحجم: {formatBytes(uploadFile.size)}
                            {uploadFile.size > 10 * 1024 * 1024 && (
                                <span className="ms-2 text-red-500 font-medium">يتجاوز الحد الأقصى 10 ميغابايت</span>
                            )}
                        </p>
                    )}
                </div>
            </div>

            {/* Backup Log */}
            <div className="ao-card overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-muted/20 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <Terminal className="w-4 h-4 text-primary" />
                        سجل النسخ الاحتياطي
                    </h2>
                    <div className="flex items-center gap-2">
                        {isDone && (
                            isSuccess
                                ? <span className="flex items-center gap-1 text-xs text-green-500 font-medium"><CheckCircle className="w-3.5 h-3.5" /> اكتمل</span>
                                : log ? <span className="flex items-center gap-1 text-xs text-red-500 font-medium"><XCircle className="w-3.5 h-3.5" /> فشل</span> : null
                        )}
                        <button onClick={fetchData} disabled={running || !!restoring || uploading} className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors disabled:opacity-50" title="تحديث البيانات">
                            <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                    </div>
                </div>
                <pre dir="ltr"
                    ref={logRef}
                    className="p-4 text-xs font-mono text-foreground bg-background/50 min-h-[120px] max-h-[300px] overflow-y-auto whitespace-pre-wrap leading-relaxed custom-scrollbar"
                >
                    {log || <span className="text-muted-foreground italic">لا يوجد سجل عمليات بعد.</span>}
                </pre>
            </div>
        </div>
    );
}

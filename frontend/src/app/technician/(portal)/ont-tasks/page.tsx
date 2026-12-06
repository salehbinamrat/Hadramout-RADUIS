'use client';

export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback, useRef } from 'react';
import { Unplug, Search, RefreshCw, Loader2, CheckCircle2, XCircle, MapPin, Phone } from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { apiAdmin } from '@/lib/api/client';
import { showConfirm } from '@/lib/sweetalert';

interface OntTask {
  id: string;
  username: string;
  customerName: string;
  customerId: string | null;
  address: string | null;
  phone: string | null;
  reason: string | null;
  status: string;
  createdAt: string;
}

export default function TechnicianOntTasksPage() {
  const { addToast } = useToast();
  const [tasks, setTasks] = useState<OntTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'PENDING' | 'COMPLETED' | 'CANCELLED'>('PENDING');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const gate = useRef(createMonitorRequestGate()).current;
  const submitLock = useRef(false);

  const fetchData = useCallback(async (poll = false) => {
    if (poll && submitLock.current) return;
    const request = gate.begin(poll);
    if (request === null) return;
    if (!poll) setLoading(true);
    try {
      const data = await apiAdmin<{ tasks?: OntTask[] }>(`/api/technician/ont-removal-tasks?status=${status}`);
      if (!gate.current(request)) return;
      if (!Array.isArray(data.tasks)) throw new Error('استجابة المهام غير صالحة');
      setTasks(data.tasks);
      setLoadError(false);
      setActiveId(prev => prev && data.tasks!.some(task => task.id === prev && task.status === 'PENDING') ? prev : null);
    } catch {
      if (!gate.current(request)) return;
      setLoadError(true);
      if (!poll) addToast({ type: 'error', title: 'تعذر تحميل المهام' });
    } finally {
      if (gate.finish(request)) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => fetchData(true), 30000);
    return () => { clearInterval(interval); gate.invalidate(); };
  }, [fetchData]);

  const filtered = tasks.filter((t) =>
    t.username.toLowerCase().includes(search.toLowerCase()) ||
    t.customerName.toLowerCase().includes(search.toLowerCase())
  );

  const submit = async (id: string, action: 'complete' | 'cancel') => {
    if (submitLock.current || loading || loadError || activeId !== id || !tasks.some(task => task.id === id && task.status === 'PENDING')) return;
    submitLock.current = true;
    setSubmitting(true);
    const notes = note.trim();
    try {
      if (action === 'cancel' && !(await showConfirm('هل تريد إلغاء مهمة إزالة ONT؟', 'إلغاء المهمة'))) return;
      const result = await apiAdmin<{ success: boolean }>(`/api/technician/ont-removal-tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, notes: notes || undefined }),
      });
      if (result.success !== true) throw new Error('لم يؤكد الخادم تسجيل الإجراء');
      gate.invalidate();
      setTasks(prev => prev.filter(task => task.id !== id));
      addToast({ type: 'success', title: action === 'complete' ? 'تم تسجيل إكمال المهمة' : 'تم إلغاء المهمة' });
      setActiveId(null);
      setNote('');
      await fetchData();
    } catch {
      addToast({ type: 'error', title: 'تعذر تأكيد الإجراء؛ يتم تحديث قائمة المهام' });
      await fetchData();
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-orange-500/10 dark:bg-orange-500/20 rounded-xl flex items-center justify-center">
            <Unplug className="w-5 h-5 text-orange-500" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground">مهام إزالة أجهزة ONT</h1>
            <p className="text-xs text-muted-foreground">{filtered.length} مهمة</p>
          </div>
        </div>
        <button onClick={() => fetchData()} disabled={submitting} title="تحديث البيانات" aria-label="تحديث البيانات" className="p-2 bg-slate-100 dark:bg-muted border border-border rounded-xl hover:bg-slate-200 dark:hover:bg-primary/10 transition">
          <RefreshCw className={`w-4 h-4 text-muted-foreground ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="البحث باسم المشترك أو اسم المستخدم..." className="w-full pl-10 pr-3 py-2.5 bg-card border border-border rounded-xl text-sm text-foreground placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500/30 transition" />
        </div>
        <div className="flex gap-1">
          {([
            { key: 'PENDING', label: 'معلقة' },
            { key: 'COMPLETED', label: 'مكتملة' },
            { key: 'CANCELLED', label: 'ملغاة' },
          ] as const).map((f) => (
            <button key={f.key} disabled={submitting} onClick={() => { if (submitLock.current || f.key === status) return; gate.invalidate(); setTasks([]); setActiveId(null); setNote(''); setLoadError(false); setLoading(true); setStatus(f.key); }} className={`px-3 py-2 text-xs font-bold rounded-xl transition ${status === f.key ? 'bg-brand-500 text-white' : 'bg-slate-100 dark:bg-muted border border-border text-muted-foreground hover:bg-slate-200 dark:hover:bg-primary/10'}`}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loadError && <div role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">تعذر تحديث المهام. لا تعتمد النتائج السابقة لتنفيذ إزالة الجهاز. <button type="button" onClick={() => fetchData()} disabled={submitting} className="ms-2 underline">إعادة المحاولة</button></div>}
      {loading && tasks.length === 0 ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
        </div>
      ) : loadError ? null : filtered.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground/70">
          <Unplug className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">لا توجد مهام</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((task) => (
            <div key={task.id} className="bg-card border border-border rounded-2xl overflow-hidden">
              <div className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-foreground">{task.username}</p>
                    <p className="text-xs text-muted-foreground">{task.customerName}{task.customerId ? ` (${task.customerId})` : ''}</p>
                  </div>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold ${
                    task.status === 'PENDING' ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400' :
                    task.status === 'COMPLETED' ? 'bg-green-500/10 text-green-600 dark:text-green-400' :
                    'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}>
                    {task.status === 'PENDING' ? 'معلقة' : task.status === 'COMPLETED' ? 'مكتملة' : 'ملغاة'}
                  </span>
                </div>
                {task.address && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> {task.address}
                  </p>
                )}
                {task.phone && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Phone className="w-3 h-3" /> {task.phone}
                  </p>
                )}
                {task.reason && (
                  <p className="text-xs text-muted-foreground/80 italic">&quot;{task.reason}&quot;</p>
                )}
              </div>

              {task.status === 'PENDING' && (
                <div className="border-t border-slate-100 dark:border-border bg-input/50 p-3 space-y-2">
                  {activeId === task.id ? (
                    <>
                      <input
                        value={note}
                        disabled={submitting}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="ملاحظات (اختياري)..."
                        className="w-full px-3 py-2 bg-input border border-border rounded-lg text-sm text-foreground placeholder:text-muted-foreground"
                      />
                      <div className="flex gap-2">
                        <button
                          disabled={submitting || loading || loadError}
                          onClick={() => submit(task.id, 'complete')}
                          className="flex-1 flex items-center justify-center gap-1 px-3 py-2 bg-success hover:bg-success/90 disabled:opacity-50 text-success-foreground text-xs font-bold rounded-lg transition"
                        >
                          <CheckCircle2 className="w-4 h-4" /> تسجيل الإكمال
                        </button>
                        <button
                          disabled={submitting || loading || loadError}
                          onClick={() => submit(task.id, 'cancel')}
                          className="flex-1 flex items-center justify-center gap-1 px-3 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition"
                        >
                          <XCircle className="w-4 h-4" /> إلغاء المهمة
                        </button>
                        <button
                          disabled={submitting}
                          onClick={() => { setActiveId(null); setNote(''); }}
                          className="px-3 py-2 bg-slate-200 dark:bg-muted text-muted-foreground text-xs font-bold rounded-lg transition"
                        >
                          إغلاق
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      disabled={submitting || loading || loadError} onClick={() => { if (submitLock.current) return; setActiveId(task.id); setNote(''); }}
                      className="w-full px-3 py-2 bg-brand-500 hover:brightness-110 text-white text-xs font-bold rounded-lg transition"
                    >
                      معالجة المهمة
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

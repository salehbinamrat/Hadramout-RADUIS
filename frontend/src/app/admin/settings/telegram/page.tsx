'use client';

import { useState, useEffect } from 'react';
import {
  Send,
  Shield,
  Loader2,
  Database,
} from 'lucide-react';
import { showSuccess, showError } from '@/lib/sweetalert';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAdmin } from '@/lib/api';
import { formatWIB } from '@/lib/timezone';
import { Toggle } from '@/components/ui/toggle';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { NumberInput } from '@/components/ui/number-input';

interface TelegramSettings {
  enabled: boolean;
  botToken: string;
  chatId: string;
  backupTopicId: string;
  healthTopicId: string;
  schedule: string;
  scheduleTime: string;
  keepLastN: number;
}

interface TelegramSettingsResponse extends TelegramSettings {
  error?: string;
}

interface TelegramSaveResponse {
  success: boolean;
  error?: string;
}

interface TelegramTestResponse {
  success: boolean;
  error?: string;
}

interface BackupStatus {
  success: boolean;
  enabled: boolean;
  canRun: boolean;
  problems: string[];
  nextRunAt: string | null;
  duePending: boolean;
  lastRunner: { at: string; status: string; result: string | null; error: string | null } | null;
  recent: { at: string; filename: string; status: string; sentToTelegram: boolean; error: string | null }[];
}

interface TelegramTestBackupResponse {
  success: boolean;
  filename?: string;
  error?: string;
}

export default function TelegramSettingsPage() {
  const { hasPermission, loading: permLoading } = usePermissions();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: telegramData, isLoading: loading, error: settingsError, refetch: reloadSettings } = useApiQuery<TelegramSettingsResponse>('/api/telegram/settings', { staleTime: 300000, enabled: hasPermission('settings.view') });
  const statusQuery = useApiQuery<BackupStatus>('/api/telegram/backup-status', { staleTime: 30000, enabled: hasPermission('settings.view') });
  const refreshStatus = () => queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/telegram/backup-status') });
  const [testing, setTesting] = useState(false);
  const [testingBackup, setTestingBackup] = useState(false);

  const [telegramSettings, setTelegramSettings] = useState<TelegramSettings>({
    enabled: false,
    botToken: '',
    chatId: '',
    backupTopicId: '',
    healthTopicId: '',
    schedule: 'daily',
    scheduleTime: '02:00',
    keepLastN: 7,
  });

  useEffect(() => {
    if (telegramData && !telegramData.error) {
      setTelegramSettings(telegramData);
    }
  }, [telegramData]);

  const handleSaveTelegramSettings = async () => {
    try {
      const data = await apiAdmin<TelegramSaveResponse>('/api/telegram/settings', {
        method: 'POST',
        body: JSON.stringify(telegramSettings),
      });

      if (data.success) {
        // Restart cron jobs to apply new settings
        const applied = await apiAdmin<TelegramSaveResponse>('/api/cron/telegram', {
          method: 'POST',
          body: JSON.stringify({ action: 'restart', job: 'all' }),
        });

        if (applied.success !== true) {
          await showError('حُفظت الإعدادات، لكن لم يُؤكد تطبيق الجدولة. تحقق من الحالة.');
        } else await showSuccess('حُفظت الإعدادات؛ تحقق من موعد النسخ التالي.');
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/telegram/settings') });
        refreshStatus();
      } else {
        await showError(data.error || t('common.saveFailed'));
      }
    } catch (error: unknown) {
      await showError(t('common.failedSave') + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  };

  const handleTestTelegram = async () => {
    if (!telegramSettings.botToken || !telegramSettings.chatId) {
      await showError(t('settings.enterTokenChatIdFirst'));
      return;
    }

    setTesting(true);
    try {
      const data = await apiAdmin<TelegramTestResponse>('/api/telegram/test', {
        method: 'POST',
        body: JSON.stringify({
          botToken: telegramSettings.botToken,
          chatId: telegramSettings.chatId,
          backupTopicId: telegramSettings.backupTopicId || undefined,
          healthTopicId: telegramSettings.healthTopicId || undefined,
        }),
      });

      if (data.success) {
        await showSuccess(t('settings.telegramTestSuccess'));
      } else {
        await showError(data.error || t('settings.telegramTestFailed'));
      }
    } catch (error: unknown) {
      await showError(t('settings.failedTest') + ': ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setTesting(false);
    }
  };

  const handleTestBackup = async () => {
    if (!telegramSettings.botToken || !telegramSettings.chatId) {
      await showError(t('settings.enterTokenChatIdFirst'));
      return;
    }

    // Uses what is typed in the form, like اختبار الاتصال: no need to save or enable first.
    if (!window.confirm('سيُرسل ملف نسخة احتياطية فعلية من قاعدة البيانات إلى المجموعة المحددة. هل تحققت من خصوصية الوجهة؟')) return;
    setTestingBackup(true);
    try {
      const data = await apiAdmin<TelegramTestBackupResponse>('/api/telegram/test-backup', {
        method: 'POST',
        body: JSON.stringify({
          botToken: telegramSettings.botToken,
          chatId: telegramSettings.chatId,
          backupTopicId: telegramSettings.backupTopicId || undefined,
        }),
      });

      if (data.success) {
        await showSuccess(`أُرسلت النسخة الاحتياطية إلى تيليجرام.\nالملف: ${data.filename}`);
        refreshStatus();
      } else {
        await showError(data.error || 'تعذر إرسال النسخة الاحتياطية.');
      }
    } catch (error: unknown) {
      await showError('تعذر اختبار النسخ الاحتياطي: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setTestingBackup(false);
    }
  };

  const canView = hasPermission('settings.view');
  const canEdit = hasPermission(PERMISSIONS.SETTINGS_EDIT);

  if (!permLoading && !canView) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="relative z-10 text-center">
          <Shield className="w-16 h-16 text-red-600 dark:text-red-400 mx-auto mb-4" />
          <h2 className="text-xl sm:text-2xl font-bold text-foreground mb-2">
            الوصول غير مسموح
          </h2>
          <p className="text-muted-foreground">
            ليس لديك صلاحية عرض إعدادات تيليجرام.
          </p>
        </div>
      </div>
    );
  }

  if (permLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 dark:drop- relative z-10" />
      </div>
    );
  }

  if (settingsError || !telegramData || telegramData.error) return <div dir="rtl" role="alert" className="p-6">تعذر قراءة إعدادات تيليجرام. <button onClick={() => void reloadSettings()} className="underline">إعادة المحاولة</button></div>;

  return (
    <div dir="rtl" className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight flex items-center gap-3">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Send className="h-5 w-5" /></span>
            النسخ الاحتياطي عبر تيليجرام
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            إعداد النسخ الاحتياطي التلقائي لقاعدة البيانات عبر تيليجرام
          </p>
        </div>

        {/* Form */}
        <div className="ao-card p-6">
          <h3 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
            <Send className="w-5 h-5" />
            إعداد النسخ الاحتياطي التلقائي
          </h3>

          <div className="space-y-4">
            {/* Enable Toggle */}
            <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
              <div>
                <label className="font-medium text-foreground">{t('settings.enableAutoBackup')}</label>
                <p className="text-sm text-muted-foreground">{t('settings.autoBackupDesc')}</p>
              </div>
              <Toggle
                checked={telegramSettings.enabled}
                onChange={(v) => setTelegramSettings({ ...telegramSettings, enabled: v })}
                disabled={!canEdit}
              />
            </div>

            {/* Bot Token */}
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                رمز بوت تيليجرام
              </label>
              <input
                type="password"
                dir="ltr"
                autoComplete="off"
                value={telegramSettings.botToken || ''}
                onChange={(e) =>
                  setTelegramSettings({ ...telegramSettings, botToken: e.target.value })
                }
                placeholder="1234567890:ABCdefGHIjklMNOpqrsTUVwxyz"
                className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground mt-1">
                رمز البوت من BotFather في تيليجرام؛ لا تشاركه مع الآخرين.
              </p>
            </div>

            {/* Chat ID */}
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                معرّف المحادثة (المجموعة)
              </label>
              <input
                type="text"
                value={telegramSettings.chatId || ''}
                onChange={(e) =>
                  setTelegramSettings({ ...telegramSettings, chatId: e.target.value })
                }
                placeholder="-1001234567890"
                className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground mt-1">
                أدخل معرّف المجموعة المصرح لها.
              </p>
            </div>

            {/* معرّف موضوع النسخ الاحتياطية */}
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                معرّف موضوع النسخ الاحتياطية
              </label>
              <input
                type="text"
                value={telegramSettings.backupTopicId || ''}
                onChange={(e) =>
                  setTelegramSettings({ ...telegramSettings, backupTopicId: e.target.value })
                }
                placeholder="123"
                className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground mt-1">
                معرّف الموضوع المخصص للنسخ الاحتياطية
              </p>
            </div>

            {/* Health Topic ID */}
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                معرّف موضوع تقارير الصحة (اختياري)
              </label>
              <input
                type="text"
                value={telegramSettings.healthTopicId || ''}
                onChange={(e) =>
                  setTelegramSettings({ ...telegramSettings, healthTopicId: e.target.value })
                }
                placeholder="456"
                className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground mt-1">
                معرّف موضوع تقارير صحة النظام
              </p>
            </div>

            {/* Schedule */}
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  الجدولة
                </label>
                <select
                  value={telegramSettings.schedule || 'daily'}
                  onChange={(e) =>
                    setTelegramSettings({ ...telegramSettings, schedule: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                  disabled={!canEdit}
                >
                  <option value="daily">{t('settings.dailyOption')}</option>
                  <option value="12h">{t('settings.every12Hours')}</option>
                  <option value="6h">{t('settings.every6Hours')}</option>
                  <option value="weekly">{t('settings.weeklySunday')}</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  وقت التنفيذ (توقيت النظام)
                </label>
                <input
                  type="time"
                  value={telegramSettings.scheduleTime || '00:00'}
                  onChange={(e) =>
                    setTelegramSettings({ ...telegramSettings, scheduleTime: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                  disabled={!canEdit}
                />
              </div>
            </div>

            {/* Keep Last N */}
            <div>
              <label className="block text-sm font-medium text-foreground mb-2">
                عدد النسخ المحتفظ بها
              </label>
              <NumberInput
                type="number"
                min="1"
                max="30"
                value={telegramSettings.keepLastN || 7}
                onChange={(e) =>
                  setTelegramSettings({ ...telegramSettings, keepLastN: parseInt(e.target.value) || 7 })
                }
                className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground"
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground mt-1">
                يحذف النظام النسخ القديمة تلقائياً ويحتفظ بالعدد المحدد.
              </p>
            </div>

            {/* Action Buttons */}
            {canEdit && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4">
                <button
                  onClick={handleTestTelegram}
                  disabled={testing || testingBackup}
                  className="px-4 py-2 border border-primary text-primary dark:text-violet-200 hover:bg-primary/10 dark:hover:bg-primary/20 rounded-lg transition flex items-center justify-center gap-2"
                >
                  {testing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      جارٍ الاختبار...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      اختبار الاتصال
                    </>
                  )}
                </button>
                <button
                  onClick={handleTestBackup}
                  disabled={testing || testingBackup}
                  className="px-4 py-2 border border-emerald-500 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition flex items-center justify-center gap-2"
                >
                  {testingBackup ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      جارٍ الإرسال...
                    </>
                  ) : (
                    <>
                      <Database className="w-4 h-4" />
                      اختبار إرسال نسخة احتياطية
                    </>
                  )}
                </button>
                <button
                  onClick={handleSaveTelegramSettings}
                  disabled={testing || testingBackup}
                  className="px-4 py-2 ao-gradient-primary hover:brightness-110 text-white rounded-xl transition"
                >
                  حفظ الإعدادات
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Status backup otomatis */}
        {statusQuery.isError && <div role="alert" className="p-4">تعذر قراءة حالة النسخ التلقائي. <button onClick={refreshStatus} className="underline">إعادة المحاولة</button></div>}
        {!statusQuery.isError && statusQuery.data?.success && (
          <div className="ao-card p-6">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-semibold text-foreground">حالة النسخ الاحتياطي التلقائي</h3>
              <button onClick={refreshStatus} className="text-xs text-muted-foreground hover:text-foreground">تحديث</button>
            </div>
            {statusQuery.data.problems.length > 0 ? (
              <ul className="text-sm text-amber-700 dark:text-amber-400 space-y-1 list-disc list-inside mb-3">
                {statusQuery.data.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            ) : (
              <p className="text-sm text-emerald-700 dark:text-emerald-400 mb-3">
                جاهز للتنفيذ.
                {statusQuery.data.duePending
                  ? ' توجد نسخة مجدولة لم تُرسل بعد؛ ستُعاد المحاولة وفق المجدول.'
                  : statusQuery.data.nextRunAt
                    ? ` النسخة التالية: ${formatWIB(statusQuery.data.nextRunAt, 'dd/MM/yyyy HH:mm')}.`
                    : ''}
              </p>
            )}
            <p className="text-xs text-muted-foreground mb-3">
              تطبق الإعدادات المحفوظة في الموعد التالي. للاختبار الفوري استخدم اختبار إرسال نسخة احتياطية.
            </p>
            {statusQuery.data.recent.length > 0 ? (
              <ul className="divide-y divide-border text-sm">
                {statusQuery.data.recent.map((b) => (
                  <li key={b.at + b.filename} className="py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">{formatWIB(b.at, 'dd/MM/yyyy HH:mm')}</span>
                      <span className={b.status === 'success' && b.sentToTelegram ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                        {b.status !== 'success' ? 'تعذر الإنشاء' : b.sentToTelegram ? 'أُرسلت إلى تيليجرام' : 'حُفظت محلياً وتعذر الإرسال'}
                      </span>
                    </div>
                    {b.error && <p className="text-xs text-muted-foreground mt-1 break-words">{b.error}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">لا توجد نسخ تلقائية مسجلة.</p>
            )}
            {statusQuery.data.lastRunner && (
              <p className="text-xs text-muted-foreground mt-3 break-words">
                آخر فحص: {formatWIB(statusQuery.data.lastRunner.at, 'dd/MM/yyyy HH:mm')}: {statusQuery.data.lastRunner.status}
                {statusQuery.data.lastRunner.result ? ` ${statusQuery.data.lastRunner.result}` : ''}
                {statusQuery.data.lastRunner.error ? ` ${statusQuery.data.lastRunner.error}` : ''}
              </p>
            )}
          </div>
        )}

        {/* Info Card */}
        <div className="bg-primary/10 dark:bg-primary/20 border border-primary/30 dark:border-primary/40 rounded-lg p-4">
          <h4 className="font-medium text-foreground dark:text-violet-200 mb-2">
            📘 إعداد النسخ الاحتياطي عبر تيليجرام
          </h4>
          <ol className="text-sm text-foreground dark:text-violet-100 space-y-1 list-decimal list-inside">
            <li>أنشئ بوتاً عبر BotFather واحفظ رمزه بسرية.</li>
            <li>استخدم مجموعة خاصة موثوقة وأضف البوت بالصلاحيات اللازمة فقط.</li>
            <li>فعّل المواضيع إذا احتجت إليها.</li>
            <li>خصص موضوعاً للنسخ وآخر لتقارير الصحة.</li>
            <li>أدخل معرّف المجموعة المصرح لها.</li>
            <li>استخرج معرّف الموضوع من رابط الموضوع عند استخدامه.</li>
            <li>أدخل الإعدادات ثم احفظها.</li>
            <li>اختبر الاتصال قبل تفعيل النسخ.</li>
            <li>اختبار النسخ يرسل ملف قاعدة بيانات فعلياً؛ تحقق من وجهة الإرسال أولاً.</li>
            <li>فعّل النسخ التلقائي واحفظ الإعدادات.</li>
          </ol>
        </div>
      </div>
    </div>
  );
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
test('Telegram administration: localized confirmed states, private backup destination warning',()=>{
 const a=read('../src/app/admin/settings/telegram/page.tsx');const b=read('../src/app/admin/settings/telegram-bot/page.tsx');
 for(const x of ['تعذر قراءة إعدادات تيليجرام','تعذر قراءة حالة النسخ التلقائي','applied.success !== true','type="password"','window.confirm','dir="rtl"'])assert.ok(a.includes(x),x);
 for(const x of ['تعذر قراءة إعدادات البوت','data.success !== true','setSettings(null)','تحذير: لا تترك القائمة فارغة','dir="rtl"'])assert.ok(b.includes(x),x);
 for(const x of ['Gagal memuat pengaturan bot','Status Backup Otomatis','Access Denied','Simpan Pengaturan'])assert.ok(!a.includes(x)&&!b.includes(x),x);
});

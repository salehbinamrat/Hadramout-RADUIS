'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAdmin } from '@/lib/api';

type Approval = { commit:string; archiveSha256:string };
type Changelog = { hasUpdate:boolean; ready:boolean; reason?:string; localCommit:string; remoteCommit:string; mainCommit:string; approval:Approval|null; commits:{hash:string;date:string;author:string;subject:string}[] };
type Status = { phase:'idle'|'running'|'done'|'error'; step?:string; stepLabel?:string; targetCommit?:string; newCommit?:string; error?:string };
const short=(value?:string)=>value&&value!=='unknown'?value.slice(0,7):'—';
export function ServerUpdatePanel() {
  const [offer,setOffer]=useState<Changelog|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [error,setError]=useState('');
  const [checking,setChecking]=useState(false);
  const [pending,setPending]=useState(false);
  const [confirmed,setConfirmed]=useState<Approval|null>(null);
  const pollLock=useRef(false),actionLock=useRef(false),checkLock=useRef(false);
  const poll=useCallback(async()=>{
    if(pollLock.current)return;
    pollLock.current=true;
    try {
      const res=await apiAdmin<{status:Status}>('/api/admin/system/changelog?action=status',{cache:'no-store'});
      setStatus(res.status);
    }catch{setError('تعذر قراءة الحالة الآن. قد يكون التحديث مستمرًا على الخادم.');}
    finally{pollLock.current=false;}
  },[]);
  const check=useCallback(async()=>{
    if(checkLock.current)return;
    checkLock.current=true;setChecking(true);setConfirmed(null);setOffer(null);setError('');
    try{setOffer(await apiAdmin<Changelog>('/api/admin/system/changelog',{cache:'no-store'}));}
    catch{setError('تعذر التحقق من الإصدار المعتمد.');}
    finally{checkLock.current=false;setChecking(false);}
  },[]);
  useEffect(()=>{void check();void poll();const id=setInterval(poll,3000);return()=>clearInterval(id);},[check,poll]);
  const start=async()=>{
    if(!confirmed||actionLock.current||status?.phase==='running'||!offer?.ready||!offer.hasUpdate||!offer.approval||offer.approval.commit!==confirmed.commit||offer.approval.archiveSha256!==confirmed.archiveSha256)return;
    actionLock.current=true;setPending(true);setError('');
    try{
      const res=await apiAdmin<{status:Status}>('/api/admin/system/changelog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update',targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256})});
      setStatus(res.status);
    }catch{setError('لم يؤكد الخادم قبول الطلب. تحقق من الحالة وأعد الفحص قبل المحاولة.');}
    finally{setConfirmed(null);setPending(false);actionLock.current=false;void poll();}
  };
  const busy=pending||status?.phase==='running';
  const button='rounded-xl border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50';
  return <section dir="rtl" className="ao-card space-y-4 p-4" aria-label="تحديث حضرموت راديوس">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">تحديث حضرموت راديوس</h2>
      <button type="button" className={button} disabled={checking||busy} onClick={check}>{checking?'جارٍ التحقق…':'التحقق من التحديثات'}</button></div>
    <p className="text-sm text-muted-foreground">تُعرض الإصدارات المعتمدة من مستودع حضرموت فقط. لا يكفي نجاح البناء.</p>
    <div className="grid grid-cols-2 gap-2 text-sm"><div className="rounded-xl border border-border p-3">الحالي <bdi dir="ltr">{short(offer?.localCommit)}</bdi></div><div className="rounded-xl border border-border p-3">المعتمد <bdi dir="ltr">{short(offer?.remoteCommit)}</bdi></div></div>
    {offer?.reason&&<p className="text-sm text-muted-foreground">{offer.reason}</p>}
    {offer?.hasUpdate&&<details open><summary className="cursor-pointer text-sm font-semibold">ملخص التغييرات</summary><ul className="mt-2 max-h-56 space-y-2 overflow-auto text-sm">{offer.commits.map(c=><li key={c.hash}><bdi dir="ltr" className="font-mono text-xs">{c.hash}</bdi> — {c.subject}</li>)}</ul></details>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {status&&status.phase!=='idle'&&<div role="status" aria-live="polite" className="rounded-xl border border-border p-3 text-sm space-y-1">
      <p className="font-bold">{status.phase==='done'?'اكتمل التحديث وفحص الصحة':status.phase==='error'?'لم يكتمل التحديث':'التحديث جارٍ على الخادم'}</p>
      <p>{status.stepLabel||status.step}</p><p>الإصدار المستهدف: <bdi dir="ltr">{short(status.targetCommit)}</bdi></p>
      {status.error&&<p className="text-destructive">{status.error}</p>}
      {status.phase==='running'&&<p>يمكنك إغلاق الصفحة والعودة إليها لمتابعة الحالة.</p>}
      {status.phase==='done'&&<button type="button" onClick={()=>window.location.reload()} className={button}>إعادة تحميل الصفحة</button>}
    </div>}
    {confirmed&&<div className="rounded-xl border border-border p-3 space-y-2 text-sm"><p>تأكيد الإصدار <bdi dir="ltr">{short(confirmed.commit)}</bdi> فقط. سيجري فحص الحزمة والنسخ والاستعادة قبل التبديل؛ قد تتوقف الخدمات مؤقتًا.</p><div className="flex gap-2"><button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy} onClick={start}>نعم، حدّث الآن</button><button type="button" className={button} disabled={busy} onClick={()=>setConfirmed(null)}>إلغاء</button></div></div>}
    {!confirmed&&<button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy||checking||!offer?.ready||!offer.hasUpdate||!offer.approval} onClick={()=>setConfirmed(offer?.approval||null)}>تحديث الآن</button>}
    {!offer?.ready&&<p className="text-xs text-muted-foreground">الترقية الأولى تحتاج تجهيز مشرف التحديث الآمن من الطرفية. راجع دليل المستودع؛ لا تستخدم أمر التحديث القديم.</p>}
  </section>;
}

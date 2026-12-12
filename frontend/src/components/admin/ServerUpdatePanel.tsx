'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAdmin } from '@/lib/api';
import { validUpdatePanelStatus, canConfirmUpdate, validUpdateOffer, installedUpdateCommit, type UpdatePanelStatus as Status } from '@/lib/server-update-panel-status';

type Approval = { commit:string; archiveSha256:string };
type Changelog = { hasUpdate:boolean; ready:boolean; reason?:string; localCommit:string; remoteCommit:string; mainCommit:string; approval:Approval|null; commits:{hash:string;date:string;author:string;subject:string}[] };
const short=(value?:string)=>value&&value!=='unknown'?value.slice(0,7):'—';
export function ServerUpdatePanel() {
  const [offer,setOffer]=useState<Changelog|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [error,setError]=useState('');
  const [statusError,setStatusError]=useState('');
  const [fresh,setFresh]=useState(false);
  const generation=useRef(0);
  const [checking,setChecking]=useState(false);
  const [pending,setPending]=useState(false);
  const [confirmed,setConfirmed]=useState<Approval|null>(null);
  const pollLock=useRef(false),actionLock=useRef(false),checkLock=useRef(false);
  const poll=useCallback(async()=>{
    if(pollLock.current||actionLock.current||checkLock.current)return;
    pollLock.current=true;
    const request=generation.current;
    try {
      const res=await apiAdmin<{status:Status}>('/api/admin/system/changelog?action=status',{cache:'no-store'});
      if(request!==generation.current)return;
      if(!validUpdatePanelStatus(res.status))throw new Error('Invalid update status');
      setStatus(res.status);setFresh(true);setStatusError('');
      if(res.status.phase==='running')setConfirmed(null);
      if(res.status.phase==='done')setOffer(prev=>prev&&prev.approval?.commit===res.status.newCommit?{...prev,localCommit:res.status.newCommit!,hasUpdate:false}:prev);
    }catch{
      if(request===generation.current){setFresh(false);setStatusError('تعذر قراءة الحالة الآن. قد يكون التحديث مستمرًا على الخادم.');}
    }
    finally{pollLock.current=false;}
  },[]);
  const check=useCallback(async()=>{
    if(checkLock.current||actionLock.current)return;
    checkLock.current=true;++generation.current;setFresh(false);setChecking(true);setConfirmed(null);setOffer(null);setError('');
    try{const next=await apiAdmin<Changelog>('/api/admin/system/changelog',{cache:'no-store'});if(!validUpdateOffer(next))throw new Error('Invalid update offer');setOffer(next);}
    catch{setError('تعذر التحقق من الإصدار المعتمد.');}
    finally{checkLock.current=false;setChecking(false);void poll();}
  },[poll]);
  useEffect(()=>{void check();const id=setInterval(poll,3000);return()=>clearInterval(id);},[check,poll]);
  const installed=installedUpdateCommit(offer?.localCommit,status);
  const completionConflict=!!offer && status?.phase==='done' && offer.localCommit!==status.newCommit;
  const allowed=canConfirmUpdate({fresh,phase:status?.phase,checking,pending,ready:offer?.ready,hasUpdate:offer?.hasUpdate,target:offer?.approval?.commit,installed:offer?.localCommit});
  const start=async()=>{
    if(!confirmed||!allowed||actionLock.current||!offer?.approval||offer.approval.commit!==confirmed.commit||offer.approval.archiveSha256!==confirmed.archiveSha256)return;
    actionLock.current=true;++generation.current;setFresh(false);setPending(true);setError('');
    try{
      const res=await apiAdmin<{status:Status}>('/api/admin/system/changelog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update',targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256})});
      if(!validUpdatePanelStatus(res.status)||res.status.phase==='idle'||res.status.targetCommit!==confirmed.commit)throw new Error('Invalid acceptance');
      setStatus(res.status);
      setOffer(null);
    }catch{setOffer(null);setError('لم يؤكد الخادم قبول الطلب. تحقق من الحالة وأعد الفحص قبل المحاولة.');}
    finally{setConfirmed(null);setPending(false);actionLock.current=false;void poll();}
  };
  const busy=pending||status?.phase==='running';
  const button='rounded-xl border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50';
  return <section dir="rtl" className="ao-card space-y-4 p-4" aria-label="تحديث حضرموت راديوس">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">تحديث حضرموت راديوس</h2>
      <button type="button" className={button} disabled={checking||busy} onClick={check}>{checking?'جارٍ التحقق…':'التحقق من التحديثات'}</button></div>
    <p className="text-sm text-muted-foreground">التحديث يدوي من هذه اللوحة بعد فحص جاهزية الخادم. تُعرض الإصدارات المعتمدة من مستودع حضرموت فقط. لا يكفي نجاح البناء.</p>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm"><div className="rounded-xl border border-border p-3">الحالي <bdi dir="ltr">{short(installed)}</bdi></div><div className="rounded-xl border border-border p-3">المعتمد <bdi dir="ltr">{short(offer?.remoteCommit)}</bdi></div><div className="rounded-xl border border-border p-3">أحدث تعديل في main <bdi dir="ltr">{short(offer?.mainCommit)}</bdi></div></div>
    {completionConflict&&<p role="alert" className="text-sm text-muted-foreground">آخر تحديث مسجل يختلف عن النسخة المثبتة التي جرى التحقق منها. لا يُعد السجل السابق إثباتًا للنسخة الحالية.</p>}
    {offer&&<p className="text-sm font-medium">{!offer.ready?'مشرف التحديث غير جاهز':offer.hasUpdate?'يوجد إصدار معتمد للتحديث اليدوي':'لا يوجد تحديث معتمد متاح الآن'}</p>}{offer?.reason&&<p className="text-sm text-muted-foreground">{offer.reason}</p>}
    {offer?.approval&&<details><summary className="cursor-pointer text-sm font-semibold">بصمات الإصدار المعتمد</summary><dl className="mt-2 text-xs space-y-2"><dt>الالتزام الكامل</dt><dd dir="ltr" className="font-mono break-all select-all">{offer.approval.commit}</dd><dt>بصمة الحزمة SHA-256</dt><dd dir="ltr" className="font-mono break-all select-all">{offer.approval.archiveSha256}</dd></dl></details>}
    {offer?.hasUpdate&&<details open><summary className="cursor-pointer text-sm font-semibold">ملخص التغييرات</summary><ul className="mt-2 max-h-56 space-y-2 overflow-auto text-sm">{offer.commits.map(c=><li key={c.hash}><bdi dir="ltr" className="font-mono text-xs">{c.hash}</bdi> — {c.subject}</li>)}</ul></details>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {statusError&&<p role="alert" className="text-sm text-destructive">{statusError} <button type="button" className="underline font-semibold" onClick={poll}>إعادة فحص الحالة</button></p>}
    {status&&status.phase!=='idle'&&<div role="status" aria-live="polite" className="rounded-xl border border-border p-3 text-sm space-y-1">
      <p className="font-bold">{status.phase==='done'?(completionConflict?'سجل تحديث سابق':'اكتمل التحديث وفحص الصحة'):status.phase==='error'?'لم يكتمل التحديث':'التحديث جارٍ على الخادم'}</p>
      <p>{status.stepLabel||status.step}</p>
      {status.phase==='running'&&<ol className="grid grid-cols-2 gap-1 text-xs" aria-label="مراحل التحديث">{[['preflight','فحص التوافق'],['verify','التحقق من الحزمة'],['stage','تجهيز الإصدار'],['backup','النسخ والاستعادة'],['switch','تبديل النسخة'],['health','فحص الصحة'],['rollback','استعادة النسخة السابقة']].map(([step,label])=><li key={step} aria-current={status.step===step?'step':undefined} className={status.step===step?'font-bold text-primary':'text-muted-foreground'}>{status.step===step?'● ':''}{label}</li>)}</ol>}<p>الإصدار المستهدف: <bdi dir="ltr">{short(status.targetCommit)}</bdi></p>
      {!fresh&&<p className="text-muted-foreground">آخر حالة مؤكدة؛ لم يُتحقق من الحالة الحالية بعد.</p>}
      {status.error&&<p className="text-destructive">{status.error}</p>}
      {status.phase==='running'&&<p>يمكنك إغلاق الصفحة والعودة إليها لمتابعة الحالة.</p>}
      {status.phase==='done'&&!completionConflict&&<button type="button" onClick={()=>window.location.reload()} className={button}>إعادة تحميل الصفحة</button>}
    </div>}
    {confirmed&&<div className="rounded-xl border border-border p-3 space-y-2 text-sm"><p>تأكيد الإصدار <bdi dir="ltr">{short(confirmed.commit)}</bdi> فقط. سيجري فحص الحزمة والنسخ والاستعادة قبل التبديل؛ قد تتوقف الخدمات مؤقتًا.</p><div className="flex gap-2"><button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy||!allowed} onClick={start}>نعم، حدّث الآن</button><button type="button" className={button} disabled={busy} onClick={()=>setConfirmed(null)}>إلغاء</button></div></div>}
    {!confirmed&&<button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy||!allowed} onClick={()=>setConfirmed(offer?.approval||null)}>تحديث الآن</button>}
    {offer&&!offer.ready&&<p className="text-xs text-muted-foreground">يتطلب تشغيل التحديث من اللوحة تجهيز مشرف التحديث مرة واحدة. <a className="underline" href="https://github.com/salehbinamrat/Hadramout-RADUIS/blob/main/docs/SAFE-UPDATE-HOST-READINESS.md" target="_blank" rel="noreferrer">دليل فحص جاهزية الخادم</a>؛ لا تستخدم أمر التحديث القديم.</p>}
  </section>;
}

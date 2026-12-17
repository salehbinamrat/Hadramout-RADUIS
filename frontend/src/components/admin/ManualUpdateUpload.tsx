'use client';
import {useRef,useState} from 'react';
import {apiAdmin} from '@/lib/api';
type Offer={success:boolean;available:boolean;approval:{commit:string;archiveSha256:string}|null;maxBytes:number;reason?:string};
export function ManualUpdateUpload(){
 const [offer,setOffer]=useState<Offer|null>(null);
 const [file,setFile]=useState<File|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const lock=useRef(false);
 async function check(){
  if(lock.current)return;lock.current=true;setBusy(true);setOffer(null);setFile(null);setMessage('');
  try{
   const result=await apiAdmin<Offer>('/api/admin/system/manual-upload',{cache:'no-store'});
   if(result?.success!==true||typeof result.available!=='boolean'||!Number.isSafeInteger(result.maxBytes))throw new Error();
   if(result.available&&(!result.approval||! /^[a-f0-9]{40}$/.test(result.approval.commit)||! /^[a-f0-9]{64}$/.test(result.approval.archiveSha256)))throw new Error();
   setOffer(result);if(!result.available)setMessage(result.reason||'لا يوجد إصدار معتمد متاح.');
  }catch{setMessage('تعذر تأكيد الإصدار المعتمد أو جاهزية مخزن العزل.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function upload(){
  if(lock.current||!offer?.available||!offer.approval||!file)return;
  const approved=offer.approval;
  if(!file.name.toLowerCase().endsWith('.tar')||file.size<1||file.size>offer.maxBytes){setMessage('اختر ملف TAR ضمن الحجم المسموح.');return;}
  lock.current=true;setBusy(true);setMessage('');
  try{
   const result=await apiAdmin<{success:boolean;state:string;commit:string;archiveSha256:string;bytes:number}>('/api/admin/system/manual-upload',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Hadramout-Commit':approved.commit,'X-Hadramout-Sha256':approved.archiveSha256},body:file});
   if(result?.success!==true||result.state!=='quarantined'||result.commit!==approved.commit||result.archiveSha256!==approved.archiveSha256||result.bytes!==file.size)throw new Error('لم يؤكد الخادم قبول الحزمة.');
   setMessage('تم التحقق من الحزمة وحفظها في مخزن العزل. لم تُستخرج أو تُثبّت.');
  }catch(e){setMessage(e instanceof Error?e.message:'تعذر رفع الحزمة.');}
  finally{setOffer(null);setFile(null);lock.current=false;setBusy(false);}
 }
 return <div dir="rtl" className="rounded-xl border border-border p-3 space-y-3">
  <h3 className="font-semibold">رفع حزمة تحديث معتمدة يدويًا</h3>
  <p className="text-sm text-muted-foreground">تُقبل حزمة Git TAR المطابقة لبصمة بيان الإصدار المستقل فقط. هذه الخطوة للتحقق والعزل دون تثبيت.</p>
  <button type="button" disabled={busy} onClick={()=>void check()} className="rounded-lg border px-3 py-2 text-sm">التحقق من الاعتماد</button>
  {offer?.available&&offer.approval&&<div className="space-y-2"><p className="text-sm">الإصدار: <bdi>{offer.approval.commit.slice(0,12)}</bdi></p><p className="text-xs break-all" dir="ltr">{offer.approval.archiveSha256}</p>
  <label className="block text-sm">حزمة التحديث (.tar)<input key={offer.approval.commit} type="file" accept=".tar,application/x-tar" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)} className="block w-full mt-1"/></label>
  <button type="button" disabled={busy||!file} onClick={()=>void upload()} className="rounded-lg border px-3 py-2 text-sm">رفع وفحص الحزمة</button></div>}
  {busy&&<p role="status">جارٍ تنفيذ الطلب…</p>}
  {message&&<p role="status" className="text-sm">{message}</p>}
 </div>;
}

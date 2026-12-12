import { createHash } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { FULL_SHA, SHA256, matchesApproval, type ServerApproval } from './server-update-policy';

export const QUARANTINE_DIR='/var/lib/hadramout-update-upload';
export const MAX_UPLOAD_BYTES=128*1024*1024;
export class QuarantineError extends Error { constructor(public status:number,message:string){super(message);} }
export async function checkQuarantine(dir:string){
  const st=await lstat(dir);
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o777)!==0o700||st.uid!==process.getuid?.())
    throw new QuarantineError(503,'مخزن العزل غير مجهز أو صلاحياته غير صحيحة.');
}
export async function stageApprovedArchive(options:{
  dir:string; body:ReadableStream<Uint8Array>; size:number; commit:string; digest:string;
  approval:ServerApproval|null; recheck:()=>Promise<ServerApproval|null>;
  signal?:AbortSignal;
}){
  const {dir,body,size,commit,digest,approval,recheck,signal}=options;
  if(!FULL_SHA.test(commit)||!SHA256.test(digest)||!matchesApproval(approval,commit,digest))throw new QuarantineError(409,'الحزمة ليست إصدارًا معتمدًا.');
  if(!Number.isSafeInteger(size)||size<1||size>MAX_UPLOAD_BYTES)throw new QuarantineError(413,'حجم الحزمة غير مقبول.');
  await checkQuarantine(dir);
  const incoming=join(dir,'.incoming');
  const destination=join(dir,'approved.tar');
  const handle=await open(incoming,'wx',0o600).catch(()=>{throw new QuarantineError(409,'يوجد رفع جارٍ أو ملف مؤقت يحتاج مراجعة مسؤول الخادم.');});
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  let closed=false, published=false;
  const timer=AbortSignal.timeout(120000);
  const abort=AbortSignal.any(signal?[timer,signal]:[timer]);
  const cancel=()=>{void reader?.cancel().catch(()=>{});};
  try{
    reader=body.getReader();
    abort.addEventListener('abort',cancel,{once:true});
    const hash=createHash('sha256');
    let received=0;
    while(true){
      if(abort.aborted)throw new QuarantineError(408,'انقطع رفع الحزمة أو انتهت مهلته.');
      const {done,value}=await reader.read();
      if(done)break;
      received+=value.byteLength;
      if(received>size||received>MAX_UPLOAD_BYTES)throw new QuarantineError(413,'حجم الحزمة أكبر من المعلن.');
      hash.update(value);
      await handle.writeFile(value);
    }
    if(abort.aborted||received!==size)throw new QuarantineError(400,'لم يكتمل رفع الحزمة.');
    if(hash.digest('hex')!==digest)throw new QuarantineError(422,'بصمة الحزمة لا تطابق بيان الاعتماد.');
    const fresh=await recheck();
    if(abort.aborted||!matchesApproval(fresh,commit,digest)||fresh?.tree!==approval?.tree)throw new QuarantineError(409,'تغير الاعتماد أثناء الرفع؛ لم تُقبل الحزمة.');
    await handle.sync();await handle.close();closed=true;
    await rename(incoming,destination);published=true;
    return {commit,archiveSha256:digest,bytes:received};
  }finally{
    abort.removeEventListener('abort',cancel);
    if(reader){await reader.cancel().catch(()=>{});reader.releaseLock();}
    if(!closed)await handle.close().catch(()=>{});
    if(!published)await unlink(incoming).catch(()=>{});
  }
}

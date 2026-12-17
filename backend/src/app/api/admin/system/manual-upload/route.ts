import { NextResponse } from 'next/server';
import { checkAuth } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { readApprovedUpdate } from '@/server/server-update';
import { fetchServerApproval, FULL_SHA, SHA256 } from '@/server/server-update-policy';
import { checkQuarantine, stageApprovedArchive, QuarantineError, QUARANTINE_DIR, MAX_UPLOAD_BYTES } from '@/server/manual-update-quarantine';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=180;
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
async function authorize(){
  const auth=await checkAuth();
  if(!auth.authorized)return auth.response;
  if(auth.session.user.role!=='SUPER_ADMIN'||typeof auth.userId!=='string'||!auth.userId)return json({error:'الرفع للمدير العام فقط.'},403);
  const current=await prisma.adminUser.findUnique({where:{id:auth.userId},select:{role:true,isActive:true}});
  return current?.role==='SUPER_ADMIN'&&current.isActive===true?null:json({error:'الرفع للمدير العام النشط فقط.'},403);
}
export async function GET(){
  try{
    const denied=await authorize();if(denied)return denied;
    await checkQuarantine(QUARANTINE_DIR);
    const offer=await readApprovedUpdate();
    return json({success:true,available:offer.hasUpdate&&!!offer.approval,approval:offer.approval?{commit:offer.approval.commit,archiveSha256:offer.approval.archiveSha256}:null,maxBytes:MAX_UPLOAD_BYTES,reason:offer.hasUpdate?'':offer.reason});
  }catch{return json({error:'تعذر تجهيز مخزن العزل أو التحقق من الإصدار.'},503);}
}
export async function POST(request:Request){
  try{
    const denied=await authorize();if(denied)return denied;
    if(request.headers.get('sec-fetch-site')==='cross-site')return json({error:'الطلب من مصدر خارجي مرفوض.'},403);
    if(request.headers.get('content-type')!=='application/octet-stream')return json({error:'ارفع حزمة TAR المعتمدة فقط.'},415);
    const commit=request.headers.get('x-hadramout-commit')||'';
    const digest=request.headers.get('x-hadramout-sha256')||'';
    const size=Number(request.headers.get('content-length'));
    if(!FULL_SHA.test(commit)||!SHA256.test(digest)||!request.body)return json({error:'بيانات الحزمة غير صالحة.'},400);
    if(!Number.isSafeInteger(size)||size<1||size>MAX_UPLOAD_BYTES)return json({error:'حجم الحزمة غير مقبول.'},413);
    const offer=await readApprovedUpdate();
    if(!offer.hasUpdate||!offer.approval)return json({error:'لا يوجد إصدار معتمد متوافق.'},409);
    const staged=await stageApprovedArchive({dir:QUARANTINE_DIR,body:request.body,size,commit,digest,approval:offer.approval,recheck:fetchServerApproval,signal:request.signal});
    return json({success:true,state:'quarantined',...staged},201);
  }catch(e){return e instanceof QuarantineError?json({error:e.message},e.status):json({error:'تعذر قبول الحزمة في مخزن العزل.'},503);}
}

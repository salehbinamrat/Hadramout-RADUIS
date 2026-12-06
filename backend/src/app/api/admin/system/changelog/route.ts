import { NextRequest, NextResponse } from 'next/server';
import { checkAuth } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { execFileSync } from 'node:child_process';
import { readApprovedUpdate, readServerUpdateStatus, REQUEST_COMMAND } from '@/server/server-update';
import { matchesApproval, FULL_SHA, SHA256 } from '@/server/server-update-policy';

export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
async function authorize() {
  const auth=await checkAuth();
  if (!auth.authorized) return auth.response;
  if (auth.session.user.role!=='SUPER_ADMIN'||typeof auth.userId!=='string'||!auth.userId) return json({error:'التحديث للمدير العام فقط.'},403);
  // A signed session may outlive role changes or account suspension.
  const current=await prisma.adminUser.findUnique({where:{id:auth.userId},select:{role:true,isActive:true}});
  if (current?.role!=='SUPER_ADMIN'||current.isActive!==true) return json({error:'التحديث للمدير العام النشط فقط.'},403);
  return null;
}
export async function GET(req:NextRequest) {
  try {
    const denied=await authorize();if(denied)return denied;
    if(req.nextUrl.searchParams.get('action')==='status')return json({success:true,status:readServerUpdateStatus()});
    return json({success:true,...await readApprovedUpdate()});
  } catch {return json({error:'تعذر التحقق من التحديث.'},503);}
}
export async function POST(req:NextRequest) {
  try {
    const denied=await authorize();if(denied)return denied;
    if(req.headers.get('sec-fetch-site')==='cross-site')return json({error:'الطلب من مصدر خارجي مرفوض.'},403);
    if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return json({error:'نوع الطلب غير صالح.'},415);
    const body=await req.json().catch(()=>null);
    if(!body||body.action!=='update'||typeof body.targetCommit!=='string'||!FULL_SHA.test(body.targetCommit)||
       typeof body.archiveSha256!=='string'||!SHA256.test(body.archiveSha256))return json({error:'حدد الإصدار الكامل المعتمد وبصمة الحزمة.'},400);
    if(readServerUpdateStatus().phase==='running')return json({error:'يوجد تحديث قيد التنفيذ.'},409);
    const update=await readApprovedUpdate();
    if(!update.ready)return json({error:'مشرف التحديث غير مجهز. راجع دليل الترقية الأولى.'},503);
    if(!update.hasUpdate||!matchesApproval(update.approval,body.targetCommit,body.archiveSha256))return json({error:'تغير الإصدار المعتمد أو تعذر التحقق منه. أعد الفحص.'},409);
    try {
      const args=[body.targetCommit,body.archiveSha256];
      if(process.getuid?.()===0)execFileSync(REQUEST_COMMAND,args,{timeout:5000,stdio:'ignore'});
      else execFileSync('sudo',['-n',REQUEST_COMMAND,...args],{timeout:5000,stdio:'ignore'});
    }catch{return json({error:'لم يؤكد مشرف الخادم قبول الطلب. تحقق من الحالة قبل إعادة المحاولة.',status:readServerUpdateStatus()},409);}
    return json({success:true,status:readServerUpdateStatus()},202);
  }catch{return json({error:'تعذر بدء التحديث.'},503);}
}

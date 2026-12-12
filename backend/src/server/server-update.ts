import 'server-only';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { getAppDir } from '@/server/app-version';
import { isHadramoutOrigin } from '@/server/update-source';
import { fetchServerApproval, verifyApprovedHistory, publicUpdateStatus, FULL_SHA } from '@/server/server-update-policy';

export const REQUEST_COMMAND = '/usr/local/sbin/hadramout-update-request';
export function readServerUpdateStatus() {
  try { return publicUpdateStatus(JSON.parse(readFileSync('/var/lib/hadramout-update/status.json','utf8'))); }
  catch { return {phase:'idle'}; }
}
export async function readApprovedUpdate() {
  const cwd = getAppDir();
  const git = (args:string[]) => execFileSync('git',args,{cwd,timeout:12000,stdio:'pipe',env:{...process.env,GIT_TERMINAL_PROMPT:'0'}}).toString().trim();
  const ready = existsSync(REQUEST_COMMAND) && existsSync('/usr/local/lib/hadramout-update/worker.sh') && existsSync('/etc/systemd/system/hadramout-update.service');
  let localCommit='unknown',mainCommit='unknown';
  const unavailable = (reason:string) => ({localCommit,mainCommit,remoteCommit:'unknown',hasUpdate:false,behindCount:0,approval:null,ready,reason,commits:[] as {hash:string;date:string;author:string;subject:string}[]});
  let failureStage:'local'|'origin'|'fetch'|'main'|'approval'|'history'='local';
  try {
    localCommit=git(['rev-parse','HEAD']);
    failureStage='origin';
    if (!FULL_SHA.test(localCommit)||!isHadramoutOrigin(git(['remote','get-url','--all','origin']))) return unavailable('مصدر التثبيت غير معتمد.');
    failureStage='fetch';
    git(['fetch','--quiet','origin','refs/heads/main:refs/remotes/origin/main']);
    failureStage='main';
    mainCommit=git(['rev-parse','refs/remotes/origin/main']);
    if(!FULL_SHA.test(mainCommit)){mainCommit='unknown';return unavailable('تعذر إثبات بصمة main.');}
    failureStage='approval';
    const approval=await fetchServerApproval();
    if (!approval) return unavailable('لا يوجد إصدار خادم معتمد يمكن التحقق منه؛ نجاح البناء وحده لا يكفي.');
    failureStage='history';
    if (localCommit===approval.commit) {
      git(['merge-base','--is-ancestor',approval.commit,mainCommit]);
      if(git(['rev-parse',approval.commit+'^{tree}'])!==approval.tree)return unavailable('تعذر إثبات الإصدار المثبت.');
      return {...unavailable('الإصدار المعتمد مثبت.'),remoteCommit:approval.commit};
    }
    if (!verifyApprovedHistory(git,localCommit,mainCommit,approval)) return unavailable('مسار الترقية غير متوافق مع main.');
    const behindCount=Number(git(['rev-list','--count',localCommit+'..'+approval.commit]));
    if (!Number.isSafeInteger(behindCount)||behindCount<1) return unavailable('تعذر التحقق من التغييرات.');
    const commits=git(['log','-n','100','--format=%h%x09%ci%x09%an%x09%s',localCommit+'..'+approval.commit]).split('\n').filter(Boolean).map(line=>{
      const [hash,date,author,...subject]=line.split('\t');return {hash,date,author,subject:subject.join(' ')};
    });
    return {localCommit,mainCommit,remoteCommit:approval.commit,hasUpdate:true,behindCount,approval,ready,reason:ready?'':'يلزم تجهيز مشرف التحديث مرة واحدة من الطرفية.',commits};
  } catch {
    const reasons={local:'تعذر قراءة بصمة التثبيت المحلي.',origin:'تعذر قراءة مصدر Git المحلي.',fetch:'تعذر جلب main من المستودع الرسمي. تحقق من اتصال الخادم وصلاحيات حساب الخدمة.',main:'تعذر إثبات بصمة main.',approval:'تعذر التحقق من الإصدار المعتمد.',history:'تعذر التحقق من تاريخ الترقية.'};
    return unavailable(reasons[failureStage]);
  }
}

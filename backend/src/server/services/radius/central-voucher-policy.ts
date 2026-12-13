import type { Prisma } from '@prisma/client';
import { radiusVoucherPassword } from '../../../lib/hotspot-auth-mode';
import { evaluateVoucherPolicy } from '../../../lib/hotspot-voucher-policy';

// One read snapshot per decision. Called before and after credential verification.
// No reservation or mutation of accounting data is performed here.
export async function readCentralVoucherPolicy(tx:Prisma.TransactionClient,username:string,body:{nasIp?:unknown;packetSource?:unknown}) {
    const voucher=await tx.hotspotVoucher.findUnique({where:{code:username},include:{profile:true}});
    if(!voucher)return {allowed:false as const,attributes:{'control:Auth-Type':'Reject','reply:Reply-Message':'الكرت غير متاح'}};
    const now = new Date();
    const rejectVoucher=(reason:string)=>({allowed:false as const,attributes:{'control:Auth-Type':'Reject','reply:Reply-Message':reason}});
    // Central cards may authenticate only on a uniquely identified registered RADIUS NAS.
    // Packet-source binding at the actual FreeRADIUS policy is a separate mandatory gate.
    if(typeof body.nasIp!=='string'||!body.nasIp||body.packetSource!==body.nasIp)return rejectVoucher('تعذر إثبات هوية الشبكة');
    const targets=await tx.router.findMany({where:{nasname:body.nasIp},select:{id:true,authMode:true,isActive:true}});
    if(targets.length!==1||!targets[0].isActive||targets[0].authMode!=='radius'||(voucher.routerId&&voucher.routerId!==targets[0].id))return rejectVoucher('الكرت غير مصرح له على هذه الشبكة');
    // Never let the same username represent two service types. Historical
    // collisions require reconciliation, not silent reassignment or deletion.
    if(await tx.pppoeUser.count({where:{username:voucher.code}}))return rejectVoucher('هوية الكرت تتعارض مع حساب PPPoE');
    if((voucher.status==='WAITING'&&(voucher.firstLoginAt!==null||voucher.expiresAt!==null))||
       (voucher.status==='ACTIVE'&&(voucher.firstLoginAt===null||voucher.expiresAt===null)))return rejectVoucher('سجل تفعيل الكرت غير متسق');
    // Assigned cards cannot safely treat foreign historical counters as
    // current usage or silently ignore them. Preserve and hold for review.
    if(voucher.routerId&&await tx.radacct.count({where:{username:voucher.code,nasipaddress:{not:body.nasIp}}}))return rejectVoucher('سجل محاسبة الكرت يتعارض مع الراوتر المخصص');
    try{radiusVoucherPassword(voucher);}catch{return rejectVoucher('بيانات الكرت غير صالحة');}
    if(voucher.status==='EXPIRED')return rejectVoucher('صلاحية الكرت منتهية');
    if(!['WAITING','ACTIVE'].includes(voucher.status)||!voucher.profile.isActive)return rejectVoucher('الكرت غير متاح');
    // Verify the SQL credential row agrees with the central record. Never set
    // Cleartext-Password in the REST response, and never hide duplicates.
    const checks=await tx.radcheck.findMany({where:{username:voucher.code,attribute:'Cleartext-Password'},select:{value:true,nas_identifier:true,op:true}});
    if(checks.length!==1||checks[0].nas_identifier!==null||checks[0].op!==':='||checks[0].value!==radiusVoucherPassword(voucher))return rejectVoucher('بيانات المصادقة غير مؤكدة');
    // A positive aggregate can hide an individual negative counter. Refuse
    // corrupt input rather than allowing another session to offset it.
    const invalid=await tx.radacct.count({where:{username:voucher.code,OR:[
      {acctinputoctets:{lt:BigInt(0)}},{acctoutputoctets:{lt:BigInt(0)}},{acctsessiontime:{lt:0}}
    ]}});
    if(invalid)return rejectVoucher('سجل المحاسبة يحتوي على عدادات غير صالحة');
    // Historical synthetic rows can overlap real sessions. Do not count them,
    // delete them, or silently grant a fresh balance. Require reconciliation.
    const synthetic=await tx.radacct.count({where:{username:voucher.code,OR:[{acctsessionid:{startsWith:'hs-sync-'}},{acctuniqueid:{startsWith:'hs-'}}]}});
    if(synthetic)return rejectVoucher('سجل المحاسبة يحتاج إلى تسوية قبل السماح بالاتصال');
    const accounting=await tx.radacct.aggregate({where:{username:voucher.code},_sum:{acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true},_count:{_all:true,acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true}});
    const count=accounting._count._all;
    if((voucher.status==='WAITING'&&count>0)||(voucher.status==='ACTIVE'&&count===0))return rejectVoucher('سجل استخدام الكرت غير مؤكد');
    if(voucher.profile.usageQuota!==null&&(accounting._count.acctinputoctets!==count||accounting._count.acctoutputoctets!==count))return rejectVoucher('تعذر التحقق من استهلاك البيانات');
    if(voucher.profile.usageDuration!==null&&accounting._count.acctsessiontime!==count)return rejectVoucher('تعذر التحقق من وقت الاستخدام');
    // Count observed open sessions across all NAS, not just the requesting NAS.
    // This is an admission guard, NOT a reservation for unreported sessions.
    const open=await tx.radacct.count({where:{username:voucher.code,acctstoptime:null}});
    if(open>=voucher.profile.sharedUsers)return rejectVoucher('بلغ الكرت الحد الأقصى للجلسات المتزامنة');
    const policy=evaluateVoucherPolicy({validityValue:voucher.profile.validityValue,validityUnit:voucher.profile.validityUnit,usageQuota:voucher.profile.usageQuota,usageDuration:voucher.profile.usageDuration,usageDurationUnit:voucher.profile.usageDurationUnit,firstLoginAt:voucher.firstLoginAt,expiresAt:voucher.expiresAt,now,consumedInputBytes:accounting._sum.acctinputoctets??BigInt(0),consumedOutputBytes:accounting._sum.acctoutputoctets??BigInt(0),consumedSessionSeconds:BigInt(accounting._sum.acctsessiontime??0),sharedUsers:voucher.profile.sharedUsers});
    if(!policy.allowed){
      const reasons={'validity-expired':'صلاحية الكرت منتهية','quota-exhausted':'رصيد البيانات منتهٍ','usage-exhausted':'وقت الاستخدام منتهٍ'};
      return rejectVoucher(reasons[policy.reason!]||'الكرت غير متاح');
    }
    // Preliminary central policy: final FreeRADIUS attribute precedence,
    // actual packet-source proof, accounting reservations and active session
    // enforcement are still mandatory acceptance gates for this draft.
    // Explicit rlm_rest replacement operators avoid a stale SQL reply winning.
    const attribute=(value:string)=>({op:':=',do_xlat:false,value:[value]});
    const response:Record<string,ReturnType<typeof attribute>>={};
    for(const [key,value] of Object.entries(policy.replies))response['reply:'+key]=attribute(value);
    // Always overwrite the high word for a limited voucher, including zero.
    // A stale SQL high word must not enlarge a remaining sub-4GiB balance.
    if(policy.remainingBytes!==null&&!Object.hasOwn(policy.replies,'Mikrotik-Total-Limit-Gigawords'))
      response['reply:Mikrotik-Total-Limit-Gigawords']=attribute('0');
    if(voucher.profile.speed.trim())response['reply:Mikrotik-Rate-Limit']=attribute(voucher.profile.speed);
    // Internal control marker, not a reply attribute. The shipped virtual
    // server uses it to remove stale SQL limits without touching PPPoE.
    response['control:Tmp-String-0']=attribute('hadramout-central-'+(policy.remainingBytes===null?'unlimited':'limited')+'-'+(voucher.profile.speed.trim()?'limited':'open'));
    response['reply:Acct-Interim-Interval']=attribute('60');
    return {allowed:true as const,attributes:response,voucher};

}

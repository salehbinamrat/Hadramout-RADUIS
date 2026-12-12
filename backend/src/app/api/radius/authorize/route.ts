import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { nowWIB } from "@/lib/timezone";
import { radiusVoucherPassword } from '@/lib/hotspot-auth-mode';
import { evaluateVoucherPolicy } from '@/lib/hotspot-voucher-policy';

/**
 * RADIUS Authorize Hook
 * Called BEFORE authentication to check if voucher is allowed to login
 *
 * Queries DB langsung untuk PPPoE user status.
 *
 * Returns reject if:
 * 1. Voucher is expired
 * 2. Voucher status is EXPIRED
 * 3. Voucher has expiresAt in the past
 */
export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;

  let username: string | undefined;
  try {
    // Read body as text first (can only read once in Next.js)
    const rawBody = await request.text();
    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      // FreeRADIUS REST module may send escaped quotes (\" instead of ")
      // Cleanup and retry
      const cleaned = rawBody.replace(/\\"/g, '"');
      body = JSON.parse(cleaned);
    }
    username = body.username;

    if (!username) {
      return NextResponse.json({'control:Auth-Type':'Reject','reply:Reply-Message':'بيانات المصادقة غير صالحة'});
    }

    const voucher = await prisma.hotspotVoucher.findUnique({
      where: { code: username },
      include: { profile: true, router: {select:{authMode:true,isActive:true,nasname:true}} },
    });

    // If not a voucher, check if it's a PPPoE user
    if (!voucher) {
      // ---- Query DB langsung untuk PPPoE user status ----
      const pppoeUser = await prisma.pppoeUser.findUnique({
        where: { username },
        select: {
          id: true,
          username: true,
          status: true,
          expiredAt: true,
          name: true,
          autoIsolationEnabled: true,
        },
      });

      // Check if PPPoE user is blocked, stopped, or expired
      // NOTE: isolated users are NOT rejected - they login with restricted access
      if (pppoeUser) {
        const now = nowWIB();

        if (pppoeUser.status === 'blocked' || pppoeUser.status === 'BLOCKED') {
          const message = 'Akun Diblokir - Hubungi Admin';
          console.log(`[AUTHORIZE] REJECT: PPPoE user ${username} is blocked`);
          await logRejection(username, message);
          return NextResponse.json({
            "control:Auth-Type": "Reject",
            "reply:Reply-Message": message
          }, { status: 200 });
        }

        if (pppoeUser.status === 'stop' || pppoeUser.status === 'suspended' || pppoeUser.status === 'SUSPENDED') {
          const message = 'Langganan Dihentikan - Hubungi Admin';
          console.log(`[AUTHORIZE] REJECT: PPPoE user ${username} is stopped`);
          await logRejection(username, message);
          return NextResponse.json({
            "control:Auth-Type": "Reject",
            "reply:Reply-Message": message
          }, { status: 200 });
        }

        // Izinkan user isolated untuk login dengan profile 'isolir' (redirect ke halaman bayar)
        // radusergroup sudah di-set ke 'isolir' oleh auto-isolation job
        if (pppoeUser.status === 'isolated' || pppoeUser.status === 'ISOLATED') {
          console.log(`[AUTHORIZE] ALLOW (isolated): PPPoE user ${username} in isolir profile`);
          // HTTP 204: pass-through, radusergroup in radcheck already enforces isolir profile
          return new NextResponse(null, { status: 204 });
        }

        // Cek apakah masa aktif sudah habis (expiredAt lewat)
        // If autoIsolationEnabled=false: allow expired user to stay connected (No Action)
        // If autoIsolationEnabled=true: allow login (204) so radusergroup can apply isolir profile.
        //   The cron will update status to 'isolated' and move radusergroup to 'isolir'.
        //   Rejecting here would prevent the user from ever getting the isolir profile,
        //   leaving them fully disconnected instead of isolated.
        if (pppoeUser.expiredAt && now > new Date(pppoeUser.expiredAt)) {
          if (pppoeUser.autoIsolationEnabled === false) {
            console.log(`[AUTHORIZE] ALLOW (no-action): PPPoE user ${username} expired but autoIsolationEnabled=false`);
            return new NextResponse(null, { status: 204 });
          }
          // autoIsolationEnabled=true: allow login so isolir profile can be applied
          console.log(`[AUTHORIZE] ALLOW (expired): PPPoE user ${username} expired, isolir profile will be applied by radusergroup`);
          return new NextResponse(null, { status: 204 });
        }

        // PPPoE user found and all status checks passed — allow to proceed to SQL/radcheck auth
        console.log(`[AUTHORIZE] ALLOW: PPPoE user ${username} is valid (status: ${pppoeUser.status})`);
        return new NextResponse(null, { status: 204 });
      }

      // PPPoE user not found in database — REJECT.
      // Users not registered in the system (neither in pppoeUser nor hotspotVoucher)
      // must not be allowed to authenticate.
      console.log(`[AUTHORIZE] REJECT: User ${username} not found in database`);
      await logRejection(username, 'User Tidak Terdaftar');
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "User Tidak Terdaftar"
      }, { status: 200 });
    }

    const now = new Date();
    const rejectVoucher=(reason:string)=>NextResponse.json({'control:Auth-Type':'Reject','reply:Reply-Message':reason});
    // Central cards may authenticate only on a uniquely identified registered RADIUS NAS.
    // Packet-source binding at the actual FreeRADIUS policy is a separate mandatory gate.
    if(typeof body.nasIp!=='string'||!body.nasIp||body.packetSource!==body.nasIp)return rejectVoucher('تعذر إثبات هوية الشبكة');
    const targets=await prisma.router.findMany({where:{nasname:body.nasIp},select:{id:true,authMode:true,isActive:true}});
    if(targets.length!==1||!targets[0].isActive||targets[0].authMode!=='radius'||(voucher.routerId&&voucher.routerId!==targets[0].id))return rejectVoucher('الكرت غير مصرح له على هذه الشبكة');
    try{radiusVoucherPassword(voucher);}catch{return rejectVoucher('بيانات الكرت غير صالحة');}
    if(voucher.status==='EXPIRED')return rejectVoucher('صلاحية الكرت منتهية');
    if(!['WAITING','ACTIVE'].includes(voucher.status)||!voucher.profile.isActive)return rejectVoucher('الكرت غير متاح');
    // Verify the SQL credential row agrees with the central record. Never set
    // Cleartext-Password in the REST response, and never hide duplicates.
    const checks=await prisma.radcheck.findMany({where:{username:voucher.code,attribute:'Cleartext-Password'},select:{value:true,nas_identifier:true,op:true}});
    if(checks.length!==1||checks[0].nas_identifier!==null||checks[0].op!==':='||checks[0].value!==radiusVoucherPassword(voucher))return rejectVoucher('بيانات المصادقة غير مؤكدة');
    // Historical synthetic rows can overlap real sessions. Do not count them,
    // delete them, or silently grant a fresh balance. Require reconciliation.
    const synthetic=await prisma.radacct.count({where:{username:voucher.code,OR:[{acctsessionid:{startsWith:'hs-sync-'}},{acctuniqueid:{startsWith:'hs-'}}]}});
    if(synthetic)return rejectVoucher('سجل المحاسبة يحتاج إلى تسوية قبل السماح بالاتصال');
    const accounting=await prisma.radacct.aggregate({where:{username:voucher.code},_sum:{acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true},_count:{_all:true,acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true}});
    const count=accounting._count._all;
    if((voucher.status==='WAITING'&&count>0)||(voucher.status==='ACTIVE'&&count===0))return rejectVoucher('سجل استخدام الكرت غير مؤكد');
    if(voucher.profile.usageQuota!==null&&(accounting._count.acctinputoctets!==count||accounting._count.acctoutputoctets!==count))return rejectVoucher('تعذر التحقق من استهلاك البيانات');
    if(voucher.profile.usageDuration!==null&&accounting._count.acctsessiontime!==count)return rejectVoucher('تعذر التحقق من وقت الاستخدام');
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
    if(voucher.profile.speed.trim())response['reply:Mikrotik-Rate-Limit']=attribute(voucher.profile.speed);
    response['reply:Acct-Interim-Interval']=attribute('60');
    return NextResponse.json(response);

  } catch (error: any) {
    console.error('[AUTHORIZE] Policy verification failed');
    
    // Application failure must never deliberately authorize a SQL fallback.
    return NextResponse.json({'control:Auth-Type':'Reject','reply:Reply-Message':'تعذر التحقق من صلاحية الحساب'});

  }
}

/**
 * Log authentication rejection to radpostauth table
 * This shows up in FreeRADIUS logs and can be queried
 */
async function logRejection(username: string, replyMessage: string) {
  try {
    await prisma.radpostauth.create({
      data: {
        username: username,
        pass: replyMessage, // Store rejection reason in pass field
        reply: 'Access-Reject',
        authdate: nowWIB(),
      },
    });
    
    console.log(`[AUTHORIZE] Logged rejection for ${username}: ${replyMessage}`);
  } catch (error) {
    console.error('[AUTHORIZE] Failed to log rejection:', error);
  }
}

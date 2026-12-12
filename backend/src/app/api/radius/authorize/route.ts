import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { nowWIB } from "@/lib/timezone";
import { radiusVoucherPassword } from '@/lib/hotspot-auth-mode';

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
      // HTTP 204: no attributes to set, let FreeRADIUS continue
      return new NextResponse(null, { status: 204 });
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
    if(voucher.routerId && (!voucher.router || !voucher.router.isActive || voucher.router.authMode!=='radius' || body.nasIp!==voucher.router.nasname))return rejectVoucher('الكرت غير مصرح له على هذه الشبكة');
    try{radiusVoucherPassword(voucher);}catch{return rejectVoucher('بيانات الكرت غير صالحة');}
    if(!['WAITING','ACTIVE'].includes(voucher.status))return rejectVoucher('الكرت غير متاح');

    // Check 1: Voucher status is EXPIRED
    if (voucher.status === 'EXPIRED') {
      console.log(`[AUTHORIZE] REJECT: Voucher ${username} is EXPIRED (status)`);
      
      // Log rejection to radpostauth with descriptive reply
      await logRejection(username, 'Kode Voucher Kadaluarsa');
      
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "Kode Voucher Kadaluarsa"
      }, { status: 200 }); // Return 200 but with Reject auth type
    }

    // Check 2: Voucher has expiresAt in the past
    if (voucher.expiresAt && now > voucher.expiresAt) {
      console.log(`[AUTHORIZE] REJECT: Voucher ${username} expired at ${voucher.expiresAt.toISOString()}`);
      
      // Auto-update status to EXPIRED
      await prisma.hotspotVoucher.update({
        where: { id: voucher.id },
        data: { status: "EXPIRED" },
      });

      // Log rejection to radpostauth with time info
      await logRejection(username, 'Kode Voucher Kadaluarsa');
      
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "Kode Voucher Kadaluarsa"
      }, { status: 200 });
    }

    // Check 3: If voucher has active session and it's expired
    // (Session timeout exceeded)
    if (voucher.firstLoginAt && voucher.expiresAt) {
      const activeSession = await prisma.radacct.findFirst({
        where: {
          username: voucher.code,
          acctstoptime: null, // Still active
        },
        orderBy: { acctstarttime: 'desc' }
      });

      if (activeSession && now > voucher.expiresAt) {
        console.log(`[AUTHORIZE] REJECT: Session for ${username} exceeded time limit`);
        
        // Log rejection to radpostauth
        await logRejection(username, 'Waktu Habis - Voucher Kadaluarsa');
        
        return NextResponse.json({
          "control:Auth-Type": "Reject",
          "reply:Reply-Message": "Waktu Habis - Voucher Kadaluarsa"
        }, { status: 200 });
      }
    }

    // Voucher status is valid. SQL is the authoritative credential source for all
    // voucher modes; this hook must never replace the stored authentication data.
    // Also send dynamic Session-Timeout based on remaining timeleft.
    // This ensures that when a voucher reconnects (re-authenticates), RADIUS
    // sends the correct remaining time — not a reset full validity duration.
    // The radgroupreply Session-Timeout is also updated by hotspot_sync cronjob,
    // but this REST response provides a real-time override at auth time.
    console.log(`[AUTHORIZE] ALLOW: Voucher ${username} is valid (status: ${voucher.status})`);

    const response: Record<string, string> = {};

    if (voucher.expiresAt) {
      const remainingMs = voucher.expiresAt.getTime() - now.getTime();
      const remainingSec = Math.max(0, Math.floor(remainingMs / 1000));
      if (remainingSec > 0) {
        response["reply:Session-Timeout"] = remainingSec.toString();
      }
    }

    return Object.keys(response).length
      ? NextResponse.json(response)
      : new NextResponse(null, { status: 204 });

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

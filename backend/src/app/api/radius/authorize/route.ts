import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { nowWIB } from "@/lib/timezone";
import { readCentralVoucherPolicy } from '@/server/services/radius/central-voucher-policy';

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

    const decision=await prisma.$transaction(tx=>readCentralVoucherPolicy(tx,username!,body),{isolationLevel:'RepeatableRead'});
    return NextResponse.json(decision.attributes);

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

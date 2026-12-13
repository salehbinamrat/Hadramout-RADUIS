import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { nanoid } from "nanoid";
import { readCentralVoucherPolicy } from "@/server/services/radius/central-voucher-policy";


/**
 * RADIUS Post-Auth Hook
 * Called after successful authentication to:
 * 1. Set firstLoginAt and expiresAt on first login
 * 2. Check if voucher is expired
 * 3. Update voucher status
 *
 * New firstLoginAt and expiresAt are absolute UTC instants. Historical rows are not shifted.
 */

export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;

  try {
    const body = await request.json();
    const { username, reply, nasIp, packetSource } = body;

    // Only process Access-Accept
    if (reply !== "Access-Accept") {
      // HTTP 204: no attributes to set for non-Accept replies
      return new NextResponse(null, { status: 204 });
    }

    if(typeof username!=='string'||!username)return NextResponse.json({'control:Auth-Type':'Reject','reply:Reply-Message':'بيانات المصادقة غير صالحة'});
    let voucher = await prisma.hotspotVoucher.findUnique({
      where: { code: username },
      include: { profile: true },
    });

    const deny=(message:string)=>NextResponse.json({'control:Auth-Type':'Reject','reply:Reply-Message':message});
    // Account may have been removed between authorize and post-auth. Unknown
    // SQL-only credentials must never turn a deleted central card into a pass-through.
    if (!voucher) {
      const pppoe=await prisma.pppoeUser.findUnique({where:{username},select:{status:true}});
      if(!pppoe)return deny('الحساب غير مسجل في النظام');
      if(['blocked','stop','suspended'].includes(pppoe.status.toLowerCase()))return deny('الحساب موقوف');
      // Preserve existing isolation/billing behavior for recognized PPPoE.
      return new NextResponse(null, { status: 204 });
    }
    if(typeof nasIp!=='string'||!nasIp||packetSource!==nasIp)return deny('تعذر إثبات هوية الشبكة');
    const targets=await prisma.router.findMany({where:{nasname:nasIp},select:{id:true,authMode:true,isActive:true}});
    if(targets.length!==1||targets[0].authMode!=='radius'||!targets[0].isActive||(voucher.routerId&&voucher.routerId!==targets[0].id))return deny('الشبكة غير مصرح لها');
    if(!['WAITING','ACTIVE'].includes(voucher.status)||!voucher.profile.isActive||(voucher.firstLoginAt===null)!==(voucher.expiresAt===null))return deny('حالة الكرت غير مؤكدة');
    // Store new activation instants in UTC. Never shift historical records.
    const now = new Date();
    
    // Check if voucher is already expired (compare in same timezone)
    if (voucher.expiresAt && now >= voucher.expiresAt) {
      // Mark as expired and reject
      await prisma.hotspotVoucher.updateMany({
        where: { id: voucher.id, status: "ACTIVE", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });

      // Return RADIUS reject attributes (rlm_rest will send CoA/Disconnect)
      return NextResponse.json(
        {
          "control:Auth-Type": "Reject",
          "reply:Reply-Message": "Voucher Kadaluarsa",
        },
        { status: 200 },
      );
    }

    // Re-read all central policy inputs after the password check. The earlier
    // authorize reply is not sufficient when quota, NAS or status changed.
    const decision=await prisma.$transaction(tx=>readCentralVoucherPolicy(tx,username,{nasIp,packetSource}),{isolationLevel:'RepeatableRead'});
    if(!decision.allowed)return NextResponse.json(decision.attributes);
    voucher=decision.voucher;

    // First login: set firstLoginAt and calculate expiresAt
    // Never overwrite an existing absolute expiry or reactivate an expired card.
    // Inconsistent historical rows require a separate audited repair.
    if (!voucher.firstLoginAt && !voucher.expiresAt && voucher.status === "WAITING") {
      const { validityValue, validityUnit } = voucher.profile;

      let intervalMs = 0;
      switch (validityUnit) {
        case "MINUTES":
          intervalMs = validityValue * 60 * 1000;
          break;
        case "HOURS":
          intervalMs = validityValue * 60 * 60 * 1000;
          break;
        case "DAYS":
          intervalMs = validityValue * 24 * 60 * 60 * 1000;
          break;
        case "MONTHS":
          // Approximate 30 days per month
          intervalMs = validityValue * 30 * 24 * 60 * 60 * 1000;
          break;
      }

      // Calculate absolute expiry from first successful authentication.
      const expiresAt = new Date(now.getTime() + intervalMs);

      // Compare-and-set in SQL: simultaneous first-login callbacks cannot
      // overwrite the winning activation timestamp or restart validity.
      if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || !Number.isFinite(expiresAt.getTime())) {
        throw new Error("Invalid hotspot validity duration");
      }
      const activated = await prisma.hotspotVoucher.updateMany({
        where: { id: voucher.id, firstLoginAt: null, expiresAt: null, status: "WAITING" },
        data: {
          firstLoginAt: now,
          expiresAt: expiresAt,
          status: "ACTIVE",
        },
      });
      if (activated.count !== 1) return deny('تفعيل الكرت متزامن؛ أعد المحاولة بعد تأكيد الجلسة');

      // Auto-sync to Keuangan (realtime for manual/agent vouchers)
      if (!voucher.orderId) {
        try {
          // Use ID lookup (stable) - category name is "Penjualan Voucher Hotspot"
          const hotspotCategory = await prisma.transactionCategory.findUnique({
            where: { id: "cat-income-hotspot" },
          });

          if (hotspotCategory) {
            const existingTransaction = await prisma.transaction.findFirst({
              where: { reference: `VOUCHER-${voucher.code}` },
            });

            if (!existingTransaction) {
              const isAgentVoucher = voucher.agentId !== null;
              const hasResellerFee = voucher.profile.resellerFee > 0;
              
              // Income = sellingPrice (harga jual ke customer)
              const incomeAmount = voucher.profile.sellingPrice;
              
              await prisma.transaction.create({
                data: {
                  id: nanoid(),
                  categoryId: hotspotCategory.id,
                  type: "INCOME",
                  amount: incomeAmount,
                  description: `Voucher ${voucher.profile.name} - ${voucher.code}${isAgentVoucher ? ' (Agent)' : ''}`,
                  date: now,
                  reference: `VOUCHER-${voucher.code}`,
                  notes: `Pendapatan voucher hotspot (Harga Jual: Rp ${incomeAmount}, Harga Modal: Rp ${voucher.profile.costPrice})`,
                },
              });
              console.log(
                `[POST-AUTH] Keuangan synced: ${voucher.code} - Income Rp ${incomeAmount}`,
              );

              // If agent voucher, record commission as expense
              // Net profit = sellingPrice - resellerFee
              if (isAgentVoucher && hasResellerFee) {
                const agentCategory = await prisma.transactionCategory.findUnique({
                  where: { id: "cat-expense-komisi" },
                });

                if (agentCategory) {
                  const agent = await prisma.agent.findUnique({
                    where: { id: voucher.agentId! },
                    select: { name: true },
                  });
                  
                  const agentName = agent?.name || 'Unknown';
                  const commissionAmount = voucher.profile.resellerFee;
                  const netProfit = incomeAmount - commissionAmount;
                  
                  await prisma.transaction.create({
                    data: {
                      id: nanoid(),
                      categoryId: agentCategory.id,
                      type: "EXPENSE",
                      amount: commissionAmount,
                      description: `Komisi Agent ${agentName} - Voucher ${voucher.code}`,
                      date: now,
                      reference: `COMMISSION-${voucher.code}`,
                      notes: `Komisi agent untuk voucher ${voucher.profile.name} (Net Profit: Rp ${netProfit})`,
                    },
                  });
                  console.log(
                    `[POST-AUTH] Agent commission: ${voucher.code} - Rp ${commissionAmount} (Net: Rp ${netProfit})`,
                  );
                }
              }
            }
          }
        } catch (keuanganError) {
          console.error("[POST-AUTH] Keuangan sync error:", keuanganError);
        }
      }

      return NextResponse.json(decision.attributes);
    }

    // Return the newly checked remaining attributes, not the earlier snapshot.
    return NextResponse.json(decision.attributes);
  } catch (error: any) {
    console.error('RADIUS post-auth verification failed');
    return NextResponse.json({error:'تعذر تثبيت تفعيل الحساب'},{status:503});
  }
}

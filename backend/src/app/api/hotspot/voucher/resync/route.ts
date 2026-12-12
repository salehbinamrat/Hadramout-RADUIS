import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { prisma } from '@/server/db/client'
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service'
import { syncVoucherToAssignedRouter } from '@/server/services/mikrotik/hotspot-voucher.service'

/**
 * POST /api/hotspot/voucher/resync
 * Re-sync all vouchers to RADIUS with correct structure
 */
export async function POST() {
  try {
    const authCheck = await requirePermission('hotspot.manage')
    if (!authCheck.authorized) return authCheck.response
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: {
        status: { in: ['WAITING', 'ACTIVE'] }
      }
    })

    let successCount = 0
    const errors = []

    for (const voucher of vouchers) {
      try {
        const central=await syncVoucherToRadius(voucher.id)
        if(central.skippedLocal){
          const local=await syncVoucherToAssignedRouter(voucher.id)
          if(local.total!==1||local.success!==1)throw new Error('لم تؤكد المزامنة المحلية')
        }
        successCount++
      } catch (error: any) {
        errors.push({
          code: voucher.code,
          error: error.message
        })
      }
    }

    return NextResponse.json({
      success: errors.length===0,
      total: vouchers.length,
      synced: successCount,
      failed: errors.length,
      errors
    })
  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message
    }, { status: 500 })
  }
}

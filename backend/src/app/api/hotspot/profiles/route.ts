import { NextResponse } from 'next/server'
import { prisma } from '@/server/db/client'
import { parseHotspotSpeed } from '@/lib/hotspot-speed'
import { parseProfileQuota } from '@/lib/hotspot-profile-quota'
import { syncProfileToRadius, syncExistingHotspotVoucherRates } from '@/server/services/radius/hotspot-sync.service'
import { syncHotspotProfileToAllLocalRouters, deleteHotspotProfileFromAllLocalRouters } from '@/server/services/mikrotik/hotspot-profile.service'
import { requirePermission } from '@/server/middleware/api-auth'

export async function GET() {
  try {
    const authCheck = await requirePermission('hotspot.view');
    if (!authCheck.authorized) return authCheck.response;

    const profiles = await prisma.hotspotProfile.findMany({
      orderBy: {
        createdAt: 'desc'
      }
    })

    // Convert BigInt to number for JSON serialization
    const serializedProfiles = profiles.map(profile => ({
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }))

    return NextResponse.json({ profiles: serializedProfiles })
  } catch (error) {
    console.error('Get profiles error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'بيانات الباقة غير صالحة' }, { status: 400 })
    const {
      name,
      costPrice,
      resellerFee,
      speed: requestedSpeed,
      speedMode,
      groupProfile,
      sharedUsers,
      validityValue,
      validityUnit,
      usageQuota,
      usageDuration,
      usageDurationUnit,
      agentAccess,
      eVoucherAccess,
    } = body

    const parsedQuota = parseProfileQuota(usageQuota)
    if (parsedQuota === undefined) return NextResponse.json({ error: 'حصة البيانات يجب أن تكون عدد بايتات صحيحًا غير سالب وضمن مجال الدقة' }, { status: 400 })
    const speed = parseHotspotSpeed(speedMode, requestedSpeed)
    // Validation
    if (speed === null || !name || !costPrice || !validityValue || !validityUnit) {
      return NextResponse.json(
        { error: 'تحقق من الحقول المطلوبة وإعدادات السرعة' },
        { status: 400 }
      )
    }

    const sellingPrice = parseInt(costPrice) + (parseInt(resellerFee) || 0)

    const profile = await prisma.hotspotProfile.create({
      data: {
        id: crypto.randomUUID(),
        name,
        costPrice: parseInt(costPrice),
        resellerFee: parseInt(resellerFee) || 0,
        sellingPrice,
        speed,
        groupProfile,
        sharedUsers: parseInt(sharedUsers) || 1,
        validityValue: parseInt(validityValue),
        validityUnit,
        usageQuota: parsedQuota,
        usageDuration: usageDuration ? parseInt(usageDuration) : null,
        usageDurationUnit: usageDurationUnit || 'HOURS',
        agentAccess: agentAccess ?? true,
        eVoucherAccess: eVoucherAccess ?? true,
      },
    })

    const syncWarnings: string[] = []
    // Auto-sync to RADIUS
    try {
      const result = await syncProfileToRadius(profile.id)
      if (result.sharedGroup) syncWarnings.push('مجموعة RADIUS مشتركة؛ لم تُعدّل قيودها العامة. تحقق من إعدادات المجموعة على الراوتر.')
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة مجموعة RADIUS')
      console.error('RADIUS sync error:', syncError)
      // Don't fail the request if sync fails
    }

    // Auto-sync to MikroTik local-only routers
    try {
      const result = await syncHotspotProfileToAllLocalRouters(profile.id, 'create')
      if (result.failed > 0) syncWarnings.push(`تعذرت مزامنة ${result.failed} راوتر`)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة MikroTik')
      console.error('MikroTik local sync error:', syncError)
    }

    // Serialize BigInt fields for JSON response
    const serializedProfile = {
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }

    return NextResponse.json({ profile: serializedProfile, syncWarnings }, { status: 201 })
  } catch (error: any) {
    console.error('Create profile error:', error)
    if (error.code === 'P2002') {
      return NextResponse.json({ error: 'Profile name already exists' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'بيانات الباقة غير صالحة' }, { status: 400 })
    const {
      id,
      name,
      costPrice,
      resellerFee,
      speed: requestedSpeed,
      speedMode,
      groupProfile,
      sharedUsers,
      validityValue,
      validityUnit,
      usageQuota,
      usageDuration,
      usageDurationUnit,
      agentAccess,
      eVoucherAccess,
      isActive,
    } = body

    if (!id) {
      return NextResponse.json({ error: 'Profile ID required' }, { status: 400 })
    }

    const sellingPrice = parseInt(costPrice) + (parseInt(resellerFee) || 0)

    const parsedQuota = parseProfileQuota(usageQuota)
    if (parsedQuota === undefined) return NextResponse.json({ error: 'حصة البيانات يجب أن تكون عدد بايتات صحيحًا غير سالب وضمن مجال الدقة' }, { status: 400 })
    const speed = parseHotspotSpeed(speedMode, requestedSpeed)
    if (speed === null) return NextResponse.json({ error: 'إعدادات السرعة غير صالحة؛ اختر سرعة مفتوحة أو حدد الرفع والتنزيل' }, { status: 400 })
    const previous = await prisma.hotspotProfile.findUnique({ where: { id }, select: { name: true, speed: true } })
    if (!previous) return NextResponse.json({ error: 'الباقة غير موجودة' }, { status: 404 })
    const profile = await prisma.hotspotProfile.update({
      where: { id },
      data: {
        name,
        costPrice: parseInt(costPrice),
        resellerFee: parseInt(resellerFee) || 0,
        sellingPrice,
        speed,
        groupProfile,
        sharedUsers: parseInt(sharedUsers) || 1,
        validityValue: parseInt(validityValue),
        validityUnit,
        usageQuota: parsedQuota,
        usageDuration: usageDuration ? parseInt(usageDuration) : null,
        usageDurationUnit: usageDurationUnit || 'HOURS',
        agentAccess,
        eVoucherAccess,
        isActive,
      },
    })

    const syncWarnings: string[] = []
    // Auto-sync to RADIUS
    try {
      const result = await syncProfileToRadius(profile.id)
      if (result.sharedGroup) syncWarnings.push('مجموعة RADIUS مشتركة؛ لم تُعدّل قيودها العامة. تحقق من إعدادات المجموعة على الراوتر.')
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة مجموعة RADIUS')
      console.error('RADIUS sync error:', syncError)
    }

    // Repair only existing voucher rate attributes; never recreate credentials or reset expiry.
    try {
      await syncExistingHotspotVoucherRates(profile.id, previous.name)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة سرعة بعض الكروت؛ أعد المزامنة')
      console.error('Voucher rate sync error:', syncError)
    }
    // Auto-sync to MikroTik local-only routers
    try {
      const result = await syncHotspotProfileToAllLocalRouters(profile.id, 'update')
      if (result.failed > 0) syncWarnings.push(`تعذرت مزامنة ${result.failed} راوتر`)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة MikroTik')
      console.error('MikroTik local sync error:', syncError)
    }

    // Serialize BigInt fields for JSON response
    const serializedProfile = {
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }

    return NextResponse.json({ profile: serializedProfile, syncWarnings })
  } catch (error: any) {
    console.error('Update profile error:', error)
    if (error.code === 'P2002') {
      return NextResponse.json({ error: 'Profile name already exists' }, { status: 400 })
    }
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Profile ID required' }, { status: 400 })
    }

    const voucherCount = await prisma.hotspotVoucher.count({
      where: { profileId: id }
    })

    if (voucherCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete profile with ${voucherCount} associated voucher(s)` },
        { status: 400 }
      )
    }

    // Remove from MikroTik local-only routers before deleting from DB
    try {
      await deleteHotspotProfileFromAllLocalRouters(id)
    } catch (syncError) {
      console.error('MikroTik local delete error:', syncError)
    }

    await prisma.hotspotProfile.delete({
      where: { id }
    })

    return NextResponse.json({ message: 'Profile deleted successfully' })
  } catch (error: any) {
    console.error('Delete profile error:', error)
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

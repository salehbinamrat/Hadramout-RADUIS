import 'server-only'
import { prisma } from '@/server/db/client'
import { hotspotRateReply, hotspotVoucherGroup } from '@/lib/hotspot-speed'
import { radiusVoucherPassword } from '@/lib/hotspot-auth-mode'

/**
 * Sync hotspot profile to RADIUS radgroupreply table
 */
export async function syncProfileToRadius(profileId: string) {
  try {
    const profile = await prisma.hotspotProfile.findUnique({
      where: { id: profileId }
    })

    if (!profile) {
      throw new Error('Profile not found')
    }

    const groupName = profile.groupProfile || `hs-${profile.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`

    // An inherited group name can be shared by multiple Hotspot/PPPoE plans.
    // Do not erase or overwrite shared reply rules when editing one plan.
    const [otherHotspot, otherPppoe] = await Promise.all([
      prisma.hotspotProfile.count({ where: { id: { not: profile.id }, groupProfile: groupName } }),
      prisma.pppoeProfile.count({ where: { groupName } }),
    ])
    if (otherHotspot || otherPppoe) return { success: true, groupName, sharedGroup: true }
    await prisma.$transaction(async tx => {
      await tx.radgroupreply.deleteMany({
        where: { groupname: groupName, attribute: { in: ['Mikrotik-Rate-Limit', 'Simultaneous-Use'] } }
      })
      await tx.radgroupreply.createMany({
        data: [
          ...hotspotRateReply(groupName, profile.speed),
          { groupname: groupName, attribute: 'Simultaneous-Use', op: ':=', value: profile.sharedUsers.toString() }
        ]
      })
    })
    return { success: true, groupName, sharedGroup: false }
  } catch (error) {
    console.error('Sync profile to RADIUS error:', error)
    throw error
  }
}

/**
 * Sync single voucher to RADIUS
 * Structure like production:
 * - radcheck: password only
 * - radusergroup: username -> unique group per voucher (hotspot-{profile}-{code})
 * - radgroupreply: unique group -> Mikrotik-Group + Rate-Limit + Session-Timeout
 * 
 * @param voucherIdOrCode - voucher ID or code (for direct sync with custom password)
 * @param customPassword - optional custom password (if different from username)
 * @param customGroupProfile - optional custom group profile
 * @param options - additional options like nasIpAddress, lockMac
 */
export async function syncVoucherToRadius(
  voucherIdOrCode: string, 
  customPassword?: string,
  customGroupProfile?: string,
  _options?: { nasIpAddress?: string; lockMac?: boolean }
) {
  try {
    return await prisma.$transaction(async tx=>{
    // Try to find by ID first, then by code
    let voucher = await tx.hotspotVoucher.findUnique({
      where: { id: voucherIdOrCode },
      include: { profile: true, router: true }
    })

    if (!voucher) {
      voucher = await tx.hotspotVoucher.findUnique({
        where: { code: voucherIdOrCode },
        include: { profile: true, router: true }
      })
    }

    if (!voucher) {
      throw new Error('Voucher not found')
    }

    // Serialize resync of the same voucher; re-read after acquiring row lock.
    await tx.$queryRaw`SELECT id FROM hotspot_vouchers WHERE id=${voucher.id} FOR UPDATE`
    voucher=await tx.hotspotVoucher.findUniqueOrThrow({where:{id:voucher.id},include:{profile:true,router:true}})
    if(await tx.pppoeUser.count({where:{username:voucher.code}}))throw new Error('Voucher conflicts with PPPoE identity')
    if(voucher.routerId && (!voucher.router || !voucher.router.isActive || !['local','radius'].includes(voucher.router.authMode)))throw new Error('Invalid voucher router mode');
    if(voucher.router?.authMode==='local')return {success:true,groupName:null,skippedLocal:true};
    // Generate unique group name per voucher: hotspot-{profileName}-{voucherCode}
    const profileName = voucher.profile.name.toLowerCase().replace(/[^a-z0-9]/g, '')
    const uniqueGroupName = `hotspot-${profileName}-${voucher.code}`
    
    // MikroTik profile name from groupProfile or use default
    const mikrotikProfile = customGroupProfile || voucher.profile.groupProfile || 'SALFANET'

    // Determine password: custom, voucher's separate password, or same as code
    const password = radiusVoucherPassword(voucher)
    if(customPassword!==undefined && customPassword!==password)throw new Error('Credential override refused')

    // 1. Add to radcheck (password only)
    // Note: NAS-IP-Address restriction via radcheck doesn't work in standard FreeRADIUS
    // Router restriction is stored in database for reference/filtering but not enforced at RADIUS level
    const existingChecks=await tx.radcheck.findMany({where:{username:voucher.code,attribute:'Cleartext-Password'}})
    if(existingChecks.length>1||existingChecks.some(r=>r.nas_identifier!==null))throw new Error('Ambiguous voucher credentials; reconcile before resync')
    const existingRadcheck = await tx.radcheck.findFirst({
      where: { username: voucher.code, attribute: 'Cleartext-Password', nas_identifier: null }
    })
    if (existingRadcheck) {
      await tx.radcheck.update({
        where: { id: existingRadcheck.id },
        data: { value: password }
      })
    } else {
      await tx.radcheck.create({
        data: {
          username: voucher.code,
          attribute: 'Cleartext-Password',
          op: ':=',
          value: password
        }
      })
    }

    // 2. Add to radusergroup (unique group per voucher)
    const existingRadusergroup = await tx.radusergroup.findFirst({
      where: { username: voucher.code, groupname: uniqueGroupName, nas_identifier: null }
    })
    if (existingRadusergroup) {
      await tx.radusergroup.update({
        where: { id: existingRadusergroup.id },
        data: { priority: 1 }
      })
    } else {
      await tx.radusergroup.create({
        data: {
          username: voucher.code,
          groupname: uniqueGroupName,
          priority: 1
        }
      })
    }

    // 3. Create radgroupreply entries for this unique group
    await tx.radgroupreply.deleteMany({
      where: { groupname: uniqueGroupName }
    })

    // Calculate session timeout in seconds
    // If voucher is already ACTIVE (has expiresAt), use remaining timeleft
    // so migration from local to RADIUS doesn't reset the voucher timer.
    // If voucher is WAITING (never used), use full validity duration.
    let sessionTimeout = 0
    if (voucher.status === 'ACTIVE' && voucher.expiresAt) {
      const now = new Date()
      const remainingMs = voucher.expiresAt.getTime() - now.getTime()
      sessionTimeout = Math.max(0, Math.floor(remainingMs / 1000))
      // If already expired, set to 0 (will be rejected by authorize route)
      if (sessionTimeout === 0) sessionTimeout = 1 // minimum 1s to avoid issues
    } else {
      switch (voucher.profile.validityUnit) {
        case 'MINUTES':
          sessionTimeout = voucher.profile.validityValue * 60
          break
        case 'HOURS':
          sessionTimeout = voucher.profile.validityValue * 3600
          break
        case 'DAYS':
          sessionTimeout = voucher.profile.validityValue * 86400
          break
        case 'MONTHS':
          sessionTimeout = voucher.profile.validityValue * 30 * 86400
          break
      }
    }

    // Add Mikrotik-Group (profile name in MikroTik)
    await tx.radgroupreply.create({
      data: {
        groupname: uniqueGroupName,
        attribute: 'Mikrotik-Group',
        op: ':=',
        value: mikrotikProfile
      }
    })

    // Open speed has no rate attribute; group replacement above removes old limits.
    const rateRows = hotspotRateReply(uniqueGroupName, voucher.profile.speed)
    if (rateRows.length) await tx.radgroupreply.createMany({ data: rateRows })

    // Add Session-Timeout
    await tx.radgroupreply.create({
      data: {
        groupname: uniqueGroupName,
        attribute: 'Session-Timeout',
        op: ':=',
        value: sessionTimeout.toString()
      }
    })

    return { success: true, groupName: uniqueGroupName }
    }, {timeout:30000,isolationLevel:'ReadCommitted'})
  } catch (error) {
    console.error('Sync voucher to RADIUS error:', error)
    throw error
  }
}

/**
 * Remove voucher from RADIUS
 * Also removes the unique radgroupreply entries
 */
export async function removeVoucherFromRadius(code: string) {
  try {
    const voucher = await prisma.hotspotVoucher.findUnique({
      where: { code },
      include: { profile: true }
    })

    if (voucher) {
      const profileName = voucher.profile.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      const uniqueGroupName = `hotspot-${profileName}-${code}`
      
      await prisma.radgroupreply.deleteMany({
        where: { groupname: uniqueGroupName }
      })
    }

    await prisma.radcheck.deleteMany({
      where: { username: code }
    })

    await prisma.radusergroup.deleteMany({
      where: { username: code }
    })

    return { success: true }
  } catch (error) {
    console.error('Remove voucher from RADIUS error:', error)
    throw error
  }
}

/**
 * Sync voucher statuses from RADIUS radacct table.
 * For RADIUS-mode routers, active sessions are in radacct (acctstoptime IS NULL).
 * This updates voucher status to ACTIVE and sets firstLoginAt from acctstarttime.
 *
 * Also closes vouchers that were ACTIVE but no longer have an open radacct session
 * and whose expiresAt has passed.
 */
export async function syncVoucherStatusFromRadius(): Promise<{
  activated: number;
  expired: number;
  total: number;
  errors: string[];
}> {
  const errors: string[] = [];
  const now = new Date();

  try {
    // 1. Find all active radacct sessions (acctstoptime IS NULL) whose username
    //    matches a hotspot voucher code
    const activeRadacct = await prisma.radacct.findMany({
      where: {
        acctstoptime: null,
      },
      select: {
        username: true,
        acctstarttime: true,
        nasipaddress: true,
      },
    });

    if (activeRadacct.length === 0) {
      // No active RADIUS sessions — just expire old ACTIVE vouchers
      const expired = await prisma.hotspotVoucher.updateMany({
        where: {
          status: 'ACTIVE',
          expiresAt: { lt: now, not: null },
        },
        data: { status: 'EXPIRED' },
      });
      return { activated: 0, expired: expired.count, total: 0, errors };
    }

    const activeUsernames = new Set(activeRadacct.map((s) => s.username));
    const activeSessionMap = new Map<string, Date>();
    for (const s of activeRadacct) {
      const existing = activeSessionMap.get(s.username);
      if (!existing || (s.acctstarttime && new Date(s.acctstarttime) < existing)) {
        if (s.acctstarttime) activeSessionMap.set(s.username, new Date(s.acctstarttime));
      }
    }

    // 2. Find vouchers that match active radacct sessions
    const waitingOrActiveVouchers = await prisma.hotspotVoucher.findMany({
      where: {
        status: { in: ['WAITING', 'ACTIVE'] },
        code: { in: Array.from(activeUsernames) },
      },
      select: {
        id: true,
        code: true,
        status: true,
        firstLoginAt: true,
        expiresAt: true,
        profile: { select: { validityValue: true, validityUnit: true } },
      },
    });

    let activated = 0;
    for (const voucher of waitingOrActiveVouchers) {
      const sessionStart = activeSessionMap.get(voucher.code);
      if (!sessionStart) continue;

      const updateData: any = {};

      // Set firstLoginAt from radacct if not already set
      if (!voucher.firstLoginAt) {
        updateData.firstLoginAt = sessionStart;

        if (!voucher.expiresAt) {
          const { validityValue, validityUnit } = voucher.profile;
          let intervalMs = 0;
          switch (validityUnit) {
            case 'MINUTES': intervalMs = validityValue * 60 * 1000; break;
            case 'HOURS': intervalMs = validityValue * 60 * 60 * 1000; break;
            case 'DAYS': intervalMs = validityValue * 24 * 60 * 60 * 1000; break;
            case 'MONTHS': intervalMs = validityValue * 30 * 24 * 60 * 60 * 1000; break;
          }
          if (intervalMs > 0) {
            updateData.expiresAt = new Date(sessionStart.getTime() + intervalMs);
          }
        }
      }

      if (voucher.status !== 'ACTIVE') {
        updateData.status = 'ACTIVE';
        activated++;
      }

      if (Object.keys(updateData).length > 0) {
        await prisma.hotspotVoucher.update({
          where: { id: voucher.id },
          data: updateData,
        });
      }
    }

    // 3. Expire ACTIVE vouchers whose expiresAt has passed and are NOT in active radacct
    const expired = await prisma.hotspotVoucher.updateMany({
      where: {
        status: { in: ['WAITING', 'ACTIVE'] },
        expiresAt: { lt: now, not: null },
        code: { notIn: Array.from(activeUsernames) },
      },
      data: { status: 'EXPIRED' },
    });

    return {
      activated,
      expired: expired.count,
      total: waitingOrActiveVouchers.length,
      errors,
    };
  } catch (error: any) {
    errors.push(error?.message || 'Unknown error');
    return { activated: 0, expired: 0, total: 0, errors };
  }
}

/**
 * Sync batch of vouchers to RADIUS
 */
export async function syncBatchToRadius(batchCode: string) {
  try {
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { batchCode },
      include: { profile: true }
    })

    let successCount = 0
    const errors = []

    for (const voucher of vouchers) {
      try {
        await syncVoucherToRadius(voucher.id)
        successCount++
      } catch (error: any) {
        errors.push({ voucherId: voucher.id, error: error.message })
      }
    }

    return {
      total: vouchers.length,
      successCount,
      failedCount: errors.length,
      errors
    }
  } catch (error) {
    console.error('Sync batch to RADIUS error:', error)
    throw error
  }
}


/** Update rate only on existing voucher-specific RADIUS groups; retain expiry and credentials. */
export async function syncExistingHotspotVoucherRates(profileId: string, previousName?: string) {
  const profile = await prisma.hotspotProfile.findUniqueOrThrow({ where: { id: profileId }, select: { name: true, speed: true } })
  let cursor: string | undefined
  let updated = 0
  while (true) {
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { profileId, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, code: true }, orderBy: { id: 'asc' }, take: 250,
    })
    if (!vouchers.length) break
    cursor = vouchers[vouchers.length - 1].id
    const expected = new Map<string, string>()
    for (const voucher of vouchers) {
      for (const name of new Set([profile.name, previousName ?? profile.name])) {
        expected.set(hotspotVoucherGroup(name, voucher.code), voucher.code)
      }
    }
    await prisma.$transaction(async tx => {
      const current = await tx.hotspotProfile.findUniqueOrThrow({ where: { id: profileId }, select: { name: true, speed: true } })
      if (current.name !== profile.name || current.speed !== profile.speed) throw new Error('Profile changed during rate sync')
      const memberships = await tx.radusergroup.findMany({
        where: { groupname: { in: [...expected.keys()] } },
        select: { groupname: true, username: true },
      })
      const owned = new Set<string>()
      const foreign = new Set<string>()
      for (const member of memberships) {
        if (expected.get(member.groupname) === member.username) owned.add(member.groupname)
        else foreign.add(member.groupname)
      }
      const groups = [...owned].filter(group => !foreign.has(group))
      if (!groups.length) return
      const replies = await tx.radgroupreply.findMany({
        where: { groupname: { in: groups } }, select: { groupname: true }, distinct: ['groupname'],
      })
      const existing = replies.map(r => r.groupname).filter(group => owned.has(group) && !foreign.has(group))
      if (!existing.length) return
      await tx.radgroupreply.deleteMany({ where: { groupname: { in: existing }, attribute: 'Mikrotik-Rate-Limit' } })
      const rows = existing.flatMap(group => hotspotRateReply(group, current.speed))
      if (rows.length) await tx.radgroupreply.createMany({ data: rows })
      updated += existing.length
    })
  }
  return updated
}

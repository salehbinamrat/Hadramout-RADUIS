import type {Prisma} from '@prisma/client';
import {lockHotspotRouter} from './hotspot-router-boundary';
import {radiusVoucherPassword,validRouterAuthMode} from '@/lib/hotspot-auth-mode';
import {hotspotRateReply,hotspotVoucherGroup} from '@/lib/hotspot-speed';
type Voucher={code:string;password:string|null;voucherType:string;routerId:string|null};
type Profile={name:string;groupProfile:string|null;speed:string;validityUnit:string;validityValue:number};
// Caller MUST use the same transaction as creation, debit or order state.
// Never replace credentials of another account on a collision.
export async function initializeNewVoucherRadius(tx:Prisma.TransactionClient,voucher:Voucher,profile:Profile){
 const password=radiusVoucherPassword(voucher);
 const [checks,groups,replies,pppoe]=await Promise.all([
  tx.radcheck.count({where:{username:voucher.code}}),tx.radusergroup.count({where:{username:voucher.code}}),
  tx.radreply.count({where:{username:voucher.code}}),tx.pppoeUser.count({where:{username:voucher.code}})]);
 if(checks||groups||replies||pppoe)throw new Error('Voucher authentication identity already exists');
 if(voucher.routerId){
  const router=await lockHotspotRouter(tx,voucher.routerId);
  if(!router.isActive||!validRouterAuthMode(router.authMode))throw new Error('Invalid voucher router mode');
  if(router.authMode==='local')return {mode:'local' as const};
 }
 const group=hotspotVoucherGroup(profile.name,voucher.code);
 const units:Record<string,number>={MINUTES:60,HOURS:3600,DAYS:86400,MONTHS:2592000};
 const seconds=profile.validityValue*units[profile.validityUnit];
 if(!Number.isSafeInteger(seconds)||seconds<=0||seconds>4294967295)throw new Error('Invalid voucher validity');
 if(await tx.radgroupreply.count({where:{groupname:group}}))throw new Error('Voucher group already exists');
 await tx.radcheck.create({data:{username:voucher.code,attribute:'Cleartext-Password',op:':=',value:password}});
 await tx.radusergroup.create({data:{username:voucher.code,groupname:group,priority:1}});
 const rows=[{groupname:group,attribute:'Mikrotik-Group',op:':=',value:profile.groupProfile||'SALFANET'},...hotspotRateReply(group,profile.speed),{groupname:group,attribute:'Session-Timeout',op:':=',value:String(seconds)}];
 const result=await tx.radgroupreply.createMany({data:rows});
 if(result.count!==rows.length)throw new Error('Incomplete voucher reply');
 return {mode:'radius' as const};
}

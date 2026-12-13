import 'server-only';
import {RouterOSAPI} from 'node-routeros';
import {prisma} from '@/server/db/client';
import {disconnectVerifiedHotspot,resolveCentralNas,type DisconnectResult} from '@/lib/hotspot-disconnect-policy';
import {evaluateVoucherPolicy} from '@/lib/hotspot-voucher-policy';

function bounded<T>(fn:()=>Promise<T>,ms:number):Promise<T>{
 return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(new Error('NAS request timeout')),ms);
   Promise.resolve().then(fn).then(v=>{clearTimeout(timer);resolve(v)},e=>{clearTimeout(timer);reject(e)});
 });
}
const unconfirmed:DisconnectResult={success:false,removed:0,state:'unconfirmed'};
// Only read/remove Hotspot Active rows. Never touch /ip/hotspot/user or User Manager.
export async function disconnectCentralHotspot(username:string,nas:string):Promise<DisconnectResult>{
 const voucher=await prisma.hotspotVoucher.findUnique({where:{code:username},select:{routerId:true}});
 if(!voucher)return unconfirmed;
 const routers=await prisma.router.findMany({where:{nasname:nas},select:{id:true,nasname:true,ipAddress:true,authMode:true,isActive:true,username:true,password:true,port:true}});
 const router=resolveCentralNas(routers,nas,voucher.routerId);
 if(!router||!router.username||!router.password)return unconfirmed;
 const api=new RouterOSAPI({host:router.ipAddress||router.nasname,user:router.username,password:router.password,port:router.port||8728,timeout:8});
 api.on('error',()=>{});
 try{
   await bounded(()=>api.connect(),10000);
   return await disconnectVerifiedHotspot(username,{
     list:()=>bounded(()=>api.write('/ip/hotspot/active/print'),10000),
     remove:id=>bounded(()=>api.write('/ip/hotspot/active/remove',[`=.id=${id}`]),10000)
   });
 }catch{return unconfirmed;}
 finally{try{await bounded(()=>api.close(),3000)}catch{}}
}
// A confirmed absent active row is not an Accounting-Stop. Preserve the ledger
// until an actual Stop or an explicitly audited reconciliation arrives.
export async function enforceCentralHotspotLimits():Promise<{checked:number;confirmed:number;pending:number;errors:string[]}>{
 let checked=0,confirmed=0,pending=0;const errors:string[]=[];
 // Start from open accounting records, not guessed router identities.
 const rows=await prisma.radacct.groupBy({by:['username','nasipaddress'],where:{acctstoptime:null},_count:{_all:true}});
 const names=[...new Set(rows.map(r=>r.username))];
 if(!names.length)return {checked,confirmed,pending,errors};
 const vouchers=await prisma.hotspotVoucher.findMany({where:{code:{in:names},OR:[{routerId:null},{router:{is:{authMode:'radius'}}}]},include:{profile:true}});
 const aggregate=await prisma.radacct.groupBy({by:['username'],where:{username:{in:vouchers.map(v=>v.code)}},_sum:{acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true},_count:{_all:true,acctinputoctets:true,acctoutputoctets:true,acctsessiontime:true}});
 const byName=new Map(aggregate.map(a=>[a.username,a]));
 const synthetic=await prisma.radacct.findMany({where:{username:{in:vouchers.map(v=>v.code)},OR:[{acctsessionid:{startsWith:'hs-sync-'}},{acctuniqueid:{startsWith:'hs-'}}]},select:{username:true},distinct:['username']});
 const ambiguous=new Set(synthetic.map(r=>r.username));
 const now=new Date();
 for(const voucher of vouchers){
   checked++;
   // Never calculate a new allowance from incomplete or synthetic history.
   let deny=voucher.status==='EXPIRED'||!voucher.profile.isActive;
   try{
     const a=byName.get(voucher.code);
     if(!a||ambiguous.has(voucher.code)||(voucher.profile.usageQuota!==null&&(a._count.acctinputoctets!==a._count._all||a._count.acctoutputoctets!==a._count._all))||(voucher.profile.usageDuration!==null&&a._count.acctsessiontime!==a._count._all))throw new Error('unconfirmed accounting');
     const policy=evaluateVoucherPolicy({validityValue:voucher.profile.validityValue,validityUnit:voucher.profile.validityUnit,usageQuota:voucher.profile.usageQuota,usageDuration:voucher.profile.usageDuration,usageDurationUnit:voucher.profile.usageDurationUnit,firstLoginAt:voucher.firstLoginAt,expiresAt:voucher.expiresAt,now,consumedInputBytes:a._sum.acctinputoctets??BigInt(0),consumedOutputBytes:a._sum.acctoutputoctets??BigInt(0),consumedSessionSeconds:BigInt(a._sum.acctsessiontime??0),sharedUsers:voucher.profile.sharedUsers});
     if(!policy.allowed){
       deny=true;
       await prisma.hotspotVoucher.updateMany({where:{id:voucher.id,status:'ACTIVE'},data:{status:'EXPIRED'}});
     }
   }catch{
     // Do not disconnect solely on unknown historical accounting; report a
     // pending reconciliation. An independently proven expiry still enforces.
     if(!deny){pending++;continue;}
   }
   if(!deny)continue;
   for(const row of rows.filter(r=>r.username===voucher.code)){
     try{const outcome=await disconnectCentralHotspot(voucher.code,row.nasipaddress);if(outcome.success)confirmed++;else pending++;}
     catch{pending++;}
   }
 }
 if(pending)errors.push('Central Hotspot session verification or accounting reconciliation pending: '+pending);
 return {checked,confirmed,pending,errors};
}

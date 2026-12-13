// Real disposable CI MariaDB transaction; does not contact any router.
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {initializeNewVoucherRadius} from '../src/server/services/radius/new-voucher-radius.service';
import {hotspotVoucherGroup} from '../src/lib/hotspot-speed';
import {lockHotspotRouter,assertRouterBoundaryChange} from '../src/server/services/radius/hotspot-router-boundary';
async function main(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
 const db=new PrismaClient(), profileId='ci-p0-profile', local='ci-p0-local', radius='ci-p0-radius';
 const codes=['ci-p0-central','ci-p0-local-card','ci-p0-collision','ci-p0-rollback','ci-p0-radius-card','ci-p0-quota'];
 try{
   const profile=await db.hotspotProfile.create({data:{id:profileId,name:profileId,costPrice:1,sellingPrice:2,speed:'',validityValue:1,validityUnit:'DAYS'}});
   for(const [id,authMode,nasname] of [[local,'local','192.0.2.41'],[radius,'radius','192.0.2.42']])await db.router.create({data:{id,name:id,shortname:id,authMode,nasname,ipAddress:nasname,isActive:true}});
   const create=async(code:string,routerId:string|null,password:string|null=null)=>db.$transaction(async tx=>{
     const v=await tx.hotspotVoucher.create({data:{id:code,code,routerId,profileId,status:'WAITING',password,voucherType:password?'different':'same'}});
     return initializeNewVoucherRadius(tx,v,profile);
   });
   assert.equal((await create(codes[0],null)).mode,'radius');
   assert.equal((await create(codes[1],local)).mode,'local');
   assert.equal((await create(codes[4],radius,'distinct-ci-password')).mode,'radius');
   await db.$transaction(async tx=>{
     assert.equal(await assertRouterBoundaryChange(tx,radius,'local'),false);
     assert.equal(await assertRouterBoundaryChange(tx,local,'radius'),false);
     assert.equal(await assertRouterBoundaryChange(tx,radius,null),false);
     assert.equal(await assertRouterBoundaryChange(tx,radius,'radius'),true);
     assert.equal(await assertRouterBoundaryChange(tx,radius,'radius','local'),false);
     assert.equal((await lockHotspotRouter(tx,radius)).isActive,true);
   },{isolationLevel:'ReadCommitted'});
   console.log('PASS: actual MariaDB NAS row-lock boundary refuses implicit mode conversion and deletion with assigned vouchers.');
   assert.equal(await db.radcheck.count({where:{username:codes[1]}}),0);
   assert.equal(await db.radusergroup.count({where:{username:codes[1]}}),0);
   assert.equal((await db.radcheck.findFirstOrThrow({where:{username:codes[4],attribute:'Cleartext-Password'}})).value,'distinct-ci-password');
   await db.radcheck.create({data:{username:codes[2],attribute:'Cleartext-Password',op:':=',value:'existing-fixture'}});
   await assert.rejects(create(codes[2],null));
   assert.equal(await db.hotspotVoucher.count({where:{code:codes[2]}}),0);
   assert.equal((await db.radcheck.findFirstOrThrow({where:{username:codes[2]}})).value,'existing-fixture');
   await assert.rejects(db.$transaction(async tx=>{
      const v=await tx.hotspotVoucher.create({data:{id:codes[3],code:codes[3],profileId}});
      await initializeNewVoucherRadius(tx,v,profile);
      throw new Error('synthetic rollback after RADIUS provisioning');
   }));
   assert.equal(await db.hotspotVoucher.count({where:{code:codes[3]}}),0);
   assert.equal(await db.radcheck.count({where:{username:codes[3]}}),0);
   assert.equal(await db.radusergroup.count({where:{username:codes[3]}}),0);
   assert.equal(await db.radgroupreply.count({where:{groupname:hotspotVoucherGroup(profile.name,codes[3])}}),0);
   console.log('PASS: actual MariaDB central/local provisioning separation, credential collision rollback and atomic rollback after RADIUS writes.');
   const GiB=BigInt(1073741824);
   await db.hotspotProfile.update({where:{id:profileId},data:{usageQuota:BigInt(25)*GiB,usageDuration:30,usageDurationUnit:'DAYS',validityValue:30}});
   await create(codes[5],radius);
   const hook=async(code:string,nasIp='192.0.2.42')=>{
     const res=await fetch('http://127.0.0.1:3001/api/radius/authorize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:code,nasIp,packetSource:nasIp}),signal:AbortSignal.timeout(15000)});
     assert.equal(res.status,200);return res.json();
   };
   const remaining=(reply:Record<string,{value:string[]}>)=>BigInt(reply['reply:Mikrotik-Total-Limit'].value[0])+BigInt(reply['reply:Mikrotik-Total-Limit-Gigawords']?.value[0]||'0')*BigInt(4294967296);
   const first=await hook(codes[5]);assert.equal(remaining(first),BigInt(25)*GiB);assert.equal(first['reply:Session-Timeout'].value[0],'2592000');
   assert.equal((await hook(codes[5],'192.0.2.41'))['control:Auth-Type'],'Reject');
   assert.equal((await hook(codes[1],'192.0.2.41'))['control:Auth-Type'],'Reject');
   const now=new Date(),activated=new Date(now.getTime()-86400000);
   await db.hotspotVoucher.update({where:{code:codes[5]},data:{status:'ACTIVE',firstLoginAt:activated,expiresAt:new Date(activated.getTime()+30*86400000)}});
   const acct=(id:string,input:bigint,output:bigint,time:number)=>({username:codes[5],acctsessionid:id,acctuniqueid:id,nasipaddress:'192.0.2.42',acctstarttime:activated,acctstoptime:now,acctsessiontime:time,acctinputoctets:input,acctoutputoctets:output,calledstationid:'',callingstationid:'ci-device',acctterminatecause:'User-Request',framedipaddress:'192.0.2.43'});
   await db.radacct.createMany({data:[acct('ci-p0-acct-1',BigInt(2)*GiB,BigInt(3)*GiB,7200),acct('ci-p0-acct-2',BigInt(4)*GiB,GiB,3600)]});
   const after=await hook(codes[5]);assert.equal(remaining(after),BigInt(15)*GiB);
   await db.radacct.create({data:{...acct('hs-ci-p0-legacy',BigInt(0),BigInt(0),0),acctsessionid:'hs-sync-ci-p0-legacy'}});
   try{
     const blocked=await hook(codes[5]);assert.equal(blocked['control:Auth-Type'],'Reject');
     assert.match(blocked['reply:Reply-Message'],/تسوية/);
     assert.equal(await db.radacct.count({where:{acctuniqueid:'hs-ci-p0-legacy'}}),1);
   }finally{await db.radacct.deleteMany({where:{acctuniqueid:'hs-ci-p0-legacy'}});}
   assert.equal(remaining(await hook(codes[5])),BigInt(15)*GiB);
   const finalHook=async()=>{
     const res=await fetch('http://127.0.0.1:3001/api/radius/post-auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:codes[5],reply:'Access-Accept',nasIp:'192.0.2.42',packetSource:'192.0.2.42'}),signal:AbortSignal.timeout(15000)});
     assert.equal(res.status,200);return res.json();
   };
   assert.equal(remaining(await finalHook()),BigInt(15)*GiB);
   // A historical PPPoE collision or foreign NAS ledger must be held,
   // not silently authenticated, reassigned, or removed.
   await db.pppoeUser.create({data:{id:'ci-p0-identity-conflict',username:codes[5],name:'fixture',phone:'fixture',password:'fixture-ppp'}});
   try{
     assert.match((await hook(codes[5]))['reply:Reply-Message'],/PPPoE/);
     assert.equal((await finalHook())['control:Auth-Type'],'Reject');
     assert.equal(await db.pppoeUser.count({where:{id:'ci-p0-identity-conflict'}}),1);
   }finally{await db.pppoeUser.deleteMany({where:{id:'ci-p0-identity-conflict'}});}
   await db.radacct.create({data:{...acct('ci-p0-foreign-ledger',GiB,0n,1),nasipaddress:'192.0.2.41'}});
   try{
     assert.match((await hook(codes[5]))['reply:Reply-Message'],/الراوتر المخصص/);
     assert.equal((await finalHook())['control:Auth-Type'],'Reject');
     assert.equal(await db.radacct.count({where:{acctuniqueid:'ci-p0-foreign-ledger'}}),1);
   }finally{await db.radacct.deleteMany({where:{acctuniqueid:'ci-p0-foreign-ledger'}});}
   await db.hotspotVoucher.update({where:{code:codes[5]},data:{firstLoginAt:null,expiresAt:null}});
   assert.match((await hook(codes[5]))['reply:Reply-Message'],/تفعيل/);
   assert.equal((await finalHook())['control:Auth-Type'],'Reject');
   await db.hotspotVoucher.update({where:{code:codes[5]},data:{firstLoginAt:activated,expiresAt:new Date(activated.getTime()+30*86400000)}});
   assert.equal(remaining(await finalHook()),15n*GiB);
   const latePost=async(username:string)=>{
     const res=await fetch('http://127.0.0.1:3001/api/radius/post-auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,reply:'Access-Accept',nasIp:'192.0.2.42',packetSource:'192.0.2.42'}),signal:AbortSignal.timeout(15000)});
     return res;
   };
   const unknown=await latePost('ci-p0-removed-identity');assert.equal(unknown.status,200);assert.equal((await unknown.json())['control:Auth-Type'],'Reject');
   await db.pppoeUser.create({data:{id:'ci-p0-final-ppp',username:'ci-p0-final-ppp',name:'fixture',phone:'fixture',password:'fixture-ppp',status:'active'}});
   try{
     assert.equal((await latePost('ci-p0-final-ppp')).status,204);
     await db.pppoeUser.update({where:{id:'ci-p0-final-ppp'},data:{status:'blocked'}});
     const denied=await latePost('ci-p0-final-ppp');assert.equal(denied.status,200);assert.equal((await denied.json())['control:Auth-Type'],'Reject');
   }finally{await db.pppoeUser.deleteMany({where:{id:'ci-p0-final-ppp'}});}
   console.log('PASS: historical identity collision, foreign ledger, inconsistent activation and deleted/blocked post-auth refusal; preserved PPPoE pass-through.');

   // The actual unsigned MariaDB duration column rejects negative input.
   // Preserve the existing row and verify the authoritative balance is unchanged.
   const durationBefore=await db.radacct.findUniqueOrThrow({where:{acctuniqueid:'ci-p0-acct-2'},select:{acctsessiontime:true}});
   await assert.rejects(
     db.radacct.update({where:{acctuniqueid:'ci-p0-acct-2'},data:{acctsessiontime:-1}}),
     (error:unknown)=>typeof error==='object'&&error!==null&&'code' in error&&error.code==='P2020'
   );
   assert.deepEqual(await db.radacct.findUniqueOrThrow({where:{acctuniqueid:'ci-p0-acct-2'},select:{acctsessiontime:true}}),durationBefore);
   assert.equal(remaining(await hook(codes[5])),15n*GiB);
   assert.equal(remaining(await finalHook()),15n*GiB);
   console.log('PASS: unsigned MariaDB duration rejects negative write and preserves ledger and balance.');

   // Negative counter concealed by a still-positive aggregate must fail closed.
   await db.radacct.update({where:{acctuniqueid:'ci-p0-acct-2'},data:{acctoutputoctets:-BigInt(1)}});
   assert.match((await hook(codes[5]))['reply:Reply-Message'],/عدادات/);
   assert.equal((await finalHook())['control:Auth-Type'],'Reject');
   await db.radacct.update({where:{acctuniqueid:'ci-p0-acct-2'},data:{acctoutputoctets:GiB,acctstoptime:null}});
   const capped=await hook(codes[5]);
   assert.equal(capped['control:Auth-Type'],'Reject');
   assert.equal(capped['reply:Reply-Message'],'بلغ الكرت الحد الأقصى للجلسات المتزامنة');
   assert.equal((await finalHook())['control:Auth-Type'],'Reject');
   await db.radacct.update({where:{acctuniqueid:'ci-p0-acct-2'},data:{acctstoptime:now,acctoutputoctets:BigInt(13)*GiB}});
   const small=await finalHook();assert.equal(remaining(small),BigInt(3)*GiB);
   assert.equal(small['reply:Mikrotik-Total-Limit-Gigawords'].value[0],'0');
   // Simulate quota consumed after an earlier successful authorize decision.
   assert.equal(remaining(await hook(codes[5])),BigInt(3)*GiB);
   await db.radacct.update({where:{acctuniqueid:'ci-p0-acct-2'},data:{acctoutputoctets:BigInt(16)*GiB}});
   assert.equal((await finalHook())['control:Auth-Type'],'Reject');
   console.log('PASS: post-auth rechecks actual MariaDB ledger, negative-row refusal, open session cap and exact zero high word.');
   assert.equal((await hook(codes[5]))['control:Auth-Type'],'Reject');
   console.log('PASS: actual backend + MariaDB cumulative 25 GiB quota, assigned NAS refusal, remaining 15 GiB and exhausted voucher refusal. No RouterOS packet assertion.');
 }finally{
   await db.radacct.deleteMany({where:{acctuniqueid:{in:['ci-p0-acct-1','ci-p0-acct-2','hs-ci-p0-legacy']}}});
   await db.radgroupreply.deleteMany({where:{groupname:{in:codes.map(c=>hotspotVoucherGroup(profileId,c))}}});
   await db.radusergroup.deleteMany({where:{username:{in:codes}}});
   await db.radcheck.deleteMany({where:{username:{in:codes}}});
   await db.hotspotVoucher.deleteMany({where:{code:{in:codes}}});
   await db.router.deleteMany({where:{id:{in:[local,radius]}}});
   await db.hotspotProfile.deleteMany({where:{id:profileId}});
   await db.$disconnect();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});

// CI-only actual FreeRADIUS + SQL + REST packet path. NOT a RouterOS NAS test.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {PrismaClient} from '@prisma/client';
import {initializeNewVoucherRadius} from '../src/server/services/radius/new-voucher-radius.service';
import {hotspotVoucherGroup} from '../src/lib/hotspot-speed';
async function main(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
 const db=new PrismaClient(),router='ci-p0-packet-nas',profileId='ci-p0-packet-profile';
 const codes=['ci-p0-pap','ci-p0-chap','ci-p0-outage'];
 const secret='testing123',password='fixture-distinct-only';
 let stopped=false;
 function packet(code:string,method:string,pass:string,expected:string,nas='127.0.0.1'){
   const p=spawnSync('radtest',['-t',method,code,pass,'127.0.0.1:18130','0',secret,'0',nas],{encoding:'utf8',timeout:25000,maxBuffer:65536});
   assert.ok(!p.error,'packet fixture failed');
   const out=p.stdout+'\n'+p.stderr;
   const answers=out.match(/^\s*Received Access-(?:Accept|Reject|Challenge) Id \d+/gm)||[];
   assert.equal(answers.length,1,'one real reply required');assert.ok(answers[0].includes('Access-'+expected+' Id '),'unexpected RADIUS packet response');
   return out;
 }
 function pm2(action:string){const p=spawnSync('pm2',[action,'hadramout-fixture-backend'],{encoding:'utf8',timeout:30000});assert.equal(p.status,0,'fixture PM2 action failed');}
 try{
   await db.router.create({data:{id:router,name:router,shortname:router,nasname:'127.0.0.1',ipAddress:'127.0.0.1',authMode:'radius',isActive:true}});
   const profile=await db.hotspotProfile.create({data:{id:profileId,name:profileId,costPrice:1,sellingPrice:2,speed:'',validityValue:30,validityUnit:'DAYS',usageQuota:BigInt(25)*BigInt(1073741824),usageDuration:30,usageDurationUnit:'DAYS'}});
   for(const code of codes)await db.$transaction(async tx=>{
     const v=await tx.hotspotVoucher.create({data:{id:code,code,profileId,routerId:router,status:'WAITING',voucherType:'different',password}});
     await initializeNewVoucherRadius(tx,v,profile);
   });
   packet(codes[0],'pap','incorrect-fixture-only','Reject');
   packet(codes[0],'pap',password,'Reject','192.0.2.88');
   assert.equal((await db.hotspotVoucher.findUniqueOrThrow({where:{code:codes[0]}})).firstLoginAt,null);
   for(const [code,method] of [[codes[0],'pap'],[codes[1],'chap']]){
     const out=packet(code,method,password,'Accept');
     assert.match(out,/Session-Timeout\s*=\s*2592000\b/);
     assert.match(out,/Mikrotik-Total-Limit-Gigawords\s*=\s*6\b/);
     assert.match(out,/Mikrotik-Total-Limit\s*=\s*1073741824\b/);
     assert.match(out,/Port-Limit\s*=\s*1\b/);
     const v=await db.hotspotVoucher.findUniqueOrThrow({where:{code}});
     assert.equal(v.status,'ACTIVE');assert.ok(v.firstLoginAt&&v.expiresAt);
     assert.equal(v.expiresAt!.getTime()-v.firstLoginAt!.getTime(),30*86400000);
   }
   // An actual RADIUS reply must replace the originally provisioned high word
   // after the central balance drops below 4 GiB, not only in HTTP JSON.
   const GiB=BigInt(1073741824),acctId='ci-p0-packet-ledger';
   const activation=await db.hotspotVoucher.findUniqueOrThrow({where:{code:codes[0]}});
   await db.radacct.create({data:{username:codes[0],acctsessionid:acctId,acctuniqueid:acctId,nasipaddress:'127.0.0.1',acctstarttime:activation.firstLoginAt,acctstoptime:new Date(),acctsessiontime:10,acctinputoctets:BigInt(22)*GiB,acctoutputoctets:BigInt(0),calledstationid:'',callingstationid:'ci-device',acctterminatecause:'User-Request',framedipaddress:'192.0.2.55'}});
   const reduced=packet(codes[0],'pap',password,'Accept');
   assert.match(reduced,/Mikrotik-Total-Limit\s*=\s*3221225472\b/);
   assert.match(reduced,/Mikrotik-Total-Limit-Gigawords\s*=\s*0\b/);
   await db.radacct.update({where:{acctuniqueid:acctId},data:{acctstoptime:null}});
   packet(codes[0],'pap',password,'Reject');
   await db.radacct.update({where:{acctuniqueid:acctId},data:{acctstoptime:new Date(),acctinputoctets:BigInt(25)*GiB}});
   packet(codes[0],'pap',password,'Reject');
   console.log('PASS: real RADIUS reconnect low quota high-word reset, observed open session cap and quota exhaustion.');
   // Large field quota: provision a fresh 200 GiB profile/card; verify
   // actual VSA encoding and cumulative consumption over 150 GiB.
   const largeCode='ci-p0-large',largeProfileId='ci-p0-large-profile';
   const largeProfile=await db.hotspotProfile.create({data:{id:largeProfileId,name:largeProfileId,costPrice:1,sellingPrice:2,speed:'',validityValue:30,validityUnit:'DAYS',usageQuota:BigInt(200)*GiB}});
   await db.$transaction(async tx=>{
     const v=await tx.hotspotVoucher.create({data:{id:largeCode,code:largeCode,profileId:largeProfileId,routerId:router,status:'WAITING',voucherType:'different',password}});
     await initializeNewVoucherRadius(tx,v,largeProfile);
   });
   // Central limited plan also owns total quota; discard only incompatible
   // direction limits and retain the centrally configured rate.
   await db.hotspotProfile.update({where:{id:largeProfileId},data:{speed:'8M/8M'}});
   await db.radreply.createMany({data:[{username:largeCode,attribute:'Mikrotik-Recv-Limit',op:':=',value:'12345'},{username:largeCode,attribute:'Mikrotik-Rate-Limit',op:':=',value:'1M/1M'}]});
   const fullLarge=packet(largeCode,'pap',password,'Accept');
   assert.doesNotMatch(fullLarge,/Mikrotik-Recv-Limit\s*=/);
   assert.match(fullLarge,/Mikrotik-Rate-Limit\s*=\s*"?8M\/8M"?/);
   assert.match(fullLarge,/Mikrotik-Total-Limit-Gigawords\s*=\s*50\b/);
   assert.match(fullLarge,/Mikrotik-Total-Limit\s*=\s*0\b/);
   const lv=await db.hotspotVoucher.findUniqueOrThrow({where:{code:largeCode}});
   await db.radacct.create({data:{username:largeCode,acctsessionid:'ci-p0-large-ledger',acctuniqueid:'ci-p0-large-ledger',nasipaddress:'127.0.0.1',acctstarttime:lv.firstLoginAt,acctstoptime:new Date(),acctsessiontime:60,acctinputoctets:BigInt(160)*GiB,acctoutputoctets:BigInt(5)*GiB,calledstationid:'',callingstationid:'ci-large-device',acctterminatecause:'User-Request',framedipaddress:'192.0.2.56'}});
   const largeRemaining=packet(largeCode,'chap',password,'Accept');
   assert.match(largeRemaining,/Mikrotik-Total-Limit-Gigawords\s*=\s*8\b/);
   assert.match(largeRemaining,/Mikrotik-Total-Limit\s*=\s*3221225472\b/);
   await db.radacct.update({where:{acctuniqueid:'ci-p0-large-ledger'},data:{acctinputoctets:BigInt(195)*GiB}});
   packet(largeCode,'pap',password,'Reject');
   console.log('PASS: actual 200 GiB RADIUS card, 165 GiB cumulative use, exact 35 GiB remaining, exhaustion refusal.');
   // Deliberately stale SQL limits on a genuinely unlimited central plan.
   const freeCode='ci-p0-unlimited',freeProfileId='ci-p0-unlimited-profile',ppp='ci-p0-pppoe';
   const freeProfile=await db.hotspotProfile.create({data:{id:freeProfileId,name:freeProfileId,costPrice:1,sellingPrice:2,speed:'',validityValue:3,validityUnit:'DAYS',usageQuota:null,usageDuration:null,sharedUsers:2}});
   await db.$transaction(async tx=>{
     const v=await tx.hotspotVoucher.create({data:{id:freeCode,code:freeCode,profileId:freeProfileId,routerId:router,status:'WAITING',voucherType:'different',password}});
     await initializeNewVoucherRadius(tx,v,freeProfile);
   });
   const stale=[['Mikrotik-Total-Limit','12345'],['Mikrotik-Total-Limit-Gigawords','9'],['Mikrotik-Recv-Limit','12345'],['Mikrotik-Recv-Limit-Gigawords','1'],['Mikrotik-Xmit-Limit','12345'],['Mikrotik-Xmit-Limit-Gigawords','1'],['Mikrotik-Rate-Limit','1M/1M']];
   await db.radreply.createMany({data:stale.map(([attribute,value])=>({username:freeCode,attribute,value,op:':='}))});
   const unlimited=packet(freeCode,'pap',password,'Accept');
   for(const [attribute] of stale)assert.doesNotMatch(unlimited,new RegExp(attribute+'\\s*='),'stale '+attribute);
   assert.match(unlimited,/Session-Timeout\s*=\s*259200\b/);
   assert.match(unlimited,/Port-Limit\s*=\s*2\b/);
   assert.match(unlimited,/Acct-Interim-Interval\s*=\s*60\b/);
   assert.equal(await db.radreply.count({where:{username:freeCode}}),stale.length,'no destructive history cleanup');
   // A genuine non-Hotspot PPPoE account must retain its own SQL rate.
   await db.pppoeUser.create({data:{id:ppp,username:ppp,name:ppp,phone:'fixture-only',password,status:'active'}});
   await db.radcheck.create({data:{username:ppp,attribute:'Cleartext-Password',op:':=',value:password}});
   await db.radreply.create({data:{username:ppp,attribute:'Mikrotik-Rate-Limit',op:':=',value:'2M/2M'}});
   const pppReply=packet(ppp,'pap',password,'Accept');
   assert.match(pppReply,/Mikrotik-Rate-Limit\s*=\s*"?2M\/2M"?/);
   console.log('PASS: actual central unlimited quota and open speed remove stale reply limits; validity/device/interim retained; PPPoE rate preserved.');
   pm2('stop');stopped=true;
   packet(codes[2],'pap',password,'Reject');
   assert.equal((await db.hotspotVoucher.findUniqueOrThrow({where:{code:codes[2]}})).firstLoginAt,null);
   pm2('restart');stopped=false;
   console.log('PASS: actual shipped FreeRADIUS SQL + REST packet policy: PAP/CHAP, wrong NAS/password rejection, exact 25 GiB limit, activation, backend-outage refusal.');
 }finally{
   if(stopped)pm2('restart');
   await db.radreply.deleteMany({where:{username:{in:['ci-p0-unlimited','ci-p0-pppoe','ci-p0-large']}}});
   await db.radcheck.deleteMany({where:{username:{in:['ci-p0-unlimited','ci-p0-pppoe']}}});
   await db.radpostauth.deleteMany({where:{username:{in:['ci-p0-unlimited','ci-p0-pppoe']}}});
   await db.radusergroup.deleteMany({where:{username:'ci-p0-unlimited'}});
   await db.radgroupreply.deleteMany({where:{groupname:hotspotVoucherGroup('ci-p0-unlimited-profile','ci-p0-unlimited')}});
   await db.hotspotVoucher.deleteMany({where:{code:'ci-p0-unlimited'}});
   await db.hotspotProfile.deleteMany({where:{id:'ci-p0-unlimited-profile'}});
   await db.pppoeUser.deleteMany({where:{id:'ci-p0-pppoe'}});
   await db.radacct.deleteMany({where:{acctuniqueid:{in:['ci-p0-packet-ledger','ci-p0-large-ledger']}}});
   await db.radgroupreply.deleteMany({where:{groupname:hotspotVoucherGroup('ci-p0-large-profile','ci-p0-large')}});
   await db.radusergroup.deleteMany({where:{username:'ci-p0-large'}});
   await db.radcheck.deleteMany({where:{username:'ci-p0-large'}});
   await db.radpostauth.deleteMany({where:{username:'ci-p0-large'}});
   await db.hotspotVoucher.deleteMany({where:{code:'ci-p0-large'}});
   await db.hotspotProfile.deleteMany({where:{id:'ci-p0-large-profile'}});

   await db.radgroupreply.deleteMany({where:{groupname:{in:codes.map(c=>hotspotVoucherGroup(profileId,c))}}});
   await db.radusergroup.deleteMany({where:{username:{in:codes}}});
   await db.radcheck.deleteMany({where:{username:{in:codes}}});
   await db.radpostauth.deleteMany({where:{username:{in:codes}}});
   await db.hotspotVoucher.deleteMany({where:{code:{in:codes}}});
   await db.router.deleteMany({where:{id:router}});
   await db.hotspotProfile.deleteMany({where:{id:profileId}});
   await db.$disconnect();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});

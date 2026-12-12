// Disposable Debian CI database only. Exercise the real authenticated HTTP list.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const require=createRequire(import.meta.url);
const {PrismaClient}=require('@prisma/client');
const {encode}=require('next-auth/jwt');
const origin=process.argv[2];
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(origin,'http://127.0.0.1:18080');
assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
assert.ok(process.env.NEXTAUTH_SECRET);
const prisma=new PrismaClient();
const admin='ci-voucher-list-admin';
const profileIds=['ci-voucher-quota','ci-voucher-unlimited'];
const ids=Array.from({length:5},(_,i)=>'ci-voucher-list-'+i);
const batch='CI-VOUCHER-LIST';
try {
  await prisma.adminUser.create({data:{id:admin,username:admin,name:admin,password:'fixture-no-login',role:'SUPER_ADMIN',isActive:true}});
  for(const [i,id] of profileIds.entries()){
    await prisma.hotspotProfile.create({data:{id,name:id,costPrice:100,sellingPrice:200,speed:'',validityUnit:'DAYS',validityValue:3,usageQuota:i===0?209715200n:null}});
  }
  await prisma.hotspotVoucher.createMany({data:ids.map((id,i)=>({id,code:id,profileId:profileIds[i===4?1:0],batchCode:batch,status:'WAITING',voucherType:'same',codeType:'numeric'}))});
  const jwt=await encode({secret:process.env.NEXTAUTH_SECRET,maxAge:300,token:{id:admin,username:admin,name:admin,sub:admin,role:'SUPER_ADMIN'}});
  const headers={cookie:'next-auth.session-token='+jwt};
  async function get(path){
    const res=await fetch(origin+path,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
    assert.equal(res.status,200,'expected HTTP 200 at '+path);
    return res.json();
  }
  // Exercise the real profile API before any synthetic router is registered.
  const quotaName='ci-p0-large-http-profile';
  const profileBody={name:quotaName,costPrice:100,resellerFee:0,speed:'',speedMode:'open',validityValue:3,validityUnit:'DAYS',sharedUsers:1,usageQuota:200*1024**3};
  const writeProfile=(method,body)=>fetch(origin+'/api/hotspot/profiles',{method,headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  let quotaId;
  try{
    for(const bad of [-1,1.5,'NaN',9007199254740992]){
      const res=await writeProfile('POST',{...profileBody,usageQuota:bad});
      assert.equal(res.status,400);
      assert.equal(await prisma.hotspotProfile.count({where:{name:quotaName}}),0);
    }
    const created=await writeProfile('POST',profileBody);assert.equal(created.status,201);
    const createdBody=await created.json();quotaId=createdBody.profile.id;
    assert.equal(createdBody.profile.usageQuota,200*1024**3);
    const updated=await writeProfile('PUT',{...profileBody,id:quotaId,usageQuota:String(500*1024**3)});assert.equal(updated.status,200);
    assert.equal((await updated.json()).profile.usageQuota,500*1024**3);
    const rejected=await writeProfile('PUT',{...profileBody,id:quotaId,usageQuota:-1});assert.equal(rejected.status,400);
    assert.equal((await prisma.hotspotProfile.findUniqueOrThrow({where:{id:quotaId}})).usageQuota,500n*1024n**3n);
    const unlimited=await writeProfile('PUT',{...profileBody,id:quotaId,usageQuota:null});assert.equal(unlimited.status,200);
    assert.equal((await unlimited.json()).profile.usageQuota,null);
    console.log('PASS: authenticated profile API exact 200/500 GiB, invalid quota rejection without writes, explicit unlimited.');
  }finally{
    await prisma.radgroupreply.deleteMany({where:{groupname:'hs-'+quotaName}});
    await prisma.hotspotProfile.deleteMany({where:{name:quotaName}});
  }
  const design={version:1,name:'CI image design',size:{width:90,height:35},mode:'different',fit:'contain',items:[],background:null};
  const sharp=require('sharp');
  const png=await sharp({create:{width:180,height:70,channels:3,background:'#176e61'}}).png().toBuffer();
  const rasterDesign={...design,background:{type:'image/png',base64:png.toString('base64')}};
  const validate=async (body,authHeaders=headers)=>fetch(origin+'/api/voucher-designs/validate',{method:'POST',headers:{...authHeaders,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const before=await prisma.voucherTemplate.count();
  const noAuth=await validate(rasterDesign,{});assert.equal(noAuth.status,401);
  const checked=await validate(rasterDesign);assert.equal(checked.status,200);assert.deepEqual(await checked.json(),{success:true,version:1,elementCount:0,image:{width:180,height:70,type:'image/png'}});
  const bad=await validate({...rasterDesign,background:{type:'image/png',base64:png.subarray(0,8).toString('base64')}});assert.equal(bad.status,400);assert.equal((await bad.json()).success,false);
  assert.equal(await prisma.voucherTemplate.count(),before);
  console.log('PASS: authenticated server design validation, valid raster, damaged raster refusal and no template writes.');
  // Exercise generation and the real internal authorization hook for all three
  // supported input modes using only synthetic cards on the disposable database.
  const loginBatch='CI-VOUCHER-AUTH-MODES';
  const authRouter='ci-p0-auth-nas';
  await prisma.router.create({data:{id:authRouter,name:authRouter,shortname:authRouter,nasname:'192.0.2.51',ipAddress:'192.0.2.51',authMode:'radius',isActive:true}});
  function radiusResult(mode, username, password, expected) {
    const result=spawnSync('radtest',['-t',mode,username,password,'127.0.0.1:18129','0','testing123'],{encoding:'utf8',timeout:15000,maxBuffer:65536});
    assert.ok(!result.error,'RADIUS fixture invocation failed');
    const replies=(result.stdout+'\n'+result.stderr).match(/^\s*Received Access-(?:Accept|Reject|Challenge) Id \d+/gm)||[];
    assert.equal(replies.length,1,'expected a single real RADIUS reply');
    assert.ok(replies[0].includes('Access-'+expected+' Id '),'unexpected actual RADIUS reply');
  }
  try {
    for (const mode of ['username-only','same','different']) {
      const created=await fetch(origin+'/api/hotspot/voucher',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({quantity:1,profileId:profileIds[1],voucherType:mode,codeType:'alpha-upper',prefix:'CI-AUTH-',codeLength:16,batchCode:loginBatch}),signal:AbortSignal.timeout(30000)});
      assert.equal(created.status,201);
      const body=await created.json();
      assert.equal(body.count,1);assert.equal(body.syncCount,1);
    }
    const cards=await prisma.hotspotVoucher.findMany({where:{batchCode:loginBatch}});
    assert.equal(cards.length,3);
    assert.equal(cards.filter(v=>v.voucherType==='same').length,2);
    assert.equal(cards.filter(v=>v.voucherType==='different').length,1);
    for (const card of cards) {
      const rows=await prisma.radcheck.findMany({where:{username:card.code,attribute:'Cleartext-Password',nas_identifier:null}});
      assert.equal(rows.length,1);
      assert.ok(rows[0].value===(card.password||card.code),'credential contract mismatch');
      if(card.voucherType==='different')assert.ok(card.password&&card.password!==card.code,'distinct password required');
      const membership=await prisma.radusergroup.findMany({where:{username:card.code}});
      assert.equal(membership.length,1);
      const replies=await prisma.radgroupreply.findMany({where:{groupname:membership[0].groupname}});
      assert.ok(replies.some(v=>v.attribute==='Mikrotik-Group'));
      assert.ok(replies.some(v=>v.attribute==='Session-Timeout'));
      const hook=await fetch('http://127.0.0.1:3001/api/radius/authorize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:card.code,nasIp:'192.0.2.51',packetSource:'192.0.2.51'}),signal:AbortSignal.timeout(10000)});
      assert.equal(hook.status,200);
      const policy=await hook.json();assert.equal(policy['reply:Session-Timeout'].value[0],'259200');
      assert.equal(policy['reply:Port-Limit'].value[0],'1');
      assert.ok(!Object.hasOwn(policy,'control:Cleartext-Password')&&!Object.hasOwn(policy,'control:Auth-Type'));
      for(const method of ['pap','chap']) {
        radiusResult(method,card.code,card.password||card.code,'Accept');
        radiusResult(method,card.code,'incorrect-ci-only','Reject');
        if(card.voucherType==='different')radiusResult(method,card.code,card.code,'Reject');
      }
    }
    console.log('PASS: synthetic voucher generation, SQL authentication rows, internal status hook, and actual FreeRADIUS PAP/CHAP accept and reject for all three input modes.');
  }finally{
    const cards=await prisma.hotspotVoucher.findMany({where:{batchCode:loginBatch}});
    const names=cards.map(c=>c.code);
    const groups=await prisma.radusergroup.findMany({where:{username:{in:names}}});
    await prisma.radgroupreply.deleteMany({where:{groupname:{in:groups.map(g=>g.groupname)}}});
    await prisma.radusergroup.deleteMany({where:{username:{in:names}}});
    await prisma.radcheck.deleteMany({where:{username:{in:names}}});
    await prisma.hotspotVoucher.deleteMany({where:{batchCode:loginBatch}});
    await prisma.router.deleteMany({where:{id:authRouter}});
  }
  const all=await get('/api/hotspot/voucher?batchCode='+batch);
  assert.equal(all.total,5);
  assert.equal(all.stats.waiting,5);
  assert.equal(all.stats.total,5);
  assert.equal(all.vouchers.length,5);
  assert.deepEqual(all.vouchers.map(v=>v.id).sort(),ids);
  assert.equal(all.vouchers.filter(v=>v.profile.usageQuota===209715200).length,4);
  assert.equal(all.vouchers.filter(v=>v.profile.usageQuota===null).length,1);
  assert.ok(all.vouchers.every(v=>v.router===null&&v.agent===null&&!Object.hasOwn(v,'profile.usageQuota')));
  const first=await get('/api/hotspot/voucher?batchCode='+batch+'&page=1&limit=2');
  const second=await get('/api/hotspot/voucher?batchCode='+batch+'&page=2&limit=2');
  assert.equal(first.total,5);assert.equal(first.totalPages,3);assert.equal(first.vouchers.length,2);assert.equal(second.vouchers.length,2);
  assert.equal(new Set([...first.vouchers,...second.vouchers].map(v=>v.id)).size,4,'no duplicates between equal-timestamp pages');
  const filtered=await get('/api/hotspot/voucher?batchCode='+batch+'&profileId='+profileIds[0]+'&status=WAITING');
  assert.equal(filtered.total,4);assert.equal(filtered.vouchers.length,4);
  const noMatch=await get('/api/hotspot/voucher?batchCode='+batch+'&status=ACTIVE');
  assert.equal(noMatch.total,0);assert.equal(noMatch.stats.waiting,5);
  const unfiltered=await get('/api/hotspot/voucher?limit=100');
  const dashboard=await get('/api/dashboard/stats');
  const expected=await prisma.hotspotVoucher.count({where:{status:'WAITING',firstLoginAt:null}});
  assert.equal(dashboard.stats.unusedVouchers,expected);
  assert.ok(unfiltered.stats.waiting>=expected);
  // Test RadCheck with synthetic read-only fixture data, not subscriber records.
  const check=await prisma.radcheck.create({data:{username:'ci-radcheck-list-only',attribute:'Session-Timeout',op:':=',value:'60'}});
  try{
    const result=await get('/api/freeradius/radcheck?search=ci-radcheck-list-only&page=1&limit=10');
    assert.equal(result.success,true);assert.equal(result.total,1);assert.equal(result.data[0].id,check.id);
    assert.equal(result.data[0].attribute,'Session-Timeout');assert.equal(result.data[0].op,':=');
    const empty=await get('/api/freeradius/radcheck?search=ci-radcheck-no-match');
    assert.equal(empty.success,true);assert.equal(empty.total,0);assert.deepEqual(empty.data,[]);
    const invalid=await fetch(origin+'/api/freeradius/radcheck?page=-1',{headers,signal:AbortSignal.timeout(10000)});
    assert.equal(invalid.status,400);assert.equal((await invalid.json()).success,false);
    console.log('PASS: real RadCheck records, confirmed empty result, and invalid pagination refusal.');
  }finally{await prisma.radcheck.delete({where:{id:check.id}});}
  console.log('PASS: real authenticated voucher HTTP response contains five fixture cards, quota/null values, optional relations, pagination, filter states and dashboard count.');
}finally{
  await prisma.hotspotVoucher.deleteMany({where:{id:{in:ids}}});
  await prisma.hotspotProfile.deleteMany({where:{id:{in:profileIds}}});
  await prisma.adminUser.deleteMany({where:{id:admin}});
  await prisma.$disconnect();
}

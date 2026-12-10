// Disposable Debian CI database only. Exercise the real authenticated HTTP list.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
  console.log('PASS: real authenticated voucher HTTP response contains five fixture cards, quota/null values, optional relations, pagination, filter states and dashboard count.');
}finally{
  await prisma.hotspotVoucher.deleteMany({where:{id:{in:ids}}});
  await prisma.hotspotProfile.deleteMany({where:{id:{in:profileIds}}});
  await prisma.adminUser.deleteMany({where:{id:admin}});
  await prisma.$disconnect();
}

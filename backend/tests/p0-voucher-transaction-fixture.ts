// Real disposable CI MariaDB transaction; does not contact any router.
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {initializeNewVoucherRadius} from '../src/server/services/radius/new-voucher-radius.service';
import {hotspotVoucherGroup} from '../src/lib/hotspot-speed';
async function main(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
 const db=new PrismaClient(), profileId='ci-p0-profile', local='ci-p0-local', radius='ci-p0-radius';
 const codes=['ci-p0-central','ci-p0-local-card','ci-p0-collision','ci-p0-rollback','ci-p0-radius-card'];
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
 }finally{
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

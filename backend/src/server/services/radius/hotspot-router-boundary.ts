import type {Prisma} from '@prisma/client';
// Lock the NAS identity before assigned card provisioning or mode mutation.
// All participating callers keep this lock until their transaction commits.
export async function lockHotspotRouter(tx:Prisma.TransactionClient,id:string){
 const rows=await tx.$queryRaw<{id:string;authMode:string;isActive:number|boolean}[]>`SELECT id,authMode,isActive FROM nas WHERE id=${id} FOR UPDATE`;
 if(rows.length!==1)throw new Error('Router identity not found');
 return {id:rows[0].id,authMode:rows[0].authMode,isActive:rows[0].isActive===true||rows[0].isActive===1};
}
export async function assertRouterBoundaryChange(tx:Prisma.TransactionClient,id:string,nextMode:string|null,expectedMode?:string){
 const current=await lockHotspotRouter(tx,id);
 if(expectedMode!==undefined&&current.authMode!==expectedMode)return false;
 if(nextMode!==null&&current.authMode===nextMode)return true;
 // No implicit conversion of previously issued vouchers or SET NULL on delete.
 // An audited migration needs to reconcile actual NAS credentials separately.
 return await tx.hotspotVoucher.count({where:{routerId:id}})===0;
}

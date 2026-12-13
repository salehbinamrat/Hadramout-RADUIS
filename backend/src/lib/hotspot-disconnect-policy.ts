export type ActiveHotspotRow={'.id'?:unknown;user?:unknown;username?:unknown;name?:unknown};
export type DisconnectResult={success:boolean;removed:number;state:'confirmed-absent'|'still-active'|'unconfirmed'};
export function resolveCentralNas<T extends {id:string;nasname:string;authMode:string;isActive:boolean}>(routers:T[],nas:string,assigned:string|null):T|null{
 const matches=routers.filter(r=>r.nasname===nas);
 if(matches.length!==1)return null;
 const router=matches[0];
 return router.isActive&&router.authMode==='radius'&&(!assigned||assigned===router.id)?router:null;
}
export async function disconnectVerifiedHotspot(username:string,transport:{list:()=>Promise<unknown>;remove:(id:string)=>Promise<unknown>}):Promise<DisconnectResult>{
 let removed=0;
 const failure=():DisconnectResult=>({success:false,removed,state:'unconfirmed'});
 const matching=(rows:unknown):ActiveHotspotRow[]=>{
   if(!Array.isArray(rows)||rows.some(r=>!r||typeof r!=='object'||typeof (r.user??r.username??r.name)!=='string'))throw new Error('invalid active snapshot');
   return rows.filter(r=>(r.user??r.username??r.name)===username);
 };
 if(!username)return failure();
 try{
   const before=matching(await transport.list());
   if(before.some(r=>typeof r['.id']!=='string'||!/^\*[0-9A-F]+$/i.test(r['.id'])))return failure();
   const ids=[...new Set(before.map(r=>r['.id'] as string))];
   for(const id of ids){await transport.remove(id);removed++;}
   const after=matching(await transport.list());
   return after.length?{success:false,removed,state:'still-active'}:{success:true,removed,state:'confirmed-absent'};
 }catch{return failure();}
}

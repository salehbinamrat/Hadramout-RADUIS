// Missing, unknown or unassigned identity never authorizes local credential writes.
export function isExplicitLocal(mode:unknown):boolean{return mode==='local';}
export function canMirrorVoucher(assigned:string|null|undefined,router:{id:string;authMode:unknown;isActive:boolean}):boolean{
 return !!assigned&&assigned===router.id&&router.isActive===true&&isExplicitLocal(router.authMode);
}
export function validRouterAuthMode(mode:unknown):boolean{return mode==='radius'||mode==='local';}
export function radiusVoucherPassword(v:{code:string;password:string|null;voucherType:string}):string{
 if(v.voucherType==='same'||v.voucherType==='username-only'){if(v.password!==null&&v.password!==v.code)throw new Error('inconsistent voucher credentials');return v.code;}
 if(v.voucherType==='different'&&v.password&&v.password!==v.code)return v.password;
 throw new Error('invalid voucher credentials');
}

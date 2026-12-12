import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canMirrorVoucher,isExplicitLocal,radiusVoucherPassword,validRouterAuthMode} from '../src/lib/hotspot-auth-mode';
test('only explicit Local assignment can mirror credentials; RADIUS and unknown cannot',()=>{
 const local={id:'r1',authMode:'local',isActive:true};
 assert.equal(canMirrorVoucher('r1',local),true);
 for(const mode of ['radius','hybrid','LOCAL','',null,undefined])assert.equal(canMirrorVoucher('r1',{...local,authMode:mode}),false);
 for(const id of [null,undefined,'r2',''])assert.equal(canMirrorVoucher(id,local),false);
 assert.equal(canMirrorVoucher('r1',{...local,isActive:false}),false);
 assert.equal(isExplicitLocal(undefined),false);assert.equal(validRouterAuthMode('hybrid'),false);
});
test('credential contract rejects inconsistent rows instead of silent fallback',()=>{
 const same={code:'123456',password:null,voucherType:'same'};
 assert.equal(radiusVoucherPassword(same),'123456');
 assert.equal(radiusVoucherPassword({...same,voucherType:'username-only'}),'123456');
 assert.equal(radiusVoucherPassword({...same,voucherType:'different',password:'987654'}),'987654');
 for(const v of [{...same,voucherType:'different'},{...same,voucherType:'different',password:same.code},{...same,password:'bad'},{...same,voucherType:'other'}])assert.throws(()=>radiusVoucherPassword(v));
});

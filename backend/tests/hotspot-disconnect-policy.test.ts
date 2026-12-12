import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveCentralNas,disconnectVerifiedHotspot} from '../src/lib/hotspot-disconnect-policy';
test('only unique registered active RADIUS NAS with matching assignment',()=>{
 const r={id:'r1',nasname:'192.0.2.1',authMode:'radius',isActive:true};
 assert.equal(resolveCentralNas([r],r.nasname,null),r);
 assert.equal(resolveCentralNas([r],r.nasname,'r1'),r);
 assert.equal(resolveCentralNas([r],r.nasname,'r2'),null);
 assert.equal(resolveCentralNas([r,{...r,id:'r2'}],r.nasname,null),null);
 assert.equal(resolveCentralNas([{...r,authMode:'local'}],r.nasname,null),null);
 assert.equal(resolveCentralNas([{...r,isActive:false}],r.nasname,null),null);
});
test('remove all matching active rows only and re-read; unrelated user preserved',async()=>{
 let rows=[{'.id':'*1',user:'card'},{'.id':'*2',user:'other'},{'.id':'*3',user:'card'}];const removed:string[]=[];
 const result=await disconnectVerifiedHotspot('card',{list:async()=>rows,remove:async id=>{removed.push(id);rows=rows.filter(r=>r['.id']!==id)}});
 assert.deepEqual(removed,['*1','*3']);assert.deepEqual(rows,[{'.id':'*2',user:'other'}]);assert.deepEqual(result,{success:true,removed:2,state:'confirmed-absent'});
});
test('failed list, remove, second read, invalid response, and still-active never report success',async()=>{
 const row={'.id':'*1',user:'card'};
 const fail=async()=>{throw new Error('timeout')};
 for(const t of [{list:fail,remove:async()=>{}},{list:async()=>[row],remove:fail},{list:async()=>[row],remove:async()=>{}},{list:async()=>null,remove:async()=>{}},{list:async()=>[{user:'card'}],remove:async()=>{}},{list:async()=>[{'.id':'*1'}],remove:async()=>{}}])assert.equal((await disconnectVerifiedHotspot('card',t)).success,false);
 let reads=0;assert.equal((await disconnectVerifiedHotspot('card',{list:async()=>{if(reads++)throw new Error('timeout');return [row]},remove:async()=>{}})).success,false);
});

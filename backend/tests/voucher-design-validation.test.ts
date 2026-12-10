import assert from 'node:assert/strict';
import {test} from 'node:test';
import sharp from 'sharp';
import {readBoundedDesign,validateVoucherDesign} from '../src/lib/voucher-design-validation';
import {MAX_DESIGN_BYTES} from '../src/lib/voucher-design-file';

const design={version:1,name:'قالب تجريبي',size:{width:90,height:35},mode:'username-only',fit:'contain',items:[],background:null};
test('accept data-only design and real raster; reject invalid image bytes and dimensions',async()=>{
 assert.deepEqual(await validateVoucherDesign(design),{version:1,elementCount:0,image:null});
 const raster=await sharp({create:{width:180,height:70,channels:3,background:'#176e61'}}).png().toBuffer();
 const background={type:'image/png',base64:raster.toString('base64')};
 assert.deepEqual(await validateVoucherDesign({...design,background}),{version:1,elementCount:0,image:{width:180,height:70,type:'image/png'}});
 await assert.rejects(validateVoucherDesign({...design,background:{...background,base64:raster.subarray(0,8).toString('base64')}}));
 await assert.rejects(validateVoucherDesign({...design,background:{...background,type:'image/jpeg'}}));
 await assert.rejects(validateVoucherDesign({...design,background:{...background,url:'https://example.test'}}));
 await assert.rejects(validateVoucherDesign({...design,version:2}));
 const wide=await sharp({create:{width:8193,height:1,channels:3,background:'#ffffff'}}).png().toBuffer();
 await assert.rejects(validateVoucherDesign({...design,background:{type:'image/png',base64:wide.toString('base64')}}));
});
test('bounded request rejects invalid JSON and oversized stream without Content-Length',async()=>{
 const request=(body:string)=>new Request('http://localhost/',{method:'POST',body});
 assert.deepEqual(await readBoundedDesign(request(JSON.stringify(design))),design);
 await assert.rejects(readBoundedDesign(request('{')));
 await assert.rejects(readBoundedDesign(request(' '.repeat(MAX_DESIGN_BYTES+1))),{name:'RangeError',message:'size'});
});

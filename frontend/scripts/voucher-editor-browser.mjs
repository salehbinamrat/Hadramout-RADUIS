// Real editor, local image files and downloads in isolated Chromium.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const frontend=path.join(process.argv[2],'frontend');
const tmp=path.dirname(fileURLToPath(import.meta.url));
const bundle=await build({
 stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Editor from './src/components/hotspot/VoucherVisualEditor';createRoot(document.getElementById('root')).render(<Editor onValidateDesign={async d=>{if(d.background?.type!=='image/png')throw new Error('expected image');}}/>);",resolveDir:frontend,loader:'tsx'},
 bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',
 nodePaths:[path.join(tmp,'node_modules')],
 plugins:[{name:'local-source',setup(b){
  b.onResolve({filter:/^@\/lib\/(voucher-visual-layout|voucher-design-file)$/},args=>({path:path.join(frontend,'src',args.path.slice(2)+'.ts')}));
 }}]
});
const js=bundle.outputFiles[0].text;
const server=createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');}
 if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(js);}
 res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:393,height:870},acceptDownloads:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/#voucher-visual-editor');
 const name=page.getByLabel('اسم التصميم',{exact:true});
 const width=page.getByLabel('عرض الكرت (mm)',{exact:true});
 const mode=page.getByRole('combobox',{name:'نمط معاينة الكرت',exact:true});
 const image=page.getByAltText('خلفية الكرت',{exact:true});
 const upload=page.getByLabel('صورة خلفية الكرت',{exact:true});
 const restore=page.getByLabel('استرجاع تصميم (يستبدل المعاينة)',{exact:true});
 await name.waitFor();
 await name.fill('قالب صورة تجريبي');
 await width.fill('90');
 // Use Chromium's own encoder to create a valid raster image, no remote asset.
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=180;c.height=70;const ctx=c.getContext('2d');ctx.fillStyle='#176e61';ctx.fillRect(0,0,180,70);return c.toDataURL('image/png').split(',')[1];});
 await upload.setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await image.waitFor({state:'visible'});
 console.log('CHECK: image decoded; select accessible preview mode');
 await mode.selectOption('username-only');
 assert.equal(await page.getByRole('button',{name:'كلمة المرور',exact:true}).count(),0);
 await page.getByRole('button',{name:'فحص التصميم على الخادم',exact:true}).click();
 await page.getByText('اجتازت النسخة المرسلة فحص الخادم. لم يتم حفظ القالب على الخادم.',{exact:true}).waitFor();
 console.log('CHECK: export portable image design');
 const downloaded=page.waitForEvent('download');
 await page.getByRole('button',{name:'حفظ ملف التصميم',exact:true}).click();
 const download=await downloaded;
 assert.equal(download.suggestedFilename(),'hadramout-card-design.json');
 const data=await readFile(await download.path());
 const design=JSON.parse(data.toString('utf8'));
 assert.equal(design.version,1);assert.equal(design.name,'قالب صورة تجريبي');assert.equal(design.size.width,90);assert.equal(design.mode,'username-only');assert.equal(design.background.base64,png);
 console.log('CHECK: malformed import preserves the current image and name');
 await restore.setInputFiles({name:'bad-with-image.json',mimeType:'application/json',buffer:Buffer.from('{"version":999}')});
 await page.getByText('ملف التصميم غير صالح أو الصورة غير قابلة للقراءة.',{exact:false}).waitFor();
 assert.equal(await name.inputValue(),'قالب صورة تجريبي');
 assert.equal(await image.evaluate(el=>el.naturalWidth),180);
 await name.fill('تصميم مؤقت');
 await page.getByRole('button',{name:'إزالة الصورة من المعاينة',exact:true}).click();
 await image.waitFor({state:'detached'});
 await restore.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"version":999}')});
 await page.getByText('ملف التصميم غير صالح أو الصورة غير قابلة للقراءة.',{exact:false}).waitFor();
 assert.equal(await name.inputValue(),'تصميم مؤقت');assert.equal(await image.count(),0);
 console.log('CHECK: restore valid image design');
 await restore.setInputFiles({name:'design.json',mimeType:'application/json',buffer:data});
 await page.getByText('تم استرجاع التصميم والصورة في المعاينة المحلية.',{exact:true}).waitFor();
 assert.equal(await name.inputValue(),'قالب صورة تجريبي');assert.equal(await width.inputValue(),'90');assert.equal(await mode.inputValue(),'username-only');
 await image.waitFor({state:'visible'});
 assert.equal(await image.evaluate(el=>el.naturalWidth),180);
 assert.equal(await page.getByRole('button',{name:'كلمة المرور',exact:true}).count(),0);
 await mode.selectOption('different');
 assert.equal(await page.getByRole('button',{name:'كلمة المرور',exact:true}).count(),1);
 assert.deepEqual(errors,[]);
 console.log('PASS: real Chromium image editor: local raster, width and mode, export, rejection preserving preview, import and password-field visibility.');
}finally{await browser.close();await new Promise(r=>server.close(r));}

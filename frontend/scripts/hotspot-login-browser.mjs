// Verify actual HTML form submissions in Chromium, using only local synthetic credentials.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import path from 'node:path';
const bundle=await build({entryPoints:[path.join(process.argv[2],'frontend/src/lib/hotspot-login-template.ts')],bundle:true,write:false,platform:'node',format:'esm'});
const {createHotspotLoginHtml}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const submissions=[];
const user='CI123456', distinct='CI789012', wrong='CI000000';
const chapId='A', challenge='0123456789abcdef';
const hash=p=>createHash('md5').update(chapId+p+challenge).digest('hex');
const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/login'&&req.method==='POST'){
    let body='';req.on('data',x=>body+=x);req.on('end',()=>{submissions.push(Object.fromEntries(new URLSearchParams(body)));res.end('fixture received');});return;
  }
  if(url.pathname==='/md5.js'){
    // Stub only the RouterOS MD5 asset: known digest vectors, reject any unexpected input.
    res.setHeader('content-type','text/javascript');
    return res.end('function hexMD5(s){var vectors='+JSON.stringify(Object.fromEntries([user,distinct].map(p=>[chapId+p+challenge,hash(p)])))+';if(!Object.hasOwn(vectors,s))throw Error("unexpected CHAP input");return vectors[s];}');
  }
  if(url.pathname!=='/'){res.writeHead(404);return res.end();}
  const chap=url.searchParams.get('chap')!=='no';
  const html=createHotspotLoginHtml(url.searchParams.get('mode')||'username-only',url.searchParams.get('choice')==='yes')
    .replace(/\$\(if (chap-id|error)\)([\s\S]*?)\$\(endif\)/g,(_,kind,body)=>kind==='chap-id'&&chap?body:'')
    .replaceAll('$(link-login-only)','/login').replaceAll('$(link-orig)','/status')
    .replaceAll('$(chap-id)',chapId).replaceAll('$(chap-challenge)',challenge);
  res.setHeader('content-type','text/html; charset=utf-8');res.end(html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const open=async(mode,extra='')=>{await page.goto('http://127.0.0.1:'+server.address().port+'/?mode='+mode+extra);await page.locator('#user').fill(user);};
 for(const [mode,password] of [['username-only',user],['same',user],['different',distinct]]){
   await open(mode);
   assert.equal(await page.locator('#mode').isVisible(),false);
   assert.equal(await page.locator('#pass').isVisible(),mode!=='username-only');
   assert.equal(await page.locator('#pass').isDisabled(),mode==='username-only');
   if(mode!=='username-only')await page.locator('#pass').fill(password);
   const before=submissions.length;
   await Promise.all([page.waitForURL('**/login'),page.locator('#login').click()]);
   assert.equal(submissions.length,before+1);
   assert.deepEqual(submissions.at(-1),{username:user,password:hash(password),dst:'/status',popup:'true'});
 }
 for(const [mode,password] of [['same',wrong],['different',user]]){
   await open(mode);await page.locator('#pass').fill(password);
   const before=submissions.length;await page.locator('#login').click();await page.locator('#alert').waitFor({state:'visible'});assert.equal(submissions.length,before);
 }
 await open('username-only','&chap=no');
 const before=submissions.length;await page.locator('#login').click();await page.locator('#alert').waitFor({state:'visible'});assert.equal(submissions.length,before);
 await open('different','&choice=yes');assert.equal(await page.locator('#mode').isVisible(),true);
 await page.locator('#pass').fill(distinct);await page.locator('#mode').selectOption('username-only');assert.equal(await page.locator('#pass').inputValue(),'');
 assert.deepEqual(errors,[]);
 console.log('PASS: actual Chromium POST in all three CHAP modes, fixed mode, mode switching, invalid credentials and unsafe HTTP refusal. RouterOS MD5 asset simulated with known digest vectors.');
}finally{await browser.close();await new Promise(r=>server.close(r));}

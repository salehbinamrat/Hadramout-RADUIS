import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,chmod,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {stageApprovedArchive,checkQuarantine,MAX_UPLOAD_BYTES} from '../src/server/manual-update-quarantine';
import {SERVER_REPOSITORY,type ServerApproval} from '../src/server/server-update-policy';
const payload=Buffer.from('synthetic approval bytes, never extracted');
const digest=createHash('sha256').update(payload).digest('hex');
const approval:ServerApproval={repository:SERVER_REPOSITORY,branch:'main',commit:'a'.repeat(40),tree:'b'.repeat(40),archiveSha256:digest,schemaPolicy:'unchanged',labAccepted:true};
const stream=(bytes:Uint8Array)=>new ReadableStream<Uint8Array>({start(c){c.enqueue(bytes);c.close();}});
test('only independently approved bytes reach the private quarantine slot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hadramout-upload-'));await chmod(dir,0o700);
 try{
  const base={dir,body:stream(payload),size:payload.length,commit:approval.commit,digest,approval,recheck:async()=>approval};
  await assert.rejects(stageApprovedArchive({...base,approval:null}),{status:409});
  await assert.rejects(stageApprovedArchive({...base,commit:'c'.repeat(40)}),{status:409});
  await assert.rejects(stageApprovedArchive({...base,size:MAX_UPLOAD_BYTES+1}),{status:413});
  assert.deepEqual(await readdir(dir),[]);
  const result=await stageApprovedArchive({...base,body:stream(payload)});
  assert.deepEqual(result,{commit:approval.commit,archiveSha256:digest,bytes:payload.length});
  assert.deepEqual(await readFile(join(dir,'approved.tar')),payload);
  const bad=Buffer.from(payload);bad[0]^=1;
  await assert.rejects(stageApprovedArchive({...base,body:stream(bad)}),{status:422});
  await assert.rejects(stageApprovedArchive({...base,body:stream(payload),recheck:async()=>null}),{status:409});
  await assert.rejects(stageApprovedArchive({...base,body:stream(payload.subarray(0,2))}),{status:400});
  assert.deepEqual(await readdir(dir),['approved.tar']);
  assert.deepEqual(await readFile(join(dir,'approved.tar')),payload);
  await chmod(dir,0o755);await assert.rejects(checkQuarantine(dir),{status:503});await chmod(dir,0o700);
  const link=join(dir,'link');await symlink(dir,link);await assert.rejects(checkQuarantine(link),{status:503});
 }finally{await rm(dir,{recursive:true,force:true});}
});

// Real UDP accounting packets against the disposable FreeRADIUS SQL lab.
// No production NAS, schema migration, or network credential changes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
  const db=new PrismaClient();
  const username='ci-p0-replay-user', sid='ci-p0-replay-session';
  const G=BigInt(4294967296);
  function send(status:string,time:number,input:bigint,output:bigint,delay=0,session=sid,nas='127.0.0.1') {
    const attrs=[
      'User-Name = "'+username+'"','Acct-Session-Id = "'+session+'"',
      'NAS-IP-Address = '+nas,'NAS-Port = 7',
      'Calling-Station-Id = "02:00:00:00:00:07"','Called-Station-Id = "ci-p0"',
      'Acct-Status-Type = '+status,'Acct-Delay-Time = '+delay,
      'Acct-Session-Time = '+time,
      'Acct-Input-Octets = '+(input%G),'Acct-Input-Gigawords = '+(input/G),
      'Acct-Output-Octets = '+(output%G),'Acct-Output-Gigawords = '+(output/G),
      'Framed-IP-Address = 192.0.2.77',
      ...(status==='Stop'?['Acct-Terminate-Cause = User-Request']:[]),
    ].join('\n')+'\n';
    const p=spawnSync('radclient',['-x','-r','1','-t','5','127.0.0.1:18131','acct','testing123'],{input:attrs,encoding:'utf8',timeout:10000});
    assert.equal(p.status,0,'accounting packet not acknowledged');
    assert.match(p.stdout+'\n'+p.stderr,/Received Accounting-Response Id \d+/);
  }
  async function row(session=sid) {
    const rows=await db.radacct.findMany({where:{username,acctsessionid:session}});
    assert.equal(rows.length,1,'one session identity expected');
    return rows[0];
  }
  function counters(r:Awaited<ReturnType<typeof row>>,t:number,i:bigint,o:bigint) {
    assert.equal(r.acctsessiontime,t);
    assert.equal(r.acctinputoctets,i);
    assert.equal(r.acctoutputoctets,o);
  }
  try {
    send('Start',0,0n,0n);
    const first=await row();assert.ok(first.acctstarttime);
    send('Interim-Update',120,40n*G+20n,G+30n);
    const interim=await row();counters(interim,120,40n*G+20n,G+30n);
    send('Interim-Update',60,10n,20n,30);
    const delayed=await row();counters(delayed,120,40n*G+20n,G+30n);
    assert.ok(delayed.acctupdatetime&&interim.acctupdatetime&&delayed.acctupdatetime>=interim.acctupdatetime);
    send('Start',0,0n,0n,20);
    const replay=await row();counters(replay,120,40n*G+20n,G+30n);
    assert.equal(replay.acctstarttime?.getTime(),first.acctstarttime?.getTime());
    send('Stop',180,45n*G+40n,G+50n);
    const stopped=await row();counters(stopped,180,45n*G+40n,G+50n);assert.ok(stopped.acctstoptime);
    send('Stop',100,G,10n,20);
    send('Interim-Update',110,100n,100n,15);
    send('Start',0,0n,0n,10);
    const closed=await row();counters(closed,180,45n*G+40n,G+50n);
    assert.equal(closed.acctstoptime?.getTime(),stopped.acctstoptime?.getTime());
    assert.equal(closed.acctstarttime?.getTime(),first.acctstarttime?.getTime());
    console.log('PASS: actual UDP accounting Start/Interim/Stop, repeated packets, late counters, 64-bit totals, stable session identity and closed state.');
    // Lost Start: an Interim packet creates the sole row and a late Start
    // must not erase its inferred start or accumulated counters.
    const noStart='ci-p0-missing-start',stopFirst='ci-p0-stop-first';
    send('Interim-Update',300,41n*G+77n,2n*G,0,noStart);
    const inferred=await row(noStart);counters(inferred,300,41n*G+77n,2n*G);
    assert.ok(inferred.acctstarttime);assert.equal(inferred.acctstoptime,null);
    send('Start',0,0n,0n,20,noStart);
    const recovered=await row(noStart);counters(recovered,300,41n*G+77n,2n*G);
    assert.equal(recovered.acctstarttime?.getTime(),inferred.acctstarttime?.getTime());
    // Stop before Start: preserve a closed session and exact 200+ GiB.
    send('Stop',400,51n*G+19n,3n*G,0,stopFirst);
    const stop=await row(stopFirst);counters(stop,400,51n*G+19n,3n*G);assert.ok(stop.acctstoptime);
    send('Start',0,0n,0n,20,stopFirst);
    send('Interim-Update',200,G,0n,15,stopFirst);
    const afterStop=await row(stopFirst);counters(afterStop,400,51n*G+19n,3n*G);
    assert.equal(afterStop.acctstoptime?.getTime(),stop.acctstoptime?.getTime());
    assert.equal(afterStop.acctstarttime?.getTime(),stop.acctstarttime?.getTime());
    console.log('PASS: actual UDP missing Start and Stop-before-Start recovery, exact large counters, separate session identities.');
    // A stale reboot event must not close a session with fresher evidence.
    // Use two documentation-only NAS addresses in this isolated lab.
    const restart='ci-p0-reboot',other='ci-p0-other-nas',nas='192.0.2.90',otherNas='192.0.2.91';
    send('Interim-Update',1200,40n*G,5n*G,0,restart,nas);
    send('Interim-Update',1200,G,0n,0,other,otherNas);
    send('Accounting-On',0,0n,0n,60,'ci-p0-nas-event',nas);
    assert.equal((await row(restart)).acctstoptime,null,'delayed reboot must not close fresh session');
    send('Accounting-Off',0,0n,0n,0,'ci-p0-nas-event',nas);
    const rebooted=await row(restart);
    assert.ok(rebooted.acctstoptime);assert.ok((rebooted.acctsessiontime??0)>=1200);
    assert.equal(rebooted.acctinputoctets,40n*G);assert.equal(rebooted.acctoutputoctets,5n*G);
    assert.equal((await row(other)).acctstoptime,null,'another NAS must not be closed');
    send('Accounting-Off',0,0n,0n,0,'ci-p0-nas-event',nas);
    const repeated=await row(restart);
    assert.equal(repeated.acctstoptime?.getTime(),rebooted.acctstoptime?.getTime());
    assert.equal(repeated.acctsessiontime,rebooted.acctsessiontime);
    console.log('PASS: actual NAS Accounting-On/Off freshness, monotonic time, repeated reboot, and NAS isolation.');

  } finally {
    await db.radacct.deleteMany({where:{username,acctsessionid:{in:[sid,'ci-p0-missing-start','ci-p0-stop-first','ci-p0-reboot','ci-p0-other-nas']}}});
    await db.$disconnect();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});

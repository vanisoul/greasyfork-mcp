import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm, readFile, access } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const exec = promisify(execFile);
export async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}
export async function waitPort(port, process) {
  for(let i=0;i<100;i++) {
    if(process?.exitCode !== null && process?.exitCode !== undefined) throw new Error('測試 SSH 程序提早結束。');
    const ready=await new Promise(resolve=>{
      const socket=connect({host:'127.0.0.1',port});
      socket.once('connect',()=>{socket.destroy();resolve(true);});
      socket.once('error',()=>{socket.destroy();resolve(false);});
    });
    if(ready)return;
    await sleep(30);
  }
  throw new Error('本機測試 SSH 連線逾時。');
}
export async function stopChild(child) {
  if(child.exitCode !== null || child.signalCode !== null) return;
  const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');
  let timer;await Promise.race([exited,new Promise(resolve=>{timer=setTimeout(()=>{child.kill('SIGKILL');resolve();},2000);})]);clearTimeout(timer);
  await exited;
}
export async function sshFixture(t) {
  const sshd=process.env.GREASYFORK_TEST_SSHD || '/usr/sbin/sshd';
  try { await access(sshd); await exec('ssh-keygen',['-?']).catch(e=>{if(e.code==='ENOENT')throw e;}); }
  catch(e) {
    if(process.env.GREASYFORK_REQUIRE_SSH_TEST==='1')throw new Error('回歸測試必須安裝 OpenSSH sshd 與 ssh-keygen。');
    t.skip('此環境未安裝 OpenSSH server；CI 必須啟用 GREASYFORK_REQUIRE_SSH_TEST。');return;
  }
  const root=await mkdtemp(join(tmpdir(),'gf-real-ssh-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const hostKey=join(root,'host_key'),userKey=join(root,'user_key'),port=await freePort();
  await exec('ssh-keygen',['-q','-t','ed25519','-N','','-f',hostKey]);
  await exec('ssh-keygen',['-q','-t','ed25519','-N','','-f',userKey]);
  const config=join(root,'sshd_config');
  await writeFile(config,[`Port ${port}`,'ListenAddress 127.0.0.1',`HostKey ${hostKey}`,`PidFile ${root}/sshd.pid`,`AuthorizedKeysFile ${userKey}.pub`,'StrictModes no','UsePAM no','PasswordAuthentication no','KbdInteractiveAuthentication no','PubkeyAuthentication yes','AuthenticationMethods publickey','AllowTcpForwarding local',`AllowUsers ${userInfo().username}`,'LogLevel ERROR'].join('\n')+'\n');
  await exec(sshd,['-t','-f',config]);
  const server=spawn(sshd,['-D','-e','-f',config],{stdio:['ignore','ignore','pipe']});
  server.stderr.resume();t.after(()=>stopChild(server));await waitPort(port,server);
  const clientConfig=join(root,'ssh_config');
  await writeFile(clientConfig,[ 'Host fixture-host','  HostName 127.0.0.1',`  Port ${port}`,`  User ${userInfo().username}`,`  IdentityFile ${userKey}`,'  IdentitiesOnly yes','  BatchMode yes','  StrictHostKeyChecking yes',`  UserKnownHostsFile ${root}/known_hosts`,'  GlobalKnownHostsFile /dev/null','  LogLevel ERROR'].join('\n')+'\n');
  const pub=await readFile(hostKey+'.pub','utf8');await writeFile(join(root,'known_hosts'),`[127.0.0.1]:${port} ${pub}`);
  return { root, clientConfig, async forward(remotePort) {
    const localPort=await freePort();
    const child=spawn('ssh',['-F',clientConfig,'-N','-T','-o','ExitOnForwardFailure=yes','-L',`127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,'fixture-host'],{stdio:['ignore','ignore','pipe']});
    child.stderr.resume();t.after(()=>stopChild(child));await waitPort(localPort,child);return localPort;
  }};
}

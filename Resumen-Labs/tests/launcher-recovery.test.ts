import {afterEach, expect, it} from 'vitest';
import {spawn, execFile, type ChildProcess} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from 'node:net';

// No model, production project, installed server, or unrelated PID is touched.
// Windows smoke validation points this at the actual installed launcher.
const native = it.skipIf(process.platform !== 'win32');
const run = promisify(execFile);
const fixtures: Fixture[] = [];
type Runtime = {launcherPid: number; serverPid: number; startedAt: string; port: number; dataDirectory: string; ready: boolean};
type Start = {pid: number; generation: number; port: string; data: string; install: string; ffmpeg: string; noTray: string};
type Fixture = {
  root: string; install: string; data: string; ffmpeg: string; child: ChildProcess; args: string[]; base: string;
  starts: () => Promise<Start[]>; runtime: () => Promise<Runtime>; stop: () => Promise<void>;
  request: (route: string) => Promise<unknown>; ready: (generation: number) => Promise<Runtime>; diagnostics: () => string;
};
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function until<T>(read: () => Promise<T | false>, message: string, timeout = 15000): Promise<T> {
  const deadline = Date.now() + timeout;
  do {
    try { const value = await read(); if (value !== false) return value; } catch { /* Startup/atomic record replacement. */ }
    await sleep(100);
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function exitOf(child: ChildProcess, timeout = 15000) {
  return until(async () => child.exitCode !== null ? {code: child.exitCode} : false, 'Owned launcher did not exit.', timeout);
}

async function fixture(tray = false, failInitialStartup = false): Promise<Fixture> {
  // Windows can expose TEMP through an 8.3 alias (RUNNER~1) while
  // PowerShell resolves the same directory to its long filesystem name.
  // Canonicalize the newly created fixture, preserving exact comparisons.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'Resumen launcher recovery ')));
  const install = path.join(root, 'Installation');
  const data = path.join(root, 'Isolated data');
  await Promise.all([mkdir(path.join(install, 'runtimes', 'node'), {recursive: true}), mkdir(path.join(install, 'app', 'server', 'src'), {recursive: true}), mkdir(data)]);
  const launcher = path.join(install, 'launch.ps1');
  const launcherSource = await readFile(process.env.RESUMEN_LAUNCHER_TEST_PATH || path.resolve('desktop/launch.ps1'), 'utf8');
  // Production payloads also use the BOM required by Windows PowerShell 5.1.
  await writeFile(launcher, '\uFEFF' + launcherSource.replace(/^\uFEFF/, ''));
  await copyFile(process.execPath, path.join(install, 'runtimes', 'node', 'node.exe'));
  const ffmpeg = path.join(install, 'owned-ffmpeg.exe');
  await writeFile(path.join(install, 'installation.json'), JSON.stringify({appId: 'resumen-labs-local-v1', runtimes: {ffmpeg: {path: ffmpeg, ffprobe: ffmpeg + '.probe'}}}));
  if (failInitialStartup) await writeFile(path.join(data, 'fixture-fail-initial-startup'), '1');
  await writeFile(path.join(install, 'app', 'server', 'src', 'main.mjs'), `
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const data = process.env.RESUMEN_DATA_DIR;
const marker = path.join(data, 'fixture-starts.json');
const starts = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : [];
starts.push({pid:process.pid,generation:starts.length+1,port:process.env.ENGINE_PORT,data,install:process.env.RESUMEN_INSTALL_DIR,ffmpeg:process.env.FFMPEG_PATH,noTray:process.env.RESUMEN_LAUNCH_NO_TRAY});
fs.writeFileSync(marker, JSON.stringify(starts));
console.log('fixture generation ' + starts.length);
console.error('fixture error generation ' + starts.length);
if(fs.existsSync(path.join(data,'fixture-fail-initial-startup')) || (starts.length > 1 && fs.existsSync(path.join(data,'fixture-fail-before-healthy')))) process.exit(23);
let automatic;
// Crash only after this exact process's launcher has completed its own health
// check. A test GET or a slow PowerShell startup must not arm this failure.
setInterval(() => {
 if(automatic || !fs.existsSync(path.join(data,'fixture-crash-each-healthy-start'))) return;
 try {
  const runtime=JSON.parse(fs.readFileSync(path.join(data,'desktop-runtime-'+process.env.ENGINE_PORT+'.json'),'utf8'));
  if(runtime.ready === true && runtime.serverPid === process.pid) automatic=setImmediate(()=>process.exit(17));
 } catch {}
},20).unref();
const server = http.createServer((req,res) => {
 res.setHeader('Content-Type','application/json');
 if(req.url === '/api/health') {
  res.end(JSON.stringify({app:'Resumen Labs',ready:true,system:{dataDirectory:data},generation:starts.length,pid:process.pid}));
 } else if(req.url === '/fixture/exit-zero') { res.end('{}'); setTimeout(()=>process.exit(0),20); }
 else if(req.url === '/fixture/crash') { res.end('{}'); setTimeout(()=>process.exit(17),20); }
 else if(req.url === '/fixture/crash-while-stopping' || req.url === '/api/system/shutdown') {
  if(req.headers['x-resumen-launch-token'] !== process.env.RESUMEN_SHUTDOWN_TOKEN) {res.statusCode=403;res.end('{}');return;}
  res.end('{}');setTimeout(()=>process.exit(fs.existsSync(path.join(data,'fixture-nonzero-shutdown'))?19:0),20);
 } else { res.statusCode=404;res.end('{}'); }
});
server.listen(Number(process.env.ENGINE_PORT),'127.0.0.1');
`);
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const address = reservation.address();
  if (!address || typeof address === 'string') throw new Error('No fixture port.');
  const port = address.port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', launcher, '-DataDirectory', data, '-Port', String(port), '-NoBrowser', '-NoErrorDialog'];
  if (!tray) args.push('-NoTray');
  const child = spawn('powershell.exe', args, {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
  let diagnostics = '';
  child.stdout?.on('data', chunk => { diagnostics += String(chunk); });
  child.stderr?.on('data', chunk => { diagnostics += String(chunk); });
  const base = 'http://127.0.0.1:' + port;
  const starts = async (): Promise<Start[]> => JSON.parse(await readFile(path.join(data, 'fixture-starts.json'), 'utf8'));
  const runtime = async (): Promise<Runtime> => JSON.parse(await readFile(path.join(data, 'desktop-runtime-' + port + '.json'), 'utf8'));
  const stop = async () => { await run('powershell.exe', [...args, '-Stop'], {windowsHide: true, timeout: 12000}); };
  const request = async (route: string) => { const response = await fetch(base + route, {signal: AbortSignal.timeout(1500)}); if (!response.ok) throw new Error('Fixture HTTP ' + response.status); return response.json(); };
  const ready = async (generation: number) => until(async () => {
    if (child.exitCode !== null) throw new Error('Launcher exited: ' + diagnostics);
    // Recording ownership precedes health verification. Do not let our own
    // health GET mistake that initial record for completed launcher startup.
    const before = await runtime();
    if (before.ready !== true || before.launcherPid !== child.pid) return false;
    const health = await request('/api/health') as {generation: number; pid: number};
    const record = await runtime();
    return record.ready === true && before.serverPid === record.serverPid && before.startedAt === record.startedAt && health.generation === generation && health.pid === record.serverPid && record.launcherPid === child.pid ? record : false;
  }, 'Fixture generation ' + generation + ' was not ready.').catch(async error => {
    const engine = await readFile(path.join(data, 'logs', 'desktop-engine-error.log'), 'utf8').catch(() => '');
    const launcherLog = await readFile(path.join(data, 'logs', 'desktop-launcher-error.log'), 'utf8').catch(() => '');
    throw new Error(String(error) + '\n' + (diagnostics + engine + launcherLog).slice(-12000));
  });
  const item = {root, install, data, ffmpeg, child, args, base, starts, runtime, stop, request, ready, diagnostics: () => diagnostics};
  fixtures.push(item);
  return item;
}

afterEach(async () => {
  for (const item of fixtures.splice(0)) {
    try {
      if (item.child.exitCode === null) { await item.stop(); await exitOf(item.child); }
    } finally {
      // Only the exact launcher spawned by this test, while its handle is live.
      if (item.child.exitCode === null && item.child.pid) await run('taskkill.exe', ['/PID', String(item.child.pid), '/T', '/F'], {windowsHide: true}).catch(() => undefined);
      await rm(item.root, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
    }
  }
});

for (const tray of [false, true]) native(`recovers its own crashed Node with ${tray ? 'tray requested' : 'NoTray'} and preserves identity, settings, logs and project data`, async () => {
  const item = await fixture(tray);
  const first = await item.ready(1);
  const project = path.join(item.data, 'project-sentinel.json');
  await writeFile(project, '{"status":"interrupted","userMustResume":true}');
  await item.request('/fixture/crash');
  const second = await item.ready(2);
  expect(second.serverPid).not.toBe(first.serverPid);
  expect(second.startedAt).not.toBe(first.startedAt);
  expect(second.launcherPid).toBe(first.launcherPid);
  expect(second.port).toBe(first.port);
  const starts = await item.starts();
  expect(starts).toHaveLength(2);
  for (const start of starts) {
    const actual={port:start.port,data:start.data,install:start.install,ffmpeg:start.ffmpeg,noTray:start.noTray};
    const expected={port:String(first.port),data:item.data,install:item.install,ffmpeg:item.ffmpeg,noTray:tray?'0':'1'};
    expect(actual,JSON.stringify({generation:start.generation,actual,expected})).toEqual(expected);
  }
  expect(await readFile(project, 'utf8')).toBe('{"status":"interrupted","userMustResume":true}');
  expect(await readFile(path.join(item.data, 'logs', 'desktop-engine-error.log.previous'), 'utf8')).toContain('fixture error generation 1');
  expect(await readFile(path.join(item.data, 'logs', 'desktop-engine-error.log'), 'utf8')).toContain('fixture error generation 2');
  await writeFile(path.join(item.data, 'fixture-nonzero-shutdown'), '1');
  await item.stop();
  expect((await exitOf(item.child)).code).toBe(0);
  expect(await item.starts()).toHaveLength(2);
}, 40000);

native('never restarts after a successful exit', async () => {
  const item = await fixture();
  await item.ready(1);
  await item.request('/fixture/exit-zero');
  expect((await exitOf(item.child)).code).toBe(0);
  expect(await item.starts()).toHaveLength(1);
}, 25000);

native('cancels recovery when an updater/installer stop arrives during backoff', async () => {
  const item = await fixture();
  await item.ready(1);
  // Start the signaller before crashing: a cold PowerShell startup must not
  // consume the bounded one-second recovery wait and make this test flaky.
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const source = `
$ErrorActionPreference='Stop'
foreach($name in @('Microsoft.PowerShell.Utility','Microsoft.PowerShell.Management')){Import-Module -Name "$PSHOME\\Modules\\$name\\$name.psd1" -Force -ErrorAction Stop}
Invoke-RestMethod -UseBasicParsing -Uri ${quote(item.base + '/fixture/crash')} -TimeoutSec 2 | Out-Null
$deadline=[DateTime]::UtcNow.AddSeconds(10)
do {
 if((Get-Content -LiteralPath ${quote(path.join(item.data, 'logs', 'desktop-launcher-error.log'))} -Encoding UTF8 -Raw -ErrorAction SilentlyContinue) -match 'Recuperación 1 de 3'){break}
 Start-Sleep -Milliseconds 20
}while([DateTime]::UtcNow -lt $deadline)
if([DateTime]::UtcNow -ge $deadline){throw 'Crash was not detected.'}
& ${quote(item.args[item.args.indexOf('-File') + 1])} -DataDirectory ${quote(item.data)} -Port ${item.args[item.args.indexOf('-Port') + 1]} -NoBrowser -NoTray -Stop
`;
  await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], {windowsHide: true, timeout: 15000});
  expect((await exitOf(item.child)).code).toBe(0);
  expect(await item.starts()).toHaveLength(1);
}, 25000);

native('stops after three recovery attempts and retains every crash log', async () => {
  const item = await fixture();
  await item.ready(1);
  await writeFile(path.join(item.data, 'fixture-crash-each-healthy-start'), '1');
  expect((await exitOf(item.child, 35000)).code).toBe(1);
  expect(await item.starts()).toHaveLength(4);
  const log = await readFile(path.join(item.data, 'logs', 'desktop-launcher-error.log'), 'utf8');
  expect(log).toContain('Recuperación 3 de 3');
  expect(log).toContain('Abre de nuevo el acceso directo Resumen Labs');
  expect(log).not.toContain('Recuperación 4');
  for (const [suffix, generation] of [['', 4], ['.previous', 3], ['.previous.2', 2], ['.previous.3', 1]] as const) expect(await readFile(path.join(item.data, 'logs', 'desktop-engine-error.log' + suffix), 'utf8')).toContain('fixture error generation ' + generation);
}, 50000);

native('bounds recovery when every replacement exits before becoming healthy', async () => {
  // A failed first installation/startup is still returned to its caller for
  // repair or updater rollback; recovery must not mask that distinct case.
  const initial = await fixture(false, true);
  expect((await exitOf(initial.child)).code).toBe(1);
  expect(await initial.starts()).toHaveLength(1);
  expect(await readFile(path.join(initial.data, 'logs', 'desktop-launcher-error.log'), 'utf8')).not.toContain('Recuperación');
  const item = await fixture();
  await item.ready(1);
  await writeFile(path.join(item.data, 'fixture-fail-before-healthy'), '1');
  await item.request('/fixture/crash');
  expect((await exitOf(item.child, 35000)).code).toBe(1);
  expect(await item.starts()).toHaveLength(4);
  const log = await readFile(path.join(item.data, 'logs', 'desktop-launcher-error.log'), 'utf8');
  expect(log).toContain('Recuperación 3 de 3');
  expect(log).not.toContain('Recuperación 4');
}, 50000);

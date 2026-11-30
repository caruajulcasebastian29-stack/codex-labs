/** Real Chromium policy/UI check using a controlled HTTPS portal response and
 * a actual loopback engine. This does not establish public-site publication,
 * Windows protocol registration, model quality or a real movie workflow.
 */
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';

const appRoot=fileURLToPath(new URL('..',import.meta.url));
const siteRoot=path.resolve(appRoot,'..','site');
const origin='https://jhonneyri.github.io';
const portalUrl=origin+'/proyecto-codex/';
const engineOrigin='http://127.0.0.1:3711';
const reportPath=path.resolve(process.argv[2]||'/workspace/scratch/portal-browser.json');
const screenshotPath=reportPath.replace(/\.json$/i,'')+'.png';
const started=Date.now();
const report={schemaVersion:1,kind:'web-portal-real-chromium-controlled-fixture',success:false,
 scope:'Real Chromium with controlled HTTPS portal response and the actual local HTTP app. Checks HTTPS entry actions, honest requested status and opening the actual local studio in its own isolated tab. No public deployment, Windows protocol, model or movie validation.',
 controlledHttpsResponse:true,actualLocalEngine:true,securityBypassFlags:[],checks:[],consoleErrors:[],localRequests:[]};
let browser,engine,profile,browserCdp,pageCdp,studioCdp;
const connections=new Set();
const check=(name,condition)=>{report.checks.push({name,status:condition?'passed':'failed'});if(!condition)throw Error(name);};
async function waitFor(condition,timeout,message){const end=Date.now()+timeout;while(Date.now()<end){if(await condition())return;await pause(100);}throw Error(message);}
class CDP {
 constructor(socket){this.socket=socket;this.next=1;this.pending=new Map();this.listeners=new Map();socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.id){const entry=this.pending.get(data.id);if(!entry)return;clearTimeout(entry.timer);this.pending.delete(data.id);data.error?entry.reject(Error(data.error.message)):entry.resolve(data.result);}else for(const listener of this.listeners.get(data.method)||[])listener(data.params);});}
 static async open(url){const socket=new WebSocket(url);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});return new CDP(socket);}
 send(method,params={}){return new Promise((resolve,reject)=>{const id=this.next++,timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},15000);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 on(method,listener){const entries=this.listeners.get(method)||[];entries.push(listener);this.listeners.set(method,entries);}
 close(){for(const entry of this.pending.values()){clearTimeout(entry.timer);entry.reject(Error('Browser connection closed.'));}this.pending.clear();this.socket.close();}
}
async function evaluate(expression){const result=await pageCdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text+': '+result.exceptionDetails.exception?.description);return result.result.value;}
const connectionState=()=>evaluate('document.body?.dataset.connection');
async function click(selector){await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);}
async function suppressNativeLaunchInFixture(){
 // The managed Linux test browser has no Windows protocol handler and blocks
 // unknown native schemes. Keep the portal's click listener and actual iframe
 // request intact; suppress only that unsupported navigation in this fixture.
 await evaluate(`document.querySelector('#connect-link').addEventListener('click',event=>event.preventDefault());`);
 report.nativeProtocolNavigationSuppressed=true;
}

try {
 await Promise.all(['index.html','app.js','style.css'].map(name=>readFile(path.join(siteRoot,name))));
 profile=await mkdtemp('/workspace/scratch/resumen-portal-browser-');
 engine=spawn(process.execPath,['--import','tsx','server/src/main.ts'],{cwd:appRoot,env:{...process.env,ENGINE_PORT:'3711',RESUMEN_DATA_DIR:path.join(profile,'data')},stdio:['ignore','pipe','pipe']});
 let engineOutput='';for(const stream of [engine.stdout,engine.stderr])stream.on('data',chunk=>{engineOutput=(engineOutput+chunk).slice(-3000);});
 await waitFor(async()=>{try{return (await fetch(engineOrigin+'/api/health')).ok;}catch{return false;}},15000,'The actual local engine did not start. '+engineOutput);
 let stderr='';
 browser=spawn(process.env.CHROMIUM_PATH||'/usr/bin/chromium',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
 browser.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-16000);});
 await waitFor(()=>/DevTools listening on (ws:\/\/[^\s]+)/.test(stderr),15000,'Chromium did not start its local developer endpoint. '+stderr.slice(-1500));
 const browserSocket=stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)[1];
 browserCdp=await CDP.open(browserSocket);
 const version=await browserCdp.send('Browser.getVersion');report.browser=version.product;
 const port=new URL(browserSocket).port;
 const target=await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT'}).then(response=>response.json());
 pageCdp=await CDP.open(target.webSocketDebuggerUrl);
 await pageCdp.send('Page.enable');await pageCdp.send('Runtime.enable');
 await pageCdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
 pageCdp.on('Runtime.consoleAPICalled',data=>{if(data.type==='error')report.consoleErrors.push(data.args.map(arg=>arg.value||arg.description||'').join(' ').slice(0,500));});
 pageCdp.on('Runtime.exceptionThrown',data=>report.consoleErrors.push(data.exceptionDetails.exception?.description||data.exceptionDetails.text));
 pageCdp.on('Fetch.requestPaused',data=>{void(async()=>{
  const url=new URL(data.request.url),relative=url.pathname.slice('/proyecto-codex/'.length)||'index.html';
  if(!['index.html','app.js','style.css'].includes(relative)){await pageCdp.send('Fetch.fulfillRequest',{requestId:data.requestId,responseCode:404,body:''});return;}
  const bytes=await readFile(path.join(siteRoot,relative));
  const type=relative.endsWith('.js')?'application/javascript':relative.endsWith('.css')?'text/css':'text/html';
  await pageCdp.send('Fetch.fulfillRequest',{requestId:data.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:type+'; charset=utf-8'}],body:bytes.toString('base64')});
 })().catch(error=>{report.consoleErrors.push(error.message);});});
 await pageCdp.send('Fetch.enable',{patterns:[{urlPattern:portalUrl+'*',requestStage:'Request'}]});
 await pageCdp.send('Page.navigate',{url:portalUrl});
 await waitFor(()=>evaluate('!!document.querySelector("#connect-link")'),10000,'The portal did not load.');
 check('Initial state is disconnected',await connectionState()==='disconnected');
 check('Portal does not embed or probe the local engine',!await evaluate('document.querySelector("iframe")'));
 await evaluate(`window.postMessage({type:'resumen-labs:ready',version:'99.0.0'},location.origin);`);
 check('Forged messages do not claim an active local connection',await connectionState()==='disconnected');
 await suppressNativeLaunchInFixture();await click('#connect-link');
 check('The portal reports only that native launch was requested',await connectionState()==='requested');
 check('A direct local fallback is available',await evaluate('document.querySelector("#open-local").href')===engineOrigin+'/');
 await click('#open-local');
 let studio;
 await waitFor(async()=>{const targets=await browserCdp.send('Target.getTargets');studio=targets.targetInfos.find(t=>t.type==='page'&&t.url.startsWith(engineOrigin));return !!studio;},10000,'The fallback did not open the real local studio.');
 const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
 studioCdp=await CDP.open(targets.find(t=>t.id===studio.targetId).webSocketDebuggerUrl);
 const studioErrors=[];
 studioCdp.on('Runtime.exceptionThrown',data=>studioErrors.push(data.exceptionDetails.exception?.description||data.exceptionDetails.text));
 await studioCdp.send('Runtime.enable');
 let health;
 await waitFor(async()=>{try{const answer=await studioCdp.send('Runtime.evaluate',{expression:'fetch("/api/health").then(r=>r.json())',awaitPromise:true,returnByValue:true});health=answer.result.value;return health?.app==='Resumen Labs';}catch{return false;}},10000,'The local studio did not respond with its actual health.');
 check('The real local engine is reachable in its own tab',health.ready&&health.version==='0.8.0');
 await waitFor(async()=>{const answer=await studioCdp.send('Runtime.evaluate',{expression:'!!document.querySelector("#root .layout .updates-panel") && !!document.querySelector("#root #proyectos")',returnByValue:true});return answer.result.value===true;},10000,'The engine responded but the compiled study interface did not render.');
 await pause(300);
 const rendered=await studioCdp.send('Runtime.evaluate',{expression:'!!document.querySelector("#root .layout .updates-panel") && !!document.querySelector("#root #proyectos")',returnByValue:true});
 report.studioErrors=studioErrors;
 check('The actual compiled React interface renders and remains visible without runtime exceptions',rendered.result.value===true&&studioErrors.length===0);
 const opener=await studioCdp.send('Runtime.evaluate',{expression:'window.opener===null',returnByValue:true});check('The public entry page cannot read the local studio tab',opener.result.value===true);
 const screenshot=await pageCdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
 await mkdir(path.dirname(screenshotPath),{recursive:true});await writeFile(screenshotPath,Buffer.from(screenshot.data,'base64'));report.screenshot=screenshotPath;
 report.actualEngineVersion=health.version;report.success=true;

} catch(error){report.error=error instanceof Error?error.message:String(error);if(pageCdp)try{report.failurePage=await evaluate('({url:location.href,state:document.body?.dataset.connection,text:document.body?.innerText?.slice(0,500)})');}catch{}process.exitCode=1;}
finally {
 if(studioCdp)studioCdp.close();if(pageCdp)pageCdp.close();
 if(browserCdp){try{await browserCdp.send('Browser.close');}catch{}browserCdp.close();}
 if(browser&&browser.exitCode===null){browser.kill('SIGTERM');await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),pause(3000)]);if(browser.exitCode===null)browser.kill('SIGKILL');}
 if(engine){engine.kill('SIGTERM');await pause(500);}
 if(profile)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:150}).catch(()=>{});
 report.finishedAt=new Date().toISOString();report.elapsedMs=Date.now()-started;
 await mkdir(path.dirname(reportPath),{recursive:true});await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}

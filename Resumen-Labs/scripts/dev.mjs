import { spawn } from 'node:child_process';
const backend=spawn(process.execPath,['--import','tsx','server/src/main.ts'],{stdio:'inherit',env:process.env});
const frontend=spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','client/vite.config.ts',...process.argv.slice(2)],{stdio:'inherit',env:process.env});
let closing=false;
function close(code=0){if(closing)return;closing=true;backend.kill();frontend.kill();setTimeout(()=>process.exit(code),400);}
backend.on('exit',c=>close(c||0));frontend.on('exit',c=>close(c||0));process.on('SIGINT',()=>close());process.on('SIGTERM',()=>close());

// Test diagnostics only. Observe failed fixture I/O without retrying, suppressing
// errors, recording content, or touching the application's runtime behavior.
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';

let reported=0;
const fixturePath=value=>typeof value==='string'&&value.includes('duo-script-');
for(const operation of ['readFile','writeFile','rename','mkdir','rm']){
 const original=fs[operation].bind(fs);
 fs[operation]=async function(...args){
  try{return await original(...args);}
  catch(error){
   const paths=args.slice(0,operation==='rename'?2:1);
   if(reported<30&&paths.some(fixturePath)&&!(operation==='readFile'&&error.code==='ENOENT')){
    reported++;
    process.stderr.write('[script-test-io] '+JSON.stringify({operation,code:error.code??null,syscall:error.syscall??null,paths})+'\n');
   }
   throw error;
  }
 };
}
syncBuiltinESMExports();

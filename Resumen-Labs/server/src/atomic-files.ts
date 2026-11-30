import {rename} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

type ReplaceOptions = {
 signal?: AbortSignal;
 platform?: NodeJS.Platform;
 rename?: (source:string,destination:string)=>Promise<void>;
 sleep?: (milliseconds:number,signal?:AbortSignal)=>Promise<void>;
};

// Windows readers and antivirus scanners can briefly deny replacement even
// after a complete temporary file was written. Keep the old file intact while
// waiting; deleting it first would make a failed save destructive.
const retryDelays=[20,40,80,160,250,400,500,550];
const sharingErrors=new Set(['EPERM','EACCES','EBUSY']);
export async function replaceFile(source:string,destination:string,options:ReplaceOptions={}) {
 const move=options.rename??rename;
 const sleep=options.sleep??((ms,signal)=>delay(ms,undefined,{signal}));
 const windows=(options.platform??process.platform)==='win32';
 for(let attempt=0;;attempt++){
  options.signal?.throwIfAborted();
  try{await move(source,destination);return;}
  catch(error){
   if(!windows||!sharingErrors.has((error as NodeJS.ErrnoException).code??'')||attempt>=retryDelays.length)throw error;
   await sleep(retryDelays[attempt],options.signal);
  }
 }
}

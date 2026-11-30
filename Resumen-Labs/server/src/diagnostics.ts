import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import type {Engine} from './engine';
import {command} from './voices';
export type DiagnosticStatus='verified'|'detected'|'missing'|'error';
export type DiagnosticItem={id:string;label:string;status:DiagnosticStatus;detail:string};
export type StudioReport={checkedAt:string;componentsAvailable:boolean;fullWorkflowVerified:false;items:DiagnosticItem[]};
export type DiagnosticProbe={id:string;label:string;run:()=>Promise<Pick<DiagnosticItem,'status'|'detail'>>};
export async function diagnose(probes:DiagnosticProbe[],timeout=45000):Promise<StudioReport>{
 const items=await Promise.all(probes.map(async p=>{let timer:ReturnType<typeof setTimeout>|undefined;try{const value=await Promise.race([p.run(),new Promise<never>((_r,reject)=>{timer=setTimeout(()=>reject(Error('La comprobación excedió el tiempo disponible.')),timeout);})]);return {id:p.id,label:p.label,...value};}catch(e){return {id:p.id,label:p.label,status:'error' as const,detail:(e as Error).message.slice(0,300)};}finally{clearTimeout(timer);}}));
 return {checkedAt:new Date().toISOString(),componentsAvailable:items.every(i=>i.status==='verified'||i.status==='detected'),fullWorkflowVerified:false,items};
}
export async function exportProbe(engine:Engine){await mkdir(engine.directory,{recursive:true});const folder=await mkdtemp(path.join(engine.directory,'.diagnostic-'));try{const settings=await engine.settings(),signal=AbortSignal.timeout(20000),file=path.join(folder,'test.mp4');await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','lavfi','-i','color=c=blue:s=160x90:r=30:d=1','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-threads','1','-c:a','aac','-t','1','-movflags','+faststart',file],signal);const result=JSON.parse(await command(settings.ffprobePath,['-v','error','-show_entries','stream=codec_type:format=duration','-of','json',file],signal));if(!result.streams?.some((s:{codec_type:string})=>s.codec_type==='video')||!result.streams?.some((s:{codec_type:string})=>s.codec_type==='audio')||Math.abs(Number(result.format?.duration)-1)>.1)throw Error('La prueba corta de exportación no produjo un MP4 válido.');return {status:'verified' as const,detail:'Se creó y comprobó un MP4 de un segundo con video y audio. No verifica películas completas ni 4K.'};}finally{await rm(folder,{recursive:true,force:true});}}

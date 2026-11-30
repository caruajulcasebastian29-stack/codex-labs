import {useEffect,useRef} from 'react';
import type {Health} from '../../shared/src/types';
import {UPDATE_SITE_ORIGIN} from '../../shared/src/update-key';

/** Only announce a verified local engine, never local project or device data. */
export function WebEmbedBridge({health}:{health:Health|null}){
 const announced=useRef('');
 useEffect(()=>{
  if(!health||health.app!=='Resumen Labs'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(health.version)||window.parent===window)return;
  let parentOrigin:string;
  try{parentOrigin=new URL(document.referrer).origin;}catch{return;}
  if(parentOrigin!==UPDATE_SITE_ORIGIN||announced.current===health.version)return;
  window.parent.postMessage({type:'resumen-labs:ready',version:health.version},UPDATE_SITE_ORIGIN);
  announced.current=health.version;
 },[health]);
 return null;
}

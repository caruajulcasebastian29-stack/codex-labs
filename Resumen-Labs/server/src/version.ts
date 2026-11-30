import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// The version follows the installed payload, including app-only web updates.
const metadata=JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json',import.meta.url)),'utf8'));
if(typeof metadata.version!=='string'||!/^\d+\.\d+\.\d+$/.test(metadata.version))throw Error('La versión instalada de Resumen Labs no es válida.');
export const getAppVersion=()=>metadata.version as string;

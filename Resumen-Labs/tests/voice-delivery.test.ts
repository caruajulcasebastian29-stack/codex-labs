import {it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {command} from '../server/src/voices';

const python=process.env.PYTHON_PATH||(process.platform==='win32'?'python':'python3');
const hasNumpy=spawnSync(python,['-c','import numpy'],{windowsHide:true}).status===0;
const helper=fileURLToPath(new URL('../server/python/synthesize_voice.py',import.meta.url));

it.skipIf(!hasNumpy)('el helper carga un modelo una sola vez, conserva texto y locutor y varía ritmo y pausas sin alterar tono',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'voice-rhythm-'));
 try{
  // Use the shipped Python implementation and WAV writer. Control only model
  // inference with PCM chunks so pauses, durations and config calls are exact.
  const script=String.raw`
import importlib.util, json, pathlib, sys, types, wave
import numpy as np
folder=pathlib.Path(sys.argv[1])
loads=[]
calls=[]
class SynthesisConfig:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)
class PiperVoice:
    config=types.SimpleNamespace(num_speakers=2, sample_rate=24000)
    @staticmethod
    def load(model):
        loads.append(model)
        return PiperVoice()
    def synthesize(self, text, syn_config):
        calls.append({'text':text, **syn_config.__dict__})
        yield types.SimpleNamespace(audio_int16_array=np.full(2400, 3000, dtype=np.int16))
piper=types.ModuleType('piper')
piper.PiperVoice=PiperVoice
config=types.ModuleType('piper.config')
config.SynthesisConfig=SynthesisConfig
sys.modules['piper']=piper
sys.modules['piper.config']=config
spec=importlib.util.spec_from_file_location('narration_helper', sys.argv[2])
helper=importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
text='Llegó el Sr. Ruiz. ¿Entramos? Espera… Ahora sí.'
styles={}
for style in helper.DELIVERY:
    loads.clear()
    calls.clear()
    output=folder / (style+'.wav')
    helper.synthesize('model.onnx', text, output, 1, 1.0, style)
    with wave.open(str(output)) as wav:
        styles[style]={'loads':len(loads), 'calls':list(calls), 'samples':wav.getnframes(), 'rate':wav.getframerate(), 'channels':wav.getnchannels()}
calls.clear()
helper.synthesize('model.onnx', text, folder/'fast.wav', 1, 1.3, 'storyteller')
print(json.dumps({'styles':styles, 'fast':list(calls), 'units':helper.sentence_units(text), 'questionPause':helper.pause_seconds('¿Entramos?', 'suspense'), 'normalPause':helper.pause_seconds('Entramos.', 'suspense'), 'ellipsisPause':helper.pause_seconds('Espera…', 'suspense')}))
`;
  const output=JSON.parse(await command(python,['-c',script,dir,helper],new AbortController().signal));
  expect(output.units).toEqual(['Llegó el Sr. Ruiz.','¿Entramos?','Espera…','Ahora sí.']);
  const styles=output.styles as Record<string,{loads:number;samples:number;rate:number;channels:number;calls:{text:string;speaker_id:number;length_scale:number;normalize_audio:boolean}[]}>;
  for(const style of Object.values(styles)){
   expect(style.loads).toBe(1);expect(style.rate).toBe(24000);expect(style.channels).toBe(1);
   expect(style.calls.map(call=>call.text)).toEqual(output.units);
   expect(style.calls.every(call=>call.speaker_id===1&&call.normalize_audio===false)).toBe(true);
   expect(new Set(style.calls.map(call=>call.length_scale)).size).toBeGreaterThan(1);
  }
  expect(new Set(Object.values(styles).map(style=>style.samples)).size).toBe(6);
  expect(styles.action.samples).toBeLessThan(styles.storyteller.samples);
  expect(styles.suspense.samples).toBeGreaterThan(styles.storyteller.samples);
  expect(output.questionPause).toBeGreaterThan(output.normalPause);expect(output.ellipsisPause).toBeGreaterThan(output.questionPause);
  expect(output.fast[0].length_scale).toBeCloseTo(styles.storyteller.calls[0].length_scale/1.3);
  // Config contains only the supported Piper duration/speaker options. The
  // generated PCM is never pitch shifted by the helper.
  expect(Object.keys(styles.storyteller.calls[0]).sort()).toEqual(['length_scale','normalize_audio','speaker_id','text']);
 }finally{await rm(dir,{recursive:true,force:true});}
});

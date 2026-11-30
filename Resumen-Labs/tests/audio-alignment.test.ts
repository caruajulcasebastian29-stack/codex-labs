import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {spawnSync,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {alignNarration,validateNarrationAlignment,AUDIO_ALIGNMENT_METHOD,type AudioAlignmentRequest,type NarrationAlignment} from '../server/src/audio-alignment';

const python=process.env.PYTHON_PATH||(process.platform==='win32'?'python':'python3');
const pythonAvailable=spawnSync(python,['-c','import sys'],{windowsHide:true}).status===0;
const helper=fileURLToPath(new URL('../server/python/align_narration.py',import.meta.url));
let folder:string;
beforeEach(async()=>{folder=await mkdtemp(path.join(os.tmpdir(),'known-narration-alignment-'));});
afterEach(async()=>{await rm(folder,{recursive:true,force:true});});
function request():AudioAlignmentRequest{return {python:'configured-python',modelDirectory:path.join(folder,'model'),audioPath:path.join(folder,'audio.wav'),durationSeconds:3,chunks:[{id:'rex-1',text:'¡No, espérate!'},{id:'rex-2',text:'Le mintió.'}],signal:new AbortController().signal};}
function aligned(r=request()):NarrationAlignment{return {schemaVersion:1,method:AUDIO_ALIGNMENT_METHOD,duration:r.durationSeconds,sampleRate:48000,language:'es',tokenCount:8,meanProbability:.9,chunks:[{...r.chunks[0],start:0,end:.7,tokenStart:0,tokenEnd:5,meanProbability:.9},{...r.chunks[1],start:.7,end:2.74,tokenStart:5,tokenEnd:8,meanProbability:.9}]};}
function wav(seconds=3){const frames=Math.round(seconds*48000),data=Buffer.alloc(44+frames*2);data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(48000,24);data.writeUInt32LE(96000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(frames*2,40);for(let i=0;i<frames;i++)data.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*200/48000)*1000),44+i*2);return data;}

it('submits the exact known chunks and measured duration to the local forced aligner without transcription or resynthesis',async()=>{
 const r=request(),audio=wav();await writeFile(r.audioPath,audio);
 const runner=vi.fn(async(executable:string,args:string[],options:{stdin:string;signal:AbortSignal;timeoutMs:number})=>{
  expect(executable).toBe(r.python);expect(args).toEqual([helper,'--model-dir',r.modelDirectory]);
  expect(JSON.parse(options.stdin)).toEqual({schemaVersion:1,audioPath:r.audioPath,durationSeconds:3,language:'es',chunks:r.chunks});expect(options.signal).toBe(r.signal);expect(options.timeoutMs).toBe(180000);
  return JSON.stringify(aligned(r));
 });
 const result=await alignNarration(r,runner);
 expect(result.chunks.map(c=>[c.id,c.text,c.start,c.end])).toEqual([['rex-1','¡No, espérate!',0,.7],['rex-2','Le mintió.',.7,2.74]]);
 expect(result.chunks[0].end).not.toBeCloseTo(3*r.chunks[0].text.length/(r.chunks[0].text.length+r.chunks[1].text.length));
 expect(await readFile(r.audioPath)).toEqual(audio);expect(runner).toHaveBeenCalledTimes(1);
});

it.each([
 ['ASR result with changed text',(r:NarrationAlignment)=>{r.chunks[0].text='Texto inventado.';}],
 ['stale chunk identifiers',(r:NarrationAlignment)=>{r.chunks[0].id='old-revision';}],
 ['missing chunk',(r:NarrationAlignment)=>{r.chunks.pop();}],
 ['overlapping chunks',(r:NarrationAlignment)=>{r.chunks[1].start=.5;}],
 ['time outside audio',(r:NarrationAlignment)=>{r.chunks[1].end=3.2;}],
 ['zero duration',(r:NarrationAlignment)=>{r.chunks[0].end=0;}],
 ['wrong measured duration',(r:NarrationAlignment)=>{r.duration=2.8;}],
 ['wrong language',(r:NarrationAlignment)=>{r.language='en';}],
 ['skipped tokens',(r:NarrationAlignment)=>{r.chunks[1].tokenStart=6;}],
 ['unconsumed tokens',(r:NarrationAlignment)=>{r.tokenCount=9;}],
 ['uncertain whole alignment',(r:NarrationAlignment)=>{r.meanProbability=.1;}],
 ['uncertain phrase',(r:NarrationAlignment)=>{r.chunks[0].meanProbability=.1;}],
 ['non-finite timing',(r:NarrationAlignment)=>{r.chunks[0].end=NaN;}],
 ['inconsistent confidence',(r:NarrationAlignment)=>{r.meanProbability=.6;}],
 ['free-ASR method',(r:NarrationAlignment)=>{(r as {method:string}).method='whisper-transcribe';}],
])('rejects %s instead of manufacturing fallback timing',(_name,change)=>{
 const r=request(),reply=aligned(r);change(reply);expect(()=>validateNarrationAlignment(reply,r)).toThrow();
});

it('rejects an excessive window, duplicate IDs, malformed protocol and cancellation explicitly',async()=>{
 const r=request(),runner=vi.fn(async()=>JSON.stringify(aligned(r)));
 await expect(alignNarration({...r,durationSeconds:30.01},runner)).rejects.toThrow('30 segundos');
 await expect(alignNarration({...r,chunks:[r.chunks[0],r.chunks[0]]},runner)).rejects.toThrow();expect(runner).not.toHaveBeenCalled();
 await expect(alignNarration(r,async()=>'model log\n{"chunks":')).rejects.toThrow('JSON completo');
 await expect(alignNarration(r,async()=>JSON.stringify({error:'Falta el modelo local.'}))).rejects.toThrow('Falta el modelo');
 const controller=new AbortController();controller.abort(Error('Cancelled by owner'));await expect(alignNarration({...r,signal:controller.signal},runner)).rejects.toThrow('Cancelled by owner');expect(runner).not.toHaveBeenCalled();
 const after=new AbortController();await expect(alignNarration({...r,signal:after.signal},async()=>{after.abort(Error('Cancelled while aligning'));return JSON.stringify(aligned(r));})).rejects.toThrow('Cancelled while aligning');
});

it.skipIf(!pythonAvailable)('executes the shipped Python path with controlled CT2 attention and validates full token coverage and quality',async()=>{
 const script=String.raw`
import importlib.util, json, pathlib, sys, types, wave
folder=pathlib.Path(sys.argv[1]);helper_path=sys.argv[2]
spec=importlib.util.spec_from_file_location('known_alignment',helper_path)
helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
model=folder/'local-model';model.mkdir()
for name,content in [('model.bin','CONTROLLED'),('tokenizer.json','{}'),('config.json','{"alignment_heads":[[1,1]]}')]:
    (model/name).write_text(content)
audio=folder/'known.wav'
with wave.open(str(audio),'wb') as stream:
    stream.setnchannels(1);stream.setsampwidth(2);stream.setframerate(16000);stream.writeframes(b'\xe8\x03'*48000)
request={'schemaVersion':1,'audioPath':str(audio),'durationSeconds':3,'language':'es','chunks':[{'id':'a','text':'Uno.'},{'id':'b','text':'Ahora vuelve.'}]}
calls=[]
path=[]
for index,(begin,end) in enumerate([(0,5),(5,15),(15,100),(100,150)]):
    path.extend((index,t) for t in range(begin,end))
class Extractor:
    nb_max_frames=3000
    hop_length=160
    def __call__(self,audio):
        calls.append(['features',len(audio)])
        return 'mel-features'
class LowModel:
    is_multilingual=True
    def align(self,encoded,start,tokens,frames,median_filter_width):
        calls.append(['align',encoded,start,tokens,frames,median_filter_width])
        return [types.SimpleNamespace(alignments=path,text_token_probs=[.9,.8,.9])]
    def generate(self,*args,**kwargs):
        raise AssertionError('Free ASR generation must never run')
class WhisperModel:
    max_length=448
    tokens_per_second=50
    def __init__(self,*args,**kwargs):
        calls.append(['load',args,kwargs]);self.model=LowModel();self.hf_tokenizer='tokenizer';self.feature_extractor=Extractor()
    def encode(self,features):
        calls.append(['encode',features]);return 'encoded-features'
    def transcribe(self,*args,**kwargs):
        raise AssertionError('Free ASR transcription must never run')
class Tokenizer:
    sot_sequence=[100,101,102]
    eot=10000
    def __init__(self,hf,multilingual,task,language):
        calls.append(['tokenizer',hf,multilingual,task,language])
    def encode(self,text):
        return {' Uno.':[1],' Ahora vuelve.':[2,3]}[text]
    def decode(self,tokens):
        return ''.join({1:' Uno.',2:' Ahora',3:' vuelve.'}[t] for t in tokens)
def decode_pcm_audio(filename):
    calls.append(['decode',filename]);return range(48000)
def pad_or_trim(features,length):
    calls.append(['pad',features,length]);return features
fw=types.ModuleType('faster_whisper');fw.WhisperModel=WhisperModel
audio_module=types.ModuleType('faster_whisper.audio');audio_module.pad_or_trim=pad_or_trim
tokenizer_module=types.ModuleType('faster_whisper.tokenizer');tokenizer_module.Tokenizer=Tokenizer
sys.modules.update({'faster_whisper':fw,'faster_whisper.audio':audio_module,'faster_whisper.tokenizer':tokenizer_module})
helper.importlib.metadata.version=lambda name:{'faster-whisper':'1.2.1','ctranslate2':'4.8.5'}[name]
helper.decode_pcm_audio=decode_pcm_audio
result=helper.align_known_narration(request,str(model))
rejections=[]
def rejected(name,mutated_path=path,probabilities=[.9,.8,.9],counts=[1,2]):
    try:
        helper.timing_from_alignment(request['chunks'],counts,mutated_path,probabilities,300,50,3)
    except (ValueError,TypeError):
        rejections.append(name)
    else:
        raise AssertionError('Accepted invalid alignment: '+name)
rejected('missing-path-end',path[:-1])
rejected('skipped-token',[(0,0),(2,1),(3,149)])
rejected('reverse-time',[(0,0),(0,1),(0,0)])
rejected('duplicate-step',[(0,0),(0,0)])
rejected('low-confidence',probabilities=[.01,.01,.01])
rejected('missing-probability',probabilities=[.9,.9])
rejected('invalid-probability',probabilities=[float('nan'),.9,.9])
rejected('empty-token-group',counts=[0,3])
print(json.dumps({'result':result,'calls':calls,'rejections':rejections}))
`;
 const output=JSON.parse(execFileSync(python,['-c',script,folder,helper],{encoding:'utf8',timeout:15000,windowsHide:true}));
 expect(output.result.chunks.map((c:{start:number;end:number})=>[c.start,c.end])).toEqual([[0,.1],[.1,2]]);
 expect(output.result.chunks.map((c:{text:string})=>c.text)).toEqual(['Uno.','Ahora vuelve.']);
 const load=output.calls.find((c:unknown[])=>c[0]==='load');expect(load[2]).toEqual({device:'cpu',compute_type:'int8',cpu_threads:2,num_workers:1,local_files_only:true});
 expect(output.calls.find((c:unknown[])=>c[0]==='align')).toEqual(['align','encoded-features',[100,101,102],[[1,2,3]],300,7]);
 expect(output.rejections).toHaveLength(8);
});

it.skipIf(!pythonAvailable)('rejects missing local models and silent or oversized WAVs without altering the audio',async()=>{
 const r=request();await writeFile(r.audioPath,wav());const before=createHash('sha256').update(await readFile(r.audioPath)).digest('hex');
 await expect(alignNarration({...r,python})).rejects.toThrow('Falta el modelo local');
 expect(createHash('sha256').update(await readFile(r.audioPath)).digest('hex')).toBe(before);
 const silent=wav();silent.fill(0,44);await writeFile(r.audioPath,silent);await expect(alignNarration({...r,python})).rejects.toThrow('silencio');
 await writeFile(r.audioPath,wav(30.01));await expect(alignNarration({...r,python})).rejects.toThrow('30 segundos');
});

it.skipIf(!pythonAvailable)('keeps the JSON pipe in UTF-8 even when the caller inherits an ANSI or ASCII Python encoding',async()=>{
 const r=request();await writeFile(r.audioPath,wav());
 const child=spawnSync(python,[helper,'--model-dir',r.modelDirectory],{input:JSON.stringify({schemaVersion:1,audioPath:r.audioPath,durationSeconds:r.durationSeconds,language:'es',chunks:r.chunks}),encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,PYTHONIOENCODING:'ascii'}});
 expect(child.status).toBe(1);expect(JSON.parse(child.stdout).error).toContain('no se descargará otro modelo');
});

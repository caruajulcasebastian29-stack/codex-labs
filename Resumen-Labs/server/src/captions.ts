import type {VoiceResult} from './voices';
export type CaptionCue={start:number;end:number;lines:string[]};
// Line breaks are estimated inside measured phrases when available, otherwise
// inside legacy paragraphs. They never move a caption across a phrase boundary.
export function captionCues(voice:VoiceResult,vertical:boolean,large=false):CaptionCue[]{
 const limit=vertical?(large?11:14):(large?23:28),cues:CaptionCue[]=[];
 const units=voice.segments.flatMap(s=>s.visualBeats?.map(b=>({text:b.text,start:s.start+b.start,end:s.start+b.end}))??[s]);
 for(const s of units){
  const words=s.text.replace(/[\u0000-\u001f]/g,' ').trim().split(/\s+/).filter(Boolean).flatMap(w=>{const chars=Array.from(w);const parts:string[]=[];for(let i=0;i<chars.length;i+=limit)parts.push(chars.slice(i,i+limit).join(''));return parts;});
  const lines:string[]=[];let line='';for(const word of words){if(Array.from(line+(line?' ':'')+word).length>limit){lines.push(line);line=word;}else line+=(line?' ':'')+word;}if(line)lines.push(line);
  const groups:string[][]=[];for(let i=0;i<lines.length;i+=2)groups.push(lines.slice(i,i+2));
  const from=Math.round(s.start*100),to=Math.round(s.end*100),weights=groups.map(g=>g.join(' ').length),sum=weights.reduce((a,b)=>a+b,0);if(to-from<groups.length)throw Error('El texto es demasiado largo para sus tiempos de subtítulos.');let weight=0,last=from;
  for(let i=0;i<groups.length;i++){weight+=weights[i];const end=i===groups.length-1?to:Math.max(last+1,Math.min(to-(groups.length-i-1),Math.round(from+(to-from)*weight/sum)));cues.push({start:last/100,end:end/100,lines:groups[i]});last=end;}
 }
 return cues;
}
const stamp=(seconds:number)=>{const n=Math.round(seconds*100);return `${Math.floor(n/360000)}:${String(Math.floor(n/6000)%60).padStart(2,'0')}:${String(Math.floor(n/100)%60).padStart(2,'0')}.${String(n%100).padStart(2,'0')}`;};
export const escapeAss=(s:string)=>s.replace(/\\/g,'＼').replace(/{/g,'｛').replace(/}/g,'｝').replace(/[\r\n]/g,' ');
export function captionsAss(voice:VoiceResult,vertical:boolean,large=false){
 const width=vertical?720:1280,height=vertical?1280:720,size=large?46:38,margin=vertical?220:55;
 return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,70,70,${margin},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`+captionCues(voice,vertical,large).map(c=>`Dialogue: 0,${stamp(c.start)},${stamp(c.end)},Default,,0,0,0,,${c.lines.map(escapeAss).join('\\N')}`).join('\n')+'\n';
}

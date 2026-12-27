// Original spoken dialogue with exact reference times, in English and Spanish.
// Uses the local Windows voices; nothing is downloaded.
import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';

const tools=import.meta.dirname, runtime=join(tools,'../.runtime'), out=join(runtime,'speech');

export function random(seed){
  return()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
}
const who=[['The captain','La capitana'],['My brother','Mi hermano'],['The old pilot','El viejo piloto'],['Our neighbour','Nuestra vecina'],['The night guard','El sereno'],['A young doctor','Una médica joven']];
const does=[['found the map','encontró el mapa'],['lost the key','perdió la llave'],['opened the window','abrió la ventana'],['counted the boats','contó los botes'],['fixed the radio','arregló la radio'],['waited for the signal','esperó la señal'],['wrote a long letter','escribió una carta larga']];
const where=[['near the harbour','cerca del puerto'],['before sunrise','antes del amanecer'],['on the second floor','en el segundo piso'],['while it was raining','mientras llovía'],['and said nothing','y no dijo nada'],['behind the lighthouse','detrás del faro']];
const short=[['Wait.','Esperá.'],['Look at that.','Mirá eso.'],['Not tonight.','Esta noche no.'],['Who is there?','¿Quién anda ahí?'],['We should leave now.','Tendríamos que irnos ya.']];

export function script(seed,count){
  const next=random(seed),pick=list=>list[Math.floor(next()*list.length)];
  return Array.from({length:count},()=>{
    if(next()<.25){const [en,es]=pick(short);return{en,es}}
    const a=pick(who),b=pick(does),c=pick(where);
    return{en:a[0]+' '+b[0]+' '+c[0]+'.',es:a[1]+' '+b[1]+' '+c[1]+'.'};
  });
}
function samples(path){
  const b=readFileSync(path);
  for(let at=12;at+8<=b.length;at+=8+b.readUInt32LE(at+4)){
    if(b.toString('ascii',at,at+4)!=='data')continue;
    const data=b.subarray(at+8,at+8+b.readUInt32LE(at+4));
    return new Int16Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
  }
  throw Error('WAV without data');
}
// Where the voice really starts and ends inside its file.
function voiced(pcm){
  let first=0,last=pcm.length-1;
  while(first<pcm.length&&Math.abs(pcm[first])<200)first++;
  while(last>first&&Math.abs(pcm[last])<200)last--;
  return pcm.subarray(first,last+1);
}
function record(name,lines,lang,voice,seed){
  const dir=join(out,name);mkdirSync(dir,{recursive:true});
  const list=join(dir,'lines.json');writeFileSync(list,JSON.stringify(lines.map(l=>l[lang])));
  const run=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',join(tools,'speak.ps1'),'-Lines',list,'-Voice',voice,'-Out',dir],{stdio:'inherit',timeout:240000,windowsHide:true});
  if(run.status!==0)throw Error('Speech synthesis failed');
  const next=random(seed),clips=lines.map((_,i)=>voiced(samples(join(dir,i+'.wav'))));
  let at=Math.round(16000*2.2);const cues=[],places=[];
  for(const [i,clip] of clips.entries()){
    places.push(at);
    cues.push({start:Math.round(at/16),end:Math.round((at+clip.length)/16),en:lines[i].en,es:lines[i].es});
    // Irregular pauses, with a few long silent scenes.
    at+=clip.length+Math.round(16000*(next()<.08?6+next()*9:.3+next()*2.6));
  }
  const pcm=new Int16Array(at+16000);
  const floor=random(seed+1);
  for(let i=0;i<pcm.length;i++)pcm[i]=Math.round((floor()-.5)*24);
  for(const [i,clip] of clips.entries())for(let n=0;n<clip.length;n++)pcm[places[i]+n]=Math.max(-32768,Math.min(32767,pcm[places[i]+n]+clip[n]));
  rmSync(dir,{recursive:true,force:true});
  writeFileSync(join(out,name+'.raw'),Buffer.from(pcm.buffer));
  writeFileSync(join(out,name+'.json'),JSON.stringify(cues));
}
export function prepare(){
  mkdirSync(out,{recursive:true});
  for(const [name,seed,count,lang,voice] of [
    ['film-en',7,90,'en','Microsoft Zira Desktop'],
    ['film-es',11,90,'es','Microsoft Sabina Desktop'],
    ['other',23,90,'en','Microsoft Zira Desktop'],
  ])if(!existsSync(join(out,name+'.json')))record(name,script(seed,count),lang,voice,seed*100);
}
export function load(name){
  return{pcm:readFileSync(join(out,name+'.raw')),cues:JSON.parse(readFileSync(join(out,name+'.json')))};
}
const stamp=ms=>{const v=Math.max(0,Math.round(ms));return[Math.floor(v/3600000),Math.floor(v/60000)%60,Math.floor(v/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+String(v%1000).padStart(3,'0')};
// Subtitles as published: on screen a bit past the voice, with small timing noise.
export function display(cues,lang,seed=5){
  const next=random(seed);
  return cues.map((c,i)=>{
    const start=c.start+Math.round((next()-.5)*160);
    const end=Math.min(c.end+200+Math.round(next()*700),(cues[i+1]?.start??c.end+2000)-80);
    return{start,end:Math.max(end,start+300),text:c[lang]};
  });
}
export const vtt=cues=>'WEBVTT\n\n'+cues.map(c=>stamp(c.start)+' --> '+stamp(c.end)+'\n'+c.text).join('\n\n')+'\n';
// Damage with a known inverse, the way real files go wrong.
export const damage={
  none:c=>c,
  late:c=>c.map(x=>({...x,start:x.start+3500,end:x.end+3500})),
  early:c=>c.map(x=>({...x,start:x.start-1800,end:x.end-1800})),
  far:c=>c.map(x=>({...x,start:x.start+47300,end:x.end+47300})),
  drift25:c=>c.map(x=>({...x,start:x.start*23976/25000,end:x.end*23976/25000})),
  drift24:c=>c.map(x=>({...x,start:x.start*25/24+2100,end:x.end*25/24+2100})),
  cut:c=>c.map((x,i)=>i<40?x:{...x,start:x.start+12000,end:x.end+12000}),
  twocuts:c=>c.map((x,i)=>{const o=i<30?-1500:i<60?5500:21000;return{...x,start:x.start+o,end:x.end+o}}),
};
// Background noise at a given signal-to-noise ratio in dB, seeded.
export function noisy(pcm,snr){
  const x=new Int16Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.length));
  let power=0,n=0;for(const v of x)if(Math.abs(v)>200){power+=v*v;n++}
  const amp=Math.sqrt(power/n/10**(snr/10))*Math.sqrt(12),next=random(99);
  for(let i=0;i<x.length;i++)x[i]=Math.max(-32768,Math.min(32767,x[i]+(next()-.5)*amp));
  return Buffer.from(x.buffer);
}
// Sustained chords under the dialogue, a crude stand-in for a score.
export function music(pcm,snr){
  const x=new Int16Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.length));
  let power=0,n=0;for(const v of x)if(Math.abs(v)>200){power+=v*v;n++}
  const amp=Math.sqrt(power/n/10**(snr/10))*Math.sqrt(2/3);
  for(let i=0;i<x.length;i++){
    const t=i/16000,chord=[[220,277,330],[196,247,294],[175,220,262]][Math.floor(t/7)%3];
    x[i]=Math.max(-32768,Math.min(32767,x[i]+amp*chord.reduce((sum,f)=>sum+Math.sin(2*Math.PI*f*t),0)));
  }
  return Buffer.from(x.buffer);
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){prepare();console.log('speech fixtures ready')}

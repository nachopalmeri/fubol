// The recordings of corpus/manifest.json as audio plus timed transcript.
//   node tools/corpus2.mjs <corpus dir>   writes <corpus dir>/scripts/*.json,
// the transcripts a subtitle writer paraphrases and translates.
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {random} from './speech.mjs';

export const manifest=JSON.parse(readFileSync(join(import.meta.dirname,'../corpus/manifest.json'),'utf8'));
export const WINDOW=240000;

export const decode=path=>{
  const run=spawnSync('ffmpeg',['-nostdin','-v','error','-i',path,'-ac','1','-ar','16000','-f','s16le','pipe:1'],{maxBuffer:1<<29,windowsHide:true});
  if(run.status!==0)throw Error('decode '+path);
  return new Int16Array(run.stdout.buffer.slice(run.stdout.byteOffset,run.stdout.byteOffset+run.stdout.length));
};
export const clamp=v=>Math.max(-32768,Math.min(32767,v));
export const rms=pcm=>{let sum=0;for(const v of pcm)sum+=v*v;return Math.sqrt(sum/pcm.length)};

function meetingCues(dir,meeting){
  const all=[];
  for(const name of readdirSync(join(dir,'ami/words')).filter(n=>n.startsWith(meeting+'.'))){
    const words=[...readFileSync(join(dir,'ami/words',name),'latin1').matchAll(/<w ([^>]*)>([^<]*)<\/w>/g)]
      .map(m=>({start:Number(/starttime="([\d.]+)"/.exec(m[1])?.[1])*1000,end:Number(/endtime="([\d.]+)"/.exec(m[1])?.[1])*1000,text:m[2],punc:m[1].includes('punc="true"')}))
      .filter(w=>!w.punc&&w.end>w.start);
    let cue=[];
    const close=()=>{
      if(cue.length>1)all.push({start:Math.round(cue[0].start),end:Math.round(cue.at(-1).end),text:cue.map(w=>w.text.replaceAll('&#39;',"'").replaceAll('&quot;','"').replaceAll('&amp;','&')).join(' ')});
      cue=[];
    };
    for(const word of words){
      if(cue.length&&(word.start-cue.at(-1).end>600||word.end-cue[0].start>5000||cue.length>=14))close();
      cue.push(word);
    }
    close();
  }
  return all.sort((a,b)=>a.start-b.start);
}

function sentences(dir,lang){
  const found=new Map();
  for(const line of readFileSync(join(dir,'fleurs',lang,'test.tsv'),'utf8').split('\n')){
    const [id,file,raw]=line.split('\t'),path=join(dir,'fleurs',lang,'test',file??'');
    if(raw&&!found.has(id)&&existsSync(path))found.set(id,{file:path,text:raw});
  }
  return found;
}
function spoken(pcm){
  const frames=[];for(let at=0;at+160<=pcm.length;at+=160)frames.push(rms(pcm.subarray(at,at+160)));
  const sorted=[...frames].sort((a,b)=>a-b),floor=sorted[Math.floor(sorted.length*.1)],peak=sorted[Math.floor(sorted.length*.95)];
  const limit=Math.max(floor*3,peak*.08),out=[];
  for(const [i,level] of frames.entries()){
    if(level<limit)continue;
    if(out.length&&i*10-out.at(-1).end<300)out.at(-1).end=i*10+10;else out.push({start:i*10,end:i*10+10});
  }
  return out.filter(s=>s.end-s.start>=200);
}
// One cue per read sentence, both languages' wording of the same id.
function reading(dir,passage,audio){
  const en=sentences(dir,'en_us'),es=sentences(dir,'es_419');
  const ids=[...en.keys()].filter(id=>es.has(id)).sort((a,b)=>a-b),shuffle=random(4096);
  for(let i=ids.length-1;i>0;i--){const j=Math.floor(shuffle()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]]}
  const next=random(500+passage),clips=[],cues=[];let at=2000;
  for(const id of ids.slice(passage*30,(passage+1)*30)){
    const pcm=decode((audio==='es'?es:en).get(id).file),parts=spoken(pcm);
    if(!parts.length)continue;
    clips.push({at,pcm,gain:Math.min(12,2500/Math.max(1,rms(pcm)))});
    cues.push({start:Math.round(at+parts[0].start),end:Math.round(at+parts.at(-1).end),text:(audio==='es'?es:en).get(id).text,en:en.get(id).text,es:es.get(id).text});
    at=Math.round(at+parts.at(-1).end+(next()<.08?6000+next()*6000:300+next()*2200));
  }
  const pcm=new Int16Array(Math.round((at+4000)*16)),floor=random(501+passage);
  for(let i=0;i<pcm.length;i++)pcm[i]=Math.round((floor()-.5)*24);
  for(const clip of clips){
    const from=Math.round(clip.at*16);
    for(let i=0;i<clip.pcm.length&&from+i<pcm.length;i++)pcm[from+i]=clamp(pcm[from+i]+clip.pcm[i]*clip.gain);
  }
  return{pcm,cues};
}
// name, spoken language, the first four minutes of audio and the cues inside them.
export function sources(dir,split){
  const cut=(name,set,audio,pcm,cues)=>({name,set,audio,pcm:pcm.subarray(0,WINDOW*16),cues:cues.filter(c=>c.end<=WINDOW)});
  return[
    ...manifest[split].ami.map(m=>cut(m,'ami','en',decode(join(dir,'ami',m+'.headset.wav')),meetingCues(dir,m))),
    ...manifest[split].fleurs.map(({passage,audio})=>{const made=reading(dir,passage,audio);return cut('fleurs-'+passage,'fleurs',audio,made.pcm,made.cues)}),
  ];
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
  const dir=process.argv[2];
  if(!dir)throw Error('Usage: node tools/corpus2.mjs <corpus dir>');
  mkdirSync(join(dir,'scripts'),{recursive:true});
  for(const split of ['dev','holdout'])for(const s of sources(dir,split)){
    writeFileSync(join(dir,'scripts',s.name+'.json'),JSON.stringify(s.cues.map((c,i)=>[i,c.text]),null,0).replaceAll('],[','],\n[')+'\n');
    console.log(split,s.name,s.audio,s.cues.length,'cues');
  }
}

// The aligner on real human speech it was never calibrated with.
//   bash tools/corpus-fetch.sh <dir> && node tools/eval-corpus.mjs <dir> [dev|test|all]
// Split fixed before the first run: "dev" is the AMI meeting ES2002a, the only
// recording thresholds may be tuned on. Everything else is "test".
// Truth: AMI cues come from human word times. FLEURS timelines are assembled
// here from single sentences, with speech limits measured by energy (kinder to
// the aligner than a human would be), and the same id gives ES and EN text.
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,readdirSync,mkdirSync,rmSync,mkdtempSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect} from '../public/bridge.mjs';
import {aligner} from '../public/sync.mjs';
import {display,vtt,random} from './speech.mjs';

const dir=process.argv[2],only=process.argv[3]||'all';
if(!dir)throw Error('Usage: node tools/eval-corpus.mjs <corpus dir> [dev|test|all]');
const root=join(import.meta.dirname,'..'),wasm=readFileSync(join(root,'public/fubol.wasm'));
const [core,align]=await Promise.all([connect(wasm),aligner(wasm)]);

const decode=path=>{
  const run=spawnSync('ffmpeg',['-nostdin','-v','error','-i',path,'-ac','1','-ar','16000','-f','s16le','pipe:1'],{maxBuffer:1<<29,windowsHide:true});
  if(run.status!==0)throw Error('decode '+path);
  return new Int16Array(run.stdout.buffer.slice(run.stdout.byteOffset,run.stdout.byteOffset+run.stdout.length));
};
const clamp=v=>Math.max(-32768,Math.min(32767,v));
const rms=pcm=>{let sum=0;for(const v of pcm)sum+=v*v;return Math.sqrt(sum/pcm.length)};

// ---- AMI: real meetings, several people, overlapping talk.
function meetingCues(meeting){
  const all=[];
  for(const name of readdirSync(join(dir,'ami/words')).filter(n=>n.startsWith(meeting+'.'))){
    const words=[...readFileSync(join(dir,'ami/words',name),'latin1').matchAll(/<w ([^>]*)>([^<]*)<\/w>/g)]
      .map(m=>({start:Number(/starttime="([\d.]+)"/.exec(m[1])?.[1])*1000,end:Number(/endtime="([\d.]+)"/.exec(m[1])?.[1])*1000,text:m[2],punc:m[1].includes('punc="true"')}))
      .filter(w=>!w.punc&&w.end>w.start);
    let cue=[];
    const close=()=>{
      // Lone backchannels ("Mm", "Yeah") are not subtitled.
      if(cue.length>1)all.push({start:Math.round(cue[0].start),end:Math.round(cue.at(-1).end),en:cue.map(w=>w.text).join(' ')});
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

// ---- FLEURS: read sentences, many speakers, parallel across languages.
function sentences(lang){
  const found=new Map();
  for(const line of readFileSync(join(dir,'fleurs',lang,'dev.tsv'),'utf8').split('\n')){
    const [id,file,raw]=line.split('\t');
    if(raw&&!found.has(id)&&existsSync(join(dir,'fleurs',lang,'dev',file)))found.set(id,{file:join(dir,'fleurs',lang,'dev',file),text:raw});
  }
  return found;
}
// Stretches of speech inside one clip, split at pauses of 300 ms or more.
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
const share=(text,parts)=>{
  const words=text.split(/\s+/),total=parts.reduce((n,p)=>n+p.end-p.start,0);let done=0,at=0;
  return parts.map((p,i)=>{
    done+=p.end-p.start;
    const to=i===parts.length-1?words.length:Math.round(words.length*done/total),piece=words.slice(at,to).join(' ');at=to;
    return piece||'…';
  });
};
const en=sentences('en_us'),es=sentences('es_419');
const paired=[...en.keys()].filter(id=>es.has(id)).sort((a,b)=>a-b);
{const next=random(2026);for(let i=paired.length-1;i>0;i--){const j=Math.floor(next()*(i+1));[paired[i],paired[j]]=[paired[j],paired[i]]}}
const SENTENCES=30; // 150 ids exist in both dev sets: four test passages and one spare.
function timeline(audio,passage,overlap=false){
  const ids=paired.slice(passage*SENTENCES,(passage+1)*SENTENCES),next=random(500+passage),clips=[],cues=[];
  let at=2000;
  for(const id of ids){
    const pcm=decode((audio==='es'?es:en).get(id).file),parts=spoken(pcm);
    if(!parts.length)continue;
    // Recordings differ a lot in level; bring them near each other, as a mix would.
    const gain=Math.min(12,2500/Math.max(1,rms(pcm)));
    clips.push({at,pcm,gain});
    const esText=share(es.get(id).text,parts),enText=share(en.get(id).text,parts);
    parts.forEach((p,i)=>cues.push({start:Math.round(at+p.start),end:Math.round(at+p.end),es:esText[i],en:enText[i]}));
    const pause=overlap&&next()<.35?-1500:next()<.08?6000+next()*6000:300+next()*2200;
    at=Math.round(at+parts.at(-1).end+pause);
  }
  const pcm=new Int16Array(Math.round((at+4000)*16));
  const floor=random(501+passage);
  for(let i=0;i<pcm.length;i++)pcm[i]=Math.round((floor()-.5)*24);
  for(const clip of clips){
    const from=Math.round(clip.at*16);
    for(let i=0;i<clip.pcm.length&&from+i<pcm.length;i++)pcm[from+i]=clamp(pcm[from+i]+clip.pcm[i]*clip.gain);
  }
  return{pcm,cues:cues.sort((a,b)=>a.start-b.start)};
}

// ---- Noise. Babble is six other voices from sentences no timeline uses.
let babble;
function chatter(length){
  if(!babble){
    // Every take, in both languages, of the sentences no test timeline reads.
    const reserved=new Set(paired.slice(4*SENTENCES)),spare=[];
    for(const lang of ['en_us','es_419'])for(const line of readFileSync(join(dir,'fleurs',lang,'dev.tsv'),'utf8').split('\n')){
      const [id,file]=line.split('\t'),path=join(dir,'fleurs',lang,'dev',file??'');
      if(reserved.has(id)&&existsSync(path))spare.push(path);
    }
    babble=new Float32Array(16000*240);
    for(let voice=0;voice<6;voice++){
      let at=voice*11000,k=voice;
      while(at<babble.length){
        const pcm=decode(spare[k%spare.length]),gain=1500/Math.max(1,rms(pcm));
        for(let i=0;i<pcm.length&&at+i<babble.length;i++)babble[at+i]+=pcm[i]*gain;
        at+=pcm.length;k+=6;
      }
    }
  }
  return i=>babble[i%babble.length];
}
function noisy(pcm,snr,kind){
  // Level of the voice: the louder half of the recording.
  const frames=[];for(let at=0;at+1600<=pcm.length;at+=1600)frames.push(rms(pcm.subarray(at,at+1600)));
  frames.sort((a,b)=>a-b);
  const voice=frames[Math.floor(frames.length*.75)],next=random(77),source=kind==='babble'?chatter():()=> (next()-.5);
  let power=0;const sample=new Float32Array(Math.min(pcm.length,16000*30));
  for(let i=0;i<sample.length;i++){sample[i]=source(i);power+=sample[i]**2}
  const scale=voice/10**(snr/20)/Math.sqrt(power/sample.length),out=new Int16Array(pcm.length);
  const again=kind==='babble'?source:(seed=>()=> (seed()-.5))(random(77));
  for(let i=0;i<pcm.length;i++)out[i]=clamp(pcm[i]+again(i)*scale);
  return out;
}

// ---- Damage with a known inverse.
const move=(c,ms)=>({...c,start:c.start+ms,end:c.end+ms});
const stretch=(c,r,ms=0)=>({...c,start:c.start*r+ms,end:c.end*r+ms});
const damage={
  none:c=>c,
  late:c=>c.map(x=>move(x,3200)),
  early:c=>c.map(x=>move(x,-1900)),
  far:c=>c.map(x=>move(x,47300)),
  drift25:c=>c.map(x=>stretch(x,23976/25000)),
  drift24:c=>c.map(x=>stretch(x,25/24,2100)),
  cut:c=>c.map((x,i)=>i<c.length/2?x:move(x,12000)),
  twocuts:c=>c.map((x,i)=>move(x,i<c.length/3?-1500:i<c.length*2/3?5500:21000)),
};

const shown=(cues,lang)=>display(cues,lang,lang==='es'?5:6);
const levels=pcm=>align.levels(new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.length*2));
const pct=(list,q)=>[...list].sort((a,b)=>a-b)[Math.min(list.length-1,Math.floor(list.length*q))]??0;
const errors=(got,truth,key)=>got.map((c,i)=>Math.round(Math.abs(c[key]-truth[i][key])));
const rows=[];
// With FUBOL_LISTEN set, a track the audio alone refuses gets a second chance
// against what a speech recognizer heard (one transcript per recording).
const listen=process.env.FUBOL_LISTEN==='1';
const posix=path=>path.replace(/^([A-Za-z]):/,(_,d)=>'/mnt/'+d.toLowerCase()).replaceAll('\\','/');
const wavFile=(path,pcm)=>{
  const head=Buffer.alloc(44);
  head.write('RIFF',0);head.writeUInt32LE(36+pcm.length*2,4);head.write('WAVEfmt ',8);head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);
  head.writeUInt32LE(16000,24);head.writeUInt32LE(32000,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);head.writeUInt32LE(pcm.length*2,40);
  writeFileSync(path,Buffer.concat([head,Buffer.from(pcm.buffer,pcm.byteOffset,pcm.length*2)]));
};
function transcribe(name,pcm,language){
  const folder=join(dir,'heard');mkdirSync(folder,{recursive:true});
  const out=join(folder,name.replaceAll(' ','-')+'.srt');
  if(existsSync(out))return readFileSync(out,'utf8');
  const wav=out+'.wav';wavFile(wav,pcm);
  const home=process.env.FUBOL_SDK||'/home/'+(process.env.FUBOL_WSL_USER||process.env.USERNAME.toLowerCase())+'/fubol-blood25';
  const once=()=>spawnSync('wsl.exe',['-d','Ubuntu','--exec',home+'/fubol-listen',home+'/models/ggml-tiny.bin',posix(wav),'--language',language],{maxBuffer:1<<26,windowsHide:true,env:{...process.env,MSYS_NO_PATHCONV:'1'}});
  let run=once();
  if(run.status!==0){console.log('retrying',name,run.status,String(run.stderr).slice(-300));run=once()}
  if(run.status===0)rmSync(wav);
  if(run.status!==0)throw Error('transcribe '+name+' exit '+run.status+' '+String(run.stderr).slice(-600));
  writeFileSync(out,run.stdout);
  return run.stdout.toString('utf8');
}
function measure(meta,loud,truth,track,heard){
  const text=vtt(track),began=performance.now();
  let answer=align.sync(loud,text),by='audio';
  if(heard&&answer.status!=='ok'){
    const second=align.anchor(loud,text,heard);
    if(second.status==='ok'){answer=second;by='words'}
    else answer={...answer,ties:second.quality,agree:second.matched};
  }
  const ms=Math.round(performance.now()-began);
  const row={...meta,by,lines:track.length,status:answer.status,ms,ties:answer.ties,agree:answer.agree,quality:answer.quality,matched:answer.matched,onbeat:answer.onbeat,margin:answer.margin,segments:answer.segments?.length,ratio:answer.num+'/'+answer.den,first:answer.segments?.[0]?.offset};
  if(answer.status==='ok'){
    const got=JSON.parse(core('retime',{text,x:answer.num,y:answer.den,query:JSON.stringify(answer.segments)}));
    const start=errors(got,truth,'start'),end=errors(got,truth,'end');
    Object.assign(row,{startP50:pct(start,.5),startP95:pct(start,.95),startMax:pct(start,1),endP95:pct(end,.95)});
  }
  // What the refused answer would have done, had it been applied anyway.
  else if(answer.segments?.length&&!meta.wrong){
    const got=JSON.parse(core('retime',{text,x:answer.num,y:answer.den,query:JSON.stringify(answer.segments)}));
    row.hintStartP95=pct(errors(got,truth,'start'),.95);
  }
  // A wrong track that moves, or a right one moved badly, is the failure that matters.
  row.falseAccept=answer.status==='ok'&&(meta.wrong||row.startP95>500);
  rows.push(row);
}

// ---- The aligner the current app uses, on a subset, when FFSUBSYNC points to it.
const rival=process.env.FFSUBSYNC,rivalRows=[];
const scratch=rival?mkdtempSync(join(tmpdir(),'fubol-eval-')):'';
const srt=cues=>vtt(cues).replace('WEBVTT\n\n','').trim().split('\n\n').map((b,i)=>(i+1)+'\n'+b.replaceAll(/(\d\d)\.(\d{3})/g,'$1,$2')).join('\n\n')+'\n';
function compare(meta,pcm,truth,track){
  if(!rival)return;
  const audio=join(scratch,'a.wav'),input=join(scratch,'in.srt'),output=join(scratch,'out.srt'),head=Buffer.alloc(44);
  head.write('RIFF',0);head.writeUInt32LE(36+pcm.length*2,4);head.write('WAVEfmt ',8);head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);
  head.writeUInt32LE(16000,24);head.writeUInt32LE(32000,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);head.writeUInt32LE(pcm.length*2,40);
  writeFileSync(audio,Buffer.concat([head,Buffer.from(pcm.buffer,pcm.byteOffset,pcm.length*2)]));
  writeFileSync(input,srt(track));rmSync(output,{force:true});
  const run=spawnSync(rival,[audio,'-i',input,'-o',output],{timeout:300000,windowsHide:true});
  const row={...meta,status:run.status===0&&existsSync(output)?'applied':'error'};
  if(row.status==='applied'){
    const got=[...readFileSync(output,'utf8').matchAll(/(\d+):(\d\d):(\d\d),(\d+) -->/g)].map(m=>({start:(+m[1]*3600+ +m[2]*60+ +m[3])*1000+ +m[4]}));
    if(got.length===truth.length)row.startP95=pct(errors(got,truth,'start'),.95);
  }
  row.falseAccept=row.status==='applied'&&(!!meta.wrong||!(row.startP95<=500));
  rivalRows.push(row);
}

// ---- Cases.
const meetings={dev:['ES2002a'],test:['ES2004a','IS1009a','TS3003a']};
const passages={dev:[],test:[0,1,2,3]};
for(const split of ['dev','test']){
  if(only!=='all'&&only!==split)continue;
  const sources=[];
  for(const meeting of meetings[split])sources.push({name:meeting,set:'ami',audio:'en',langs:['en'],cues:meetingCues(meeting),pcm:()=>decode(join(dir,'ami',meeting+'.headset.wav')),far:join(dir,'ami',meeting+'.far.wav')});
  for(const k of passages[split]){
    const audio=k%2?'es':'en',made=timeline(audio,k,k>=2);
    sources.push({name:`fleurs-${k} ${audio} audio${k>=2?' overlapping':''}`,set:'fleurs',audio,langs:['es','en'],cues:made.cues,pcm:()=>made.pcm});
  }
  // Wrong tracks are borrowed from the other recordings of the split, or for the
  // single dev meeting from a FLEURS passage no test uses.
  const strangers=sources.length>1?null:timeline("en",4).cues;
  for(const [i,source] of sources.entries()){
    const pcm=source.pcm(),loud=levels(pcm),base={split,set:source.set,source:source.name,audio:source.audio};
    const heard=listen?transcribe(source.name,pcm,source.audio):null;
    // Words only help a track written in the language that is spoken.
    const words=lang=>lang===source.audio?heard:null;
    for(const lang of source.langs){
      const truth=shown(source.cues,lang);
      for(const [kind,hurt] of Object.entries(damage))measure({...base,family:'timing',kind,lang},loud,truth,hurt(truth),words(lang));
    }
    const lang=source.langs[0],truth=shown(source.cues,lang);
    for(const kind of ['late','drift25','twocuts'])compare({...base,family:'timing',kind,lang},pcm,truth,damage[kind](truth));
    compare({...base,family:'wrong',kind:'other recording 1',lang,wrong:true},pcm,truth,shown(strangers??sources[(i+1)%sources.length].cues.map(c=>({...c,es:c.es??c.en})),lang));
    for(const hop of [1,2]){
      const other=strangers?(hop===1?strangers:strangers.slice(20)):sources[(i+hop)%sources.length].cues;
      const wrong=shown(other.map(c=>({...c,en:c.en,es:c.es??c.en})),lang);
      measure({...base,family:'wrong',kind:'other recording '+hop,lang,wrong:true},loud,truth,wrong,words(lang));
    }
    // Another edition: the first half matches, then the film goes elsewhere.
    const other=shown(strangers??sources[(i+1)%sources.length].cues.map(c=>({...c,es:c.es??c.en})),lang);
    const half=Math.floor(truth.length/2),shift=truth[half].start-(other[0]?.start??0);
    const edition=[...truth.slice(0,half),...other.slice(0,truth.length-half).map(c=>move(c,shift))];
    measure({...base,family:'wrong',kind:'other edition (half)',lang,wrong:true},loud,truth.slice(0,edition.length),edition,words(lang));
    for(const kind of ['white','babble'])for(const snr of [15,10,5,0]){
      const dirty=noisy(pcm,snr,kind);
      measure({...base,family:'noise',kind:kind+' '+snr+' dB',lang},levels(dirty),truth,damage.late(truth),listen&&lang===source.audio?transcribe(source.name+' '+kind+' '+snr,dirty,source.audio):null);
    }
    if(source.far&&existsSync(source.far)){
      const distant=decode(source.far),far=levels(distant),farHeard=listen?transcribe(source.name+' far',distant,source.audio):null;
      for(const kind of ['none','late','drift25','twocuts'])measure({...base,family:'far mic',kind,lang},far,truth,damage[kind](truth),farHeard);
      measure({...base,family:'wrong',kind:'far mic, other recording',lang,wrong:true},far,truth,shown(strangers??sources[(i+1)%sources.length].cues.map(c=>({...c,es:c.es??c.en})),lang),farHeard);
    }
  }
}

function summary(list){
  const right=list.filter(r=>!r.wrong),wrong=list.filter(r=>r.wrong),ok=right.filter(r=>r.status==='ok');
  return{
    right:right.length,accepted:ok.length,rejected:right.length-ok.length,
    acceptedBad:right.filter(r=>r.falseAccept).length,
    refusedButRight:right.filter(r=>r.hintStartP95<=500).length,
    medianStartP95:pct(ok.map(r=>r.startP95),.5),worstStartP95:pct(ok.map(r=>r.startP95),1),worstEndP95:pct(ok.map(r=>r.endP95),1),
    wrong:wrong.length,wrongAccepted:wrong.filter(r=>r.falseAccept).length,
  };
}
const groups={};
for(const r of rows)(groups[[r.split,r.set,r.family].join(' · ')]??=[]).push(r);
const table=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,summary(v)]));
console.table(table);
const report={
  aligner:createHash('sha256').update(readFileSync(join(root,'core/sync.blood'),'utf8').replaceAll('\r\n','\n')).digest('hex').slice(0,16),
  totals:Object.fromEntries(['dev','test'].map(s=>[s,summary(rows.filter(r=>r.split===s))])),table,rows,
};
console.log(report.totals);
if(rival){
  report.ffsubsync={rows:rivalRows,totals:Object.fromEntries(['dev','test'].map(split=>{
    const list=rivalRows.filter(r=>r.split===split),right=list.filter(r=>!r.wrong);
    return[split,{right:right.length,within500ms:right.filter(r=>!r.falseAccept).length,movedBadly:right.filter(r=>r.falseAccept).length,wrong:list.length-right.length,wrongApplied:list.filter(r=>r.wrong&&r.falseAccept).length}];
  }))};
  console.log('ffsubsync',report.ffsubsync.totals);
  rmSync(scratch,{recursive:true,force:true});
}
mkdirSync(join(root,'evidence'),{recursive:true});
writeFileSync(join(root,'evidence',(listen?'corpus-words':'corpus')+(only==='all'?'':'-'+only)+'.json'),JSON.stringify(report,null,1)+'\n');

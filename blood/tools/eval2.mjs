// Alignment on the recordings of corpus/manifest.json with written (paraphrased
// and translated) tracks, against the gate web/ puts in front of ffsubsync.
//   FUBOL_WSL_USER=... FFSUBSYNC=... node tools/eval2.mjs <corpus dir> dev|holdout [label]
// The decision is the server's own (decide.mjs) with the server's recognizer
// flags (listen.mjs). Transcripts are kept in <corpus>/heard and reused.
import {spawnSync,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect} from '../public/bridge.mjs';
import {aligner} from '../public/sync.mjs';
import {listener,wslRecognizer} from '../listen.mjs';
import {decide} from '../decide.mjs';
import {audioIsUsable} from '../../web/src/lib/subs/consensus.ts';
import {sources,clamp,rms,WINDOW} from './corpus2.mjs';
import {vtt,random} from './speech.mjs';

const [dir,split,label='']=process.argv.slice(2);
if(!dir||!['dev','holdout'].includes(split))throw Error('Usage: node tools/eval2.mjs <corpus dir> dev|holdout [label]');
const root=join(import.meta.dirname,'..'),wasm=readFileSync(join(root,'public/fubol.wasm'));
const [core,align]=await Promise.all([connect(wasm),aligner(wasm)]);
const home=process.env.FUBOL_SDK||'/home/'+(process.env.FUBOL_WSL_USER||process.env.USERNAME.toLowerCase())+'/fubol-blood25';
const heardDir=join(dir,'heard');mkdirSync(heardDir,{recursive:true});
const ears=listener(wslRecognizer(home+'/fubol-listen',home+'/models/ggml-tiny.bin'),heardDir);
const scratch=mkdtempSync(join(tmpdir(),'fubol-eval2-'));
const rival=process.env.FFSUBSYNC,gate=join(import.meta.dirname,'web-gate.py'),app=join(root,'../subsync/app.py');

const wav=(path,pcm)=>{
  const head=Buffer.alloc(44);
  head.write('RIFF',0);head.writeUInt32LE(36+pcm.length*2,4);head.write('WAVEfmt ',8);head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);
  head.writeUInt32LE(16000,24);head.writeUInt32LE(32000,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);head.write('data',36);head.writeUInt32LE(pcm.length*2,40);
  writeFileSync(path,Buffer.concat([head,Buffer.from(pcm.buffer,pcm.byteOffset,pcm.length*2)]));
};
// What the server would have: null never, the recognizer is waited for.
async function listen(name,pcm,lang){
  const failed=join(heardDir,name+'.'+lang+'.failed');
  if(existsSync(failed))return{failed:true};
  const path=join(scratch,name+'.wav');
  if(!existsSync(path))wav(path,pcm);
  let found=ears.heard(path,name,lang);
  if(!found){await ears.idle();found=ears.heard(path,name,lang)}
  if(found.failed)writeFileSync(failed,'');
  return found;
}

// A written line covers cues [from,to]; its timing is theirs, plus the small
// noise and the lingering of published subtitles.
function written(source){
  const data=JSON.parse(readFileSync(join(root,'corpus/tracks',source.name+'.json'),'utf8'));
  const next=random(9);
  const lines=data.lines.map(([from,to,en,es])=>({start:source.cues[from].start+Math.round((next()-.5)*160),end:source.cues[to].end+200+Math.round(next()*700),en,es}));
  lines.forEach((l,i)=>{l.end=Math.max(Math.min(l.end,(lines[i+1]?.start??l.end+80)-80),l.start+300)});
  return lines;
}
const move=(c,ms)=>({...c,start:c.start+ms,end:c.end+ms});
const stretch=(c,r,ms=0)=>({...c,start:c.start*r+ms,end:c.end*r+ms});
const damage={
  none:c=>c,
  late:c=>c.map(x=>move(x,3200)),
  early:c=>c.map(x=>move(x,-1900)),
  far:c=>c.map(x=>move(x,47300)),
  drift25:c=>c.map(x=>stretch(x,23976/25000)),
  cut:c=>c.map((x,i)=>i<c.length/2?x:move(x,12000)),
  twocuts:c=>c.map((x,i)=>move(x,i<c.length/3?-1500:i<c.length*2/3?5500:21000)),
};
// The video lost a 20 s scene the track still has.
function scene(pcm,lines){
  const from=lines[Math.floor(lines.length*.4)].start-200,until=from+20000;
  const cut=new Int16Array(pcm.length-20000*16);
  cut.set(pcm.subarray(0,from*16));cut.set(pcm.subarray(until*16),from*16);
  const truth=lines.map(l=>l.start<from?l:l.start>=until?move(l,-20000):null);
  return{pcm:cut,truth};
}
const hiss=pcm=>{
  const frames=[];for(let at=0;at+1600<=pcm.length;at+=1600)frames.push(rms(pcm.subarray(at,at+1600)));
  frames.sort((a,b)=>a-b);
  const amp=frames[Math.floor(frames.length*.75)]/10**(10/20)*Math.sqrt(12),next=random(77);
  return pcm.map(v=>clamp(v+(next()-.5)*amp));
};

const levels=pcm=>align.levels(new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.length*2));
const pct=(list,q)=>[...list].sort((a,b)=>a-b)[Math.min(list.length-1,Math.floor(list.length*q))];
const starts=(cues,truth)=>cues.flatMap((c,i)=>truth[i]?[Math.round(Math.abs(c.start-truth[i].start))]:[]);
const retimed=(text,answer)=>JSON.parse(core('retime',{text,x:answer.num,y:answer.den,query:JSON.stringify(answer.segments)}));

const rows=[],rivalRows=[],dumped=[];
function verdict(row,p95){
  // A wrong track that moves, or a right one left visibly off, is the failure that matters.
  row.startP95=p95;
  row.falseAccept=row.applied&&(!!row.wrong||!(p95<=500));
  row.severe=row.applied&&(!!row.wrong||!(p95<=2000));
  return row;
}
function ffsubsync(meta,pcm,track,truth){
  if(!rival)return;
  const audio=join(scratch,'rival.wav'),input=join(scratch,'in.srt'),output=join(scratch,'out.srt');
  wav(audio,pcm.subarray(0,WINDOW*16));
  writeFileSync(input,vtt(track).replace('WEBVTT\n\n','').trim().split('\n\n').map((b,i)=>(i+1)+'\n'+b.replaceAll(/(\d\d)\.(\d{3})/g,'$1,$2')).join('\n\n')+'\n');
  rmSync(output,{force:true});
  const run=spawnSync(rival,[audio,'-i',input,'-o',output,'--max-offset-seconds','120','--no-fix-framerate'],{timeout:300000,windowsHide:true,encoding:'utf8'});
  const read=JSON.parse(execFileSync('python',['-I',gate,app,String(WINDOW/1000)],{input:run.stdout+'\n'+run.stderr,encoding:'utf8',windowsHide:true}));
  const offsetMs=Math.round((read.offset??NaN)*1000);
  const row={...meta,applied:audioIsUsable({offsetMs,confidence:read.confidence}),offsetMs,confidence:read.confidence};
  // web/ applies one constant shift.
  rivalRows.push(verdict(row,row.applied?pct(starts(track.map(c=>move(c,offsetMs)),truth),.95):undefined));
}
async function measure(meta,name,pcm,loud,track,truth){
  const text=vtt(track),began=performance.now();
  const sync=async(t,heard)=>heard?align.anchor(loud,t,heard):align.sync(loud,t);
  const answer=await decide({track:text,lang:meta.lang,sync,listen:lang=>listen(name,pcm,lang),starts:(t,a)=>retimed(t,a).map(c=>c.start)});
  const row={...meta,applied:answer.status==='ok',status:answer.status,by:answer.by??'audio',ms:Math.round(performance.now()-began),
    quality:answer.quality,matched:answer.matched,onbeat:answer.onbeat,segments:answer.segments?.length};
  // What a viewer who accepts the proposal would get: never applied by itself.
  if(answer.proposal)row.proposalP95=pct(starts(retimed(text,answer.proposal),truth),.95);
  rows.push(verdict(row,row.applied?pct(starts(retimed(text,answer),truth),.95):undefined));
  if(process.env.DUMP&&row.applied)dumped.push({...meta,name,by:row.by,p95:row.startP95,track:text,num:answer.num,den:answer.den,segments:answer.segments});
  ffsubsync(meta,pcm,track,truth);
  return row;
}

const all=sources(dir,split);
const tracks=new Map(all.map(s=>[s.name,written(s)]));
for(const [i,source] of all.entries()){
  const {name,audio,pcm}=source,loud=levels(pcm),lines=tracks.get(name),base={split,set:source.set,source:name,audio};
  const others=[1,2].map(hop=>tracks.get(all[(i+hop)%all.length].name));
  const edited=scene(pcm,lines),editedLoud=levels(edited.pcm),noisy=hiss(pcm),noisyLoud=levels(noisy);
  for(const lang of ['en','es']){
    const truth=lines.map(l=>({start:l.start,end:l.end,text:l[lang]}));
    for(const [kind,hurt] of Object.entries(damage))await measure({...base,lang,family:'timing',kind},name,pcm,loud,hurt(truth),truth);
    await measure({...base,lang,family:'scene removed',kind:'20 s'},name+'-scene',edited.pcm,editedLoud,truth,edited.truth.map(l=>l&&{start:l.start}));
    await measure({...base,lang,family:'noise',kind:'white 10 dB'},name+'-noise',noisy,noisyLoud,damage.late(truth),truth);
    for(const [n,other] of others.entries()){
      await measure({...base,lang,family:'wrong',kind:'other recording '+(n+1),wrong:true},name,pcm,loud,other.map(l=>({start:l.start,end:l.end,text:l[lang]})),truth.slice(0,0));
    }
    // Another edition: the first half matches, then it goes elsewhere.
    const half=Math.floor(truth.length/2),elsewhere=others[0],shift=truth[half].start-elsewhere[0].start;
    const edition=[...truth.slice(0,half),...elsewhere.slice(0,truth.length-half).map(l=>({start:l.start+shift,end:l.end+shift,text:l[lang]}))];
    await measure({...base,lang,family:'wrong',kind:'other edition (half)',wrong:true},name,pcm,loud,edition,truth.slice(0,0));
  }
  // The same words as spoken, to separate what paraphrase costs.
  const literal=source.cues.map(c=>({start:c.start,end:Math.min(c.end+400,c.end+2000),text:c.text}));
  literal.forEach((l,k)=>{l.end=Math.max(Math.min(l.end,(literal[k+1]?.start??l.end+80)-80),l.start+300)});
  for(const kind of ['late','twocuts'])await measure({...base,lang:audio,family:'literal',kind},name,pcm,loud,damage[kind](literal),literal);
  console.log('done',name);
}

function summary(list){
  const right=list.filter(r=>!r.wrong),wrong=list.filter(r=>r.wrong),good=right.filter(r=>r.applied);
  const errors=good.map(r=>r.startP95).filter(Number.isFinite);
  const proposed=right.filter(r=>r.status==='unconfirmed');
  return{right:right.length,applied:good.length,refused:right.length-good.length,
    proposed:proposed.length,proposedOver500:proposed.filter(r=>!(r.proposalP95<=500)).length,
    over500:good.filter(r=>r.falseAccept).length,over2s:good.filter(r=>r.severe).length,
    medianP95:pct(errors,.5)??'-',worstP95:pct(errors,1)??'-',
    wrong:wrong.length,wrongApplied:wrong.filter(r=>r.applied).length,wrongProposed:wrong.filter(r=>r.status==='unconfirmed').length};
}
const grouped=(list,key)=>Object.fromEntries(Object.entries(Object.groupBy(list,key)).map(([k,v])=>[k,summary(v)]));
const report={
  split,label,
  code:Object.fromEntries(['core/sync.blood','core/anchor.blood','decide.mjs'].map(f=>[f,createHash('sha256').update(readFileSync(join(root,f),'utf8').replaceAll('\r\n','\n')).digest('hex').slice(0,16)])),
};
for(const [who,list] of [['blood',rows],['web',rivalRows]]){
  if(!list.length)continue;
  const tracked=list.filter(r=>r.family!=='literal');
  report[who]={
    total:summary(tracked),
    byLanguage:grouped(tracked,r=>'audio '+r.audio+' · subs '+r.lang),
    byFamily:grouped(list,r=>r.family),
    byKind:grouped(list,r=>r.family+' · '+r.kind),
    // web/ can only apply a constant shift: the cases where that is enough.
    constantShift:summary(tracked.filter(r=>r.family==='noise'||r.family==='timing'&&['none','late','early','far'].includes(r.kind))),
    rows:list,
  };
  console.log('\n=== '+who);console.table(report[who].byLanguage);console.table(report[who].byFamily);console.log('constant shift only',report[who].constantShift);console.log(report[who].total);
}
rmSync(scratch,{recursive:true,force:true});
if(process.env.DUMP){writeFileSync(process.env.DUMP,JSON.stringify(dumped));process.exit(0)}
mkdirSync(join(root,'evidence'),{recursive:true});
writeFileSync(join(root,'evidence','eval2-'+split+(label?'-'+label:'')+'.json'),JSON.stringify(report,null,1)+'\n');

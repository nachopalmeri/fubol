// Reference-time accuracy of the Blood aligner: start and end error before and after.
//   node tools/bench-sync.mjs            table and JSON in evidence/sync.json
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {connect} from '../public/bridge.mjs';
import {aligner,levelsFromCues} from '../public/sync.mjs';
import {prepare,load,display,damage,vtt,random,noisy,music} from './speech.mjs';

const root=join(import.meta.dirname,'..');
const wasm=readFileSync(join(root,'public/fubol.wasm'));
const [core,blood]=await Promise.all([connect(wasm),aligner(wasm)]);
prepare();
const parse=text=>JSON.parse(core('cues',{text}));
export function retimed(text,answer){
  return JSON.parse(core('retime',{text,x:answer.num,y:answer.den,query:JSON.stringify(answer.segments)}));
}
const pct=(list,q)=>list.length?[...list].sort((a,b)=>a-b)[Math.min(list.length-1,Math.floor(list.length*q))]:0;
function error(cues,truth){
  const start=cues.map((c,i)=>Math.abs(c.start-truth[i].start)),end=cues.map((c,i)=>Math.abs(c.end-truth[i].end));
  return{startP50:pct(start,.5),startP95:pct(start,.95),endP50:pct(end,.5),endP95:pct(end,.95)};
}
const rows=[],films={'film-en':load('film-en'),'film-es':load('film-es')},other=load('other');
function measure(name,loud,truth,text,extra={}){
  const before=parse(text),t=performance.now(),answer=blood.sync(loud,text),ms=performance.now()-t;
  const applied=answer.status==='ok';
  const after=applied?retimed(text,answer):before;
  rows.push({name,status:answer.status,ms:Math.round(ms),quality:answer.quality,matched:answer.matched,onbeat:answer.onbeat,margin:answer.margin,segments:answer.segments.length,ratio:answer.num+'/'+answer.den,before:error(before,truth),after:error(after,truth),...extra});
}
for(const [film,{pcm,cues}] of Object.entries(films)){
  const loud=blood.levels(pcm);
  for(const lang of ['es','en']){
    const truth=display(cues,lang,lang==='es'?5:6);
    for(const [kind,hurt] of Object.entries(damage))measure(`${film} audio · ${lang} · ${kind}`,loud,truth,vtt(hurt(truth)));
  }
}
const {pcm,cues}=films['film-en'],truth=display(cues,'es');
for(const snr of [20,10,0])measure(`noise ${snr} dB · es · late`,blood.levels(noisy(pcm,snr)),truth,vtt(damage.late(truth)));
for(const snr of [20,10])measure(`music ${snr} dB · es · late`,blood.levels(music(pcm,snr)),truth,vtt(damage.late(truth)));
// These must be refused.
measure('WRONG TITLE · es',blood.levels(pcm),truth,vtt(display(other.cues,'es')),{wrong:true});
measure('OTHER FILM AUDIO · en',blood.levels(other.pcm),display(cues,'en',6),vtt(display(cues,'en',6)),{wrong:true});
measure('SILENT AUDIO · es',blood.levels(Buffer.alloc(pcm.length)),truth,vtt(damage.late(truth)),{wrong:true});
// False accepts: tracks from forty other timelines against the same audio.
const loud=blood.levels(pcm);
let accepted=0;const TRIALS=40;
for(let seed=1;seed<=TRIALS;seed++){
  const next=random(seed*7919);let at=1000+next()*4000;
  const wrong=Array.from({length:60+Math.floor(next()*80)},(_,i)=>{
    const start=Math.round(at),end=start+Math.round(700+next()*2800);
    at=end+(next()<.08?6000+next()*9000:100+next()*2600);
    return{start,end,text:'línea '+i};
  });
  if(blood.sync(loud,vtt(wrong)).status==='ok')accepted++;
}
console.log(`wrong tracks accepted: ${accepted}/${TRIALS}`);
// Stray lines already wrong in the file: the rest must stay where it was.
for(const run of [3,6,10]){
  const broken=truth.map((c,i)=>i>=40&&i<40+run?{...c,start:c.start+40000,end:c.end+40000}:c);
  const answer=blood.sync(loud,vtt(broken));
  const off=answer.status==='ok'?error(retimed(vtt(broken),answer),truth):null;
  rows.push({name:`partly wrong · ${run} lines`,status:answer.status,ms:0,quality:answer.quality,matched:answer.matched,onbeat:answer.onbeat,margin:answer.margin,segments:answer.segments.length,ratio:answer.num+'/'+answer.den,before:error(broken,truth),after:off??error(broken,truth),worst:off?Math.max(...retimed(vtt(broken),answer).map((c,i)=>Math.abs(c.start-truth[i].start))):null});
}
// Track to track: a trusted English track fixes the Spanish one without audio.
for(const kind of ['late','drift25','cut'])measure(`reference track en → es · ${kind}`,levelsFromCues(display(cues,'en',6)),truth,vtt(damage[kind](truth)));

console.table(rows.map(r=>({case:r.name,status:r.status,ratio:r.ratio,seg:r.segments,q:r.quality,hit:r.matched,beat:r.onbeat,lead:r.margin,'before p50/p95':r.before.startP50+'/'+r.before.startP95,'start p50/p95':r.after.startP50+'/'+r.after.startP95,'end p50/p95':r.after.endP50+'/'+r.after.endP95,ms:r.ms})));
mkdirSync(join(root,'evidence'),{recursive:true});
writeFileSync(join(root,'evidence/sync.json'),JSON.stringify({node:process.version,lines:cues.length,seconds:Math.round(pcm.length/32000),wrongTracks:{accepted,trials:TRIALS},rows},null,1)+'\n');

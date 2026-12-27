// The same damaged tracks through ffsubsync, the aligner the current app uses.
//   FFSUBSYNC=/path/to/ffsubsync node tools/compare-ffsubsync.mjs
// It runs from your own isolated virtualenv; Fubol does not need it.
import {spawnSync} from 'node:child_process';
import {writeFileSync,readFileSync,mkdtempSync,rmSync,existsSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepare,load,display,damage,vtt,noisy,music} from './speech.mjs';

const bin=process.env.FFSUBSYNC;
if(!bin)throw Error('Set FFSUBSYNC to an ffsubsync executable');
prepare();
const dir=mkdtempSync(join(tmpdir(),'fubol-ffs-'));
const wav=(name,pcm)=>{
  const h=Buffer.alloc(44);
  h.write('RIFF',0);h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);
  h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);
  const path=join(dir,name+'.wav');writeFileSync(path,Buffer.concat([h,pcm]));return path;
};
const srt=cues=>vtt(cues).replace('WEBVTT\n\n','').split('\n\n').map((b,i)=>(i+1)+'\n'+b.replaceAll(/(\d\d)\.(\d{3})/g,'$1,$2')).join('\n\n');
const ms=t=>{const [h,m,s]=t.replace(',','.').split(':');return Math.round((+h*3600+ +m*60+ +s)*1000)};
const read=path=>[...readFileSync(path,'utf8').matchAll(/(\d+:\d\d:\d\d[,.]\d+) --> (\d+:\d\d:\d\d[,.]\d+)/g)].map(m=>({start:ms(m[1]),end:ms(m[2])}));
const pct=(list,q)=>[...list].sort((a,b)=>a-b)[Math.min(list.length-1,Math.floor(list.length*q))]??0;
const rows=[];
function measure(name,audio,truth,cues){
  const input=join(dir,'in.srt'),output=join(dir,'out.srt');
  writeFileSync(input,srt(cues));rmSync(output,{force:true});
  const t=performance.now();
  const run=spawnSync(bin,[audio,'-i',input,'-o',output],{encoding:'utf8',timeout:180000,windowsHide:true});
  const took=Math.round(performance.now()-t);
  if(run.status!==0||!existsSync(output)){rows.push({name,status:'error',detail:(run.stderr||'').trim().split('\n').at(-1),ms:took});return}
  const got=read(output);
  const start=got.map((c,i)=>Math.abs(c.start-truth[i].start)),end=got.map((c,i)=>Math.abs(c.end-truth[i].end));
  rows.push({name,status:'applied',ms:took,after:{startP50:pct(start,.5),startP95:pct(start,.95),endP50:pct(end,.5),endP95:pct(end,.95)}});
}
const films={'film-en':load('film-en'),'film-es':load('film-es')},other=load('other');
for(const [film,{pcm,cues}] of Object.entries(films)){
  const audio=wav(film,pcm);
  for(const lang of ['es','en']){
    const truth=display(cues,lang,lang==='es'?5:6);
    for(const [kind,hurt] of Object.entries(damage))measure(`${film} audio · ${lang} · ${kind}`,audio,truth,hurt(truth));
  }
}
const {pcm,cues}=films['film-en'],truth=display(cues,'es');
for(const snr of [20,10,0])measure(`noise ${snr} dB · es · late`,wav('noise'+snr,noisy(pcm,snr)),truth,damage.late(truth));
for(const snr of [20,10])measure(`music ${snr} dB · es · late`,wav('music'+snr,music(pcm,snr)),truth,damage.late(truth));
measure('WRONG TITLE · es',wav('film',pcm),truth,display(other.cues,'es'));
rmSync(dir,{recursive:true,force:true});
console.table(rows.map(r=>({case:r.name,status:r.status,'start p50/p95':r.after?r.after.startP50+'/'+r.after.startP95:r.detail,'end p50/p95':r.after?r.after.endP50+'/'+r.after.endP95:'',ms:r.ms})));
mkdirSync(join(import.meta.dirname,'../evidence'),{recursive:true});
writeFileSync(join(import.meta.dirname,'../evidence/ffsubsync.json'),JSON.stringify({rows},null,1)+'\n');

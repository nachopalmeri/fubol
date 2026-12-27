// Alignment by recognized words, with a stand-in recognizer that "hears" the
// reference dialogue, so the contract is checked without a model.
//   node tools/fixtures.mjs && node --test tests/
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start} from '../server.mjs';
import {vtt,random} from '../tools/speech.mjs';

const runtime=join(import.meta.dirname,'../.runtime');
const truth=JSON.parse(readFileSync(join(runtime,'film.truth.json')));
const transcripts=mkdtempSync(join(tmpdir(),'fubol-heard-'));
// Every line gets its own words, as real dialogue mostly does.
const spoken=truth.es.map((c,i)=>({...c,text:'que la linea '+i+' dice de palabra'+(i*7)+' y cosa'+(i*13)}));
const srt=vtt(spoken).replace('WEBVTT\n\n','').replaceAll(/(\d\d)\.(\d{3})/g,'$1,$2');
let app,cookie,calls=0;
const call=async(path,body)=>{
  const res=await fetch(app.origin+path,{method:body?'POST':'GET',headers:{cookie,origin:app.origin,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  return{status:res.status,body:await res.json()};
};
before(async()=>{
  app=await start({port:0,memory:true,delay:0,transcripts,recognize:async()=>{calls++;return Buffer.from(srt)}});
  cookie=(await fetch(app.origin+'/')).headers.get('set-cookie').split(';')[0];
});
after(()=>{app.server.close();rmSync(transcripts,{recursive:true,force:true})});

const until=async(path,body)=>{
  for(let i=0;i<200;i++){
    const answer=(await call(path,body)).body;
    if(answer.status!=='listening')return answer;
    await new Promise(ok=>setTimeout(ok,50));
  }
  throw Error('never ready');
};
const retime=(text,a)=>JSON.parse(app.core('retime',{text,x:a.num,y:a.den,query:JSON.stringify(a.segments)}));
// Text timed where nobody can find it from loudness alone: every cue covers the
// whole gap to the next, so only the words can place it.
const smeared=words=>vtt(spoken.map((c,i)=>({start:c.start+5000,end:(spoken[i+1]?.start??c.start+9000)+4900,text:words(c,i)})));

test('what the audio alone refuses is placed by its words',async()=>{
  const track=smeared(c=>c.text);
  const answer=await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:track});
  assert.equal(answer.status,'ok',JSON.stringify(answer));
  assert.equal(answer.by,'words');
  const got=retime(track,answer);
  assert.ok(Math.max(...got.map((c,i)=>Math.abs(c.start-spoken[i].start)))<=900);
  assert.equal(calls,1);
});
test('a cut the words confirm is applied, one they do not is only proposed',async()=>{
  const cut=words=>vtt(spoken.map((c,i)=>({start:c.start+(i<45?3000:15000),end:c.end+(i<45?3000:15000),text:words(c,i)})));
  const track=cut(c=>c.text);
  const answer=await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:track});
  assert.equal(answer.status,'ok',JSON.stringify(answer));
  assert.ok(Math.max(...retime(track,answer).map((c,i)=>Math.abs(c.start-spoken[i].start)))<=900);
  const other=await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:cut((c,i)=>'que no es de la otra escena '+(i*101))});
  assert.equal(other.status,'unconfirmed',JSON.stringify(other));
});
test('words that were never said do not move anything',async()=>{
  const next=random(3);
  const answer=await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:smeared((c,i)=>'otra historia '+i+' con '+Math.floor(next()*1e6))});
  assert.equal(answer.status,'low-confidence');
  assert.equal(calls,1);
});
test('a track whose second half belongs elsewhere is refused',async()=>{
  const half=smeared((c,i)=>i<45?c.text:'ajeno '+i+' texto distinto '+(i*31));
  assert.equal((await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:half})).status,'low-confidence');
});
test('a scene that the video does not have is refused',async()=>{
  const extra=smeared((c,i)=>i>=40&&i<55?'escena nueva '+i+' que nadie dice '+(i*17):c.text);
  assert.equal((await until('/api/subtitles/autosync',{id:'orbita',lang:'es',text:extra})).status,'low-confidence');
});
test('subtitles can be written by listening',async()=>{
  assert.equal((await until('/api/subtitles/make',{id:'orbita',lang:'en'})).status,'ok');
  const {tracks,canListen}=(await call('/api/subtitles/tracks?id=orbita')).body;
  assert.ok(canListen);
  assert.ok(tracks.some(t=>t.source==='made'&&t.lang==='en'));
});

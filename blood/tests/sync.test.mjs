// Server contract for automatic sync, against the synthetic dialogue.
//   node tools/fixtures.mjs && node --test tests/
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {start} from '../server.mjs';
import {vtt,random} from '../tools/speech.mjs';

const runtime=join(import.meta.dirname,'../.runtime');
const truth=JSON.parse(readFileSync(join(runtime,'film.truth.json')));
let app,cookie;
const call=async(path,body,jar=cookie,method=body?'POST':'GET')=>{
  const res=await fetch(app.origin+path,{method,headers:{cookie:jar,origin:app.origin,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const text=await res.text();
  return{status:res.status,body:res.headers.get('content-type')?.includes('json')?JSON.parse(text):text,cookie:res.headers.get('set-cookie')?.split(';')[0]};
};
before(async()=>{
  app=await start({port:0,memory:true,delay:0,admin:true});
  const res=await fetch(app.origin+'/');cookie=res.headers.get('set-cookie').split(';')[0];
});
after(()=>app.server.close());

const retime=(text,a)=>JSON.parse(app.core('retime',{text,x:a.num,y:a.den,query:JSON.stringify(a.segments)}));
const worst=(cues,real)=>Math.max(...cues.map((c,i)=>Math.max(Math.abs(c.start-real[i].start),Math.abs(c.end-real[i].end))));

// Spanish was cut for another edition: without a recognizer to confirm the cuts
// the server only proposes them. English is a plain rescale and is applied.
test('both languages of a damaged edition come back within 100 ms',async()=>{
  for(const [lang,status] of [['es','unconfirmed'],['en','ok']]){
    const track=(await call('/api/subtitles/proxy?id=orbita&lang='+lang)).body;
    const answer=(await call('/api/subtitles/autosync',{id:'orbita',lang})).body;
    assert.equal(answer.status,status);assert.equal(answer.cached,false);
    const before=worst(JSON.parse(app.core('cues',{text:track})),truth[lang]),after=worst(retime(track,answer.proposal??answer),truth[lang]);
    assert.ok(before>5000,'fixture should be badly off, was '+before);
    assert.ok(after<=100,lang+' worst error '+after+' ms');
  }
});
test('the audio is decoded once per edition and answers are reused',async()=>{
  const again=(await call('/api/subtitles/autosync',{id:'orbita',lang:'en'})).body;
  assert.equal(again.cached,true);
  // Episode 2 of the series plays the same video, so it shares the edition.
  const shared=(await call('/api/subtitles/autosync',{id:'horizonte',episode:2,lang:'en'})).body;
  assert.equal(shared.cached,true);
  assert.equal(app.stats.decode,1);
});
test('a track from another film is refused and nothing is stored',async()=>{
  const next=random(4);let at=2000;
  const wrong=vtt(Array.from({length:90},(_,i)=>{const start=at,end=start+900+Math.round(next()*2500);at=end+200+Math.round(next()*3000);return{start,end,text:'otra '+i}}));
  for(let n=0;n<2;n++){
    const answer=(await call('/api/subtitles/autosync',{id:'orbita',lang:'es',text:wrong})).body;
    assert.equal(answer.status,'low-confidence');assert.equal(answer.cached,false);
  }
});
test('a half right track is refused whole',async()=>{
  const next=random(12);let at=truth.es[45].start;
  const half=truth.es.map((c,i)=>{
    if(i<45)return c;
    const start=at,end=start+900+Math.round(next()*2500);at=end+200+Math.round(next()*3000);
    return{start,end,text:c.text};
  });
  const answer=(await call('/api/subtitles/autosync',{id:'orbita',lang:'es',text:vtt(half)})).body;
  assert.equal(answer.status,'low-confidence');
});
test('stored alignments stay on the server',async()=>{
  const {prefs}=(await call('/api/view')).body;
  assert.deepEqual(Object.keys(prefs).filter(k=>k.startsWith('align:')),[]);
});
test('a silent video never moves subtitles, and titles do not share tracks',async()=>{
  const answer=(await call('/api/subtitles/autosync',{id:'deriva',lang:'es'})).body;
  assert.notEqual(answer.status,'ok');
  const [a,b]=await Promise.all(['orbita','deriva'].map(id=>call('/api/subtitles/proxy?id='+id+'&lang=es')));
  assert.notEqual(a.body,b.body);
});
test('manual offset survives a reload, per title and language',async()=>{
  await call('/api/subtitles/sync',{id:'orbita',episode:0,lang:'es',offsetMs:300});
  const {prefs}=(await call('/api/view')).body;
  assert.equal(prefs['sync:orbita:0:es:library'].offsetMs,300);
  await call('/api/subtitles/sync',{id:'orbita',episode:0,lang:'es',offsetMs:-200,source:'embedded'});
  const after=(await call('/api/view')).body.prefs;
  assert.equal(after['sync:orbita:0:es:embedded'].offsetMs,-200);
  assert.equal(after['sync:orbita:0:es:library'].offsetMs,300);
  assert.equal(after['sync:orbita:0:en:library'],undefined);
  assert.equal(after['sync:deriva:0:es:library'],undefined);
  assert.equal((await call('/api/subtitles/sync',{id:'orbita',episode:0,lang:'es',offsetMs:1,source:'../x'})).status,400);
});
test('input limits and permissions',async()=>{
  assert.equal((await call('/api/subtitles/autosync',{id:'orbita',lang:'fr'})).status,400);
  assert.equal((await call('/api/subtitles/autosync',{id:'nope',lang:'es'})).status,404);
  assert.equal((await call('/api/subtitles/autosync',{id:'orbita',lang:'es',text:'x'.repeat(200000)})).status,400);
  assert.equal((await call('/api/subtitles/autosync',{id:'orbita',lang:'es',text:'x'.repeat(300000)})).status,413);
  assert.equal((await call('/api/subtitles/autosync',{id:'orbita',lang:'es'},'fb_local=out')).status,401);
  const {code}=(await call('/api/admin/links',{scope:'live'})).body;
  const family=(await call('/api/auth/link',{code},'')).cookie;
  // Titles outside the link's scope are hidden, not just forbidden.
  assert.equal((await call('/api/subtitles/autosync',{id:'orbita',lang:'es'},family)).status,404);
});

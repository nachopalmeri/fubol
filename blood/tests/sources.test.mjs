// Subtitle sources: tracks inside the file and a provider asked by fingerprint.
//   node tools/fixtures.mjs && node --test tests/
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {start,limited} from '../server.mjs';
import {providerBase} from '../subtitles.mjs';
import {vtt,random} from '../tools/speech.mjs';

const runtime=join(import.meta.dirname,'../.runtime');
const truth=JSON.parse(readFileSync(join(runtime,'film.truth.json')));
const next=random(4);let at=2000;
const other=vtt(Array.from({length:90},(_,i)=>{const start=at,end=start+900+Math.round(next()*2500);at=end+200+Math.round(next()*3000);return{start,end,text:'otra '+i}}));
const asked=[];
let mock,app,plain,cookie;

// The same file hash, written a second time so the Blood one has something to agree with.
function oshash(path){
  const data=readFileSync(path);let sum=BigInt(data.length);
  for(const from of [0,data.length-65536])for(let i=0;i<8192;i++)sum+=data.readBigUInt64LE(from+i*8);
  return BigInt.asUintN(64,sum).toString(16).padStart(16,'0');
}
const call=async(target,jar,path)=>{
  const res=await fetch(target.origin+path,{headers:{cookie:jar}});
  const text=await res.text();
  return{status:res.status,body:res.headers.get('content-type')?.includes('json')?JSON.parse(text):text};
};
before(async()=>{
  mock=createServer((req,res)=>{
    asked.push(decodeURIComponent(req.url));
    const file=req.url.match(/^\/files\/(\w+)/)?.[1];
    if(file)return res.end(file==='good'?vtt(truth.es.map(c=>({...c,start:c.start+4000,end:c.end+4000}))):other);
    // The wrong edition claims to match the fingerprint, and one link leaves the provider.
    res.end(JSON.stringify({subtitles:[
      {url:'http://example.invalid/x.vtt',lang:'eng',m:'h'},
      {url:'/files/other',lang:'spa',m:'h'},
      {url:'/files/good',lang:'spa'},
    ]}));
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  app=await start({port:0,memory:true,delay:0,subtitleProvider:'http://127.0.0.1:'+mock.address().port});
  plain=await start({port:0,memory:true,delay:0,subtitleProvider:'http://127.0.0.1:1'});
  cookie=(await fetch(app.origin+'/')).headers.get('set-cookie').split(';')[0];
});
after(()=>{app.server.close();plain.server.close();mock.close()});

test('tracks inside the video are offered in both languages, exactly timed',async()=>{
  const {tracks}=(await call(app,cookie,'/api/subtitles/tracks?id=orbita')).body;
  assert.deepEqual(tracks.filter(t=>t.source==='embedded').map(t=>t.lang),['es','en']);
  for(const lang of ['es','en']){
    const text=(await call(app,cookie,'/api/subtitles/proxy?id=orbita&lang='+lang+'&source=embedded')).body;
    const cues=JSON.parse(app.core('cues',{text}));
    assert.equal(cues.length,truth[lang].length);
    assert.ok(Math.max(...cues.map((c,i)=>Math.abs(c.start-truth[lang][i].start)))<=50);
  }
});
test('the provider is asked by fingerprint and the audio picks the edition',async()=>{
  const {tracks}=(await call(app,cookie,'/api/subtitles/tracks?id=orbita')).body;
  assert.deepEqual(tracks.filter(t=>t.source==='provider'),[{source:'provider',lang:'es',verified:true}]);
  const video=join(runtime,'orbita.mp4');
  assert.ok(asked[0].startsWith('/subtitles/movie/orbita/videoHash='+oshash(video)+'&videoSize='),asked[0]);
  const text=(await call(app,cookie,'/api/subtitles/proxy?id=orbita&lang=es&source=provider')).body;
  assert.ok(!text.includes('otra 1'));
  assert.equal((await call(app,cookie,'/api/subtitles/proxy?id=orbita&lang=en&source=provider')).status,404);
});
test('a provider that is down leaves the other sources',async()=>{
  const jar=(await fetch(plain.origin+'/')).headers.get('set-cookie').split(';')[0];
  const {tracks}=(await call(plain,jar,'/api/subtitles/tracks?id=orbita')).body;
  assert.deepEqual([...new Set(tracks.map(t=>t.source))],['embedded','library']);
});
test('only a provider on this machine is accepted',()=>{
  for(const url of ['http://example.com','https://127.0.0.1','http://169.254.169.254'])assert.throws(()=>providerBase(url));
  assert.equal(providerBase(''),null);
});
test('decoding waits its turn and refuses a long queue',async()=>{
  const run=limited(1,1);let release;
  const first=run(()=>new Promise(ok=>release=ok)),second=run(async()=>2);
  await assert.rejects(run(async()=>3),{status:429});
  release(1);
  assert.deepEqual(await Promise.all([first,second]),[1,2]);
  assert.equal(await run(async()=>4),4);
});

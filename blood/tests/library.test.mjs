// The owner's own folder of videos, and family links that survive a restart.
//   node tools/fixtures.mjs && node --test tests/
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start} from '../server.mjs';

const runtime=join(import.meta.dirname,'../.runtime');
const folder=mkdtempSync(join(tmpdir(),'fubol-library-')),database=join(folder,'state.sqlite');
let app,cookie;
const open=()=>start({port:0,delay:0,admin:true,library:folder,database});
const call=async(path,{body,jar=cookie,method=body?'POST':'GET'}={})=>{
  const res=await fetch(app.origin+path,{method,redirect:'manual',headers:{cookie:jar,origin:app.origin,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const type=res.headers.get('content-type')||'';
  return{status:res.status,type,body:type.includes('json')?await res.json():await res.text(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
};
const shut=()=>new Promise(ok=>{app.server.close(ok);app.server.closeAllConnections()});
before(async()=>{
  copyFileSync(join(runtime,'orbita.mp4'),join(folder,"Clase d'inglés & más.mp4"));
  writeFileSync(join(folder,"Clase d'inglés & más.es.vtt"),'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola\n');
  writeFileSync(join(folder,'notas.txt'),'not a video');
  app=await open();
  cookie=(await fetch(app.origin+'/')).headers.get('set-cookie').split(';')[0];
});
after(async()=>{await shut();rmSync(folder,{recursive:true,force:true})});

let id;
test('videos in the folder are catalogued, searched and escaped',async()=>{
  const {library}=(await call('/api/view')).body;
  assert.equal(library.length,1);
  id=library[0].id;
  assert.equal(library[0].title,"Clase d'inglés & más");
  assert.equal((await call('/movie/'+id)).status,200);
  const found=(await call('/api/vod/search?q=ingles')).body.results;
  assert.deepEqual(found.map(i=>i.id),[id]);
  const html=app.core('page',{route:'/movie/'+id,library});
  assert.ok(html.includes('Clase d&#39;inglés &amp; más'),'title must be escaped');
  assert.ok(!JSON.stringify(library).includes('fubol-library-'),'no paths in the page');
});
test('own video plays with its own and sidecar subtitle tracks',async()=>{
  const {sources}=(await call('/api/vod/streams?id='+id)).body;
  assert.equal(sources[0].url,'/media/'+id+'.mp4');
  const media=await fetch(app.origin+sources[0].url,{headers:{cookie,range:'bytes=0-99'}});
  assert.equal(media.status,206);
  const {tracks}=(await call('/api/subtitles/tracks?id='+id)).body;
  assert.deepEqual(tracks.map(t=>t.source+':'+t.lang),['embedded:es','library:es','embedded:en']);
  assert.ok((await call('/api/subtitles/proxy?id='+id+'&lang=es')).body.includes('Hola'));
});
test('an upper-case extension still plays',async()=>{
  copyFileSync(join(runtime,'sea.mp4'),join(folder,'CAMARA.MP4'));
  await shut();app=await open();
  cookie=(await fetch(app.origin+'/')).headers.get('set-cookie').split(';')[0];
  const {library}=(await call('/api/view')).body;
  const camera=library.find(v=>v.title==='CAMARA');
  assert.equal((await fetch(app.origin+'/media/'+camera.id+'.mp4',{headers:{cookie}})).status,200);
  rmSync(join(folder,'CAMARA.MP4'));
});
test('family links survive a restart and still limit what is visible',async()=>{
  const {code}=(await call('/api/admin/links',{body:{scope:'live'}})).body;
  await shut();app=await open();
  const family=(await call('/api/auth/link',{body:{code},jar:''})).cookie;
  assert.ok(family,'the link should still open');
  assert.deepEqual((await call('/api/view',{jar:family})).body.library,[]);
  assert.equal((await call('/media/'+id+'.mp4',{jar:family})).status,403);
  assert.equal((await call('/api/subtitles/tracks?id='+id,{jar:family})).status,404);
});

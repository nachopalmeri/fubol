import http from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Worker} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';
import {brotliCompressSync,constants} from 'node:zlib';
import {readFileSync,existsSync,createReadStream,statSync,mkdirSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {connect} from './public/bridge.mjs';
import {aligner} from './public/sync.mjs';
import {listener,wslRecognizer,spanish} from './listen.mjs';
import {decide} from './decide.mjs';
import {embedded,fingerprint,providerBase,offers,download} from './subtitles.mjs';
const MAX_QUEUE=4,MAX_STORED=40;
const root=import.meta.dirname, pub=join(root,'public'), runtime=join(root,'.runtime');
const opaque=()=>randomBytes(18).toString('base64url');
function reject(status){throw Object.assign(Error('request'),{status})}
async function input(req,limit=16384){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')reject(415);
  const chunks=[];let size=0;
  for await(const c of req){size+=c.length;if(size>limit)reject(413);chunks.push(c)}
  try{const data=JSON.parse(Buffer.concat(chunks));if(data&&typeof data==='object'&&!Array.isArray(data))return data}catch{}
  reject(400);
}
// Decodes a file to the loudness track the aligner reads, one minute at a time.
function loudness(path,align){
  return new Promise((ok,no)=>{
    const child=spawn('ffmpeg',['-nostdin','-v','error','-i',path,'-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:600000});
    const parts=[],CHUNK=320*6000;let held=[],size=0;
    const flush=data=>{parts.push(align.levels(data))};
    child.stdout.on('data',data=>{
      held.push(data);size+=data.length;
      if(size<CHUNK)return;
      const all=Buffer.concat(held),whole=all.length-all.length%CHUNK;
      try{flush(all.subarray(0,whole))}catch(err){child.kill();return no(err)}
      held=[all.subarray(whole)];size=all.length-whole;
    });
    child.on('error',no);
    child.on('close',code=>{
      if(code!==0)return no(Object.assign(Error('audio'),{status:503}));
      try{flush(Buffer.concat(held));ok(new Uint8Array(Buffer.concat(parts)))}catch(err){no(err)}
    });
  });
}
function alignWorker(wasm){
  const waiting=new Map();let worker,next=0;
  function boot(){
    worker=new Worker(new URL('./align-worker.mjs',import.meta.url),{workerData:wasm});
    worker.unref();
    worker.on('message',({id,answer,failed})=>{
      const job=waiting.get(id);waiting.delete(id);
      if(failed)job?.no(Error('align'));else job?.ok(answer);
    });
    worker.on('error',()=>{});
    worker.on('exit',()=>{worker=undefined;for(const job of waiting.values())job.no(Error('align'));waiting.clear()});
  }
  return{
    sync(loud,track,heard){
      if(waiting.size>=MAX_QUEUE)reject(429);
      if(!worker)boot();
      return new Promise((ok,no)=>{const id=next++;waiting.set(id,{ok,no});worker.postMessage({id,loud,track,heard})});
    },
    close:()=>worker?.terminate(),
  };
}
// Decoding is the expensive step, so it has its own small queue.
export function limited(max,waiting){
  let running=0;const queue=[];
  return async task=>{
    if(running>=max){
      if(queue.length>=waiting)throw Object.assign(Error('busy'),{status:429});
      await new Promise(next=>queue.push(next));
    }else running++;
    try{return await task()}finally{const next=queue.shift();if(next)next();else running--}
  };
}
export function shared(clock=Date.now){
  const cache=new Map(),pending=new Map();
  return async function load(key,ttl,fetcher){
    const hit=cache.get(key);
    if(hit?.until>clock())return structuredClone(hit.data);
    if(!pending.has(key)){
      const refresh=Promise.resolve().then(fetcher).then(data=>{
        cache.set(key,{until:clock()+ttl,data});return data;
      }).catch(err=>{if(hit?.until+3600000>clock())return hit.data;throw err})
      .finally(()=>pending.delete(key));
      pending.set(key,refresh);
    }
    return structuredClone(await pending.get(key));
  }
}
const mime={mjs:'text/javascript',js:'text/javascript',html:'text/html',css:'text/css',wasm:'application/wasm',jpg:'image/jpeg',mp4:'video/mp4',vtt:'text/vtt',ts:'video/mp2t',m3u8:'application/vnd.apple.mpegurl',webmanifest:'application/manifest+json',svg:'image/svg+xml'};
// The app's own files are text or WebAssembly: they travel compressed.
const packed=new Map();
function compressed(req,res,path){
  if(!/\bbr\b/.test(req.headers['accept-encoding']||'')||!existsSync(path))return file(req,res,path);
  const {mtimeMs}=statSync(path),key=path+':'+mtimeMs;
  if(!packed.has(key))packed.set(key,brotliCompressSync(readFileSync(path),{params:{[constants.BROTLI_PARAM_QUALITY]:9}}));
  const body=packed.get(key);
  res.setHeader('Content-Type',mime[path.split('.').pop()]);
  res.setHeader('Content-Encoding','br');res.setHeader('Vary','Accept-Encoding');
  res.setHeader('Content-Length',body.length);res.setHeader('Cache-Control','private, no-cache');
  res.end(req.method==='HEAD'?undefined:body);
}
function file(req,res,path){
  if(!existsSync(path))reject(404);
  const total=statSync(path).size, ext=path.split('.').pop().toLowerCase();
  res.setHeader('Content-Type',mime[ext]);
  if(!['html','m3u8','mp4','ts','vtt'].includes(ext))res.setHeader('Cache-Control','private, no-cache');
  let start=0,end=total-1;
  if(req.headers.range){
    const parts=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!parts || (!parts[1]&&!parts[2]))reject(416);
    start=parts[1]?Number(parts[1]):Math.max(0,total-Number(parts[2]));
    if(parts[1]&&parts[2])end=Math.min(end,Number(parts[2]));
    if(start>end||start>=total){res.setHeader('Content-Range','bytes */'+total);reject(416)}
    res.statusCode=206;
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+total);
  }
  res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',end-start+1);
  if(req.method==='HEAD')return res.end();
  const stream=createReadStream(path,{start,end});
  res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);
}
// Videos the owner chose to share, one folder, plain files only (links are
// skipped). The id says nothing about where the file is.
function shelve(folder){
  if(!folder)return[];
  return readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile()&&/\.mp4$/i.test(e.name)).slice(0,500).map(e=>({
    id:'lib-'+createHash('sha256').update(e.name).digest('hex').slice(0,16),
    title:e.name.slice(0,-4).replace(/[_.]+/g,' ').trim().slice(0,100),
    path:join(folder,e.name),
  }));
}
export async function start({port=3001,memory=false,admin=false,hls,delay=15,fail=()=>false,subtitleProvider='',library='',database='',recognize,transcripts=join(runtime,'heard')}={}){
  const ears=recognize?listener(recognize,transcripts):null;
  const providerUrl=providerBase(subtitleProvider);
  const wasm=readFileSync(join(pub,'fubol.wasm'));
  const [core,align]=await Promise.all([connect(wasm),aligner(wasm)]);
  const jobs=alignWorker(wasm);
  mkdirSync(runtime,{recursive:true});
  const db=new DatabaseSync(memory?':memory:':database||join(runtime,'local.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS links (code TEXT PRIMARY KEY, scope TEXT)');
  const own=new Map(shelve(library).map(v=>[v.id,v])),shelved=[...own.values()].map(({id,title})=>({id,title}));
  const linkScope=db.prepare('SELECT scope FROM links WHERE code=?');
  const links={
    get:code=>linkScope.get(String(code??''))?.scope,
    has:code=>linkScope.get(String(code??''))!==undefined,
    set:db.prepare('INSERT INTO links VALUES(?,?)'),
    delete:db.prepare('DELETE FROM links WHERE code=?'),
    all:db.prepare('SELECT code,scope FROM links ORDER BY rowid'),
  };
  db.exec('CREATE TABLE IF NOT EXISTS prefs (viewer TEXT, key TEXT, value TEXT, PRIMARY KEY(viewer,key))');
  const list=db.prepare('SELECT key,value FROM prefs WHERE viewer=? ORDER BY rowid DESC');
  const put=db.prepare('INSERT INTO prefs VALUES(?,?,?) ON CONFLICT(viewer,key) DO UPDATE SET value=excluded.value');
  const sessions=new Map(),cached=shared(),stats={catalog:0,scoreboard:0,qoe:0,decode:0,provider:0},decoding=limited(2,4);
  let ready=true,grantAdmin=admin;
  const boot=Date.now();
  const provider=(key,ms,load,variant='')=>cached(key+':'+variant,ms,async()=>{
    stats[key]++;await new Promise(resolve=>setTimeout(resolve,delay));
    if(fail(key))reject(503);
    return load();
  });
  const vod=(limit=12)=>provider('catalog',300000,()=>JSON.parse(core('catalog',{scope:'vod',library:shelved})).slice(0,limit),limit);
  const clear=db.prepare('DELETE FROM prefs WHERE viewer=? AND key=?');
  const trim=db.prepare("DELETE FROM prefs WHERE viewer=?1 AND key LIKE 'align:%' AND rowid NOT IN (SELECT rowid FROM prefs WHERE viewer=?1 AND key LIKE 'align:%' ORDER BY rowid DESC LIMIT ?2)");
  const server=http.createServer(async(req,res)=>{
    const host=req.headers.host;
    const portNow=server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    res.setHeader('Referrer-Policy','no-referrer');
    function json(body,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
    function redirect(path){res.writeHead(303,{location:path});res.end()}
    function session(viewer,scope,role){
      if(sessions.size>=512)sessions.delete(sessions.keys().next().value);
      const sid=opaque(),s={viewer,scope,role,expires:Date.now()+12*3600000};
      sessions.set(sid,s);
      res.setHeader('Set-Cookie','fb_local='+sid+'; SameSite=Strict; HttpOnly; Path=/');
      return s;
    }
    try{
      if(!['127.0.0.1:'+portNow,'localhost:'+portNow].includes(host))reject(403);
      if(req.headers['sec-fetch-site']==='cross-site'||!req.url.startsWith('/')||req.url.startsWith('//')||req.url.length>2048)reject(403);
      const get=req.method==='GET'||req.method==='HEAD';
      if(!get&&req.headers.origin!=='http://'+host)reject(403);
      const u=new URL(req.url,'http://'+host), p=u.pathname, q=u.searchParams;
      if(u.host!==host)reject(403);
      if(p==='/api/health'&&get)return json({ok:true,local:true});
      if(get&&/^\/(app\.mjs|bridge\.mjs|sync\.mjs|player\.mjs|style\.css|fubol\.wasm|manifest\.webmanifest|icon\.svg)$/.test(p)&&!p.slice(1).includes('/'))return compressed(req,res,join(pub,p.slice(1)));
      if(get&&p==='/hls.js'&&hls)return file(req,res,hls);
      if(get&&/^\/art\/(match|film|sea)\.jpg$/.test(p))return file(req,res,join(runtime,p.slice(5)));
      const sid=/(?:^|; *)fb_local=([\w-]+)/.exec(req.headers.cookie||'')?.[1];
      let s=sessions.get(sid);
      if(s&&(s.expires<Date.now()||s.role==='family'&&!links.has(s.viewer))){sessions.delete(sid);s=null}
      if(p==='/api/auth/logout'&&req.method==='POST'){
        sessions.delete(sid);res.setHeader('Set-Cookie','fb_local=out; HttpOnly; SameSite=Strict; Path=/');return json({ok:true});
      }
      if((p.startsWith('/f/')&&get)||(p==='/api/auth/link'&&req.method==='POST')){
        const code=get?p.slice(3):(await input(req)).code;
        if(!links.has(code))reject(403);
        session(code,links.get(code),'family');
        return get?redirect('/'):json({ok:true});
      }
      if(p==='/api/auth/demo'&&req.method==='POST'){
        session('sandbox','all','viewer');return json({ok:true});
      }
      if(!s&&!sid&&get&&req.headers.cookie?.includes('fb_local=')!==true&&core('route',{route:p,library:shelved})==='page'){
        s=session(grantAdmin?'owner':'sandbox','all',grantAdmin?'admin':'viewer');grantAdmin=false;
      }
      if(get&&core('route',{route:p,library:shelved})==='page'){
        if(!s&&p!=='/entrar')return redirect('/entrar');
        return file(req,res,join(pub,'index.html'));
      }
      if(!s&&p!=='/api/view')reject(401);
      const {role,scope,viewer}=s??{role:'guest',scope:'none',viewer:''};
      const allow=kind=>{if(core('allow',{scope,text:kind})!=='yes')reject(403)};
      const prefs=()=>Object.fromEntries(list.all(viewer).map(({key,value})=>[key,JSON.parse(value)]));
      const catalog=(kind='',id='',query='')=>JSON.parse(core('catalog',{id,text:kind,query,scope,ready,library:shelved}));
      const item=id=>{if(typeof id!=='string'||!id)reject(400);const hit=catalog('',id)[0];if(!hit)reject(404);return hit};
      // Stored alignments are only read by the server; pages do not carry them.
      if(get&&p==='/api/view')return json({role,scope,ready,library:catalog('movie').filter(i=>own.has(i.id)).map(({id,title})=>({id,title})),prefs:Object.fromEntries(Object.entries(prefs()).filter(([k])=>!k.startsWith('align:')))});
      if(p.startsWith('/api/admin/')){
        if(role!=='admin')reject(403);
        if(p==='/api/admin/health'&&get)return json({ok:true,stats,ready});
        if(p==='/api/admin/links'&&get)return json({links:links.all.all().map(({code,scope})=>({code,scope}))});
        if(p==='/api/admin/links'&&req.method==='POST'){
          const {scope}=await input(req);if(!['all','vod','live'].includes(scope)||links.all.all().length>=50)reject(400);
          const code=opaque();links.set.run(code,scope);return json({code,scope},201);
        }
        if(p.startsWith('/api/admin/links/')&&req.method==='DELETE'){
          links.delete.run(p.split('/').pop());return json({ok:true});
        }
        if(p==='/api/admin/sources/local'&&req.method==='PATCH'){
          const data=await input(req);if(typeof data.enabled!=='boolean')reject(400);
          ready=data.enabled;return json({id:'local',enabled:ready});
        }
        if(get&&p==='/api/admin/sources')return json({sources:[{id:'local',name:'Partido de prueba',enabled:ready}]});
        if(get&&p.startsWith('/api/admin/addons'))return json({addons:[{id:'mock',name:'Biblioteca local'}]});
        reject(404);
      }
      if(get&&p==='/api/live/events'){
        allow('live');
        const fixtures=await provider('scoreboard',300000,()=>JSON.parse(core('fixtures')));
        const channels=catalog('live').map(c=>({id:c.id,name:c.title,spanish:true}));
        const games=fixtures.map(({home,away})=>({home,away}));
        const ids=JSON.parse(core('matches',{games,channels}));
        return json({fixtures:fixtures.map((f,i)=>({...f,channelCount:ids[i]?1:0,channel:ids[i]}))});
      }
      if(get&&p==='/api/live/channels'){
        allow('live');const items=catalog('live','',q.get('q')||'');
        return json({total:ready?1:0,channels:items.map(i=>({id:i.id,name:i.title,group:'Fútbol',sourceName:'Local',kind:'hls'}))});
      }
      if(p==='/api/live/qoe'&&req.method==='POST'){allow('live');await input(req);stats.qoe++;return json({ok:true})}
      if(get&&p==='/api/vod/home'){
        allow('movie');
        const limit=Number(q.get('limit')||12);if(![12,30].includes(limit))reject(400);
        return json({items:await vod(limit)});
      }
      if(get&&p==='/api/vod/search'){
        allow('movie');
        await vod();
        return json({results:catalog('','',q.get('q')||'').filter(i=>i.kind!=='live')});
      }
      if(get&&(p==='/api/vod/streams'||p==='/api/live/session')){
        const live=p.endsWith('session');
        allow(live?'live':'movie');
        const show=item(q.get(live?'channel':'id'));
        if((show.kind==='live')!==live)reject(400);
        if(!live)await vod();
        const episode=Number(q.get('episode')||1);
        if(show.kind==='series'&&![1,2].includes(episode))reject(400);
        const sources=JSON.parse(core('sources',{id:show.id,x:show.kind==='series'?episode:1,library:shelved}));
        return json({sources,sequence:Math.floor((Date.now()-boot)/2000)});
      }
      // The video a title plays; subtitles and alignments belong to it, not to the title.
      const media=(id,episode)=>{
        const show=item(id);allow(show.kind);
        if(show.kind==='series'&&![1,2].includes(episode))reject(400);
        const list=JSON.parse(core('sources',{id:show.id,x:show.kind==='series'?episode:1,library:shelved}));
        return list.at(-1).url.split('/').pop().replace(/\.\w+$/,'');
      };
      const language=value=>['es','en'].includes(value)?value:reject(400);
      const video=name=>own.get(name)?.path??join(runtime,name==='film'?'orbita.mp4':name+'.mp4');
      // Subtitle files next to a video: <video>.es.vtt and <video>.en.vtt.
      const sidecar=(name,lang)=>own.has(name)?own.get(name).path.slice(0,-4)+'.'+lang+'.vtt':join(runtime,name+'.'+lang+'.vtt');
      const digest=value=>createHash('sha256').update(value).digest('base64url').slice(0,22);
      const edition=name=>{const {size,mtimeMs}=statSync(video(name));return digest(name+':'+size+':'+Math.round(mtimeMs))};
      const loudnessOf=name=>cached('loud:'+edition(name),3600000,()=>decoding(()=>{stats.decode++;return loudness(video(name),align)}));
      const inside=name=>cached('inside:'+edition(name),3600000,()=>embedded(video(name)));
      // A provider's candidate is only trusted once the audio agrees with it.
      const offered=(name,id,lang)=>cached('provider:'+edition(name)+':'+id+':'+lang,3600000,async()=>{
        if(!providerUrl)return null;
          const {size}=statSync(video(name)),hash=await fingerprint(video(name),size,align.oshash);
          if(!hash)return null;
          stats.provider++;
          const list=JSON.parse(core('rank',{text:await offers(providerUrl,{kind:item(id).kind==='series'?'series':'movie',id,hash,size}),query:lang}));
          let unverified=null;
          for(const address of list){
            // One bad link must not lose the other candidates.
            const track=await download(providerUrl,address).catch(()=>null);
            if(track===null)continue;
            const answer=await jobs.sync(await loudnessOf(name),track);
            if(answer.status==='ok')return{text:track,verified:true};
            // A silent video cannot confirm anything: offer it, never pick it.
            if(answer.status==='no-speech')unverified??={text:track,verified:false};
          }
          return unverified;
      });
      const inTime=(promise,ms)=>Promise.race([promise,new Promise(ok=>setTimeout(ok,ms).unref())]).catch(()=>null);
      const trackText=async(name,id,lang,source)=>{
        if(source==='embedded')return(await inside(name))[lang]??reject(404);
        if(source==='provider')return(await offered(name,id,lang).catch(()=>null))?.text??reject(404);
        if(source==='made')return ears?.has(edition(name),lang)?ears.heard(video(name),edition(name),lang).text:reject(404);
        if(source!=='library')reject(400);
        const path=sidecar(name,lang);
        return existsSync(path)&&statSync(path).size<=196608?readFileSync(path,'utf8'):reject(404);
      };
      if(get&&p==='/api/subtitles/tracks'){
        const id=q.get('id'),name=media(id,Number(q.get('episode')||1));
        const inFile=await inside(name).catch(()=>({})),tracks=[];
        for(const lang of ['es','en']){
          if(inFile[lang])tracks.push({source:'embedded',lang,verified:true});
          const found=await inTime(offered(name,id,lang),6000);
          if(found)tracks.push({source:'provider',lang,verified:found.verified});
          if(ears?.has(edition(name),lang))tracks.push({source:'made',lang,verified:true});
          if(existsSync(sidecar(name,lang)))tracks.push({source:'library',lang,verified:true});
        }
        return json({tracks,canListen:!!ears});
      }
      // Subtitles written by listening to the video, for when there are none.
      if(p==='/api/subtitles/make'&&req.method==='POST'){
        const data=await input(req),name=media(data.id,Number(data.episode||1)),lang=language(data.lang);
        if(!ears)reject(404);
        const found=ears.heard(video(name),edition(name),lang);
        return json({status:found?found.failed?'error':'ok':'listening'});
      }
      if(get&&p==='/api/subtitles/proxy'){
        const id=q.get('id'),name=media(id,Number(q.get('episode')||1));
        const body=await trackText(name,id,language(q.get('lang')),q.get('source')||'library');
        res.setHeader('Content-Type',mime.vtt);
        return res.end(body);
      }
      if(p==='/api/subtitles/autosync'&&req.method==='POST'){
        const data=await input(req,262144),name=media(data.id,Number(data.episode||1));
        const track=data.text??await trackText(name,data.id,language(data.lang),data.source??'library');
        if(typeof track!=='string'||Buffer.byteLength(track)>196608)reject(400);
        const key='align:v2:'+edition(name)+':'+digest(track);
        const stored=prefs()[key];
        if(stored)return json({...stored,cached:true});
        const answer=await decide({
          // A loaded file says nothing about its language: look at its words.
          track,lang:data.text===undefined?data.lang:spanish(track)?'es':'en',
          sync:async(text,heard)=>heard?jobs.sync(await loudnessOf(name),text,heard):cached('verdict:'+key,3600000,async()=>jobs.sync(await loudnessOf(name),text)),
          listen:ears&&(lang=>ears.heard(video(name),edition(name),lang)),
          starts:(text,a)=>JSON.parse(core('retime',{text,x:a.num,y:a.den,query:JSON.stringify(a.segments)})).map(c=>c.start),
        });
        if(answer.status==='listening')return json(answer);
        if(answer.status==='ok'){put.run(viewer,key,JSON.stringify(answer));trim.run(viewer,MAX_STORED)}
        return json({...answer,cached:false});
      }
      if(get&&p.startsWith('/media/')){
        const name=p.slice(7),mine=own.get(name.replace(/\.mp4$/,''));
        if(mine){allow('movie');return file(req,res,mine.path)}
        if(!/^(match\.m3u8|match\.mp4|part(?:[0-9]|1[01])\.ts|multi(?:-(?:360p|180p|es|en))?\.m3u8|multi-(?:360p|180p|es|en)-?\d{1,2}\.ts|film\.mp4|sea\.mp4)$/.test(name))reject(404);
        const match=name.startsWith('match')||name.startsWith('part');
        allow(match?'live':'movie');if(match&&!ready)reject(404);
        if(name==='match.m3u8'){
          res.setHeader('Content-Type',mime.m3u8);
          return res.end(core('playlist',{x:Math.floor((Date.now()-boot)/2000)}));
        }
        return file(req,res,join(runtime,name==='film.mp4'?'orbita.mp4':name));
      }
      if(get&&p==='/api/progress')return json({items:Object.entries(prefs()).filter(([k,v])=>k.startsWith('progress:')&&v.position>0).map(([,v])=>v).sort((a,b)=>b.updatedAt-a.updatedAt)});
      if(req.method==='DELETE'&&p==='/api/progress'){
        const show=item(q.get('id')),episode=Number(q.get('episode')||0);
        if(![0,1,2].includes(episode))reject(400);
        clear.run(viewer,'progress:'+show.id+':'+episode);return json({ok:true});
      }
      if(['/api/progress','/api/subtitles/sync','/api/favorites'].includes(p)&&req.method==='POST'){
        const data=await input(req),show=item(data.id),ep=show.kind==='series'?data.episode:0;
        if(show.kind==='series'&&![1,2].includes(ep))reject(400);
        const key=show.id+':'+ep;
        let value,k;
        if(p==='/api/progress'){
          const {position,duration}=data;
          if(![position,duration].every(v=>Number.isFinite(v)&&v>=0&&v<=86400)||!duration)reject(400);
          value={id:show.id,type:show.kind,name:show.title,episode:ep,duration,position:Number(core('resume',{x:Math.round(position*1000),y:Math.round(duration*1000)}))/1000,updatedAt:Date.now()};
          k='progress:'+key;
        }else if(p==='/api/subtitles/sync'){
          if(!Number.isSafeInteger(data.offsetMs)||Math.abs(data.offsetMs)>600000||!['es','en','dual','off'].includes(data.lang))reject(400);
          if(data.on!==undefined&&(typeof data.on!=='string'||data.on.length>600))reject(400);
          const source=data.source??'library';
          if(typeof source!=='string'||!/^(embedded|provider|made|library)(\+(embedded|provider|made|library))?$/.test(source))reject(400);
          value={offsetMs:Number(core('offset',{x:data.offsetMs})),lang:data.lang,on:data.on||''};k='sync:'+key+':'+data.lang+':'+source;
        }else{if(typeof data.saved!=='boolean')reject(400);value=data.saved;k='fav:'+show.id}
        if(k.startsWith('progress:')&&!value.position)clear.run(viewer,k);
        else put.run(viewer,k,JSON.stringify(value));
        return json({ok:true,value});
      }
      reject(404);
    }catch(error){
      if(!res.headersSent)json({error:'Solicitud no disponible'},error.status||500);
      else res.destroy();
    }
  });
  server.on('close',()=>{jobs.close();db.close()});
  await new Promise((ok,no)=>server.once('error',no).listen(port,'127.0.0.1',ok));
  return {server,stats,core,origin:'http://127.0.0.1:'+server.address().port};
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
  const hls=process.env.FUBOL_DEMO_HLS||join(root,'../web/node_modules/hls.js/dist/hls.min.js');
  const {origin}=await start({port:Number(process.env.FUBOL_DEMO_PORT||3001),admin:process.argv.includes('--admin-demo'),hls,subtitleProvider:process.env.FUBOL_SUBS_PROVIDER,library:process.env.FUBOL_LIBRARY,
    recognize:process.env.FUBOL_LISTEN?wslRecognizer(process.env.FUBOL_LISTEN,process.env.FUBOL_LISTEN_MODEL):undefined});
  console.log('Fubol local · '+origin);
}

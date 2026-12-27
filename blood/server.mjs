import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,existsSync,createReadStream,statSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {connect} from './public/bridge.mjs';
const root=import.meta.dirname, pub=join(root,'public'), runtime=join(root,'.runtime');
const opaque=()=>randomBytes(18).toString('base64url');
function reject(status){throw Object.assign(Error('request'),{status})}
async function input(req){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')reject(415);
  const chunks=[];let size=0;
  for await(const c of req){size+=c.length;if(size>16384)reject(413);chunks.push(c)}
  try{const data=JSON.parse(Buffer.concat(chunks));if(data&&typeof data==='object'&&!Array.isArray(data))return data}catch{}
  reject(400);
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
function file(req,res,path){
  if(!existsSync(path))reject(404);
  const total=statSync(path).size, ext=path.split('.').pop();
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
export async function start({port=3001,memory=false,admin=false,hls,delay=15,fail=()=>false}={}){
  const core=await connect(readFileSync(join(pub,'fubol.wasm')));
  mkdirSync(runtime,{recursive:true});
  const db=new DatabaseSync(memory?':memory:':join(runtime,'local.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS prefs (viewer TEXT, key TEXT, value TEXT, PRIMARY KEY(viewer,key))');
  const list=db.prepare('SELECT key,value FROM prefs WHERE viewer=? ORDER BY rowid DESC');
  const put=db.prepare('INSERT INTO prefs VALUES(?,?,?) ON CONFLICT(viewer,key) DO UPDATE SET value=excluded.value');
  const sessions=new Map(),links=new Map(),cached=shared(),stats={catalog:0,scoreboard:0,qoe:0};
  let ready=true;
  const boot=Date.now();
  const provider=(key,ms,load)=>cached(key,ms,async()=>{
    stats[key]++;await new Promise(resolve=>setTimeout(resolve,delay));
    if(fail(key))reject(503);
    return load();
  });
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
      if(get&&/^\/(app\.mjs|bridge\.mjs|player\.mjs|style\.css|fubol\.wasm|manifest\.webmanifest|icon\.svg)$/.test(p)&&!p.slice(1).includes('/'))return file(req,res,join(pub,p.slice(1)));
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
      if(!s&&!sid&&get&&req.headers.cookie?.includes('fb_local=')!==true&&p[1]!=='f'&&!p.startsWith('/api/')&&!p.startsWith('/media/')){
        s=session('sandbox','all',admin?'admin':'viewer');
      }
      if(get&&core('route',{route:p})==='page'){
        if(!s&&p!=='/entrar')return redirect('/entrar');
        return file(req,res,join(pub,'index.html'));
      }
      if(!s&&p!=='/api/view')reject(401);
      const {role,scope,viewer}=s??{role:'guest',scope:'none',viewer:''};
      const allow=kind=>{if(core('allow',{scope,text:kind})!=='yes')reject(403)};
      const prefs=()=>Object.fromEntries(list.all(viewer).map(({key,value})=>[key,JSON.parse(value)]));
      const catalog=(kind='',id='',query='')=>JSON.parse(core('catalog',{id,text:kind,query,scope,ready}));
      const item=id=>{if(typeof id!=='string'||!id)reject(400);const hit=catalog('',id)[0];if(!hit)reject(404);return hit};
      if(get&&p==='/api/view')return json({role,scope,ready,prefs:prefs()});
      if(p.startsWith('/api/admin/')){
        if(role!=='admin')reject(403);
        if(p==='/api/admin/health'&&get)return json({ok:true,stats,ready});
        if(p==='/api/admin/links'&&get)return json({links:Array.from(links,([code,scope])=>({code,scope}))});
        if(p==='/api/admin/links'&&req.method==='POST'){
          const {scope}=await input(req);if(!['all','vod','live'].includes(scope)||links.size>=50)reject(400);
          const code=opaque();links.set(code,scope);return json({code,scope},201);
        }
        if(p.startsWith('/api/admin/links/')&&req.method==='DELETE'){
          links.delete(p.split('/').pop());return json({ok:true});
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
        return json({fixtures:fixtures.map(f=>({...f,channelCount:ready&&f.status==='live'?1:0}))});
      }
      if(get&&p==='/api/live/channels'){
        allow('live');const items=catalog('live','',q.get('q')||'');
        return json({total:ready?1:0,channels:items.map(i=>({id:i.id,name:i.title,group:'Fútbol',sourceName:'Local',kind:'hls'}))});
      }
      if(p==='/api/live/qoe'&&req.method==='POST'){allow('live');await input(req);stats.qoe++;return json({ok:true})}
      if(get&&p==='/api/vod/search'){
        allow('movie');
        await provider('catalog',300000,()=>catalog('movie'));
        return json({results:catalog('','',q.get('q')||'').filter(i=>i.kind!=='live')});
      }
      if(get&&(p==='/api/vod/streams'||p==='/api/live/session')){
        const live=p.endsWith('session');
        allow(live?'live':'movie');
        const show=item(q.get(live?'channel':'id'));
        if((show.kind==='live')!==live)reject(400);
        if(!live)await provider('catalog',300000,()=>true);
        return json({sources:JSON.parse(core('sources',{id:show.id,x:Number(q.get('episode'))||1}))});
      }
      if(get&&p==='/api/subtitles/proxy'){
        allow(q.get('kind')==='live'?'live':'movie');
        const lang=q.get('lang');if(!['es','en'].includes(lang))reject(400);
        return file(req,res,join(runtime,lang+'.vtt'));
      }
      if(get&&p.startsWith('/media/')){
        const name=p.slice(7);
        if(!/^(match\.m3u8|match\.mp4|part(?:[0-9]|1[01])\.ts|film\.mp4|sea\.mp4)$/.test(name))reject(404);
        const match=name.startsWith('match')||name.startsWith('part');
        allow(match?'live':'movie');if(match&&!ready)reject(404);
        if(name==='match.m3u8'){
          res.setHeader('Content-Type',mime.m3u8);
          return res.end(core('playlist',{x:Math.floor((Date.now()-boot)/2000)}));
        }
        return file(req,res,join(runtime,name));
      }
      if(get&&p==='/api/progress')return json({items:Object.entries(prefs()).filter(([k])=>k.startsWith('progress:')).map(([,v])=>v)});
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
          if(!Number.isSafeInteger(data.offsetMs)||!['es','en','dual','off'].includes(data.lang))reject(400);
          value={offsetMs:Number(core('offset',{x:data.offsetMs})),lang:data.lang};k='sync:'+key+':'+data.lang;
        }else{if(typeof data.saved!=='boolean')reject(400);value=data.saved;k='fav:'+show.id}
        put.run(viewer,k,JSON.stringify(value));return json({ok:true,value});
      }
      reject(404);
    }catch(error){
      if(!res.headersSent)json({error:'Solicitud no disponible'},error.status||500);
      else res.destroy();
    }
  });
  server.on('close',()=>db.close());
  await new Promise((ok,no)=>server.once('error',no).listen(port,'127.0.0.1',ok));
  return {server,stats,core,origin:'http://127.0.0.1:'+server.address().port};
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
  const hls=process.env.FUBOL_DEMO_HLS||join(root,'../web/node_modules/hls.js/dist/hls.light.min.js');
  const {origin}=await start({port:Number(process.env.FUBOL_DEMO_PORT||3001),admin:process.argv.includes('--admin-demo'),hls});
  console.log('Fubol local · '+origin);
}

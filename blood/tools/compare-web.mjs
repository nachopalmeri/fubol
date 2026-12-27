// The current app (web/) against this one, same machine, same titles, offline.
//   PLAYWRIGHT_MODULE=<path> node tools/compare-web.mjs <built copy of web/ with no .env files>
// The original gets its titles from a mock add-on on this machine; this one has
// them built in. The two home pages are not identical, so read sizes as such.
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const web=resolve(process.argv[2]??''),root=join(import.meta.dirname,'..');
const mod=process.env.PLAYWRIGHT_MODULE;
const {chromium}=await import(mod?pathToFileURL(join(mod,'index.mjs')).href:'playwright');
const RUNS=9;

const titles=[{id:'fubol:orbita',type:'movie',name:'Órbita'},{id:'fubol:deriva',type:'movie',name:'A la deriva'},{id:'fubol:horizonte',type:'series',name:'Horizonte'}];
const poster='<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#141833"/><circle cx="100" cy="118" r="52" fill="#ffc08a"/></svg>';
const mock=createServer((req,res)=>{
  const path=decodeURIComponent(new URL(req.url,'http://x').pathname),origin='http://127.0.0.1:'+mock.address().port;
  const send=body=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(body))};
  const meta=t=>({...t,poster:origin+'/poster.svg',description:'Título de prueba',releaseInfo:'2026'});
  if(path==='/poster.svg'){res.setHeader('content-type','image/svg+xml');return res.end(poster)}
  if(path==='/manifest.json')return send({id:'local.fubol',version:'1.0.0',name:'Local',description:'fixture',types:['movie','series'],idPrefixes:['fubol:'],resources:['catalog','meta','stream'],catalogs:[{type:'movie',id:'local',name:'Películas',extra:[{name:'search'},{name:'skip'}]},{type:'series',id:'local',name:'Series',extra:[{name:'search'},{name:'skip'}]}]});
  const catalog=path.match(/^\/catalog\/(movie|series)\/local/);
  if(catalog){
    const wanted=path.match(/search=([^&/]+?)(?:\.json|&|$)/)?.[1]?.toLowerCase();
    return send({metas:path.includes('skip=')?[]:titles.filter(t=>t.type===catalog[1]&&(!wanted||t.name.toLowerCase().includes(wanted))).map(meta)});
  }
  const one=path.match(/^\/meta\/\w+\/(.+)\.json$/);
  if(one){const t=titles.find(x=>x.id===one[1]);return send({meta:t?meta(t):null})}
  if(path.startsWith('/stream/'))return send({streams:[{name:'Local',url:origin+'/clip.mp4'}]});
  if(path==='/clip.mp4'){res.setHeader('content-type','video/mp4');return res.end(readFileSync(join(root,'.runtime/film.mp4')))}
  res.statusCode=404;res.end();
});
await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));

const state=mkdtempSync(join(tmpdir(),'fubol-compare-'));
// A minimal environment: nothing from this shell (tokens, storage) reaches them.
const base=Object.fromEntries(['PATH','Path','SystemRoot','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const offline='--import '+pathToFileURL(join(import.meta.dirname,'offline.mjs')).href;
const apps={
  original:{port:3122,cwd:web,args:[join(web,'node_modules/next/dist/bin/next'),'start','-p','3122','-H','127.0.0.1'],env:{NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',FUBOL_DATA_DIR:state,FUBOL_OPEN_ACCESS:'1',FUBOL_NO_DEFAULT_ADDONS:'1',FUBOL_NO_DEFAULT_SOURCES:'1',FUBOL_ALLOW_PRIVATE_SOURCES:'1',FUBOL_INSECURE_COOKIES:'1'}},
  blood:{port:3121,cwd:root,args:[join(root,'server.mjs')],env:{FUBOL_DEMO_PORT:'3121',FUBOL_DEMO_HLS:process.env.FUBOL_DEMO_HLS??''}},
};
const stats=pid=>{
  const run=spawnSync('powershell',['-NoProfile','-Command',`$p=Get-Process -Id ${pid}; "$($p.WorkingSet64) $($p.TotalProcessorTime.TotalMilliseconds)"`],{encoding:'utf8'});
  const [memory,cpu]=run.stdout.trim().replaceAll(',','.').split(/\s+/).map(Number);
  return{mb:Math.round(memory/1048576),cpuMs:Math.round(cpu)};
};
const median=list=>[...list].sort((a,b)=>a-b)[Math.floor(list.length/2)];
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
const browser=await chromium.launch({channel:process.env.FUBOL_BROWSER||'chrome'});
const report={runs:RUNS};
try{
  for(const [name,app] of Object.entries(apps)){
    const origin='http://127.0.0.1:'+app.port,began=performance.now();
    const child=spawn(process.execPath,app.args,{cwd:app.cwd,env:{...base,...app.env,NODE_OPTIONS:offline},stdio:'ignore',windowsHide:true});
    try{
      let up=false;
      for(let i=0;i<300&&!up;i++){try{up=(await fetch(origin+'/api/health')).ok}catch{await pause(100)}}
      if(!up)throw Error(name+' did not start');
      const out={startMs:Math.round(performance.now()-began),idle:stats(child.pid).mb};
      if(name==='original'){
        const added=await fetch(origin+'/api/admin/addons',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({url:'http://127.0.0.1:'+mock.address().port+'/manifest.json',kind:'vod'})});
        if(!added.ok)throw Error('add-on refused: '+added.status);
        // It lists titles by kind from a metadata add-on too.
        await fetch(origin+'/api/admin/addons',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({url:'http://127.0.0.1:'+mock.address().port+'/manifest.json?meta',kind:'meta'})});
      }
      const load=async(path,wait)=>{
        const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'}),page=await context.newPage();
        await context.route(url=>!['127.0.0.1','localhost'].includes(url.hostname),route=>route.abort());
        const session=await context.newCDPSession(page);
        await session.send('Network.enable');await session.send('Performance.enable');
        let requests=0,bytes=0;
        session.on('Network.requestWillBeSent',()=>requests++);
        session.on('Network.loadingFinished',e=>bytes+=e.encodedDataLength);
        const start=performance.now();
        await page.goto(origin+path);
        await page.getByText(wait,{exact:false}).first().waitFor({timeout:30000});
        const shownMs=performance.now()-start;
        await page.waitForLoadState('networkidle');
        const timing=await page.evaluate(()=>({fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??0,load:performance.getEntriesByType('navigation')[0].loadEventEnd}));
        const metrics=Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
        await context.close();
        return{shownMs,fcp:timing.fcp,load:timing.load,requests,kb:bytes/1024,scriptMs:metrics.ScriptDuration*1000,taskMs:metrics.TaskDuration*1000,heapMb:metrics.JSHeapUsedSize/1048576};
      };
      for(const [page,path,wait] of [['home','/','Órbita'],['search','/buscar?q=deriva','A la deriva']]){
        try{
          await load(path,wait);
          const before=stats(child.pid).cpuMs,all=[];
          for(let i=0;i<RUNS;i++)all.push(await load(path,wait));
          out[page]=Object.fromEntries(Object.keys(all[0]).map(k=>[k,Math.round(median(all.map(r=>r[k]))*10)/10]));
          out[page].serverCpuMsPerLoad=Math.round((stats(child.pid).cpuMs-before)/RUNS);
        }catch(error){out[page]={unavailable:error.message.split('\n')[0]}}
      }
      out.afterMb=stats(child.pid).mb;
      report[name]=out;
    }finally{child.kill();await pause(300)}
  }
}finally{
  await browser.close();mock.close();
  rmSync(state,{recursive:true,force:true});
}
console.log(JSON.stringify(report,null,1));
writeFileSync(join(root,'evidence/compare-web.json'),JSON.stringify(report,null,1)+'\n');

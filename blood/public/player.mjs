const $=s=>document.querySelector(s);
function clock(sec){return Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0')}
const hlsLib=()=>window.Hls?Promise.resolve(window.Hls):new Promise((ok,no)=>{
  const script=document.createElement('script');script.src='/hls.js';script.onload=()=>ok(window.Hls);script.onerror=no;document.head.append(script);
});
export async function mount(core,prefs,api,msg){
  const v=$('video'),{id,type,episode}=$('.watch').dataset,live=type==='live',own=id==='local';
  const base={id,episode:Number(episode)},key=id+':'+episode;
  const state=t=>$('#state').textContent=t;
  const call=(op,fields)=>core(op,fields);
  let sources=[],copy=0,hls,version=0,failed=false,localURL,first=0,waiting=0,stalls=[],guard;
  let position=prefs['progress:'+key]?.position||0,last=0;
  let offset=0,es=[],en=[],custom=null,cues=[],active='',language=localStorage.getItem('fubol-demo-language')||'es';
  if(!['es','en','dual','off'].includes(language))language='es';
  const parse=text=>JSON.parse(call('cues',{text}));
  function paint(){
    const now=v.currentTime*1000-offset;
    const next=cues.filter(c=>c.start<=now&&c.end>now).map(c=>c.text).join('\n');
    if(next!==active){$('#captions').textContent=next;active=next}
  }
  function adjust(ms,save=true){
    offset=Number(call('offset',{x:Math.round(ms)}));$('#offset').textContent=(offset>0?'+':'')+offset+' ms';paint();
    if(save&&!own&&!custom)api('/api/subtitles/sync',{...base,offsetMs:offset,lang:language}).catch(()=>msg('No se guardó el desfase.'));
  }
  function renderTrack(){
    $('#lang').value=language;
    cues=language==='off'?[]:custom??(language==='dual'?[...es,...en].sort((a,b)=>a.start-b.start):language==='en'?en:es);
    adjust(custom?0:prefs['sync:'+key+':'+language]?.offsetMs||0,false);
    const transcript=$('#transcript');transcript.replaceChildren();
    for(const cue of cues.slice(0,500)){
      const b=document.createElement('button');b.textContent=clock(cue.start/1000)+' · '+cue.text;
      b.onclick=()=>seek((cue.start+offset)/1000);transcript.append(b);
    }
    paint();
  }
  async function tracks(){
    if(!own){
      const read=lang=>fetch('/api/subtitles/proxy?kind='+type+'&lang='+lang,{signal:AbortSignal.timeout(5000)}).then(r=>{if(!r.ok)throw Error();return r.text()}).then(parse).catch(()=>[]);
      [es,en]=await Promise.all([read('es'),read('en')]);
      if(!es.length||!en.length)$('#sync').textContent='Una pista no está disponible. Podés abrir un archivo local.';
    }
    renderTrack();
  }
  $('#lang').onchange=e=>{language=e.target.value;localStorage.setItem('fubol-demo-language',language);custom=null;renderTrack()};
  $('#subs').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      if(file.size>196608)throw Error();
      const parsed=parse(await file.text());if(!parsed.length)throw Error();
      custom=parsed;language='es';renderTrack();$('#sync').textContent='Usando el archivo local. No se sube al servidor.';
    }catch{$('#sync').textContent='No pudimos leer los subtítulos. Usá SRT o VTT de hasta 192 KiB.'}
  };
  document.querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>adjust(offset+Number(b.dataset.shift)));
  $('#reset').onclick=()=>adjust(0);
  $('#align').onclick=async()=>{
    const f=$('#subs').files[0];
    if(!custom||!f||!es.length){$('#sync').textContent='Necesitás un archivo en español y una referencia del mismo video.';return}
    const ref=await fetch('/api/subtitles/proxy?kind='+type+'&lang=es').then(r=>r.text());
    const answer=call('align',{text:await f.text(),query:ref});
    if(answer==='unknown'){$('#sync').textContent='No hay suficientes frases coincidentes. Ajustá a mano.';return}
    adjust(Number(answer));$('#sync').textContent='Sincronizado por frases coincidentes.';
  };
  const startTracks=tracks();
  function seek(to){
    if(!Number.isFinite(v.duration))return;
    v.currentTime=Number(call('seek',{x:Math.round(to*1000),y:Math.round(v.duration*1000)}))/1000;
    paint();
  }
  function save(force){
    if(live||own||!Number.isFinite(v.duration)||!v.duration||v.readyState===0||(!force&&Date.now()-last<15000))return;
    last=Date.now();position=v.currentTime;
    api('/api/progress',{...base,position,duration:v.duration}).catch(()=>msg('No se pudo guardar el avance.'));
  }
  function fail(n){
    if(n!==version||failed)return;failed=true;clearTimeout(guard);
    if(copy+1<sources.length){open(copy+1);return}
    state('No se pudo reproducir esta copia.');$('#retry').hidden=false;
  }
  async function open(index){
    const n=++version;
    copy=index;failed=false;clearTimeout(guard);first=waiting=0;stalls=[];
    hls?.destroy();hls=undefined;
    v.onerror=null;v.pause();v.removeAttribute('src');v.load();
    const source=sources[index];
    if(!source)return fail(n);
    state('Conectando a '+source.name+'…');$('#retry').hidden=true;
    v.onerror=()=>fail(n);
    guard=setTimeout(()=>fail(n),12000);
    v.onloadedmetadata=()=>{if(n===version&&!live&&position>0)seek(position)};
    v.oncanplay=()=>{
      clearTimeout(guard);state(source.name+(live&&index===1?' · Video de respaldo, no es en vivo':''));
    };
    try{
      if(source.kind==='hls'&&!v.canPlayType('application/vnd.apple.mpegurl')){
        const Hls=await hlsLib();if(n!==version)return;
        if(!Hls?.isSupported())return fail(n);
        hls=new Hls({capLevelToPlayerSize:true,liveSyncDurationCount:2,maxLiveSyncPlaybackRate:1,maxBufferLength:16});
        hls.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal)fail(n)});
        hls.attachMedia(v);hls.loadSource(source.url);
      }else v.src=source.url;
      if(live){v.muted=true;$('#mute').textContent='Activar sonido';v.play().catch(()=>{})}
    }catch{fail(n)}
  }
  async function boot(){
    if(own){state('Elegí un MP4 o WebM de tu dispositivo.');return}
    try{
      const path=live?'/api/live/session?channel='+id:'/api/vod/streams?id='+id+'&episode='+episode;
      sources=(await api(path)).sources;await open(0);
    }catch{state('La biblioteca no respondió.');$('#retry').hidden=false}
  }
  if(own)$('#file').onchange=event=>{
    const f=event.target.files[0];if(!f)return;
    if(localURL)URL.revokeObjectURL(localURL);
    localURL=URL.createObjectURL(f);position=0;sources=[{kind:'mp4',url:localURL,name:'Video local'}];open(0);
  };
  $('#retry').onclick=()=>own?open(0):boot();
  $('#play').onclick=()=>v.paused?v.play().catch(()=>state('Tocá Reintentar o elegí un video compatible.')):v.pause();
  v.onclick=()=>$('#play').click();
  $('#mute').onclick=()=>{v.muted=!v.muted;$('#mute').textContent=v.muted?'Activar sonido':'Silenciar'};
  $('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('#screen').requestFullscreen?.()??v.webkitEnterFullscreen?.();
  if(live){
    $('#switch').onclick=()=>open((copy+1)%sources.length);
    $('#edge').onclick=()=>{if(copy)open(0);else if(v.seekable.length)v.currentTime=Math.max(v.seekable.start(0),v.seekable.end(v.seekable.length-1)-4)};
  }
  document.querySelectorAll('[data-jump]').forEach(b=>b.onclick=()=>seek(v.currentTime+Number(b.dataset.jump)));
  $('#time').oninput=e=>seek(Number(e.target.value));
  v.ontimeupdate=()=>{
    if(Number.isFinite(v.duration))$('#time').max=v.duration;
    $('#time').value=v.currentTime;
    $('#clock').textContent=clock(v.currentTime);paint();
    if(!v.paused)save(false);
  };
  v.onplay=()=>$('#play').textContent='Pausar';
  v.onpause=()=>{$('#play').textContent='Reproducir';waiting=0;clearTimeout(guard);save(true)};
  v.onwaiting=()=>{if(live&&first&&!v.paused&&!waiting){waiting=Date.now();guard=setTimeout(()=>fail(version),10000)}};
  v.onplaying=()=>{
    const now=Date.now();clearTimeout(guard);if(!first)first=now;
    if(waiting&&now-waiting>=1200){
      stalls.push({at:now,ms:now-waiting});stalls=stalls.filter(s=>now-s.at<=120000);
      const verdict=call('stall',{x:stalls.length,y:stalls.reduce((n,s)=>n+s.ms,0),z:now-first,ready:copy+1<sources.length});
      if(verdict==='switch')fail(version);
      else if(hls)hls.config.liveSyncDurationCount=Math.min(5,2+stalls.length);
    }
    waiting=0;
  };
  document.addEventListener('keydown',e=>{
    if(e.target.closest('input,select,button,textarea,a,summary')||e.ctrlKey||e.altKey||e.metaKey)return;
    if([' ','Enter','k'].includes(e.key))$('#play').click();
    else if(['ArrowLeft','ArrowRight'].includes(e.key))seek(v.currentTime+(e.key==='ArrowLeft'?-5:5));
    else if(e.key==='m')$('#mute').click();
    else if(e.key==='f')$('#full').click();
    else return;
    e.preventDefault();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)save(true)});
  window.addEventListener('pagehide',()=>{
    save(true);
    if(live)api('/api/live/qoe',{stalls:stalls.length,copy}).catch(()=>{});
    if(localURL)URL.revokeObjectURL(localURL);
    hls?.destroy();
  });
  await Promise.all([boot(),startTracks]);
}

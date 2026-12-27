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
  let offset=0,es=[],en=[],custom=null,cues=[],active='',raw={es:'',en:'',custom:''},aligned={},generation=0,loading=0,available=[],used={},language=localStorage.getItem('fubol-language:'+key)||localStorage.getItem('fubol-demo-language')||'es';
  if(!['es','en','dual','off'].includes(language))language='es';
  const parse=text=>JSON.parse(call('cues',{text}));
  // One alignment per track; the manual shift is added on top of it.
  const cuesFor=track=>{
    const a=aligned[track];
    return a?JSON.parse(call('retime',{text:raw[track],x:a.num,y:a.den,query:JSON.stringify(a.segments)})):parse(raw[track]);
  };
  const shown=()=>custom?['custom']:language==='dual'?['es','en']:language==='off'?[]:[language];
  const optOut=track=>'fubol-noauto:'+key+':'+track+':'+(used[track]||'file');
  const SOURCES={embedded:'Incluida en el video',provider:'Proveedor',library:'Biblioteca',made:'Creada escuchando (puede tener errores)'};
  // A manual shift belongs to the title, the language and where the track came from.
  const origin=()=>(language==='dual'?['es','en']:[language==='en'?'en':'es']).map(l=>used[l]||'library').join('+');
  const offsetKey=()=>'sync:'+key+':'+language+':'+origin();
  function paint(){
    const now=v.currentTime*1000-offset;
    const next=cues.filter(c=>c.start<=now&&c.end>now).map(c=>c.text).join('\n');
    if(next!==active){$('#captions').textContent=next;active=next}
  }
  // Which timings a manual shift was made against: the alignment of each shown track.
  const basis=()=>shown().map(track=>{
    const a=aligned[track];
    return a?[a.num,a.den,...a.segments.flatMap(s=>[s.from,s.offset])].join('.'):'';
  }).join('|').slice(0,600).replace(/^\|+$/,'');
  function adjust(ms,save=true){
    offset=Number(call('offset',{x:Math.round(ms)}));$('#offset').textContent=(offset>0?'+':'')+offset+' ms';paint();
    if(save&&!own&&!custom){
      const value={offsetMs:offset,lang:language,on:basis(),source:origin()};
      prefs[offsetKey()]=value;
      api('/api/subtitles/sync',{...base,...value}).catch(()=>msg('No se guardó el desfase.'));
    }
  }
  function renderTrack(){
    $('#lang').value=language;
    if(!custom){es=cuesFor('es');en=cuesFor('en')}
    cues=language==='off'?[]:custom?cuesFor('custom'):language==='dual'?[...es,...en].sort((a,b)=>a.start-b.start):language==='en'?en:es;
    active=null;
    const saved=prefs[offsetKey()];
    // A shift made on other timings would be wrong here, so it waits for them.
    adjust(!custom&&saved&&(saved.on||'')===basis()?saved.offsetMs:0,false);
    const transcript=$('#transcript');transcript.replaceChildren();
    for(const cue of cues.slice(0,500)){
      const b=document.createElement('button');b.textContent=clock(cue.start/1000)+' · '+cue.text;
      b.onclick=()=>seek((cue.start+offset)/1000);transcript.append(b);
    }
    paint();
  }
  const query=()=>'id='+id+'&episode='+(base.episode||1);
  // Per language: the chosen source if it has it, else the best verified one.
  async function load(chosen){
    const run=++loading;
    generation++;discard();
    await Promise.all(['es','en'].map(async lang=>{
      const found=available.filter(t=>t.lang===lang);
      const pick=found.find(t=>t.source===chosen)??Object.keys(SOURCES).map(s=>found.find(t=>t.source===s&&t.verified)).find(Boolean);
      const body=pick?await fetch('/api/subtitles/proxy?'+query()+'&lang='+lang+'&source='+pick.source,{signal:AbortSignal.timeout(30000)}).then(r=>r.ok?r.text():'').catch(()=>''):'';
      if(run!==loading)return;
      raw[lang]=body;used[lang]=pick?.source;delete aligned[lang];
    }));
    if(run!==loading)return;
    if(!raw.es||!raw.en)$('#sync').textContent='Una pista no está disponible. Podés abrir un archivo local.';
    renderTrack();
    $('#source').value=used[language==='en'?'en':'es']??'';
    if(!live)await autosync(false);
  }
  async function tracks(){
    if(own){renderTrack();return}
    let canListen=false;
    try{({tracks:available,canListen}=await api('/api/subtitles/tracks?'+query(),undefined,'GET',60000))}catch{available=[]}
    $('#make').hidden=!canListen||['es','en'].every(l=>available.some(t=>t.lang===l));
    $('#source').replaceChildren();
    for(const source of Object.keys(SOURCES)){
      const langs=available.filter(t=>t.source===source);
      if(!langs.length)continue;
      const option=document.createElement('option');option.value=source;
      option.textContent=SOURCES[source]+(langs.every(t=>t.verified)?'':' (sin verificar)');
      $('#source').append(option);
    }
    await load(localStorage.getItem('fubol-source:'+key));
  }
  // Listening takes a while: ask again until it is done.
  const waits=()=>new Promise(ok=>setTimeout(ok,4000));
  $('#make').onclick=async()=>{
    const lang=language==='en'?'en':'es';
    $('#make').disabled=true;$('#sync').textContent='Escuchando el video para escribir los subtítulos…';
    try{
      let answer;
      do{answer=await api('/api/subtitles/make',{...base,lang});if(answer.status==='listening')await waits()}while(answer.status==='listening');
      if(answer.status!=='ok')throw Error();
      $('#sync').textContent='Subtítulos creados. Pueden tener errores.';
      await tracks();
    }catch{$('#sync').textContent='No pude crear los subtítulos.'}
    $('#make').disabled=false;
  };
  $('#source').onchange=e=>{
    localStorage.setItem('fubol-source:'+key,e.target.value);
    custom=null;$('#sync').textContent='';discard();load(e.target.value);
  };
  // Audio of a file on this device, decoded and measured here. Nothing is uploaded.
  async function localSync(text){
    const file=$('#file')?.files[0];
    if(!file)throw Error('file');
    if(file.size>300*1024*1024)throw Error('size');
    const [{aligner},wasm]=await Promise.all([import('./sync.mjs'),fetch('/fubol.wasm').then(r=>r.arrayBuffer())]);
    const align=await aligner(wasm);
    // The duration is unknown until the metadata arrives.
    if(v.readyState<1)await new Promise((ok,no)=>{v.addEventListener('loadedmetadata',ok,{once:true});setTimeout(()=>no(Error('metadata')),15000)});
    if(v.duration>3*3600)throw Error('long');
    const audio=await new OfflineAudioContext(1,1,16000).decodeAudioData(await file.arrayBuffer());
    // All channels mixed: in surround files the dialogue is not in the first one.
    const channels=Array.from({length:audio.numberOfChannels},(_,n)=>audio.getChannelData(n)),pcm=new Int16Array(audio.length);
    for(let i=0;i<pcm.length;i++){
      let sum=0;for(const channel of channels)sum+=channel[i];
      pcm[i]=Math.max(-32768,Math.min(32767,sum/channels.length*32767));
    }
    const answer=align.sync(align.levels(new Uint8Array(pcm.buffer)),text);
    // Same rule as the server: a claimed cut is never applied unasked.
    return answer.status==='ok'&&answer.segments.length>1?{status:'unconfirmed',proposal:answer}:answer;
  }
  const describe=a=>{
    const s=v=>(v>0?'+':'')+(v/1000).toLocaleString('es-AR',{maximumFractionDigits:2})+' s';
    const speed=a.num===a.den?'':', velocidad corregida';
    return a.segments.length>1?a.segments.length+' tramos corregidos'+speed:'corrección de '+s(a.segments[0].offset)+speed;
  };
  // The last alignment of this exact text, for when it cannot be asked again:
  // without it a saved manual shift would have nothing to sit on.
  const kept=track=>'fubol-aligned:'+key+':'+track+':'+(used[track]||'file');
  const stamp=text=>{let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);return h>>>0};
  const read=(name,track)=>{
    try{const saved=JSON.parse(localStorage.getItem(name));return saved?.text===stamp(raw[track])?saved.answer:null}catch{return null}
  };
  // Without the server there is no one to check a cut, so only a plain shift is
  // brought back; a file of another video on this device never is.
  const recall=track=>{
    const answer=own?null:read(kept(track),track);
    return answer?.segments.length===1?answer:null;
  };
  // Cuts the viewer asked for, kept apart from what the aligner applied itself.
  const accepted=track=>'fubol-accepted:'+key+':'+track+':'+(used[track]||'file')+(own?':'+$('#file')?.files[0]?.name+':'+$('#file')?.files[0]?.size:'');
  const shape=a=>JSON.stringify([a.num,a.den,a.segments]);
  // Corrections the aligner would not apply by itself; the viewer may try them.
  const proposals=new Map();
  const discard=()=>{proposals.clear();$('#propose').hidden=true};
  $('#propose').onclick=()=>{
    for(const [track,answer] of proposals){
      aligned[track]=answer;
      localStorage.setItem(accepted(track),JSON.stringify({text:stamp(raw[track]),answer}));
    }
    discard();renderTrack();adjust(0);
    $('#sync').textContent='Corrección aplicada sin confirmar. Si quedó peor, tocá Restablecer.';
  };
  // Never replaces timing unless the aligner is confident about the whole track.
  async function autosync(asked){
    const wanted=shown(),run=++generation,lines=[];
    discard();
    if(!wanted.length)return;
    for(const track of wanted){
      const name={es:'Español',en:'Inglés',custom:'Archivo'}[track];
      // Tracks that travel inside the file already match it.
      if(!asked&&(localStorage.getItem(optOut(track))||used[track]==='embedded'||used[track]==='made'))continue;
      if(!raw[track]){if(asked)lines.push(name+': sin pista.');continue}
      localStorage.removeItem(optOut(track));
      $('#sync').textContent='Escuchando el audio para sincronizar…';
      let answer;
      try{
        const ask=()=>api('/api/subtitles/autosync',{...base,...(track==='custom'?{lang:'es',text:raw.custom}:{lang:track,source:used[track]})},'POST',60000);
        answer=own?await localSync(raw[track]):await ask();
        while(answer.status==='listening'&&run===generation){
          $('#sync').textContent='El audio solo no alcanza: escuchando lo que se dice…';
          await waits();answer=await ask();
        }
      }catch{answer=recall(track)??{status:'error'}}
      if(run!==generation)return;
      // A proposal the viewer already accepted for this exact text stays accepted.
      if(answer.status==='unconfirmed'){
        const chosen=read(accepted(track),track);
        if(chosen&&shape(chosen)===shape(answer.proposal))answer={...chosen,status:'ok'};
      }
      if(answer.status==='ok'){
        const already=answer.num===answer.den&&answer.segments.length===1&&Math.abs(answer.segments[0].offset)<150;
        aligned[track]=already?undefined:answer;
        localStorage.setItem(kept(track),JSON.stringify({text:stamp(raw[track]),answer}));
        renderTrack();if(asked)adjust(0);
        lines.push(name+(already?': ya estaba sincronizado.':': sincronizado con el audio ('+describe(answer)+').'));
      }else if(answer.status==='unconfirmed'){
        lines.push(name+': parece que este video tiene una escena de más o de menos ('+describe(answer.proposal)+'). No lo pude confirmar y dejé los tiempos como estaban.');
        proposals.set(track,answer.proposal);
      }else lines.push(name+': no pude sincronizar con seguridad, dejé los tiempos como estaban.');
    }
    if(lines.length)$('#sync').textContent=lines.join(' ');
    $('#propose').hidden=!proposals.size;
  }
  $('#lang').onchange=e=>{
    language=e.target.value;localStorage.setItem('fubol-demo-language',language);localStorage.setItem('fubol-language:'+key,language);
    custom=null;generation++;$('#sync').textContent='';discard();renderTrack();
    $('#source').value=used[language==='en'?'en':'es']??'';
    if(!own&&!live)autosync(false);
  };
  $('#subs').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      if(file.size>196608)throw Error();
      // Old files are often not UTF-8.
      const bytes=await file.arrayBuffer();let text;
      const [a,b]=new Uint8Array(bytes),wide=a===255&&b===254?'utf-16le':a===254&&b===255?'utf-16be':'';
      try{text=new TextDecoder(wide||'utf-8',{fatal:true}).decode(bytes)}catch{text=new TextDecoder('windows-1252').decode(bytes)}
      if(new TextEncoder().encode(text).length>196608)throw Error();
      const parsed=parse(text);if(!parsed.length)throw Error();
      custom=parsed;raw.custom=text;delete aligned.custom;generation++;discard();language='es';renderTrack();
      $('#sync').textContent=own?'Usando tu archivo. Nada sale de este dispositivo.':'Usando tu archivo. Si lo sincronizás, el texto se envía a tu servidor local.';
    }catch{$('#sync').textContent='No pudimos leer los subtítulos. Usá SRT o VTT de hasta 192 KiB.'}
  };
  document.querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>{
    // A nudge on an unaligned track means the viewer is syncing it by hand.
    const byHand=shown().filter(track=>!aligned[track]);
    if(byHand.length){generation++;$('#sync').textContent='';for(const track of byHand)localStorage.setItem(optOut(track),'1')}
    adjust(offset+Number(b.dataset.shift));
  });
  $('#reset').onclick=()=>{
    generation++;discard();
    for(const track of shown()){
      delete aligned[track];localStorage.setItem(optOut(track),'1');
      localStorage.removeItem(accepted(track));localStorage.removeItem(kept(track));
    }
    renderTrack();adjust(0);$('#sync').textContent='Volviste a los tiempos originales del archivo.';
  };
  $('#autosync').onclick=()=>autosync(true);
  const startTracks=tracks();
  let jumped;
  function seek(to){
    if(!Number.isFinite(v.duration))return;
    // Where a far jump began, to undo it.
    if(Math.abs(to-v.currentTime)>20)jumped=v.currentTime;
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
  // Only offered when the stream really has more than one.
  function choices(){
    const fill=(select,list)=>{
      if(!select)return;
      select.hidden=list.length<2;
      select.replaceChildren(...list.map(([value,text])=>new Option(text,value)));
    };
    const quality=$('#quality'),audio=$('#audio');
    const levels=hls?.levels??[];
    // Two bitrates of one size, or a stream that names no size, show the bitrate.
    const size=l=>l.height?l.height+'p':Math.round(l.bitrate/1000)+' kb/s';
    const label=l=>levels.filter(other=>size(other)===size(l)).length>1?size(l)+' · '+Math.round(l.bitrate/1000)+' kb/s':size(l);
    const chosen=quality?.value;
    fill(quality,levels.length>1?[[-1,'Calidad automática'],...levels.map((l,i)=>[i,label(l)])]:[]);
    if(chosen&&[...quality?.options??[]].some(o=>o.value===chosen))quality.value=chosen;
    const tracks=hls?.audioTracks??[];
    fill(audio,tracks.map((t,i)=>[i,{es:'Audio en español',en:'Audio en inglés'}[t.lang]??t.name]));
    if(tracks.length<2)return;
    const wanted=tracks.findIndex(t=>t.lang===localStorage.getItem('fubol-audio:'+key));
    if(wanted>=0&&wanted!==hls.audioTrack)hls.audioTrack=wanted;
    audio.value=String(wanted>=0?wanted:Math.max(0,hls.audioTrack));
  }
  const rate=()=>{const stored=Number(localStorage.getItem('fubol-speed'));return!live&&stored>=.75&&stored<=2?stored:1};
  function speed(value){
    v.playbackRate=v.defaultPlaybackRate=value;localStorage.setItem('fubol-speed',value);$('#speed').value=String(value);
  }
  async function open(index){
    const n=++version;
    copy=index;failed=false;clearTimeout(guard);first=waiting=0;stalls=[];
    hls?.destroy();hls=undefined;choices();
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
      // hls.js even where the browser plays HLS itself: only it offers the
      // quality and audio choices.
      const native=source.kind==='hls'&&v.canPlayType('application/vnd.apple.mpegurl');
      const Hls=source.kind==='hls'?await hlsLib().catch(()=>null):null;if(n!==version)return;
      if(source.kind==='hls'&&Hls?.isSupported()){
        hls=new Hls({capLevelToPlayerSize:true,liveSyncDurationCount:2,maxLiveSyncPlaybackRate:1,maxBufferLength:16});
        hls.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal)fail(n)});
        hls.on(Hls.Events.MANIFEST_PARSED,()=>choices());
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED,()=>choices());
        hls.attachMedia(v);hls.loadSource(source.url);
      }else if(source.kind==='hls'&&!native)return fail(n);
      else v.src=source.url;
      v.playbackRate=v.defaultPlaybackRate=rate();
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
  // A tap plays or pauses; two taps on a side jump ten seconds.
  let tap,finger;
  v.onpointerdown=e=>finger=e.pointerType;
  v.onclick=e=>{
    if((e.pointerType||finger)!=='touch'||live)return $('#play').click();
    const box=v.getBoundingClientRect(),at=(e.clientX-box.left)/box.width,side=at<.33?-1:at>.67?1:0;
    const again=tap&&side&&tap.side===side;
    if(tap)clearTimeout(tap.timer);
    if(again){tap.timer=setTimeout(()=>tap=undefined,300);seek(v.currentTime+side*10);return}
    tap={side,timer:setTimeout(()=>{tap=undefined;$('#play').click()},300)};
  };
  if(!live){$('#speed').value=String(rate());$('#speed').onchange=e=>speed(Number(e.target.value))}
  if($('#quality'))$('#quality').onchange=e=>{if(hls)hls.nextLevel=Number(e.target.value)};
  if($('#audio'))$('#audio').onchange=e=>{
    if(!hls)return;
    hls.audioTrack=Number(e.target.value);localStorage.setItem('fubol-audio:'+key,hls.audioTracks[hls.audioTrack]?.lang??'');
  };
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
    if(e.target.closest('input,select,button,textarea,a,summary')||e.altKey)return;
    if(e.ctrlKey||e.metaKey){
      if(e.key!=='z'||jumped===undefined)return;
      seek(jumped);
    }
    else if([' ','Enter','k'].includes(e.key))$('#play').click();
    else if(['ArrowLeft','ArrowRight'].includes(e.key))seek(v.currentTime+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?60:10));
    else if(['ArrowUp','ArrowDown'].includes(e.key))v.volume=Math.min(1,Math.max(0,v.volume+(e.key==='ArrowUp'?.1:-.1)));
    else if(!live&&/^[0-9]$/.test(e.key)&&Number.isFinite(v.duration))seek(v.duration*Number(e.key)/10);
    else if(e.key==='c'){
      const last=localStorage.getItem('fubol-shown')||'es';
      if(language!=='off')localStorage.setItem('fubol-shown',language);
      $('#lang').value=language==='off'?last:'off';$('#lang').onchange({target:$('#lang')});
    }
    else if(e.key==='p')$('#pip').click();
    else if(e.key==='n'&&nextEpisode)location.assign(nextEpisode.href);
    else if(e.key==='x'&&upNext){clearTimeout(upNext);upNext=0;state('Te quedás en este capítulo.')}
    else if(e.key==='m')$('#mute').click();
    else if(!live&&(e.key==='<'||e.key==='>')){
      const steps=[.75,1,1.25,1.5,2],at=steps.indexOf(rate());
      speed(steps[Math.min(steps.length-1,Math.max(0,at+(e.key==='<'?-1:1)))]);
    }
    else if(e.key==='a'&&$('#audio')&&!$('#audio').hidden){const a=$('#audio');a.selectedIndex=(a.selectedIndex+1)%a.options.length;a.onchange({target:a})}
    else if(e.key==='f')$('#full').click();
    else if(e.key==='['||e.key===']')document.querySelector('[data-shift="'+(e.key==='['?-100:100)+'"]')?.click();
    else return;
    e.preventDefault();
  });
  const nextEpisode=document.querySelector('#next');
  let upNext=0;
  v.onended=()=>{
    if(!nextEpisode)return;
    state('El próximo capítulo empieza en 8 segundos. X para quedarte.');
    upNext=setTimeout(()=>location.assign(nextEpisode.href),8000);
  };
  // Going back into the episode means staying.
  const stay=()=>{clearTimeout(upNext);upNext=0};
  v.addEventListener('seeking',stay);v.addEventListener('play',stay);
  const size=$('#size');
  const resize=()=>{$('#captions').dataset.size=size.value;localStorage.setItem('fubol-size',size.value)};
  size.value=localStorage.getItem('fubol-size')||'normal';resize();size.onchange=resize;
  document.addEventListener('visibilitychange',()=>{if(document.hidden)save(true)});
  window.addEventListener('pagehide',()=>{
    save(true);
    if(live)api('/api/live/qoe',{stalls:stalls.length,copy}).catch(()=>{});
    if(localURL)URL.revokeObjectURL(localURL);
    hls?.destroy();
  });
  await Promise.all([boot(),startTracks]);
}

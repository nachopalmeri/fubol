import {connect} from './bridge.mjs';
const $=s=>document.querySelector(s);
export async function api(path,body,method=body?'POST':'GET',wait=8000){
  const res=await fetch(path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,keepalive:method==='POST',signal:AbortSignal.timeout(wait)});
  if(!res.ok)throw Error('No pudimos completar la operación. Volvé a intentar.');
  return res.json();
}
const msg=text=>$('#notice').textContent=text;
// Poster rows: a button for what does not fit, arrows for keyboard and remote.
function rows(){
  const list=[...document.querySelectorAll('.row')];
  const fit=()=>{
    for(const row of list){
      const shelf=row.querySelector('.shelf');
      row.querySelector('.more:not(.back)').hidden=shelf.scrollLeft+shelf.clientWidth>=shelf.scrollWidth-4;
      row.querySelector('.back').hidden=shelf.scrollLeft<=4;
    }
  };
  for(const row of list){
    const shelf=row.querySelector('.shelf');
    for(const button of row.querySelectorAll('.more'))button.onclick=()=>shelf.scrollBy({left:shelf.clientWidth*(button.matches('.back')?-.8:.8),behavior:'smooth'});
    shelf.onscroll=fit;
  }
  addEventListener('resize',fit);fit();
  document.addEventListener('keydown',e=>{
    const card=e.target.closest?.('.shelf article');
    if(!card||!e.key.startsWith('Arrow')||e.ctrlKey||e.altKey||e.metaKey)return;
    const cards=[...card.parentElement.children],at=cards.indexOf(card);
    let next;
    if(e.key==='ArrowLeft')next=cards[at-1];
    else if(e.key==='ArrowRight')next=cards[at+1];
    else{
      const shelves=[...document.querySelectorAll('.shelf')];
      const other=shelves[shelves.indexOf(card.parentElement)+(e.key==='ArrowDown'?1:-1)];
      next=other?.children[Math.min(at,other.children.length-1)];
    }
    if(!next)return;
    e.preventDefault();next.querySelector('a').focus();
  });
}
// Typing anywhere searches. Not on a player, where letters are controls.
function typing(){
  const box=document.querySelector('input[name=q]');
  if(box){box.focus();box.setSelectionRange(box.value.length,box.value.length);return}
  let typed='',pending;
  document.addEventListener('keydown',event=>{
    const char=event['key'];
    if(char.length!==1||!/[\p{L}\p{N} ]/u.test(char)||event.ctrlKey||event.altKey||event.metaKey)return;
    if(document.querySelector('video')||!document.querySelector('a[href="/buscar"]')||event.target.closest('input,select,textarea,button,summary'))return;
    if(!typed&&char===' ')return;
    event.preventDefault();typed+=char;clearTimeout(pending);
    pending=setTimeout(()=>location.assign('/buscar?q='+encodeURIComponent(typed)),450);
  });
}
async function run(){
  const [core,view]=await Promise.all([fetch('/fubol.wasm').then(r=>r.arrayBuffer()).then(connect),api('/api/view')]);
  const {prefs,ready,scope,role,library=[]}=view;
  const params=new URLSearchParams(location.search);
  const route=location.pathname,episode=Number(params.get('episode'))||1;
  const saved=Object.keys(prefs).filter(k=>k.startsWith('fav:')&&prefs[k]).map(k=>k.slice(4));
  // id=minutes left
  const active=Object.entries(prefs).filter(([k,p])=>k.startsWith('progress:')&&p.position>0).map(([,p])=>p.id+'='+Math.max(1,Math.round((p.duration-p.position)/60)));
  $('#root').innerHTML=core('page',{role,scope,route,library,query:route==='/buscar'?(params.get('q')||'').slice(0,100):'',ready,x:[1,2].includes(episode)?episode:1,saved:'|'+saved.join('|')+'|',flags:'|'+active.join('|')+'|'});
  document.title=($('h1')?.textContent||$('h2')?.textContent||'Inicio')+' · Fubol';
  if($('video')){const {mount}=await import('./player.mjs');await mount(core,prefs,api,msg)}
  rows();
  typing();
  document.querySelectorAll('[data-fav]').forEach(button=>button.onclick=async()=>{
    const id=button.dataset.fav;
    await api('/api/favorites',{id,saved:!saved.includes(id)});
    location.reload();
  });
  if($('#login'))$('#login').onsubmit=async e=>{e.preventDefault();await api('/api/auth/link',Object.fromEntries(new FormData(e.target)));location.assign('/')};
  if($('#logout'))$('#logout').onclick=async()=>{await api('/api/auth/logout',{});location.assign('/entrar')};
  if($('#demo'))$('#demo').onclick=async()=>{await api('/api/auth/demo',{});location.assign('/')};
  if($('#toggle'))$('#toggle').onclick=async()=>{await api('/api/admin/sources/local',{enabled:!ready},'PATCH');location.reload()};
  if($('#invite')){
    async function links(){
      const response=await api('/api/admin/links');$('#links').replaceChildren();
      for(const {code,scope} of response.links){
        const a=document.createElement('a'),button=document.createElement('button'),row=document.createElement('p');
        a.href='/f/'+code;a.textContent='Enlace local · '+scope;button.textContent='Revocar';
        button.onclick=async()=>{await api('/api/admin/links/'+code,null,'DELETE');await links()};
        row.append(a,' ',button);$('#links').append(row);
      }
    }
    $('#invite').onsubmit=async e=>{e.preventDefault();await api('/api/admin/links',Object.fromEntries(new FormData(e.target)));await links()};
    await links();
  }
  if($('[data-share]'))$('[data-share]').onclick=async()=>{
    const url=location.origin+'/live?partido=sur';
    try{await navigator.clipboard.writeText(url);msg('Enlace local copiado.')}catch{msg(url)}
  };
  if(route==='/live'){
    let last=0;
    const refresh=async()=>{
      if(document.hidden||Date.now()-last<120000)return;
      last=Date.now();
      try{
        const [schedule,channels]=await Promise.all([api('/api/live/events'),api('/api/live/channels')]);
        if(Boolean(channels.total)!==ready)return location.reload();
        if(!schedule.fixtures.length)msg('Todavía no hay partidos.');
        if(params.get('partido')&&!schedule.fixtures.some(f=>f.id===params.get('partido')))msg('El partido compartido ya no figura en la agenda.');
      }catch{msg('No se pudo actualizar. Seguís viendo la última agenda.')}
    };
    refresh();setInterval(refresh,120000);document.addEventListener('visibilitychange',refresh);
  }
}
window.addEventListener('unhandledrejection',()=>msg('Hubo un problema. Reintentá en unos segundos.'));
run().catch(()=>{msg('No se pudo abrir Fubol. Comprobá que el servidor local esté activo.');$('#again').hidden=false});

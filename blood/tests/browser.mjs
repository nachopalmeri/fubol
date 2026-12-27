// Real player in a real browser, through the same entry point as the family: port 3001.
//   PLAYWRIGHT_MODULE=<path to playwright> FUBOL_DEMO_HLS=<hls.light.min.js> node tests/browser.mjs
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {start} from '../server.mjs';
import {vtt,damage,load,display,random} from '../tools/speech.mjs';

const root=join(import.meta.dirname,'..'),runtime=join(root,'.runtime'),shots=join(root,'evidence');
mkdirSync(shots,{recursive:true});
const truth=JSON.parse(readFileSync(join(runtime,'film.truth.json')));
const mod=process.env.PLAYWRIGHT_MODULE;
const {chromium}=await import(mod?pathToFileURL(join(mod,'index.mjs')).href:'playwright');
const app=await start({port:Number(process.env.FUBOL_TEST_PORT||3001),memory:true,delay:0,hls:process.env.FUBOL_DEMO_HLS});
const browser=await chromium.launch({channel:process.env.FUBOL_BROWSER||'chrome'});
const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
const report={};
const done=text=>page.waitForFunction(t=>document.querySelector('#sync')?.textContent.includes(t),text,{timeout:60000});
const at=async ms=>{
  await page.evaluate(t=>new Promise(ok=>{const v=document.querySelector('video');v.addEventListener('seeked',()=>ok(),{once:true});v.currentTime=t}),ms/1000);
  await page.waitForTimeout(60);
  return page.locator('#captions').innerText();
};
// Checks captions around reference times: shown just after the line starts, not before it.
async function follows(lang,lines,shift=0){
  // The saved position is restored when the metadata arrives: seek after that.
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v.readyState>=2&&!v.seeking});
  await page.waitForTimeout(100);
  for(const i of lines){
    const cue=truth[lang][i],previous=truth[lang][i-1];
    assert.equal(await at(cue.start+shift+150),cue.text,lang+' line '+i+' missing');
    if(!previous||cue.start-previous.end>500)assert.notEqual(await at(cue.start+shift-200),cue.text,lang+' line '+i+' early');
  }
}
try{
  // Home: poster rows are reachable with the arrows, as with a TV remote.
  await page.goto(app.origin+'/');
  await page.waitForSelector('.shelf article a');
  const focused=()=>page.evaluate(()=>document.activeElement.querySelector('h3')?.textContent);
  await page.focus('.shelf article a');
  assert.equal(await focused(),'Órbita');
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  assert.equal(await focused(),'Horizonte');
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowLeft');
  assert.equal(await focused(),'A la deriva');
  await page.setViewportSize({width:390,height:844});
  await page.locator('.shelf').first().evaluate(el=>el.scrollTo(0,0));
  assert.ok(await page.locator('.shelf').first().evaluate(el=>el.scrollWidth>el.clientWidth),'row should scroll on a phone');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'home overflows at 390 px');
  // A row can be scrolled both ways with a mouse.
  await page.setViewportSize({width:1000,height:900});
  await page.locator('.row').first().evaluate(el=>{el.style.maxWidth='320px';dispatchEvent(new Event('resize'))});
  await page.waitForSelector('.more:not(.back)',{state:'visible'});
  await page.click('.more:not(.back)');
  await page.waitForSelector('.more.back',{state:'visible'});
  await page.click('.more.back');
  await page.waitForFunction(()=>document.querySelector('.shelf').scrollLeft<=4);
  await page.setViewportSize({width:1440,height:900});
  // Typing anywhere searches.
  await page.goto(app.origin+'/');
  await page.waitForSelector('.shelf article a');
  await page.keyboard.type('deriva',{delay:40});
  await page.waitForURL('**/buscar?q=deriva');
  // The tracks inside the video are the default and need no correction.
  await page.goto(app.origin+'/movie/orbita');
  await page.waitForFunction(()=>document.querySelector('#source')?.value==='embedded'&&document.querySelector('video').readyState>0);
  await follows('es',[3,31,88]);
  await page.selectOption('#lang','en');
  await follows('en',[4,45]);
  await page.locator('video').evaluate(()=>document.activeElement.blur());
  await page.keyboard.press(']');
  assert.equal(await page.locator('#offset').textContent(),'+100 ms');
  await page.keyboard.press('[');
  await page.selectOption('#lang','es');
  await page.selectOption('#size','huge');
  assert.equal(await page.locator('#captions').getAttribute('data-size'),'huge');
  await page.selectOption('#size','normal');
  await page.locator('video').evaluate(()=>document.activeElement.blur());
  await at(5000);
  const time=()=>page.locator('video').evaluate(v=>v.currentTime);
  await page.keyboard.press('5');await page.waitForTimeout(150);
  assert.ok(await time()>100,'5 goes to the middle');
  await page.keyboard.press('Control+z');await page.waitForTimeout(150);
  assert.ok(Math.abs(await time()-5)<2,'the far jump is undone');
  await page.keyboard.press('c');assert.equal(await page.locator('#lang').inputValue(),'off');
  await page.keyboard.press('c');assert.equal(await page.locator('#lang').inputValue(),'es');
  const began=Date.now();
  await page.selectOption('#source','library');
  // The Spanish track was cut for another edition: proposed, applied on request.
  await done('No lo pude confirmar');
  assert.notEqual(await at(truth.es[70].start+150),truth.es[70].text,'a cut must not apply itself');
  await page.click('#propose');
  await done('Corrección aplicada');
  report.firstSyncMs=Date.now()-began;
  await follows('es',[3,29,31,59,61,88]);
  await at(20000);
  await page.selectOption('#lang','en');
  await done('Inglés: sincronizado');
  const position=await page.evaluate(()=>document.querySelector('video').currentTime);
  assert.ok(Math.abs(position-20)<.2,'language change moved the video to '+position);
  await follows('en',[88,45,4,70]);
  await page.selectOption('#lang','dual');
  await done('Inglés: sincronizado');
  const both=await at(truth.es[10].start+200);
  assert.ok(both.includes(truth.es[10].text)&&both.includes(truth.en[10].text),'dual captions: '+both);
  await page.selectOption('#lang','es');
  await done('Español');
  // Manual nudge on top of the automatic alignment survives a reload.
  for(let i=0;i<3;i++)await page.click('[data-shift="100"]');
  await page.waitForTimeout(400);
  await page.reload();
  await done('Español: sincronizado');
  await page.waitForFunction(()=>document.querySelector('#offset').textContent==='+300 ms');
  await follows('es',[7,61],300);
  await page.click('#reset');
  assert.equal(await page.locator('#offset').textContent(),'0 ms');
  const raw=await at(truth.es[70].start+150);
  assert.notEqual(raw,truth.es[70].text,'reset should return the original, unsynced times');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>0);
  await page.waitForTimeout(1500);
  assert.notEqual(await at(truth.es[70].start+150),truth.es[70].text,'reset must be remembered');
  // Reset forgets the accepted cut: it is only proposed again.
  await page.click('#autosync');
  await done('No lo pude confirmar');
  assert.notEqual(await at(truth.es[70].start+150),truth.es[70].text,'reset must forget the accepted cut');
  await page.click('#propose');
  await done('Corrección aplicada');
  await follows('es',[70]);
  await page.screenshot({path:join(shots,'sync-1440.png')});
  // A file from another film is loaded and must be left alone.
  const next=random(8);let t=2000;
  const wrong=vtt(Array.from({length:90},(_,i)=>{const s=t,e=s+900+Math.round(next()*2500);t=e+200+Math.round(next()*3000);return{start:s,end:e,text:'otra película '+i}}));
  await page.setInputFiles('#subs',{name:'otra.vtt',mimeType:'text/vtt',buffer:Buffer.from(wrong)});
  await page.click('#autosync');
  await done('no pude sincronizar con seguridad');
  assert.equal(await at(2100),'otra película 0');
  // Own video from disk: decoded and aligned in the page, nothing uploaded.
  const posts=[];
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
  await page.goto(app.origin+'/movie/local');
  await page.setInputFiles('#file',join(runtime,'orbita.mp4'));
  await page.waitForFunction(()=>document.querySelector('video').readyState>0);
  const own=display(load('film-en').cues,'es',5);
  await page.setInputFiles('#subs',{name:'mio.vtt',mimeType:'text/vtt',buffer:Buffer.from(vtt(damage.late(own)))});
  const clock=Date.now();
  await page.click('#autosync');
  await done('Archivo: sincronizado');
  report.localSyncMs=Date.now()-clock;
  assert.equal(await at(own[50].start+150),own[50].text);
  assert.deepEqual(posts.filter(p=>p.includes('subtitles')),[]);
  await page.setViewportSize({width:390,height:844});
  await page.goto(app.origin+'/movie/orbita');
  await done('Español: sincronizado');
  await follows('es',[12]);
  report.overflowAt390=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(report.overflowAt390<=0,'horizontal overflow at 390 px');
  await page.screenshot({path:join(shots,'sync-390.png'),fullPage:true});
  // Speed, quality and audio choices, by button and by keyboard.
  await page.setViewportSize({width:1440,height:900});
  await page.goto(app.origin+'/movie/deriva');
  await page.waitForSelector('#audio:not([hidden])',{timeout:30000});
  await page.waitForSelector('#quality:not([hidden])');
  const options=id=>page.locator(id+' option').allInnerTexts();
  assert.deepEqual(await options('#audio'),['Audio en español','Audio en inglés']);
  assert.deepEqual((await options('#quality')).sort(),['180p','360p','Calidad automática']);
  await page.click('#play');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.5);
  await page.selectOption('#quality',{label:'180p'});
  await page.waitForFunction(()=>document.querySelector('video').videoHeight===180,null,{timeout:30000});
  await page.locator('video').evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('a');
  assert.equal(await page.locator('#audio').inputValue(),'1');
  await page.keyboard.press('Shift+Period');
  assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),1.25);
  assert.equal(await page.locator('#speed').inputValue(),'1.25');
  await page.reload();
  await page.waitForSelector('#audio:not([hidden])',{timeout:30000});
  await page.waitForFunction(()=>document.querySelector('#audio').value==='1'&&document.querySelector('video').playbackRate===1.25);
  await page.selectOption('#speed','1');
  // Touch: two taps on the right jump ahead, one tap pauses or plays.
  const phone=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const touch=await phone.newPage();
  touch.on('pageerror',e=>errors.push(e.message));
  await touch.goto(app.origin+'/movie/orbita');
  await touch.waitForFunction(()=>document.querySelector('video')?.readyState>0);
  const box=await touch.locator('video').boundingBox(),state=()=>touch.locator('video').evaluate(v=>({paused:v.paused,time:v.currentTime}));
  const before=await state();
  await touch.touchscreen.tap(box.x+box.width*.85,box.y+box.height/2);
  await touch.touchscreen.tap(box.x+box.width*.85,box.y+box.height/2);
  await touch.waitForTimeout(500);
  const after=await state();
  assert.ok(Math.abs(after.time-before.time-10)<1&&after.paused,'double tap: '+JSON.stringify([before,after]));
  await touch.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  await touch.waitForFunction(()=>!document.querySelector('video').paused);
  assert.ok(await touch.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'player overflows on a phone');
  await phone.close();
  assert.deepEqual(errors,[]);
  report.result='pass';report.decodes=app.stats.decode;
  writeFileSync(join(shots,'browser.json'),JSON.stringify(report,null,1)+'\n');
  console.log(report);
}catch(error){
  console.log('state:',await page.locator('#sync').textContent().catch(()=>''),'| errors:',errors);
  await page.screenshot({path:join(shots,'failure.png'),fullPage:true}).catch(()=>{});
  throw error;
}finally{
  await browser.close();app.server.close();app.server.closeAllConnections();
}

// Deterministic clips generated from pixels and local voices. No external media.
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdirSync,writeFileSync,existsSync,renameSync,rmSync} from "node:fs";
import {prepare,load,display,damage,vtt} from "./speech.mjs";
import {fileURLToPath} from "node:url";
const dir=fileURLToPath(new URL("../.runtime/",import.meta.url));
mkdirSync(dir,{recursive:true});
const w=640,h=360,fps=20;
function paint(b,x,y,r,c) {
  for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)if(i*i+j*j<=r*r) {
    const p=(Math.round(y+j)*w+Math.round(x+i))*3;
    b[p]=c[0];b[p+1]=c[1];b[p+2]=c[2];
  }
}
function field(b,kind) {
  for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p+=3){
    const d=Math.hypot(x-420,y-125),a=Math.sin(x/63),s=Math.sin(x*.12+y*2);
    let rgb;
    if(kind==="match"){
      const stripe=(Math.floor(x/56)%2)*14;
      const line=x===320||Math.abs(Math.hypot(x-320,y-180)-54)<1.2||x===14||x===626||y===14||y===346||((x===102||x===538)&&y>80&&y<280)||((x<102||x>538)&&(y===80||y===280));
      rgb=line?[213,235,222]:[17,91+stripe+y*.09,68+stripe];
    }else if(kind==="film"){
      const k=Math.max(0,1-d/206);
      rgb=d<68?[255,216-y*.3,136]:[13+k*197,18+k*68,47+k*59];
      if((x*37+y*59+x*y*7)%1537===1)rgb=[253,246,215];
      if(y>202+a*23+Math.sin(x/21)*6)rgb=[53,42,78];
      if(y>239+Math.cos(x/47)*32)rgb=[34,32,63];
      if(y>284+Math.cos(x/36)*23)rgb=[15,21,43];
    }else{
      rgb=y<187?[213-y*.6,230-y*.25,227-y*.04]:[12,106-y*.1+12*s,135-y*.14+14*s];
      if(y<186&&y>161+20*a)rgb=[38,81,97];
      if(y>225+19*Math.sin(x/67))rgb=[12,76+12*s,100+12*s];
    }
    for(let i=0;i<3;i++)b[p+i]=rgb[i];
  }
}
async function make(kind){
  if(existsSync(dir+kind+".mp4") && (kind!=="match"||existsSync(dir+"match.m3u8")))return;
  const args=["-loglevel","error","-nostdin","-f","rawvideo","-pixel_format","rgb24","-video_size","640x360","-framerate","20","-i","pipe:0","-c:v","libx264","-threads","2","-pix_fmt","yuv420p","-preset","veryfast","-g","40","-keyint_min","40","-sc_threshold","0","-movflags","+faststart",kind+".mp4"];
  const child=spawn("ffmpeg",args,{cwd:dir,windowsHide:true,stdio:["pipe","ignore","inherit"]});
  const done=once(child,"exit");
  const base=Buffer.alloc(w*h*3);field(base,kind);
  for(let i=0;i<24*fps;i++){
    const b=Buffer.from(base),t=i/fps;
    if(kind==="match"){
      for(let j=0;j<20;j++){
        const x=57+j%10*57+21*Math.sin(t*.8+j*3),y=50+(j*83)%250+16*Math.cos(t+j);
        paint(b,x+2,y+4,8,[11,61,51]);paint(b,x,y,8,j%2?[250,163,59]:[136,226,255]);paint(b,x,y-2,4,[43,34,31]);
      }
      paint(b,320+233*Math.sin(t*.65),180+82*Math.sin(t*1.5),5,[255,255,237]);
    }else{
      const x=54+t*21;
      if(kind==="sea"){
        const y=226+4*Math.sin(t*2);
        for(let n=0;n<36;n++)paint(b,x+n*.5,y-42+n,Math.floor(n/3),[255,227,168]);
        for(let n=-9;n<40;n++)paint(b,x+n,y,3,[36,32,43]);
      }else{
        for(let n=0;n<22;n++)paint(b,x-n,27+3*t-n*.2,1,[146+n*4,133+n*4,118+n*4]);
        paint(b,x,27+3*t,3,[255,255,211]);
      }
    }
    if(!child.stdin.write(b))await once(child.stdin,"drain");
  }
  child.stdin.end();
  if((await done)[0]!==0)throw Error("FFmpeg encode");
  for(const tail of [["-frames:v","1",kind+".jpg"],...(kind==="match"?[["-c","copy","-hls_time","2","-hls_list_size","0","-hls_segment_filename","part%d.ts","match.m3u8"]]:[])]){
    const p=spawn("ffmpeg",["-nostdin","-loglevel","error","-i",kind+".mp4",...tail],{cwd:dir,windowsHide:true,stdio:"inherit"});
    if((await once(p,"exit"))[0]!==0)throw Error("FFmpeg packaging");
  }
}
for(const kind of ["film","match","sea"])await make(kind);
// A multivariant stream of the sea clip: two sizes, a Spanish and an English voice.
prepare();
if(!existsSync(dir+"multi.m3u8")){
  const voices=["es","en"].map(lang=>{const path=dir+"voice-"+lang+".raw";writeFileSync(path,load("film-"+lang).pcm.subarray(0,24*32000));return path});
  const args=["-nostdin","-loglevel","error","-i","sea.mp4",...voices.flatMap(v=>["-f","s16le","-ar","16000","-ac","1","-i",v]),"-filter_complex","[0:v]split[big][b];[b]scale=320:180[small]","-map","[big]","-map","[small]","-map","1:a","-map","2:a","-c:v","libx264","-threads","2","-preset","veryfast","-pix_fmt","yuv420p","-g","40","-keyint_min","40","-sc_threshold","0","-c:a","aac","-aac_coder","fast","-t","24","-f","hls","-hls_time","2","-hls_playlist_type","vod","-var_stream_map","v:0,agroup:aud,name:360p v:1,agroup:aud,name:180p a:0,agroup:aud,language:es,name:es,default:yes a:1,agroup:aud,language:en,name:en","-master_pl_name","multi.m3u8","-hls_segment_filename","multi-%v-%d.ts","multi-%v.m3u8"];
  const p=spawn("ffmpeg",args,{cwd:dir,windowsHide:true,stdio:"inherit",timeout:120000});
  if((await once(p,"exit"))[0]!==0)throw Error("FFmpeg multivariant");
  for(const v of voices)rmSync(v);
}
// Orbita gets six minutes of original spoken dialogue over its looping picture.
const {pcm,cues}=load("film-en");
writeFileSync(dir+"in.es.vtt",vtt(display(cues,"es",5)));
writeFileSync(dir+"in.en.vtt",vtt(display(cues,"en",6)));
if(!existsSync(dir+"orbita.mp4")){
  writeFileSync(dir+"talk.raw",pcm);
  // The video carries its own ES and EN tracks, exactly timed.
  const args=["-nostdin","-loglevel","error","-stream_loop","-1","-i","film.mp4","-f","s16le","-ar","16000","-ac","1","-i","talk.raw","-i","in.es.vtt","-i","in.en.vtt","-t",String(pcm.length/32000),"-map","0:v","-map","1:a","-map","2","-map","3","-c:v","copy","-c:a","aac","-aac_coder","fast","-c:s","mov_text","-metadata:s:s:0","language=spa","-metadata:s:s:1","language=eng","-movflags","+faststart","talk.tmp.mp4"];
  const p=spawn("ffmpeg",args,{cwd:dir,windowsHide:true,stdio:"inherit",timeout:120000});
  if((await once(p,"exit"))[0]!==0)throw Error("FFmpeg dialogue");
  renameSync(dir+"talk.tmp.mp4",dir+"orbita.mp4");rmSync(dir+"talk.raw");
}
// The served Orbita tracks are broken on purpose, so automatic sync has real work:
// Spanish was "cut for another edition", English for another frame rate.
writeFileSync(dir+"film.es.vtt",vtt(damage.twocuts(display(cues,"es",5))));
writeFileSync(dir+"film.en.vtt",vtt(damage.drift25(display(cues,"en",6))));
writeFileSync(dir+"film.truth.json",JSON.stringify({es:display(cues,"es",5),en:display(cues,"en",6)}));
// The other clips are silent: short captions, nothing to align against.
for(const [lang,lines] of Object.entries({es:["Arranca el viaje.","La luz cambia de color.","Ya se ve el horizonte.","Un último destello."],en:["The journey begins.","The light changes color.","The horizon is in sight.","One last flash."]})){
  const short=lines.map((text,i)=>({start:(i*6+1)*1000,end:(i*6+5)*1000,text}));
  for(const media of ["sea","match"])writeFileSync(dir+media+"."+lang+".vtt",vtt(short));
}
console.log("Original clips, HLS segments, spoken dialogue and ES/EN captions");

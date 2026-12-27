// Where a video's subtitles can come from besides the library: tracks inside the
// file, and a provider asked by fingerprint.
import {spawn} from 'node:child_process';
import {open} from 'node:fs/promises';

const LIMIT=196608,TEXT_CODECS=new Set(['mov_text','subrip','ass','ssa','webvtt','text']);
const LANG={es:'es',spa:'es',en:'en',eng:'en'};

function run(command,args,limit){
  return new Promise((ok,no)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:60000});
    const parts=[];let size=0;
    child.stdout.on('data',data=>{size+=data.length;if(size>limit)child.kill();else parts.push(data)});
    child.on('error',no);
    child.on('close',code=>code===0&&size<=limit?ok(Buffer.concat(parts).toString('utf8')):no(Error(command)));
  });
}
// Text subtitle streams of a media file, first one per language. Picture-based
// tracks (PGS, VobSub) cannot be read as text and are left out.
export async function embedded(path){
  const report=JSON.parse(await run('ffprobe',['-v','error','-select_streams','s','-show_entries','stream=codec_name:stream_tags=language','-of','json',path],65536));
  const found={};
  for(const [index,stream] of (report.streams||[]).entries()){
    const lang=LANG[stream.tags?.language];
    if(!lang||found[lang]||!TEXT_CODECS.has(stream.codec_name))continue;
    // A broken or oversized track must not take the others with it.
    try{found[lang]=await run('ffmpeg',['-nostdin','-v','error','-i',path,'-map','0:s:'+index,'-f','webvtt','pipe:1'],LIMIT)}catch{}
  }
  return found;
}
export async function fingerprint(path,size,hash){
  if(size<65536)return null;
  const data=Buffer.alloc(131080);data.writeBigUInt64LE(BigInt(size));
  const file=await open(path,'r');
  try{await file.read(data,8,65536,0);await file.read(data,65544,65536,size-65536)}finally{await file.close()}
  return hash(data);
}
// The provider speaks the Stremio subtitles resource. Only a loopback address is
// accepted: this prototype reaches no external service.
export function providerBase(value){
  if(!value)return null;
  const url=new URL(value);
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('The subtitle provider must be on this machine');
  return url;
}
async function text(url,limit){
  const res=await fetch(url,{signal:AbortSignal.timeout(4000),redirect:'error'});
  if(!res.ok)throw Error('provider');
  const parts=[];let size=0;
  for await(const chunk of res.body){size+=chunk.length;if(size>limit)throw Error('provider size');parts.push(chunk)}
  return Buffer.concat(parts).toString('utf8');
}
// Only the title id, the fingerprint and the size leave; never a file name.
export async function offers(base,{kind,id,hash,size}){
  return text(new URL(base.pathname.replace(/\/$/,'')+'/subtitles/'+kind+'/'+encodeURIComponent(id)+'/videoHash='+hash+'&videoSize='+size+'.json',base),262144);
}
export async function download(base,address){
  const url=new URL(address,base);
  if(url.origin!==base.origin)throw Error('provider origin');
  return text(url,LIMIT);
}

// Speech recognition on this machine, one recording at a time. The recognizer is
// Bloodstream's Whisper (tools/listen-build.sh); transcripts are kept on disk.
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const run=(command,args,limit)=>new Promise((ok,no)=>{
  const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:3600000,env:{...process.env,MSYS_NO_PATHCONV:'1'}});
  const parts=[];let size=0;
  child.stdout.on('data',data=>{size+=data.length;if(size>limit)child.kill();else parts.push(data)});
  child.on('error',no);
  child.on('close',code=>code===0&&size<=limit?ok(Buffer.concat(parts)):no(Error(command)));
});
// On Windows the recognizer is a Linux program that WSL runs.
export function wslRecognizer(binary,model){
  const inside=path=>path.replace(/^([A-Za-z]):/,(_,drive)=>'/mnt/'+drive.toLowerCase()).replaceAll('\\','/');
  return process.platform==='win32'
    ?(wav,flags)=>run('wsl.exe',['-d',process.env.FUBOL_WSL||'Ubuntu','--',binary,model,inside(wav),...flags],1<<20)
    :(wav,flags)=>run(binary,[model,wav,...flags],1<<20);
}
export function listener(recognize,folder){
  const jobs=new Map();let tail=Promise.resolve();
  const path=(edition,lang)=>join(folder,edition+'.'+lang+'.srt');
  return{
    // The transcript if it is ready, else null while it is being made.
    // English asks for English whatever is spoken; Spanish writes what is said.
    heard(video,edition,lang){
      const out=path(edition,lang);
      if(existsSync(out))return{text:readFileSync(out,'utf8')};
      const job=jobs.get(out);
      if(job?.failed){jobs.delete(out);return{failed:true}}
      if(!job){
        if(jobs.size>=4)throw Object.assign(Error('busy'),{status:429});
        const next={};jobs.set(out,next);
        tail=tail.then(async()=>{
          const wav=out+'.wav';
          try{
            mkdirSync(folder,{recursive:true});
            await run('ffmpeg',['-nostdin','-v','error','-y','-i',video,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],1024);
            const text=await recognize(wav,lang==='en'?['--english']:['--language',lang]);
            writeFileSync(out+'.part',text);renameSync(out+'.part',out);
            jobs.delete(out);
          }catch{next.failed=true}
          finally{rmSync(wav,{force:true})}
        });
      }
      return null;
    },
    has:(edition,lang)=>existsSync(path(edition,lang)),
    idle:()=>tail,
  };
}

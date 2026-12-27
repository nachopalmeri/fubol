// JS side of the Blood aligner: moves bytes in and out, nothing else.
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const MAX_PCM=16000*2*3600*4;

export async function aligner(bytes){
  const {instance:{exports:e}}=await WebAssembly.instantiate(bytes,{});
  e.__wasm_call_ctors?.();
  function scratch(size,held){
    const at=e.blood_alloc(size||1,16)>>>0;
    if(!at)throw Error('Memoria insuficiente');
    held.push([at,size||1]);return at;
  }
  const put=(data,held)=>{const at=scratch(data.length,held);new Uint8Array(e.memory.buffer,at,data.length).set(data);return at};
  function using(fn){
    const held=[];
    try{return fn(held)}finally{for(const [at,size] of held)e.blood_free(at,size)}
  }
  // pcm: 16 kHz mono s16le, any length up to four hours.
  function levels(pcm){
    if(pcm.length>MAX_PCM)throw RangeError('Audio demasiado largo');
    const out=new Uint8Array(Math.floor(pcm.length/320));
    const CHUNK=320*6000;
    for(let from=0;from<out.length*320;from+=CHUNK)using(held=>{
      const part=pcm.subarray(from,Math.min(from+CHUNK,out.length*320));
      const frames=part.length/320, input=put(part,held), target=scratch(frames,held);
      if(e.fubol_levels(input,part.length,target,frames)!==frames)throw Error('No se pudo medir el audio');
      out.set(new Uint8Array(e.memory.buffer,target,frames),from/320);
    });
    return out;
  }
  function sync(loud,trackText){
    const track=encoder.encode(trackText);
    if(track.length>196608)throw RangeError('Subtítulos demasiado grandes');
    return using(held=>{
      const a=put(loud,held),b=put(track,held),out=scratch(16384,held);
      const size=e.fubol_sync(a,loud.length,b,track.length,out,16384);
      if(size<0)throw Error('No se pudo alinear');
      return JSON.parse(decoder.decode(new Uint8Array(e.memory.buffer,out,size)));
    });
  }
  // heard: what the recognizer wrote for the same audio, as SRT.
  function anchor(loud,trackText,heardText){
    const track=encoder.encode(trackText),heard=encoder.encode(heardText);
    if(track.length>196608||heard.length>1<<20)throw RangeError('Subtítulos demasiado grandes');
    return using(held=>{
      const a=put(loud,held),b=put(track,held),c=put(heard,held),out=scratch(16384,held);
      const size=e.fubol_anchor(a,loud.length,b,track.length,c,heard.length,out,16384);
      if(size<0)throw Error('No se pudo alinear');
      return JSON.parse(decoder.decode(new Uint8Array(e.memory.buffer,out,size)));
    });
  }
  // data: [file size, 8 bytes LE][first 64 KiB][last 64 KiB]
  function oshash(data){
    return using(held=>{
      const input=put(data,held),out=scratch(16,held);
      if(e.fubol_oshash(input,data.length,out,16)!==16)throw Error('Huella inválida');
      return decoder.decode(new Uint8Array(e.memory.buffer,out,16));
    });
  }
  return{levels,sync,anchor,oshash};
}
// Turns another subtitle track into a speech signal, for track-to-track alignment.
export function levelsFromCues(cues){
  const out=new Uint8Array(Math.ceil((cues.at(-1)?.end??0)/10)+500).fill(20);
  for(const c of cues)out.fill(120,Math.floor(c.start/10),Math.ceil(c.end/10));
  return out;
}

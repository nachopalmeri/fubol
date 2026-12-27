const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8",{fatal:true});
export async function connect(bytes) {
  const {instance:{exports:e}} = await WebAssembly.instantiate(bytes,{});
  e.__wasm_call_ctors?.();
  const cap=1024*1024, out=e.blood_alloc(cap,16);
  if(!out) throw Error("Memoria insuficiente");
  return (op, fields={})=>{
    const msg=encoder.encode(JSON.stringify({...fields,op}));
    if(msg.length>cap)throw RangeError("Entrada demasiado grande");
    const p=e.blood_alloc(msg.length,16);
    if(!p)throw Error("Memoria insuficiente");
    try {
      new Uint8Array(e.memory.buffer,p,msg.length).set(msg);
      const size=e.fubol_dispatch(p,msg.length,out,cap);
      if(size<0 || size>cap)throw RangeError("Salida demasiado grande");
      return decoder.decode(new Uint8Array(e.memory.buffer,out,size));
    } finally {e.blood_free(p,msg.length)}
  };
}

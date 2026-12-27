// Alignment runs off the request thread: a long film takes most of a second.
import {parentPort,workerData} from 'node:worker_threads';
import {aligner} from './public/sync.mjs';
const ready=aligner(workerData);
parentPort.on('message',async({id,loud,track,heard})=>{
  try{const align=await ready;parentPort.postMessage({id,answer:heard===undefined?align.sync(loud,track):align.anchor(loud,track,heard)})}
  catch{parentPort.postMessage({id,failed:true})}
});

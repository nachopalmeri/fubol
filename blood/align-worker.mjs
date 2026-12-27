// Alignment runs off the request thread: a long film takes most of a second.
import {parentPort,workerData} from 'node:worker_threads';
import {aligner} from './public/sync.mjs';
const ready=aligner(workerData);
parentPort.on('message',async({id,loud,track})=>{
  try{parentPort.postMessage({id,answer:(await ready).sync(loud,track)})}
  catch{parentPort.postMessage({id,failed:true})}
});

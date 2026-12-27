// The automatic decision, one place for the server and for the evaluation.
// sync(track, heard?) aligns against this video's audio; listen() answers null
// while the recording is still being transcribed, else {text} or {failed};
// starts(track, answer) gives the line starts an answer would produce.
//
// A constant shift that passes the audio gates is applied. A correction that
// claims the video was cut is not: loudness alone has placed whole runs of
// lines many seconds off while passing its gates. It needs the words to agree,
// or else the viewer to ask for it ('unconfirmed' carries it as a proposal).
const same=(a,b)=>a.length===b.length&&a.filter((v,i)=>Math.abs(v-b[i])<=1000).length*20>=a.length*19;

export async function decide({track,lang,sync,listen,starts}){
  const answer=await sync(track);
  const cut=answer.status==='ok'&&answer.segments.length>1;
  if(!cut&&answer.status!=='low-confidence')return answer;
  let words;
  if(listen&&['es','en'].includes(lang)){
    const found=await listen(lang);
    if(!found)return{status:'listening'};
    if(found.text)words=await sync(track,found.text);
  }
  if(words?.status==='ok'&&(!cut||same(starts(track,answer),starts(track,words))))return{...words,by:'words'};
  return cut?{status:'unconfirmed',proposal:answer}:answer;
}

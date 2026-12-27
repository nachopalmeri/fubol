// The automatic decision, one place for the server and for the evaluation.
// sync(track, heard?) aligns against this video's audio; listen() answers null
// while the recording is still being transcribed, else {text} or {failed}.
export async function decide({track,lang,sync,listen}){
  const answer=await sync(track);
  if(answer.status!=='low-confidence'||!listen||!['es','en'].includes(lang))return answer;
  const found=await listen(lang);
  if(!found)return{status:'listening'};
  if(found.text){
    const second=await sync(track,found.text);
    if(second.status==='ok')return{...second,by:'words'};
  }
  return answer;
}

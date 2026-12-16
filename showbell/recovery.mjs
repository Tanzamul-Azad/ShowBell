import {shows,locations} from "./cinema.mjs";
const now=()=>Math.floor(Date.now()/1000);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const temporary=e=>[502,503,504].includes(e.status)||e.name==="TimeoutError"||e.name==="AbortError";

export async function cooldown(db,id){
  const row=await db.prepare("SELECT failures,retry_at FROM schedule_failures WHERE movie=?").bind(id).first();
  if(row?.retry_at>now())throw Object.assign(Error("Schedule paused"),{retryAfter:row.retry_at-now()});
  return row;
}

// One shared recovery check on the first brief outage, never on throttling or challenges.
export async function schedule(db,watch,scheduled,wait=sleep){
  const previous=await cooldown(db,watch.id);
  const all={...watch,branches:locations.map((_,i)=>i),count:1};
  let results;
  try{
    try{results=await shows(all)}
    catch(e){
      if(!scheduled||previous||!temporary(e)||e.retryAfter)throw e;
      await wait(10000);
      results=await shows(all);
    }
  }catch(e){
    const failures=(previous?.failures||0)+1;
    const pause=e.status===429?120:e.permanent?600:Math.min(120,30*2**Math.min(2,failures-1));
    const until=now()+Math.ceil(Math.max(pause,e.retryAfter||0));
    await db.prepare("INSERT INTO schedule_failures(movie,failures,retry_at) VALUES(?,?,?) ON CONFLICT(movie) DO UPDATE SET failures=excluded.failures,retry_at=max(retry_at,excluded.retry_at)")
      .bind(watch.id,failures,until).run();
    throw e;
  }
  if(previous)await db.prepare("DELETE FROM schedule_failures WHERE movie=? AND retry_at=?").bind(watch.id,previous.retry_at).run();
  return results;
}

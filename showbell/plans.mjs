import {site,shows,seatsFor,responseError} from "./cinema.mjs";
import {pushInfo,sendPush} from "./push.mjs";
import {notifyRecovery} from "./channels.mjs";
import {cooldown} from "./recovery.mjs";
const now=()=>Math.floor(Date.now()/1000);
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
export function choiceValid(choice,count){
  return Array.isArray(choice)&&choice.length===count&&new Set(choice.map(s=>s?.seatId)).size===count&&
    choice.every(s=>/^[A-Za-z0-9-]{1,16}$/.test(s?.seatId)&&Number.isSafeInteger(s?.price)&&s.price>0&&
      typeof s.category==="string"&&s.category.length<60);
}
export async function assess(watch,id,choice){
  const show=(await shows(watch)).find(s=>s.id===id);
  if(!show)return "changed";
  const map=await seatsFor(show,watch.count);
  if(!map.open||!choice.every(c=>map.seats.some(s=>s.seatId===c.seatId&&s.available&&
    s.category===c.category&&s.price===c.price)))return "changed";
  const r=await fetch(site+"/shows/"+id+"/seats",{redirect:"manual",signal:AbortSignal.timeout(8000),cf:{cacheTtl:0}});
  if(!r.ok)throw responseError(r);
  const html=await r.text();
  return html.includes("<main")&&html.includes(id)?"ready":"manual";
}
export function summary(job){
  if(!job)return null;
  return {id:job.show_id,choice:JSON.parse(job.choice),state:job.expires<=now()?"expired":job.state,
    expires:job.expires,due:job.due,attempts:job.attempts,checked:job.checked};
}
export async function planFor(db,row){
  if(!row?.watch)return null;
  return summary(await sql(db,"SELECT * FROM seat_plans WHERE device=? AND started=?",row.device,row.started).first());
}
async function runJob(db,job,row,env){
  if(!row?.watch||row.started!==job.started||job.expires<=now())return;
  const lock=await sql(db,"UPDATE seat_plans SET due=?,attempts=attempts+1 WHERE device=? AND token=? AND due=?",
    now()+55,job.device,job.token,job.due).run();
  if(!lock.meta.changes)return;
  let state,due=null;
  const choice=JSON.parse(job.choice),watch=JSON.parse(row.watch);
  try{
    await cooldown(db,watch.id);
    state=await assess(watch,job.show_id,choice);
  }
  catch(e){
    const delay=Math.max(e.retryAfter||0,e.status===429?120:0,Math.min(180,30*2**job.attempts));
    if(e.permanent)state="manual";
    else if(now()+delay>=job.expires||job.attempts>=5)state="expired";
    else {state="retry";due=now()+delay}
  }
  if(now()>=job.expires){state="expired";due=null}
  const saved=await sql(db,"UPDATE seat_plans SET state=?,due=?,checked=? WHERE device=? AND token=? AND EXISTS(SELECT 1 FROM alerts WHERE device=? AND started=?)",
    state,due,now(),job.device,job.token,job.device,job.started).run();
  if(!saved.meta.changes||!job.attempts||!["changed","ready"].includes(state))return;
  await notifyRecovery(db,job,state,env).catch(()=>{});
  const current=await sql(db,"SELECT subscription FROM alerts WHERE device=? AND started=?",job.device,job.started).first();
  if(current?.subscription){
    const body=state==="ready"?"Booking page is responding. Recheck "+choice.map(s=>s.seatId).join(", ")+". No hold yet.":"Availability changed. Review nearby seats.";
    await sendPush(await pushInfo(db),JSON.parse(current.subscription),"ShowBell · "+watch.title,body,"/?show="+job.show_id);
  }
}
export async function startPlan(db,row,show,choice,ctx){
  const current=await planFor(db,row);
  if(current&&current.due>now()&&current.state!=="expired")return current;
  const job={device:row.device,started:row.started,token:crypto.randomUUID(),show_id:show.id,
    choice:JSON.stringify(choice),state:"checking",due:now(),attempts:0,
    expires:Math.min(now()+720,Math.floor((show.cutoff||show.start)/1000))};
  if(job.expires<=now())return summary(job);
  await sql(db,"INSERT OR REPLACE INTO seat_plans(device,started,token,show_id,choice,expires,state,due) VALUES(?,?,?,?,?,?,?,?)",
    job.device,job.started,job.token,job.show_id,job.choice,job.expires,job.state,job.due).run();
  ctx.waitUntil(runJob(db,job,row));
  return summary(job);
}
export async function retryPlans(db,env){
  const time=now();
  const jobs=await sql(db,"SELECT p.*,a.watch FROM seat_plans p JOIN alerts a ON a.device=p.device AND a.started=p.started WHERE p.due<=? AND p.expires>? AND a.watch IS NOT NULL ORDER BY p.due LIMIT 4",time,time).all();
  await Promise.allSettled(jobs.results.map(job=>runJob(db,job,job,env)));
  if(time%3600<60)await sql(db,"DELETE FROM seat_plans WHERE expires<?",time-3600).run();
}

import {websiteNotices} from "./notices.mjs";
import {channels,service,flushTelegram,cleanupChannels,limit} from "./channels.mjs";
import {bot,prepareBot} from "./bot.mjs";
import {submitFeedback} from "./feedback.mjs";
import {site,locations,venueIds,movies,prices,hallLabels,seatsFor,recommend,matches,validDays,validClasses} from "./cinema.mjs";
import {schedule} from "./recovery.mjs";
import {pushInfo,validSub,sendPush} from "./push.mjs";
import {planFor,choiceValid,startPlan,retryPlans} from "./plans.mjs";

const now=()=>Math.floor(Date.now()/1000);
const hex=a=>Array.from(a,b=>b.toString(16).padStart(2,"0")).join("");
const digest=async key=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))));
const stmt=(db,sql,...params)=>db.prepare(sql).bind(...params);
const read=(db,id)=>stmt(db,"SELECT * FROM alerts WHERE device=?",id).first();
const run=(db,sql,...params)=>stmt(db,sql,...params).run();
const headers={"cache-control":"private, no-store","x-frame-options":"DENY","referrer-policy":"no-referrer","x-content-type-options":"nosniff"};
const json=(data,status=200,other={})=>Response.json(data,{status,headers:{...headers,...other}});
const fail=(detail,status=400)=>json({detail},status);
const lifetime=90*86400;
// Shows stay live in the app for 15 minutes after each alert. Later alerts need new shows and a 10-minute gap.
const live=900,gap=600,maxHits=40,watching="Watching for matching shows.";
const checkFor=(db,row)=>row?.watch?stmt(db,"SELECT checked,status FROM movie_checks WHERE movie=?",JSON.parse(row.watch).id).first():null;
function snapshot(row,check){
  const subscribed=!!row?.subscription;
  if(!row?.watch)return {active:false,subscribed};
  const {film,branches,count,period,zone,days=[],again=false,classes=[]}=JSON.parse(row.watch);
  const last=row.notified||row.alerted;
  const recent=!!last&&now()-last<live;
  const stale=!!row.alerted&&!recent&&!again;
  const status=recent?"Shows available":row.alerted&&again?"Watching for new matching shows.":
    row.updated||check?.checked?check?.status||row.status:row.status;
  return {active:true,film,branches,count,period,zone,days,again,classes,started:row.started,
    updated:Math.max(row.updated||0,check?.checked||0)||null,alerted:row.alerted,notified:last||null,
    shows:recent||stale?JSON.parse(row.hits||"[]"):[],subscribed,delivery:row.delivery,status,stale};
}

async function deliver(db,row){
  if(!row.subscription||!row.due||row.due>now())return;
  const {device,started,subscription}=row;
  const claim=await run(db,"UPDATE alerts SET due=? WHERE device=? AND started=? AND due=? AND subscription=?",
    now()+45,device,started,row.due,subscription);
  if(!claim.meta.changes)return;
  const last=row.notified||row.alerted;
  const more=row.notified>row.alerted?JSON.parse(row.fresh||"[]"):[];
  const first=more[0]||JSON.parse(row.hits||"[]")[0];
  const expired=now()-last>=live;
  const title="ShowBell · "+(more.length?"New shows · ":"")+JSON.parse(row.watch).title;
  const body=first?first.branch+" · "+first.day+", "+first.label:"Check current availability on Star Cineplex.";
  const code=expired?408:await sendPush(await pushInfo(db),JSON.parse(subscription),title,body,first?.link||"/?suggested=1","watch-"+started);
  const disconnected=code===404||code===410;
  const retry=!expired&&!disconnected&&code!==200;
  const message=disconnected?"Notifications expired. Enable alerts again.":code===200?"Sent to the browser push service":retry?"Retrying notification…":"Notification failed.";
  await run(db,"UPDATE alerts SET due=?,delivery=?,subscription=? WHERE device=? AND started=? AND subscription=?",
    retry?now()+30:null,message,disconnected?null:subscription,device,started,subscription);
}
export async function deliverPush(db,limit){
  const {results}=await stmt(db,"SELECT * FROM alerts WHERE due IS NOT NULL AND due<=? AND subscription IS NOT NULL ORDER BY due LIMIT ?",now(),limit).all();
  for(const row of results)await deliver(db,row);
  return results.length;
}
// Telegram first: it is instant and has no daily cap. Each call stays inside one invocation's subrequest budget.
export async function deliverBatch(env,limit=40,pace){
  const sent=await flushTelegram(env,{limit,pace});
  return sent+await deliverPush(env.DB,Math.max(0,limit-sent));
}
async function pending(db){
  const t=now();
  return (await stmt(db,"SELECT EXISTS(SELECT 1 FROM channel_messages WHERE kind='telegram' AND due<=? AND expires>?) OR EXISTS(SELECT 1 FROM alerts WHERE due IS NOT NULL AND due<=? AND subscription IS NOT NULL) AS n",t,t,t).first())?.n;
}
// Workers Free allows 50 outgoing requests per invocation and 32 invocations per request.
// Spread a large release over parallel invocations of this Worker, about 16 Telegram messages a second.
export async function fanOut(env,target,rounds=7,width=4){
  if(!target?.run)return 0;
  let total=0;
  for(let round=0;round<rounds&&await pending(env.DB);round++){
    const results=await Promise.allSettled(Array.from({length:width},()=>target.run()));
    for(const r of results)if(r.status==="rejected")console.error("Delivery run failed:",r.reason?.message||r.reason);
    const sent=results.reduce((n,r)=>n+(r.status==="fulfilled"?Number(r.value)||0:0),0);
    if(!sent)break;
    total+=sent;
  }
  return total;
}

function signature(shows){
  return shows.map(s=>s.id+":"+Math.min(s.available,10)).join(",");
}
// One schedule request per film per minute. Watcher rows are read only when the film's
// selling shows changed or a watch is new, and written only when its result changed.
export async function checkMovie(db,movie,inventory,{scheduled=false,device=null}={}){
  const time=now();
  const check=await stmt(db,"SELECT * FROM movie_checks WHERE movie=?",movie).first();
  let shows;
  try{shows=await schedule(db,{id:movie},scheduled)}
  catch{
    await run(db,"INSERT INTO movie_checks(movie,checked,status) VALUES(?,0,?) ON CONFLICT(movie) DO UPDATE SET status=excluded.status",
      movie,"Schedule unavailable. Retrying automatically.");
    return [];
  }
  const sig=signature(shows),changed=!device&&sig!==check?.signature;
  // Unchanged schedule: only new watches and watches whose later alert was waiting for its gap.
  const {results:rows}=await stmt(db,"SELECT device,started,watch,updated,alerted,notified,seen,hits,recheck FROM alerts WHERE watch IS NOT NULL AND movie=? AND (expires IS NULL OR expires>?)"+
    (device?" AND device=?":changed?"":" AND (updated IS NULL OR recheck<=?)"),...(device?[movie,time,device]:changed?[movie,time]:[movie,time,time])).all();
  const writes=[];
  for(const row of rows){
    const watch=JSON.parse(row.watch),trial=row.device.startsWith("trial:");
    const found=shows.filter(s=>matches(s,watch));
    const hits=JSON.stringify((trial?found.slice(0,1):found).slice(0,maxHits));
    const key=[row.device,row.started];
    if(!row.alerted){
      if(found.length)writes.push({alert:{row,watch,found},statement:stmt(db,
        "UPDATE alerts SET updated=?,hits=?,status='Shows available',alerted=?,notified=?,seen=?,fresh=NULL,due=CASE WHEN subscription IS NOT NULL THEN ? END WHERE device=? AND started=? AND alerted IS NULL",
        time,hits,time,time,JSON.stringify(found.map(s=>s.id)),time,...key)});
      else if(!row.updated||device)writes.push({statement:stmt(db,"UPDATE alerts SET updated=?,status=? WHERE device=? AND started=? AND alerted IS NULL",time,watching,...key)});
      continue;
    }
    const last=row.notified||row.alerted;
    const seen=new Set(JSON.parse(row.seen||"[]"));
    const fresh=found.filter(s=>!seen.has(s.id));
    const later=!trial&&watch.again&&fresh.length>0;
    if(later&&time-last>=gap){
      const ids=[...seen,...fresh.map(s=>s.id)].slice(-300);
      writes.push({alert:{row,watch,found},statement:stmt(db,
        "UPDATE alerts SET updated=?,hits=?,notified=?,seen=?,fresh=?,recheck=NULL,due=CASE WHEN subscription IS NOT NULL THEN ? END WHERE device=? AND started=? AND notified IS ?",
        time,hits,time,JSON.stringify(ids),JSON.stringify(fresh.slice(0,10)),time,...key,row.notified)});
      continue;
    }
    // Keep shows current while the alert is live, and remember when a waiting later alert is due.
    const refresh=!trial&&time-last<live&&signature(found.slice(0,maxHits))!==signature(JSON.parse(row.hits||"[]"));
    const recheck=later?last+gap:null;
    if(refresh||recheck!==row.recheck||!row.updated)writes.push({statement:stmt(db,
      "UPDATE alerts SET updated=?,hits=CASE WHEN ? THEN ? ELSE hits END,recheck=? WHERE device=? AND started=? AND notified IS ?",
      time,refresh?1:0,hits,recheck,...key,row.notified)});
  }
  const fired=[];
  for(let i=0;i<writes.length;i+=50){
    const part=writes.slice(i,i+50);
    const results=await db.batch(part.map(w=>w.statement));
    part.forEach((w,j)=>{if(w.alert&&results[j].meta.changes)fired.push(w.alert)});
  }
  if(!device)await run(db,"INSERT INTO movie_checks(movie,checked,status,signature) VALUES(?,?,?,?) ON CONFLICT(movie) DO UPDATE SET checked=excluded.checked,status=excluded.status,signature=excluded.signature",
    movie,time,watching,sig);
  return fired.map(f=>({...f,time}));
}
// Add suggested seats before messages are built. A slow seat map never holds an alert for long.
async function suggest(db,fired,inventory){
  const work=fired.filter(f=>!f.row.device.startsWith("trial:")).map(async({row,watch,found,time})=>{
    const picks=await recommend(found,watch,inventory);
    const enriched=found.slice(0,maxHits).map(s=>{
      const pick=picks.find(p=>p.id===s.id);
      return pick?{...s,groups:pick.groups,fares:pick.fares,pick:pick.first,checkedAt:pick.checkedAt,recommended:picks[0]===pick}:s;
    });
    if(enriched.length)enriched[0].compared=true;
    return stmt(db,"UPDATE alerts SET hits=? WHERE device=? AND started=? AND notified=?",JSON.stringify(enriched),row.device,row.started,time);
  });
  let timer;
  const ready=await Promise.race([Promise.allSettled(work),new Promise(resolve=>{timer=setTimeout(resolve,2500,null)})]);
  clearTimeout(timer);
  const statements=(ready||[]).filter(r=>r.status==="fulfilled").map(r=>r.value);
  for(let i=0;i<statements.length;i+=50)await db.batch(statements.slice(i,i+50));
}
// Hall names are optional. Add them only after messages left.
async function relabel(db,fired,inventory){
  const names=await hallLabels(inventory);
  if(!names.size)return;
  const statements=[];
  for(const {row,time} of fired){
    const current=await stmt(db,"SELECT hits FROM alerts WHERE device=? AND started=? AND notified=?",row.device,row.started,time).first();
    if(!current?.hits)continue;
    const hits=JSON.parse(current.hits).map(s=>names.has(s.hallId)&&!s.label.includes(" - ")?{...s,label:s.label+" - "+names.get(s.hallId)}:s);
    statements.push(stmt(db,"UPDATE alerts SET hits=? WHERE device=? AND started=? AND notified=? AND hits=?",JSON.stringify(hits),row.device,row.started,time,current.hits));
  }
  for(let i=0;i<statements.length;i+=50)await db.batch(statements.slice(i,i+50));
}
async function release(db,env,fired,inventory){
  if(!fired.length)return;
  await suggest(db,fired,inventory);
  await deliverBatch({...env,DB:db},10).catch(()=>{});
  await relabel(db,fired,inventory).catch(()=>{});
}
export async function tick(db,env={}){
  const time=now(),inventory=new Map();
  const {results}=await stmt(db,"SELECT a.movie,MIN(c.checked) AS checked FROM alerts a LEFT JOIN movie_checks c ON c.movie=a.movie WHERE a.watch IS NOT NULL AND a.movie IS NOT NULL AND a.device!='preset' AND (a.expires IS NULL OR a.expires>?) GROUP BY a.movie ORDER BY checked IS NOT NULL,checked LIMIT 12",time).all();
  const fired=(await Promise.all(results.map(r=>checkMovie(db,r.movie,inventory,{scheduled:true}).catch(()=>[])))).flat();
  await release(db,env,fired,inventory);
  await deliverBatch({...env,DB:db},10).catch(()=>{});
  if(time%3600<60)await run(db,"DELETE FROM alerts WHERE expires<=? AND (device NOT LIKE 'trial:%' OR expires<=?)",time,time-86400);
}
async function handle(req,env,ctx){
  const db=env.DB, url=new URL(req.url), path=url.pathname;
  const post=req.method==="POST";
  if(path==="/api/mail-worker")return service(req,env);
  if(path==="/api/channel/telegram")return bot(req,env,ctx,watches);
  if(!["GET","POST","HEAD"].includes(req.method))return fail("Method not supported",405);
  if(post&&(req.headers.get("origin")!==url.origin||req.headers.get("X-Ticket-Desk")!=="1"))return fail("Invalid request",403);
  // Feedback may be Bangla text, three bytes a character.
  if(post&&Number(req.headers.get("content-length")||0)>(path==="/api/feedback"?8192:2048))return fail("Request too large",413);
  if(!path.startsWith("/api/")){
    if(path==="/unlock.html")return Response.redirect(url.origin+"/",302);
    const target=path==="/" ? "/index.html" : path;
    const res=await env.ASSETS.fetch(new Request(new URL(target,url.origin),req));
    const out=new Response(res.body,res);
    for(const [k,v] of Object.entries(headers))out.headers.set(k,v);
    if(path==="/assets/share.png"&&res.ok)out.headers.set("Cache-Control","public, max-age=86400");
    if(path==="/assets/ShowBell-Chrome.zip"&&res.ok){
      out.headers.set("Content-Type","application/zip");
      out.headers.set("Content-Disposition",'attachment; filename="ShowBell-Chrome.zip"');
    }
    return out;
  }
  const cookie=req.headers.get("cookie")?.match(/(?:^|;\s*)__Host-sbdevice=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(path==="/api/films"&&!post){
    const [films,p]=await Promise.all([movies(),pushInfo(db)]);
    const token=cookie||hex(crypto.getRandomValues(new Uint8Array(32)));
    return json({films,locations,venues:venueIds,hosted:true,cloud:true,pushKey:p.publicKey},200,
      {"Set-Cookie":"__Host-sbdevice="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+lifetime});
  }
  if(path==="/api/prices"&&!post)
    return json({prices:await prices().catch(()=>[])},200,{"Cache-Control":"public, max-age=1800"});
  if(path==="/api/unlock")return fail("Reload ShowBell to open the app.",410);
  const id=cookie?await digest(cookie):null;
  if(path==="/api/channels"||path.startsWith("/api/channels/"))return channels(req,env,ctx,id,path);
  if(!cookie&&post)return fail("Allow cookies and reload ShowBell to save your alert.");
  const row=id?await read(db,id):null;
  if(path==="/api/feedback"&&post){
    const {status,detail}=await submitFeedback(req,db,id,row,limit);
    return status===200?json({ok:true}):fail(detail,status);
  }
  if(!post){
      if(path==="/api/showtimes"&&id){
        const slug=url.searchParams.get("film");
        const count=Number(url.searchParams.get("count"));
        if(!Number.isInteger(count)||count<1||count>10||!slug||!/^[\w-]{1,160}$/.test(slug))return fail("Choose a film and 1–10 tickets.");
        const film=(await movies()).find(f=>f.slug===slug);
        if(!film)return fail("This film is no longer listed.");
        try{
          const shows=(await schedule(db,{id:film.id},false)).filter(s=>s.available>=count);
          if(!url.searchParams.has("id"))return json({shows});
          const show=shows.find(s=>s.id===url.searchParams.get("id"));
          if(!show)return fail("This show is no longer available. Refresh showtimes.");
          const classes=url.searchParams.get("classes")?.split(",")||[];
          return json(await seatsFor(show,count,url.searchParams.get("zone")||"",validClasses(classes)?classes:[]));
        }catch(e){
          return json({detail:"Cineplex could not refresh this show.",retryAfter:e.retryAfter||0,permanent:!!e.permanent},503);
        }
      }
    if(path==="/api/notices")return json(await websiteNotices(site,row||{}));
    if(path==="/api/status")return json({...snapshot(row,await checkFor(db,row)),plan:await planFor(db,row)});
    if(path==="/api/seats"&&url.searchParams.get("trial")==="1"&&id){
      const trial=await read(db,"trial:"+id);
      const showId=url.searchParams.get("id");
      if(!trial?.alerted||!JSON.parse(trial.hits||"[]").some(s=>s.id===showId))return fail("No matching live test.");
      const prefs=JSON.parse(trial.watch);
      try{
        const show=(await schedule(db,prefs,false)).find(s=>s.id===showId&&s.available>=prefs.count&&
          prefs.branches.some(i=>locations[i].split(",")[0]===s.branch));
        const listed=JSON.parse(trial.hits)[0];
        if(!show||show.start!==listed.start||show.branch!==listed.branch||show.label!==listed.label)return fail("Show changed or unavailable.");
        return json(await seatsFor(show,prefs.count,url.searchParams.get("zone")||""));
      }catch(e){
        return json({detail:"Seat map unavailable",retryAfter:e.retryAfter||0,permanent:!!e.permanent},503);
      }
    }
    if(path==="/api/seats"&&row?.watch){
      const status=snapshot(row);
      const show=status.shows.find(s=>s.id===url.searchParams.get("id"));
      if(!show||status.stale)return fail("Check again for current seats.");
      try{
        const map=await seatsFor(show,status.count,url.searchParams.get("zone")||"",status.classes);
        return json(url.searchParams.has("map")?map:{groups:map.groups,fares:map.fares});
      }catch(e){
        return json({detail:"Seat map unavailable",retryAfter:e.retryAfter||0,permanent:!!e.permanent},503);
      }
    }
    return fail("Not found",404);
  }
  if(path==="/api/plan"&&row?.watch){
    const {id:showId,choice}=await req.json();
    const state=snapshot(row),show=state.shows.find(s=>s.id===showId);
    if(!show||state.stale||!choiceValid(choice,state.count))return fail("Check the show and your selection again.");
    const current=await planFor(db,row);
    if(current&&["checking","retry"].includes(current.state))return fail("Stop the current seat check first.");
    if(current?.checked&&now()-current.checked<10)return fail("Wait a few seconds before checking again.",429);
    return json(await startPlan(db,row,show,choice,ctx));
  }
  if(path==="/api/plan/cancel"){
    await run(db,"DELETE FROM seat_plans WHERE device=?",id);
    return json({ok:true});
  }
  if(path==="/api/subscribe"&&row?.watch){
    const sub=await req.json();
    if(!validSub(sub))return fail("Use Chrome on Android or the Home Screen app on iPhone.");
    const attempt=await run(db,"UPDATE alerts SET attempt=? WHERE device=? AND attempt<=?",now(),id,now()-30);
    if(!attempt.meta.changes)return fail("Wait 30 seconds before trying again.",429);
    const receipt="test-"+crypto.randomUUID();
    const sent=await sendPush(await pushInfo(db),sub,"ShowBell","Test alert. This device can receive ticket alerts.","/",receipt);
    if(sent!==200)return fail("Test failed. Check your notification settings and try again.",503);
    await run(db,"UPDATE alerts SET subscription=?,delivery=NULL,due=NULL WHERE device=? AND started=?",JSON.stringify(sub),id,row.started);
    return json({ok:true,receipt});
  }
  if(path==="/api/unsubscribe"){
    await run(db,"UPDATE alerts SET subscription=NULL,due=NULL,delivery=NULL WHERE device=?",id);
    return json({ok:true});
  }
  if(path==="/api/preferences"&&row?.watch){
    const {detail}=await preferWatch(db,env,ctx,id,row,await req.json());
    return detail?fail(detail):json({ok:true});
  }
  if(path==="/api/watch"){
    const {detail,row:fresh}=await startWatch(db,env,ctx,id,await req.json());
    return detail?fail(detail):json(snapshot(fresh));
  }
  if(path==="/api/stop"){
    await stopWatch(db,id);
    return json({active:false});
  }
  return fail("Not found",404);
}
function validPrefs(zone,period,days=[],again=true,classes=[]){
  return typeof zone==="string"&&/^(middle|back)-(left|center|right)$/.test(zone)&&["any","day","evening"].includes(period)&&
    validDays(days)&&typeof again==="boolean"&&validClasses(classes);
}
// The site and the Telegram bot start, change and stop watches the same way. A detail explains a refusal.
async function startWatch(db,env,ctx,id,{film,branches,count,zone="middle-center",period="any",days=[],again=true,classes=[]}){
  if(!validPrefs(zone,period,days,again,classes))return {detail:"Choose a preferred area, time and days."};
  if(!Array.isArray(branches)||!branches.length||branches.length>locations.length||
     !branches.every(i=>Number.isInteger(i)&&locations[i])||!Number.isInteger(count)||count<1||count>10)return {detail:"Choose a branch and 1–10 tickets."};
  const movie=(await movies()).find(f=>f.slug===film);
  if(!movie)return {detail:"Refresh the catalogue first."};
  const watch={film,branches:[...new Set(branches)],count,title:movie.title,id:movie.id,zone,period,days:[...days].sort((a,b)=>a-b),again,classes};
  const started=Date.now();
  await run(db,"INSERT INTO alerts(device,watch,started,status,expires) VALUES(?,?,?,'Checking the schedule…',?) ON CONFLICT(device) DO UPDATE SET watch=excluded.watch,started=excluded.started,expires=excluded.expires,updated=NULL,alerted=NULL,notified=NULL,seen=NULL,fresh=NULL,recheck=NULL,hits=NULL,lease=0,status=excluded.status,delivery=NULL,due=NULL",
    id,JSON.stringify(watch),started,now()+lifetime);
  const row=await read(db,id);
  ctx.waitUntil(recheck(db,env,movie.id,id));
  return {row};
}
async function preferWatch(db,env,ctx,id,row,{zone,period,days=[],again=true,classes=[]}){
  if(!validPrefs(zone,period,days,again,classes))return {detail:"Choose a preferred area, time and days."};
  const watch={...JSON.parse(row.watch),zone,period,days:[...days].sort((a,b)=>a-b),again,classes};
  // A wider day choice can match shows that are already on sale. Recheck this watch now.
  await run(db,"UPDATE alerts SET watch=?,updated=NULL WHERE device=? AND started=?",JSON.stringify(watch),id,row.started);
  ctx.waitUntil(recheck(db,env,watch.id,id));
  return {};
}
const stopWatch=(db,id)=>run(db,"UPDATE alerts SET watch=NULL,started=NULL,alerted=NULL,notified=NULL,seen=NULL,fresh=NULL,recheck=NULL,hits=NULL,due=NULL,lease=0 WHERE device=?",id);
const watches={start:startWatch,prefer:preferWatch,stop:stopWatch,state:async(db,row)=>snapshot(row,await checkFor(db,row))};
// Check one browser's watch right away, outside the shared schedule.
async function recheck(db,env,movie,device){
  const inventory=new Map();
  await release(db,env,await checkMovie(db,movie,inventory,{device}),inventory);
}
export default {
  async fetch(req,env,ctx){
    try{return await handle(req,env,ctx)}
    catch{return fail("ShowBell could not finish the check. Please retry.",503)}
  },
  async scheduled(event,env,ctx){
    // One failing task must not hold back the others or the delivery that follows.
    const tasks=await Promise.allSettled([tick(env.DB,env),retryPlans(env.DB,env),cleanupChannels(env.DB),prepareBot(env)]);
    for(const r of tasks)if(r.status==="rejected")console.error("Scheduled task failed:",r.reason?.stack||r.reason);
    await fanOut(env,ctx?.exports?.Deliver||env.SELF);
  }
};

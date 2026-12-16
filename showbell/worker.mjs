import {websiteNotices} from "./notices.mjs";
import {channels,service,flushTelegram,cleanupChannels} from "./channels.mjs";
import {site,locations,movies,hallLabels,seatsFor,recommend} from "./cinema.mjs";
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
const preset="preset";
function snapshot(row){
  const subscribed=!!row?.subscription;
  if(!row?.watch)return {active:false,subscribed};
  const {film,branches,count,period,zone}=JSON.parse(row.watch);
  return {active:true,film,branches,count,period,zone,started:row.started,updated:row.updated,alerted:row.alerted,
    shows:JSON.parse(row.hits||"[]"),subscribed,delivery:row.delivery,status:row.status,
    stale:!!row.alerted&&now()-row.alerted>=900};
}

async function deliver(db,row){
  if(!row.subscription||!row.due||row.due>now())return;
  const {device,started,subscription}=row;
  const claim=await run(db,"UPDATE alerts SET due=? WHERE device=? AND started=? AND due=? AND subscription=?",
    now()+45,device,started,row.due,subscription);
  if(!claim.meta.changes)return;
  const first=JSON.parse(row.hits||"[]")[0];
  const expired=now()-row.alerted>=900;
  const title="ShowBell · "+JSON.parse(row.watch).title;
  const body=first?first.branch+" · "+first.day+", "+first.label:"Check current availability on Star Cineplex.";
  const code=expired?408:await sendPush(await pushInfo(db),JSON.parse(subscription),title,body,first?.link||"/?suggested=1","watch-"+started);
  const disconnected=code===404||code===410;
  const retry=!expired&&!disconnected&&code!==200;
  const message=disconnected?"Notifications expired. Enable alerts again.":code===200?"Sent to the browser push service":retry?"Retrying notification…":"Notification failed.";
  await run(db,"UPDATE alerts SET due=?,delivery=?,subscription=? WHERE device=? AND started=? AND subscription=?",
    retry?now()+30:null,message,disconnected?null:subscription,device,started,subscription);
}

// One inventory request per movie, even if several devices follow it.
async function check(db,row,inventory,env={},scheduled=false){
  const {device,started}=row;
  await deliver(db,row);
  if(!row.watch||(row.alerted&&now()-row.alerted>=900)||row.lease>now())return;
  // Compare the saved version on commit instead of writing the indexed lease twice per minute.
  const version=[device,started,row.updated,row.alerted];
  const watch=JSON.parse(row.watch);
  let found;
  try{
    if(!inventory.has(watch.id))inventory.set(watch.id,schedule(db,watch,scheduled));
    found=(await inventory.get(watch.id)).filter(show=>watch.branches.some(i=>locations[i].split(",")[0]===show.branch)&&show.available>=watch.count);
  }catch{
    const problem="Schedule unavailable. Retrying automatically.";
    if(row.status!==problem)await run(db,"UPDATE alerts SET status=? WHERE device=? AND started=? AND updated IS ? AND alerted IS ?",problem,...version);
    return;
  }
  const trial=device.startsWith("trial:");
  const time=now(),data=JSON.stringify(trial?found.slice(0,1):found);
  if(found.length&&!row.alerted){
    const changed=await run(db,"UPDATE alerts SET updated=?,hits=?,status='Shows available',alerted=?,due=CASE WHEN subscription IS NOT NULL THEN ? END WHERE device=? AND started=? AND alerted IS NULL",
      time,data,time,time,device,started);
    if(!changed.meta.changes)return;
    const fresh=await read(db,device);
    if(fresh?.started!==started)return;
    await Promise.all([deliver(db,fresh),flushTelegram(env).catch(()=>{})]);
  }else{
    const saved=await run(db,"UPDATE alerts SET updated=?,hits=?,status=? WHERE device=? AND started=? AND updated IS ? AND alerted IS ?",
      time,data,found.length?"Shows available":"Watching for matching shows.",...version);
    if(!saved.meta.changes)return;
  }
  if(found.length&&device!==preset&&!trial){
    // Save the show alert first. Slow maps must never delay the release notification.
    const [picks,names]=await Promise.all([recommend(found,watch,inventory),hallLabels(inventory)]);
    const enriched=found.map(s=>{
      if(names.has(s.hallId))s={...s,label:s.label+" - "+names.get(s.hallId)};
      const pick=picks.find(p=>p.id===s.id);
      return pick?{...s,groups:pick.groups,fares:pick.fares,pick:pick.first,checkedAt:pick.checkedAt,recommended:picks[0]===pick}:s;
    });
    if(enriched.length)enriched[0].compared=true;
    await run(db,"UPDATE alerts SET hits=? WHERE device=? AND started=? AND updated=? AND watch=?",
      JSON.stringify(enriched),device,started,time,row.watch);
  }
}
export async function tick(db,env={}){
  const time=now();
  const {results}=await stmt(db,"SELECT * FROM alerts WHERE watch IS NOT NULL AND (expires IS NULL OR expires>?) AND (alerted IS NULL OR (device NOT LIKE 'trial:%' AND (alerted>? OR due IS NOT NULL))) ORDER BY device LIKE 'trial:%',due IS NULL,updated LIMIT 32",time,time-900).all();
  const inventory=new Map();
  for(let i=0;i<results.length;i+=4){
    await Promise.all(results.slice(i,i+4).map(row=>check(db,row,inventory,env,true)));
  }
  if(time%3600<60)await run(db,"DELETE FROM alerts WHERE expires<=? AND (device NOT LIKE 'trial:%' OR expires<=?)",time,time-86400);
}

async function handle(req,env,ctx){
  const db=env.DB, url=new URL(req.url), path=url.pathname;
  const post=req.method==="POST";
  if(path==="/api/mail-worker"||path==="/api/channel/telegram")return service(req,env,path);
  if(!["GET","POST","HEAD"].includes(req.method))return fail("Method not supported",405);
  if(post&&(req.headers.get("origin")!==url.origin||req.headers.get("X-Ticket-Desk")!=="1"))return fail("Invalid request",403);
  if(post&&Number(req.headers.get("content-length")||0)>2048)return fail("Request too large",413);
  if(!path.startsWith("/api/")){
    if(path==="/unlock.html")return Response.redirect(url.origin+"/",302);
    const target=path==="/" ? "/index.html" : path;
    const res=await env.ASSETS.fetch(new Request(new URL(target,url.origin),req));
    const out=new Response(res.body,res);
    for(const [k,v] of Object.entries(headers))out.headers.set(k,v);
    if(path==="/assets/ShowBell-Chrome.zip"&&res.ok){
      out.headers.set("Content-Type","application/zip");
      out.headers.set("Content-Disposition",'attachment; filename="ShowBell-Chrome.zip"');
    }
    return out;
  }
  const cookie=req.headers.get("cookie")?.match(/(?:^|;\s*)__Host-sbdevice=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(path==="/api/films"&&!post){
    const [films,p,featured]=await Promise.all([movies(),pushInfo(db),read(db,preset)]);
    const token=cookie||hex(crypto.getRandomValues(new Uint8Array(32)));
    return json({films,locations,hosted:true,cloud:true,pushKey:p.publicKey,featured:!!featured?.watch},200,
      {"Set-Cookie":"__Host-sbdevice="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+lifetime});
  }
  if(path==="/api/unlock")return fail("Reload ShowBell to open the app.",410);
  const id=cookie?await digest(cookie):null;
  if(path==="/api/channels"||path.startsWith("/api/channels/"))return channels(req,env,ctx,id,path);
  if(!cookie&&post)return fail("Allow cookies and reload ShowBell to save your alert.");
  const row=id?await read(db,id):null;
  if(!post){
      if(path==="/api/showtimes"&&id){
        const slug=url.searchParams.get("film");
        const count=Number(url.searchParams.get("count"));
        if(!Number.isInteger(count)||count<1||count>10||!slug||!/^[\w-]{1,160}$/.test(slug))return fail("Choose a film and 1–10 tickets.");
        const film=(await movies()).find(f=>f.slug===slug&&f.status==="now-showing");
        if(!film)return fail("This film is no longer listed under Now Showing.");
        try{
          const shows=(await schedule(db,{id:film.id},false)).filter(s=>s.available>=count);
          if(!url.searchParams.has("id"))return json({shows});
          const show=shows.find(s=>s.id===url.searchParams.get("id"));
          if(!show)return fail("This show is no longer available. Refresh showtimes.");
          return json(await seatsFor(show,count,url.searchParams.get("zone")||""));
        }catch(e){
          return json({detail:"Cineplex could not refresh this show.",retryAfter:e.retryAfter||0,permanent:!!e.permanent},503);
        }
      }
    if(path==="/api/notices")return json(await websiteNotices(site,row||{}));
    if(path==="/api/status")return json({...snapshot(row),plan:await planFor(db,row)});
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
        const map=await seatsFor(show,status.count,url.searchParams.get("zone")||"");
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
    const {zone,period}=await req.json();
    if(!validPrefs(zone,period))return fail("Choose a preferred area and time.");
    const watch={...JSON.parse(row.watch),zone,period};
    await run(db,"UPDATE alerts SET watch=? WHERE device=? AND started=?",JSON.stringify(watch),id,row.started);
    return json({ok:true});
  }
  if(path==="/api/watch"){
    const {film,branches,count,zone="middle-center",period="any"}=await req.json();
    if(!validPrefs(zone,period))return fail("Choose a preferred area and time.");
    if(!Array.isArray(branches)||!branches.length||branches.length>locations.length||
       !branches.every(i=>Number.isInteger(i)&&locations[i])||!Number.isInteger(count)||count<1||count>10)return fail("Choose a branch and 1–10 tickets.");
    const movie=(await movies()).find(f=>f.slug===film);
    if(!movie)return fail("Refresh the catalogue first.");
    const watch={film,branches:[...new Set(branches)],count,title:movie.title,id:movie.id,zone,period};
    const started=Date.now();
    await run(db,"INSERT INTO alerts(device,watch,started,status,expires) VALUES(?,?,?,'Checking the schedule…',?) ON CONFLICT(device) DO UPDATE SET watch=excluded.watch,started=excluded.started,expires=excluded.expires,updated=NULL,alerted=NULL,hits=NULL,lease=0,status=excluded.status,delivery=NULL,due=NULL",
      id,JSON.stringify(watch),started,now()+lifetime);
    const fresh=await read(db,id);
    ctx.waitUntil(check(db,fresh,new Map(),env));
    return json(snapshot(fresh));
  }
  if(path==="/api/stop"){
    await run(db,"UPDATE alerts SET watch=NULL,started=NULL,alerted=NULL,hits=NULL,due=NULL,lease=0 WHERE device=?",id);
    return json({active:false});
  }
  return fail("Not found",404);
}
function validPrefs(zone,period){
  return typeof zone==="string"&&/^(middle|back)-(left|center|right)$/.test(zone)&&["any","day","evening"].includes(period);
}
export default {
  async fetch(req,env,ctx){
    try{return await handle(req,env,ctx)}
    catch{return fail("ShowBell could not finish the check. Please retry.",503)}
  },
  async scheduled(event,env){await Promise.all([tick(env.DB,env),retryPlans(env.DB,env),cleanupChannels(env.DB),flushTelegram(env)])}
};

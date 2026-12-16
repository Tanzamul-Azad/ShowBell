import {movies,locations,classLabel} from "./cinema.mjs";
import {emailTemplate} from "./email.mjs";
import {feedbackDue,feedbackSent,cleanupFeedback} from "./feedback.mjs";
const origin="https://showbell.pages.dev";
const now=()=>Math.floor(Date.now()/1000);
const key=()=>crypto.randomUUID().replaceAll("-","");
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(...args)=>stmt(...args).first();
const run=async(...args)=>(await stmt(...args).run()).meta.changes;
const reply=(body={ok:true},status=200)=>Response.json(body,{status,headers:{"cache-control":"private, no-store"}});
const fail=(detail,status=400)=>reply({detail},status);
const lifetime=90*86400;
export async function hash(value){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function limit(db,name,n,seconds){
  const t=now();
  return run(db,"INSERT INTO channel_limits(key,n,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN expires<=? THEN 1 ELSE n+1 END,expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END WHERE expires<=? OR n<?",
    name,t+seconds,t,t,t,n);
}
const mailOnline=db=>first(db,"SELECT remaining FROM mail_service WHERE id=1 AND heartbeat>?",now()-240);
const getChannel=(db,device,kind)=>first(db,"SELECT * FROM channels WHERE device=? AND kind=? AND expires>?",device,kind,now());
// Rebuild a pending link only for its own browser. D1 holds the random nonce
// and challenge digest, never the usable start code.
const startCode=async(env,nonce)=>(await hash("showbell-pair:"+env.TELEGRAM_BOT_TOKEN+":"+nonce)).slice(0,32);
const botLink=(username,code)=>"https://t.me/"+username+"?start="+code;
async function startTrial(env,device,film){
  const db=env.DB,t=now(),id="trial:"+device;
  const last=await first(db,"SELECT started FROM alerts WHERE device=?",id);
  if(last?.started>Date.now()-900000)return fail("Wait 15 minutes between live tests.",429);
  const email=await getChannel(db,device,"email"),telegram=await getChannel(db,device,"telegram");
  if(!email?.confirmed&&!telegram?.confirmed)return fail("Connect email or Telegram first.");
  if(email?.confirmed&&!(await mailOnline(db))?.remaining)return fail("Email is currently unavailable.",503);
  if(telegram?.confirmed&&!env.TELEGRAM_BOT_TOKEN)return fail("Telegram is currently unavailable.",503);
  const current=await first(db,"SELECT watch FROM alerts WHERE device=?",device);
  const prefs=JSON.parse(current?.watch||"{}");
  if(!film||film===prefs.film)return fail("Choose another film for the test.");
  if(!await limit(db,"trial-request:"+device,5,3600))return fail("Try again later.",429);
  const movie=(await movies()).find(m=>m.slug===film&&m.status==="now-showing");
  if(!movie)return fail("Choose a film that is now showing.");
  if(!await limit(db,"trial-day:"+device,3,86400)||!await limit(db,"trial-total",12,86400))
    return fail("Daily live test limit reached. Your regular alerts are unaffected.",429);
  const watch={film,id:movie.id,title:movie.title,branches:prefs.branches||locations.map((_,i)=>i),count:prefs.count||1};
  const started=Date.now();
  const saved=await run(db,"INSERT INTO alerts(device,watch,started,status,expires) VALUES(?,?,?,'Waiting for the next scheduled check.',?) ON CONFLICT(device) DO UPDATE SET started=excluded.started,watch=excluded.watch,status=excluded.status,expires=excluded.expires,alerted=NULL,updated=NULL,hits=NULL WHERE alerts.started<=?",
    id,JSON.stringify(watch),started,t+300,started-900000);
  if(!saved)return fail("A live test is already running.",429);
  return reply();
}
async function status(env,device){
  const db=env.DB, mail=await mailOnline(db);
  const result={email:{ready:!!mail?.remaining},telegram:{ready:!!env.TELEGRAM_BOT_TOKEN}};
  for(const kind of ["email","telegram"]){
    const c=await getChannel(db,device,kind);
    if(!c)continue;
    const m=await first(db,"SELECT event,result,expires FROM channel_messages WHERE device=? AND kind=? ORDER BY rowid DESC LIMIT 1",device,kind);
    Object.assign(result[kind],{connected:!!c.confirmed,pending:c.deadline>now(),
      ...(kind==="email"&&!c.confirmed?{resendAt:c.requested+60,expiresAt:c.deadline}:{}),
      address:kind==="email"?c.destination[0]+"•••@"+c.destination.split("@")[1]:undefined,
      last:m?{event:m.event,result:m.result||(m.expires<=now()?"expired":"queued")}:undefined});
    if(kind==="telegram"&&result.telegram.ready&&result.telegram.pending&&!c.confirmed&&/^@\w{5,32}$/.test(c.destination)){
      const code=await startCode(env,c.optout);
      if(await hash(code)===c.challenge)result.telegram.link=botLink(c.destination.slice(1),code);
    }
  }
  const trial=await first(db,"SELECT * FROM alerts WHERE device=?","trial:"+device);
  if(trial){
    const {title,film,count}=JSON.parse(trial.watch);
    const show=JSON.parse(trial.hits||"[]")[0];
    const active=!trial.alerted&&trial.expires>now();
    result.trial={title,film,count,active,started:Math.floor(trial.started/1000),checked:trial.updated,found:trial.alerted,
      show:show?.cutoff>Date.now()?show:undefined,
      next:Math.ceil(trial.started/1000)+900,
      description:show?show.branch+" · "+show.day+", "+show.label:active?trial.status:"Test ended without a match."};
  }
  return reply(result);
}
async function enqueue(db,c,event,body=""){
  await run(db,"INSERT INTO channel_messages(id,device,kind,event,body,due,expires) SELECT ?,device,kind,?,?,?,? FROM channels WHERE optout=?",
    key(),event,body,now(),now()+600,c.optout);
}
export async function notifyRecovery(db,job,state,env){
  const t=now();
  const queued=await run(db,"INSERT OR IGNORE INTO channel_messages(id,device,kind,started,event,body,due,expires) SELECT ?||kind,device,kind,?,?,?,?,? FROM channels WHERE device=? AND confirmed IS NOT NULL AND expires>? AND EXISTS (SELECT 1 FROM seat_plans WHERE device=? AND token=? AND state=?)",
    job.token,job.started,state,job.token,t,Math.min(t+180,job.expires),job.device,t,job.device,job.token,state);
  if(queued&&env?.TELEGRAM_BOT_TOKEN)await flushTelegram(env);
}
const showLine=s=>s.branch+" · "+s.day+", "+s.label;
const weekdays=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const dayOf=s=>(Number.isInteger(s.weekday)?weekdays[s.weekday]+", ":"")+s.day;
const bdt=paisa=>"BDT "+(paisa/100).toLocaleString("en-US");
// Seats, class and price of a suggested group. Older alerts only kept the label.
export function seatInfo(pick,count){
  if(!pick?.codes?.length)return null;
  const parts=pick.label.split(" | ").filter(p=>p!=="SPLIT");
  const className=pick.category?classLabel(pick.category):parts[1]||"";
  const each=Number.isSafeInteger(pick.price)?bdt(pick.price):"";
  const total=Number.isSafeInteger(pick.price)?bdt(pick.price*count):parts[2]||"";
  return {codes:pick.codes,className,split:!!pick.split,
    price:(each?each+" each · ":"")+total+" total"+(count>1?" for "+count:"")+", before fees"};
}
// Suggest seats from the latest map: the first show's best group, or the best group in the alert.
function seatLine(show,hits,count,classes=[]){
  const own=hits.find(h=>h.id===show?.id)?.pick;
  if(own)return "Suggested seats: "+own.label.replaceAll(" | "," · ")+" ("+count+(count===1?" ticket":" tickets")+", before fees)";
  const best=hits.find(h=>h.recommended&&h.pick);
  if(best)return "Best seats: "+showLine(best)+" · "+best.pick.label.replaceAll(" | "," · ");
  // Seats were compared, and none in the chosen class fit the group.
  return classes.length&&hits[0]?.compared?"No "+classes.map(classLabel).join(" or ")+" seats together in the shows checked. Other classes may be open.":"";
}
async function claim(db,kind,count){
  if(!count)return [];
  const t=now();
  const from="FROM channel_messages m JOIN channels c USING(device,kind) LEFT JOIN alerts a ON a.device=CASE WHEN m.event='trial' THEN 'trial:'||m.device ELSE m.device END";
  // One statement claims the batch, so parallel senders never pick the same messages.
  const token=crypto.randomUUID();
  await run(db,"UPDATE channel_messages SET due=?,attempts=attempts+1,claim=? WHERE id IN (SELECT m.id "+from+" WHERE m.kind=? AND m.due<=? AND m.expires>? AND c.expires>? AND (m.event='verify' AND c.deadline>? OR c.confirmed IS NOT NULL AND m.event!='verify') AND (m.started IS NULL OR m.started=a.started AND a.alerted IS NOT NULL) ORDER BY m.event IN ('release','more') DESC,m.due LIMIT ?)",
    t+120,token,kind,t,t,t,t,count);
  const {results}=await stmt(db,"SELECT m.*,c.destination,c.optout,a.watch,a.hits,a.fresh "+from+" WHERE m.claim=? ORDER BY m.event IN ('release','more') DESC,m.due",token).all();
  const jobs=[];
  for(const m of results){
    const {id,destination:to,event}=m;
    let subject="ShowBell test alert",body="Your ShowBell alerts are connected. This is a test.",booking,link;
    let details={};
    if(event==="verify"){
      subject="Verify your ShowBell email";
      body="Your ShowBell code is "+m.body+". Enter it within 10 minutes. If you didn't request this, ignore this email.";
      details={code:m.body};
    }else if(event==="ready"||event==="changed"){
      const plan=await first(db,"SELECT show_id,choice FROM seat_plans WHERE device=? AND started=? AND token=? AND state=? AND expires>?",m.device,m.started,m.body,event,t);
      if(!plan){
        await run(db,"DELETE FROM channel_messages WHERE id=?",id);
        continue;
      }
      const title=JSON.parse(m.watch).title.replace(/[\r\n]/g," ").slice(0,100);
      const seats=JSON.parse(plan.choice).map(c=>c.seatId).join(", ");
      subject="ShowBell · "+(event==="ready"?"Booking page responding":"Seat availability changed");
      body=title+"\nYour seats: "+seats+"\n"+(event==="ready"?"Booking page responded at the last check. Recheck your seats.":"Availability or price changed. Review nearby seats.")+
        " No seats held.\n\nReview your seats in ShowBell. Opens your seat plan:\n"+origin+"/?show="+plan.show_id;
      if(event==="ready")body+="\n\nOpen this show's seat map on Star Cineplex:\n"+(booking="https://starcineplex.com/shows/"+plan.show_id+"/seats");
      details={title,seats,review:origin+"/?show="+plan.show_id};
    }else if(event==="release"||event==="trial"||event==="more"){
      const hits=JSON.parse(m.hits||"[]");
      const listed=event==="more"?JSON.parse(m.fresh||"[]").map(s=>hits.find(h=>h.id===s.id)||s):hits;
      const watch=JSON.parse(m.watch);
      const title=watch.title.replace(/[\r\n]/g," ").slice(0,100);
      const trial=event==="trial",more=event==="more";
      // Lead with the show the suggested seats came from, so the booking link opens those seats.
      const show=!more&&listed.find(h=>h.recommended&&h.pick)||listed[0];
      subject="ShowBell · "+(trial?"TEST · ":more?"New shows · ":"")+title+(more?"":" tickets")+
        (show&&!trial?" · "+show.branch+", "+show.day:"");
      // Every detail on its own line, and every link says what it opens.
      const seat=!trial&&seatInfo(hits.find(h=>h.id===show?.id)?.pick,watch.count);
      const note=!trial&&!seat&&seatLine(show,hits,watch.count,watch.classes);
      const lines=[trial?"TEST · Live schedule check":"",(more?"New shows for ":"")+title+(more||trial?"":" · tickets are open")];
      if(show)lines.push("Cinema: "+show.branch,"Date: "+dayOf(show),"Showtime: "+show.label,"Tickets: "+watch.count);
      else lines.push("A matching show was listed.");
      if(seat)lines.push("Seats: "+seat.codes.join(", ")+(seat.className?" · "+seat.className:"")+(seat.split?" (not all together)":""),"Price: "+seat.price);
      else if(note)lines.push(note);
      body=lines.filter(Boolean).join("\n");
      if(!trial&&/^[a-f0-9-]{36}$/.test(show?.id)){
        booking="https://starcineplex.com/shows/"+show.id+"/seats";
        body+="\n\n"+(seat?"Book "+seat.codes.join(" ")+" on Star Cineplex. Opens this show's seat map; tap those seats, then pay:":
          "Book this show on Star Cineplex. Opens its seat map:")+"\n"+booking;
      }
      const review=booking&&watch.film?origin+"/?now=1&film="+encodeURIComponent(watch.film)+
        "&count="+watch.count+"&branches="+watch.branches.join(",")+"&seat="+show.id:origin+"/?suggested=1";
      const others=trial?[]:listed.filter(s=>s!==show);
      details={title,show:show&&{...show,day:dayOf(show)},count:watch.count,review,seat,note:note||undefined,
        others:others.slice(0,2).map(showLine),extra:Math.max(0,others.length-2)};
      if(!trial)body+="\n\nReview these seats in ShowBell. Opens the same show with the seats outlined:\n"+review;
      if(others.length)body+="\n\nOther matching shows:\n"+others.slice(0,2).map(showLine).join("\n")+
        (others.length>2?"\n+"+(others.length-2)+" more":"");
      body+=trial?"\n\nYour regular alert is unchanged. No seats held.":"\n\nAvailability can change. No seats are held.";
      if(!trial)link=review;
      if(seat)details.bookLabel="Book "+seat.codes.join(" ")+" on Star Cineplex";
    }
    if(kind==="email"&&(event==="verify"||event==="test"))body+="\n\nNot in your inbox? Mark this email Not spam and add this sender to your contacts so ticket alerts arrive on time.";
    if(event!=="verify")body+=kind==="email"?"\n\nStop these alerts\n"+origin+"/#unsubscribe="+m.optout:"\n\nSend /stop to disconnect.";
    const htmlBody=kind==="email"?emailTemplate(event,{...details,booking,optout:m.optout}):undefined;
    jobs.push({id,to,subject,body,event,htmlBody,...(kind==="telegram"&&booking?{booking,review:link,bookLabel:details.bookLabel}:{})});
  }
  return jobs;
}
async function finish(db,id,kind,ok,{retryAfter=0,permanent=false}={}){
  if(ok)await run(db,"UPDATE channel_messages SET due=NULL,result='sent',body='',expires=CASE WHEN event='trial' THEN ? ELSE expires END WHERE id=? AND kind=?",now()+86400,id,kind);
  // Telegram asked us to slow down: wait as told without using up an attempt.
  else if(retryAfter)await run(db,"UPDATE channel_messages SET due=?,attempts=max(0,attempts-1) WHERE id=? AND kind=? AND result IS NULL",now()+retryAfter,id,kind);
  else await run(db,"UPDATE channel_messages SET due=CASE WHEN attempts<4 AND ?=0 THEN ? END,result=CASE WHEN attempts>=4 OR ?=1 THEN 'failed' END WHERE id=? AND kind=? AND result IS NULL",permanent?1:0,now()+45,permanent?1:0,id,kind);
}
async function mailWorker(req,db){
  const secret=req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!secret||!await first(db,"SELECT id FROM mail_service WHERE id=1 AND fingerprint=?",await hash(secret)))return fail("Unauthorized",403);
  const {remaining,acks=[],feedbackAcks=[]}=await req.json();
  if(!Number.isSafeInteger(remaining)||remaining<0||!Array.isArray(acks)||acks.length>10||!Array.isArray(feedbackAcks)||feedbackAcks.length>25)return fail("Invalid batch");
  for(const a of acks)if(typeof a.id==="string")await finish(db,a.id,"email",a.ok===true);
  await feedbackSent(db,feedbackAcks);
  await run(db,"UPDATE mail_service SET heartbeat=?,remaining=? WHERE id=1",now(),remaining);
  if(acks.length||feedbackAcks.length)return reply({jobs:[],feedback:[]});
  const jobs=await claim(db,"email",Math.min(remaining,10));
  // Older senders ignore feedback; ShowBell.gs mails it to its own account.
  return reply({jobs,feedback:await feedbackDue(db,remaining-jobs.length)});
}
async function telegram(env,method,data){
  const res=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/"+method,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(8000)});
  if(!res.ok)return null;
  return (await res.json()).result;
}
// A Telegram error says whether to wait, retry later or give up (blocked bot, deleted chat).
async function sendTelegram(env,data){
  try{
    const res=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(8000)});
    if(res.ok)return {ok:true};
    const error=await res.json().catch(()=>({}));
    if(res.status===429)return {ok:false,retryAfter:Math.min(300,Math.max(1,Number(error.parameters?.retry_after)||5))};
    return {ok:false,permanent:res.status===400||res.status===403};
  }catch{return {ok:false}}
}
// About four messages a second per invocation keeps several parallel invocations under Telegram's broadcast limit.
export async function flushTelegram(env,{limit=8,pace=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  if(!env.TELEGRAM_BOT_TOKEN)return 0;
  const jobs=await claim(env.DB,"telegram",limit);
  let wait=0;
  for(let i=0;i<jobs.length;i+=4){
    const began=Date.now();
    await Promise.all(jobs.slice(i,i+4).map(async job=>{
      if(wait)return finish(env.DB,job.id,"telegram",false,{retryAfter:wait});
      const buttons=job.booking?[[{text:job.bookLabel||"Book on Star Cineplex",url:job.booking}],
        ...(job.review?[[{text:"Review seats in ShowBell",url:job.review}]]:[])]:null;
      const result=await sendTelegram(env,{chat_id:job.to,text:job.body,
        reply_markup:buttons?{inline_keyboard:buttons}:undefined,link_preview_options:{is_disabled:true}});
      if(result.retryAfter)wait=result.retryAfter;
      await finish(env.DB,job.id,"telegram",result.ok,result);
    }));
    const rest=1000-(Date.now()-began);
    if(i+4<jobs.length&&rest>0)await pace(rest);
  }
  return jobs.length;
}
async function hook(req,env){
  const db=env.DB;
  if(!env.TELEGRAM_BOT_TOKEN||req.headers.get("X-Telegram-Bot-Api-Secret-Token")!==await hash("showbell-webhook-"+env.TELEGRAM_BOT_TOKEN))return fail("Unauthorized",403);
  const {message:m}=await req.json();
  if(m?.chat?.type!=="private"||!Number.isSafeInteger(m.chat.id)||m.chat.id<=0||m.chat.id!==m.from?.id||m.from.is_bot)return reply();
  const id=String(m.chat.id);
  const answer=text=>reply({method:"sendMessage",chat_id:m.chat.id,text});
  if(m.text==="/stop"){
    await run(db,"DELETE FROM channels WHERE destination=? AND kind='telegram'",id);
    return answer("Disconnected from ShowBell.");
  }
  const code=m.text?.match(/^\/start ([a-f0-9]{32})$/)?.[1];
  if(!code){
    if(m.text!=="/start")return reply();
    const linked=await first(db,"SELECT 1 FROM channels WHERE kind='telegram' AND destination=? AND confirmed IS NOT NULL AND expires>?",id,now());
    if(linked)return answer("ShowBell is connected. Watch a film in your linked browser to receive ticket alerts here. Send /stop to disconnect.");
    return answer("In the browser where you watch films, open "+origin+"/?telegram=1 and choose Connect Telegram. Open the private link and tap Start.");
  }
  const ok=await run(db,"UPDATE channels SET destination=?,confirmed=?,challenge=NULL,deadline=NULL,expires=? WHERE kind='telegram' AND challenge=? AND deadline>? AND confirmed IS NULL",id,now(),now()+lifetime,await hash(code),now());
  return answer(ok?"ShowBell connected. Your ticket alerts will arrive here. Send /stop to disconnect.":"Link expired or used. Connect again from ShowBell.");
}
export async function service(req,env,path){
  if(req.method!=="POST")return fail("POST required",405);
  if(Number(req.headers.get("content-length"))>16384)return fail("Too large",413);
  return path==="/api/mail-worker"?mailWorker(req,env.DB):hook(req,env);
}
export async function channels(req,env,ctx,device,path){
  const db=env.DB,t=now();
  if(req.method==="GET"&&path==="/api/channels"&&device)return status(env,device);
  if(req.method!=="POST")return fail("Reload ShowBell.");
  const input=await req.json();
  if(path==="/api/channels/unsubscribe"&&/^[a-f0-9]{32}$/.test(input.token)){
    await run(db,"DELETE FROM channels WHERE kind='email' AND optout=?",input.token);
    return reply();
  }
  if(!device)return fail("Allow cookies and reload ShowBell.");
  if(path==="/api/channels/trial")return startTrial(env,device,input.film);
  const kind=input.kind;
  if(!["email","telegram"].includes(kind))return fail("Choose an alert method.");
  const c=await getChannel(db,device,kind);
  if(path==="/api/channels/off"){
    await run(db,"DELETE FROM channels WHERE device=? AND kind=?",device,kind);
    return reply();
  }
  if(path==="/api/channels/verify"&&kind==="email"){
    const code=String(input.code);
    if(!c?.challenge||c.deadline<=t||!(/^\d{6}$/.test(code)))return fail("Enter a valid six-digit code.");
    const match=c.challenge===await hash(device+c.optout+code);
    if(!match){
      await run(db,"UPDATE channels SET attempts=attempts+1 WHERE challenge=? AND attempts<5",c.challenge);
      return fail("Incorrect code. After five attempts request a new one.");
    }
    if(!await run(db,"UPDATE channels SET confirmed=?,deadline=NULL,challenge=NULL,expires=? WHERE challenge=? AND attempts<5 AND deadline>?",t,t+lifetime,c.challenge,t))return fail("Request a new code.");
    await run(db,"DELETE FROM channel_messages WHERE device=? AND kind='email' AND event='verify'",device);
    return reply();
  }
  if(kind==="email"?!(await mailOnline(db))?.remaining:!env.TELEGRAM_BOT_TOKEN)return fail("This alert service is currently unavailable.",503);
  if(path==="/api/channels/test"&&c?.confirmed){
    if(!await run(db,"UPDATE channels SET last_test=? WHERE optout=? AND last_test<=?",t,c.optout,t-60))return fail("Try again in a minute.",429);
    if(kind==="email"&&(!await limit(db,"test:"+await hash(c.destination),3,86400)||!await limit(db,"test-total",12,86400)))return fail("Daily test limit reached.",429);
    await enqueue(db,c,"test");
    if(kind==="telegram")ctx.waitUntil(flushTelegram(env));
    return reply();
  }
  const resend=kind==="email"&&path==="/api/channels/resend";
  if(resend&&(!c?.destination||c.confirmed||c.deadline<=t))return fail("Request a new email code.");
  if(resend&&c.requested+60>t)return fail("Wait a minute before requesting another code.",429);
  if((!resend&&path!=="/api/channels/connect")||c?.confirmed)return fail("Refresh your alert settings.");
  const ip=req.headers.get("CF-Connecting-IP")||"local";
  if(!await limit(db,"request:"+kind+await hash(ip),12,3600))return fail("Too many attempts. Try again later.",429);
  const optout=key();
  let destination=null,challenge,code,link;
  if(kind==="email"){
    destination=resend?c.destination:String(input.email||"").trim().toLowerCase();
    if(destination.length>254||!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}$/.test(destination))return fail("Enter one valid email address.");
    const normalized=destination.replace(/^([^@]+)@(gmail|googlemail)\.com$/,(_,user)=>user.split("+")[0].replaceAll(".","")+"@gmail.com");
    const recipient=await hash(normalized);
    if(!await limit(db,"minute:"+recipient,1,60))return fail("Wait a minute before requesting another code.",429);
    if(!await limit(db,"day:"+recipient,3,86400))return fail("Three codes requested in 24 hours. Use your latest code or try again tomorrow.",429);
    if(!await limit(db,"verify-total",30,86400))return fail("Daily email limit reached. Try Telegram or browser alerts.",429);
    code=String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000);
    challenge=await hash(device+optout+code);
  }else{
    const me=await telegram(env,"getMe",{});
    if(!/^\w{5,32}$/.test(me?.username||""))return fail("Telegram is unavailable.",503);
    destination="@"+me.username; // Replaced by the private chat ID only on /start.
    code=await startCode(env,optout);challenge=await hash(code);
    link=botLink(me.username,code);
  }
  await run(db,"DELETE FROM channels WHERE device=? AND kind=? AND (confirmed IS NULL OR expires<=?)",device,kind,t);
  if(!await run(db,"INSERT OR IGNORE INTO channels(device,kind,destination,challenge,deadline,requested,expires,optout) VALUES(?,?,?,?,?,?,?,?)",device,kind,destination,challenge,t+600,t,t+600,optout))return fail("Refresh your settings.");
  if(kind==="email")await enqueue(db,{optout},"verify",code);
  return reply({link});
}
export async function cleanupChannels(db){
  if(now()%3600>=60)return;
  for(const table of ["channels","channel_messages","channel_limits"])await run(db,"DELETE FROM "+table+" WHERE expires<=?",now());
  await cleanupFeedback(db);
}

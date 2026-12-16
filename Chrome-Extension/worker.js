// Only a confirmed ShowBell request can open a job. Serialize tab/alert events so
// two windows cannot independently obtain permission to submit the same show.
importScripts("armed.js");
const cinema="https://starcineplex.com", desk="https://showbell.pages.dev", api="https://api.kichole.com";
const session=chrome.storage.session, local=chrome.storage.local;
const jobKey=id=>"showbell-job-"+id;
const alarmKey=id=>"showbell-wake-"+id;
const lockKey=path=>"submitted-"+path;
const get=async id=>(await session.get(jobKey(id)))[jobKey(id)];
const put=job=>session.set({[jobKey(job.tab)]:job});
const jobs=async()=>Object.entries(await session.get(null)).filter(([key])=>key.startsWith("showbell-job-")).map(([,job])=>job);
const link=job=>cinema+job.plan.path+"#"+job.token;
const codes=group=>group.map(s=>s.code).join(", ");
let serial=Promise.resolve();
function enqueue(fn){
  const result=serial.then(fn);
  serial=result.catch(()=>{});
  return result;
}
// Spoken alerts reach someone away from the screen. Only armed bookings use them.
// Browsers ship no "English (Bangladesh)" voice. A Bangla voice reading English gives that accent;
// otherwise use the nearest South Asian voice, then the default.
const accents=[/^bn-BD/i,/^bn/i,/^en-IN/i,/^hi-IN/i];
async function accent(){
  const voices=await chrome.tts.getVoices().catch(()=>[]);
  for(const lang of accents){
    const fit=voices.filter(v=>lang.test(v.lang||"")&&v.voiceName);
    const v=fit.find(v=>/natural/i.test(v.voiceName))||fit[0];
    if(v)return v;
  }
  return null;
}
async function speak(text){
  const v=await accent();
  try{chrome.tts.speak(text,{rate:.9,volume:1,...(v&&{voiceName:v.voiceName,lang:v.lang})},()=>void chrome.runtime.lastError)}catch{}
  return v?.voiceName||"Default voice";
}
const spoken={payment:"ShowBell. Payment is ready on Star Cineplex. Please review and pay.",
  attention:"ShowBell. Your turn. Please finish the Star Cineplex security check.",
  review:"ShowBell. Please check the Star Cineplex tab."};
async function progress(job,state,text,notify=false){
  const msg={type:"progress",state,text,tab:job.tab,token:job.token};
  await chrome.tabs.sendMessage(job.source,msg).catch(()=>{});
  if(notify)await chrome.notifications.create(job.token,{
    type:"basic",iconUrl:"icon-192.png",
    title:state==="payment"?"ShowBell · Payment ready":state==="attention"?"ShowBell · Your turn":"ShowBell · Check Cineplex",
    message:text,priority:2,requireInteraction:true
  }).catch(()=>{});
  if(notify&&job.plan.armed)speak(spoken[state]||spoken.review);
}
async function finish(job,state,text){
  if(job.plan.armed){
    const a=await armed();
    if(a?.state==="booking")await saveArm({...a,state:"done",ended:text});
  }
  await chrome.alarms.clear(alarmKey(job.tab));
  await session.remove(jobKey(job.tab));
  await session.set({[job.token]:{tab:job.tab,source:job.source}});
  await progress(job,state,text,true);
}
const unknown="Checkout status unknown. Check My tickets and the Cineplex tab before trying again. No repeat submission.";
async function halt(job,reason){
  await finish(job,"review",job.state==="sent"?unknown:reason);
}
async function focus(id){
  const tab=await chrome.tabs.update(id,{active:true});
  await chrome.windows.update(tab.windowId,{focused:true});
}
chrome.notifications.onClicked.addListener(async token=>{
  if(token==="showbell-armed"){
    const a=await armed();
    if(a?.tab)await focus(a.tab).catch(()=>{});
    return chrome.notifications.clear(token);
  }
  const target=(await session.get(token))[token];
  if(target)await focus(target.tab).catch(()=>{});
  await chrome.notifications.clear(token);
});
function validGroup(group){
  return Array.isArray(group)&&group.length>0&&group.length<=10&&
    group.every(s=>s&&/^[A-Z]+\d+$/.test(s.code)&&typeof s.category==="string"&&Number.isFinite(s.price)&&s.price>0)&&
    new Set(group.map(s=>s.code)).size===group.length;
}
function validPlan(p){
  return p&&/^\/shows\/[0-9a-f-]{36}\/seats$/.test(p.path)&&Number.isFinite(p.expires)&&
    p.expires>Date.now()&&p.expires<=Date.now()+90000&&validGroup(p.seats)&&
    Array.isArray(p.backups)&&p.backups.length<=3&&p.backups.every(g=>validGroup(g)&&g.length===p.seats.length&&
      g.every((s,i)=>s.category===p.seats[i].category&&s.price===p.seats[i].price));
}
async function open(plan,source,armedBooking=false){
  if(!validPlan(plan))return {ok:false};
  const other=(await jobs()).find(j=>j.plan.path===plan.path);
  const expired=Object.entries(await local.get(null)).filter(([k,t])=>k.startsWith("submitted-")&&t<=Date.now());
  if(expired.length)await local.remove(expired.map(([k])=>k));
  const key=lockKey(plan.path);
  if(other||((await local.get(key))[key]||0)>Date.now()){
    if(other)await focus(other.tab).catch(()=>{});
    return {ok:false,blocked:true};
  }
  const tab=await chrome.tabs.create({url:"about:blank"});
  const job={source,tab:tab.id,token:"showbell-"+crypto.randomUUID(),state:"opening",retries:0,
    plan:{...plan,expires:Date.now()+600000,armed:armedBooking}};
  await put(job);
  await chrome.alarms.create(alarmKey(job.tab),{when:job.plan.expires});
  await chrome.tabs.update(job.tab,{url:link(job)});
  return {ok:true,tab:job.tab,token:job.token};
}
async function schedule(job,wait=0){
  if(job.state==="waiting")return;
  const seconds=Math.max(wait,[5,10,20,40,60][Math.min(job.retries,4)]);
  const due=Date.now()+seconds*1000;
  if(due>=job.plan.expires||job.retries>=10){
    await halt(job,"Retry window ended. Review the show in Cineplex.");
    return;
  }
  job.retries++;job.state="waiting";job.due=due;
  await put(job);
  await chrome.alarms.create(alarmKey(job.tab),{when:due});
  // A sleeping MV3 worker may deliver short alarms late. Both paths use the same lock.
  if(seconds<30)setTimeout(()=>enqueue(()=>wake(job.tab)),seconds*1000+50);
  const text="Cineplex busy. Retrying in "+seconds+"s ("+job.retries+"/10).";
  await progress(job,"waiting",text);
  await chrome.tabs.sendMessage(job.tab,{type:"waiting",token:job.token,text}).catch(()=>{});
  return {text};
}
async function wake(id){
  const job=await get(id);
  if(!job)return;
  if(job.plan.expires<=Date.now()||job.state==="sent")return halt(job,"Approval expired. No further attempts.");
  if(job.state!=="waiting")return;
  if(Date.now()<job.due){
    await chrome.alarms.create(alarmKey(id),{when:job.due});
    return;
  }
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(!tab||tab.url!==link(job)||tab.pendingUrl&&tab.pendingUrl!==link(job))
    return halt(job,"The tab changed. Check the Cineplex tab.");
  job.state="opening";
  await put(job);
  await chrome.alarms.create(alarmKey(id),{when:job.plan.expires});
  // Navigate by GET. Never reload a previous form submission.
  await chrome.tabs.update(id,{url:"about:blank"});
  await chrome.tabs.update(id,{url:link(job)});
}

// Armed auto-booking: the person approves limits once. When a matching show opens,
// open it in ShowBell, which picks seats within those limits and hands one plan back.
const armKey="showbell-armed", armAlarm="showbell-armed-check";
const armLife=21*86400000, triggerWindow=15*60000;
const armed=async()=>(await local.get(armKey))[armKey];
const saveArm=a=>local.set({[armKey]:a});
function armStatus(a){
  if(!a)return null;
  const {film,title,count,maxPrice,classes=[],branches,days,state,armedAt,expires,lastCheck=0,lastError="",ended="",show=null}=a;
  return {film,title,count,maxPrice,classes,branches:branches.length,days,state,armedAt,expires,lastCheck,lastError,ended,show};
}
async function arm(input){
  if(!ShowBellArmed.valid(input))return {ok:false};
  const {film,movieId,title,count,maxPrice,classes=[],branches,venues,days,period,zone}=input;
  const a={film,movieId,title,count,maxPrice,classes,branches,venues,days,period,zone,state:"armed",armedAt:Date.now(),expires:Date.now()+armLife};
  await saveArm(a);
  // 30 seconds is Chrome's shortest repeating alarm. One request per check, for one film.
  await chrome.alarms.create(armAlarm,{periodInMinutes:.5});
  enqueue(checkArmed);
  return {ok:true,status:armStatus(a)};
}
async function disarm(){
  await local.remove(armKey);
  await chrome.alarms.clear(armAlarm);
  return {ok:true,status:null};
}
async function endArm(a,ended){
  await saveArm({...a,state:"ended",ended});
  await chrome.alarms.clear(armAlarm);
}
async function checkArmed(){
  const a=await armed();
  if(a?.state==="triggered"&&Date.now()-a.triggeredAt>=triggerWindow)return endArm(a,"Tickets opened. The auto-booking window ended.");
  if(a?.state!=="armed")return chrome.alarms.clear(armAlarm);
  if(Date.now()>=a.expires)return endArm(a,"Auto-booking ended after three weeks. Arm it again if you still need it.");
  if((a.pauseUntil||0)>Date.now())return;
  a.lastCheck=Date.now();
  let shows;
  try{
    const r=await fetch(api+"/inventory/api/shows?movieId="+a.movieId,{cache:"no-store",credentials:"omit",
      redirect:"error",signal:AbortSignal.timeout(10000)});
    if(r.status===429||r.status===403){
      const wait=Math.max(120,Number(r.headers.get("retry-after"))||0);
      return saveArm({...a,pauseUntil:Date.now()+wait*1000,lastError:"Cineplex asked to slow down. Checking again in "+Math.ceil(wait/60)+" min."});
    }
    if(!r.ok||!r.headers.get("content-type")?.includes("json"))throw Error();
    shows=await r.json();
  }catch{
    return saveArm({...a,lastError:"Cineplex did not respond. Trying again."});
  }
  const [show]=ShowBellArmed.matches(shows,a);
  if(!show)return saveArm({...a,lastError:"",pauseUntil:0});
  const url=desk+"/?now=1&film="+encodeURIComponent(a.film)+"&count="+a.count+"&branches="+a.branches.join(",")+"&seat="+show.id;
  const tab=await chrome.tabs.create({url,active:true});
  // Saved before this task ends, so the new tab's first message already sees it.
  await saveArm({...a,state:"triggered",triggeredAt:Date.now(),tab:tab.id,lastError:"",
    show:{id:show.id,path:"/shows/"+show.id+"/seats",date:show.date,time:show.time.slice(0,5)}});
  await chrome.alarms.clear(armAlarm);
  await chrome.windows.update(tab.windowId,{focused:true,drawAttention:true}).catch(()=>{});
  await chrome.notifications.create("showbell-armed",{type:"basic",iconUrl:"icon-192.png",title:"ShowBell · Tickets are open",
    message:a.title+": picking "+a.count+(a.count===1?" seat":" seats")+((a.classes||[]).length?" in "+a.classes.join(" or "):"")+
      " within BDT "+a.maxPrice+" each. Stay close to finish the security check and pay.",
    priority:2,requireInteraction:true}).catch(()=>{});
  speak("ShowBell. Tickets are open for "+a.title+". Selecting your seats now. Please come to your computer.");
}
// Only the tab that ShowBell opened for the release, within its window, can hand back one plan.
async function autobook(plan,source){
  const a=await armed();
  if(a?.state!=="triggered"||a.tab!==source||Date.now()-a.triggeredAt>=triggerWindow||!validPlan(plan)||
     plan.path!==a.show.path||plan.seats.length!==a.count||
     ![plan.seats,...plan.backups].every(g=>g.every(s=>ShowBellArmed.allowed(s,a))))return {ok:false};
  await saveArm({...a,state:"booking"});
  const result=await open(plan,source,true);
  if(!result.ok)await saveArm({...a,state:"ended",ended:result.blocked?"A checkout for this show is already active.":"Checkout could not start. Review the show yourself."});
  return result;
}
async function restoreArm(){
  if((await armed())?.state==="armed")await chrome.alarms.create(armAlarm,{periodInMinutes:.5});
}
chrome.runtime.onStartup.addListener(()=>enqueue(restoreArm));
chrome.runtime.onInstalled.addListener(()=>enqueue(restoreArm));

chrome.alarms.onAlarm.addListener(a=>{
  if(a.name===armAlarm)enqueue(checkArmed);
  if(a.name.startsWith("showbell-wake-"))enqueue(()=>wake(Number(a.name.slice("showbell-wake-".length))));
});
chrome.tabs.onRemoved.addListener(id=>enqueue(async()=>{
  const a=await armed();
  if(a?.state==="triggered"&&a.tab===id)await endArm(a,"You closed the auto-booking tab.");
  const job=await get(id);
  if(job)await halt(job,"Cineplex tab closed. Automatic checks stopped.");
  const records=await session.get(null);
  for(const [key,item] of Object.entries(records))if(key.startsWith("showbell-")&&item.tab===id)await session.remove(key);
}));
async function failedLoad(e,wait=0){
  const job=await get(e.tabId);
  if(job&&job.state==="opening"&&e.method==="GET"&&e.url.split("#")[0]===cinema+job.plan.path)
    await schedule(job,wait);
}
const filter={urls:[cinema+"/shows/*/seats*"],types:["main_frame"]};
chrome.webRequest.onErrorOccurred.addListener(e=>{
  if(/^net::ERR_(CONNECTION_(RESET|TIMED_OUT|CLOSED)|TIMED_OUT|INTERNET_DISCONNECTED|NETWORK_CHANGED)$/.test(e.error))
    enqueue(()=>failedLoad(e));
},filter);
chrome.webRequest.onHeadersReceived.addListener(e=>{
  if(![408,502,503,504].includes(e.statusCode))return;
  const h=e.responseHeaders?.find(h=>h.name.toLowerCase()==="retry-after")?.value;
  const wait=h?Number(h)||Math.ceil((Date.parse(h)-Date.now())/1000)||0:0;
  enqueue(()=>failedLoad(e,wait));
},filter,["responseHeaders"]);

async function handle(msg,sender){
  const id=sender.tab.id,url=new URL(sender.url);
  if(url.origin===desk){
    if(msg.type==="arm")return arm(msg.arm);
    if(msg.type==="disarm")return disarm();
    if(msg.type==="armStatus")return {status:armStatus(await armed())};
    if(msg.type==="voice")return {voice:await speak("ShowBell. Tickets are open. Please come to your computer and finish the booking.")};
    if(msg.type==="autobook"){
      const a=await armed();
      return a?.state==="triggered"&&a.tab===id&&Date.now()-a.triggeredAt<triggerWindow?
        {showId:a.show.id,count:a.count,maxPrice:a.maxPrice,classes:a.classes||[],title:a.title}:null;
    }
    if(msg.type==="open"&&msg.autobook)return autobook(msg.plan,id);
    if(msg.type==="open")return open(msg.plan,id);
    const job=await get(msg.tab);
    const target=job||(await session.get(msg.token))[msg.token];
    if(target?.source!==id||target.tab!==msg.tab||job&&job.token!==msg.token)return;
    if(msg.type==="focus")await focus(msg.tab);
    if(msg.type==="stop"&&job){
      await chrome.tabs.sendMessage(job.tab,{type:"stop",token:job.token}).catch(()=>{});
      await halt(job,"Stopped by you. Review the Cineplex tab.");
    }
    return;
  }
  if(url.origin!==cinema)return;
  const job=await get(id);
  if(!job)return;
  if(msg.type==="watchPayment")return job.state==="sent";
  if(msg.type==="payment"&&job.state==="sent"){
    await finish(job,"payment","Payment ready for "+job.plan.title+" · "+job.chosen+". Review and pay on Cineplex.");
    return true;
  }
  if(sender.url!==link(job))return;
  if(msg==="claim"){
    if(job.state!=="opening"||Date.now()>=job.plan.expires)return;
    job.state="active";job.document=sender.documentId;
    await put(job);
    return {...job.plan,fromWeb:true,token:job.token};
  }
  if(job.document!==sender.documentId||msg.token!==job.token)return;
  if(msg.type==="stop")return halt(job,msg.reason);
  if(msg.type==="attention"&&job.plan.armed&&job.state==="active"){
    if(!job.attention){
      job.attention=true;
      await put(job);
      await progress(job,"attention","Finish the Cineplex security check. ShowBell continues after it clears.",true);
    }
    return true;
  }
  if(msg.type==="rejected"&&job.state==="sent"){
    // Only an explicit terminal rejection that says no hold was created unlocks a retry.
    await local.remove(lockKey(job.plan.path));
    job.state="active";
    return schedule(job);
  }
  if(job.state!=="active"||Date.now()>=job.plan.expires)return;
  if(msg.type==="retry")return schedule(job);
  if(msg.type==="submit"){
    if(![job.plan.seats,...job.plan.backups].some(g=>codes(g)===msg.chosen))return;
    job.state="sent";job.chosen=msg.chosen;
    // Persist before handing the click to the tab. A missing reply is never a rejection.
    await local.set({[lockKey(job.plan.path)]:Date.now()+30*60000});
    await put(job);
    await chrome.alarms.create(alarmKey(id),{when:Date.now()+60000});
    await progress(job,"sent","Checking checkout for "+job.chosen+". Do not submit again.");
    return true;
  }
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.frameId!==0||!sender.tab)return;
  const url=new URL(sender.url);
  const token=/^#ticket-desk=([0-9a-f]{48})$/.exec(url.hash);
  if(message==="claim"&&token&&url.origin===cinema&&/^\/shows\/[\w-]+\/seats$/.test(url.pathname)){
    if(!chrome.runtime.getManifest().host_permissions?.includes("http://127.0.0.1/*"))return;
    fetch("http://127.0.0.1:48763/approve/"+token[1]+url.pathname,{
      method:"POST",credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)
    }).then(r=>r.ok?r.json():null).then(reply).catch(()=>reply(null));
  }else enqueue(()=>handle(message,sender)).then(value=>reply(value??null)).catch(()=>reply(null));
  return true;
});

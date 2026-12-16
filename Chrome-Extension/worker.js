// Only a confirmed ShowBell request can open a job. Serialize tab/alert events so
// two windows cannot independently obtain permission to submit the same show.
const cinema="https://starcineplex.com", desk="https://showbell.pages.dev";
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
async function progress(job,state,text,notify=false){
  const msg={type:"progress",state,text,tab:job.tab,token:job.token};
  await chrome.tabs.sendMessage(job.source,msg).catch(()=>{});
  if(notify)await chrome.notifications.create(job.token,{
    type:"basic",iconUrl:"icon-192.png",title:state==="payment"?"ShowBell · Payment ready":"ShowBell · Check Cineplex",
    message:text,priority:2,requireInteraction:true
  }).catch(()=>{});
}
async function finish(job,state,text){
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
async function open(plan,source){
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
    plan:{...plan,expires:Date.now()+600000}};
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
chrome.alarms.onAlarm.addListener(a=>{
  if(a.name.startsWith("showbell-wake-"))enqueue(()=>wake(Number(a.name.slice("showbell-wake-".length))));
});
chrome.tabs.onRemoved.addListener(id=>enqueue(async()=>{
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

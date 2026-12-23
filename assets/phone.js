"use strict";
const cineplex="https://starcineplex.com";
let pushKey, audio, latest, pollTimer, displayKey="", mutating=false, alarmTimer, refreshing=false, linked=false;
const key="ticket-desk.";
let branchFilter="";
let lowestFirst=false;
const taka=n=>"৳"+(n/100).toLocaleString("en-US");
const categoryName=name=>name==="vip"?"VIP":name[0].toUpperCase()+name.slice(1).replace(/_/g," ");
const listedFares=show=>Object.entries(show.prices||{}).filter(([,n])=>Number.isSafeInteger(n)&&n>0)
  .map(([category,price])=>({category,price})).sort((a,b)=>a.price-b.price);
function fareLines(parent,fares,count){
  parent.replaceChildren();
  const lowest=fares.find(f=>f.available===undefined||f.available>=count);
  for(const f of fares){
    const line=node(parent,"div","","fare-line");
    const name=node(line,"span",categoryName(f.category));
    if(lowest&&f.price===lowest.price&&fares.length>1&&(f.available===undefined||f.available>=count))
      node(name,"em",f.available===undefined?"Lowest listed":"Lowest");
    node(line,"span",taka(f.price)+(count>1?" × "+count+" = "+taka(f.price*count):""));
    if(f.available!==undefined)node(line,"span",f.available===0?"Unavailable":f.available<count?"Only "+f.available+" left":f.available+" left","stock");
  }
}
let hosted=false;
let cloud=false;
let venues=[];
let pushMessage="",pushBusy=false;
const receipts=new Map();
let testReceipt=null;
function receiptLabel(state){
  const delivered=receipts.get("watch-"+state.started);
  return delivered?"Alert received by this browser at "+timeString(delivered/1000)+" Dhaka time.":state.delivery;
}
function updateReceipt(receipt){
  if(!receipt?.id||!receipt.at)return;
  receipts.set(receipt.id,receipt.at);
  if(receipt.id===testReceipt){
    pushMessage="Test received by this browser. Check your notification tray.";
    const info=document.querySelector(".push-info");
    if(info)info.textContent=pushMessage;
  }
  const status=document.querySelector(".delivery-status");
  if(status&&latest&&receipt.id==="watch-"+latest.started)status.textContent=receiptLabel(latest);
}
async function loadReceipts(){
  if(!("caches" in window))return;
  try{
    for(const type of ["test","watch"]){
      const response=await caches.match("/.delivery/"+type);
      if(response)updateReceipt(await response.json());
    }
  }catch{}
}
const checkedSeats=new Map();
let nearbyObserver;
async function checkVisible(entries){
  for(const entry of entries){
    if(!entry.isIntersecting||!entry.target.isConnected)continue;
    const row=entry.target;
    nearbyObserver.unobserve(row);
    const {seatId,seatKey}=row.dataset;
    try{
      const result=await api("seats?id="+encodeURIComponent(seatId)+"&zone="+encodeURIComponent(seatZone()));
      checkedSeats.set(seatKey,{groups:result.groups,fares:result.fares,time:Date.now()});
      if(row.isConnected){
        if(result.fares)fareLines(row.previousElementSibling,result.fares,Number(row.dataset.quantity));
        showGroups(row,result.groups);
      }
    }catch{if(row.isConnected)row.textContent="Use the seat map to check availability."}
  }
}
function showGroups(parent,groups){
  parent.replaceChildren();
  if(!groups.length){node(parent,"small","No suitable group. Check the full map.");return}
  const first=groups[0].split(" | ");
  node(parent,"strong",first.slice(0,-1).join(" · ")+" — "+first.at(-1));
  if(groups.length>1){
    const more=node(parent,"details");
    node(more,"summary","Other nearby seats");
    groups.slice(1).forEach(group=>node(more,"p",group.replaceAll(" | "," · ")));
  }
}
function deliveryHint(){
  return hosted?"Alerts are on. We’ll keep checking when you close this tab.":"Phone alerts enabled. Keep the PC running.";
}
const startup=new URLSearchParams(location.search);
const demoMode=webMode&&startup.get("demo")==="1";
const guideMode=webMode&&!demoMode&&startup.get("setup")==="1"&&!!document.querySelector('meta[name="showbell-cloud"]');
const desktopBrowser=/Android|iPhone|iPad|Mobile|OPR\//.test(navigator.userAgent)||navigator.userAgentData?.mobile||
  (navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)?"":/Edg\//.test(navigator.userAgent)?"Edge":/Chrome\//.test(navigator.userAgent)?"Chrome":"";
const browseMode=webMode&&startup.get("now")==="1";
let pairingRequested=startup.get("connect")==="phone";
function remember(k,v){try{localStorage.setItem(key+k,JSON.stringify(v))}catch{}}
function saved(k){try{return JSON.parse(localStorage.getItem(key+k))}catch{return null}}
let noticeRequest;
if(webMode&&!demoMode&&!guideMode)button(document.querySelector(".utility .wrap"),"Notices",()=>updateNotices(true),"notice-link","bell");
function showNotices(result,manual){
  if(document.querySelector("dialog[open]")||document.hidden)return;
  const seen=saved("siteNotices")||[];
  const items=(result.items||[]).filter(item=>manual||!seen.includes(item.text));
  if(!manual&&(!items.length||(latest?.alerted&&!latest.stale)))return;
  const box=node(document.body,"dialog","","notices");
  box.setAttribute("aria-label","Cinema notices");
  const bar=node(box,"div","","branch-header");
  node(bar,"strong","Cinema notices");
  button(bar,"Close",()=>box.close(),"quiet");
  const body=node(box,"div","","notice-body");
  const link=(parent,label,path)=>{
    const a=node(parent,"a",label,"quiet");
    a.href=cineplex+path;a.target="_blank";a.rel="noopener noreferrer";
  };
  for(const item of items){
    const article=node(body,"article");
    node(article,"small","STAR Cineplex");
    node(article,"p",item.text);
    link(article,"View on Star Cineplex",item.path);
  }
  if(result.incomplete)node(body,"p","Some pages could not be checked. Visit Star Cineplex for the latest updates.");
  else if(!items.length)node(body,"p","No notices found on the pages checked.");
  if(!items.length)link(body,"Open Star Cineplex","/");
  const foot=node(box,"div","","branch-footer");
  node(foot,"small","STAR Cineplex website");
  button(foot,"Got it",()=>box.close(),"primary");
  box.onclose=()=>box.remove();
  box.showModal();
  if(items.length)remember("siteNotices",[...new Set([...items.map(item=>item.text),...seen])].slice(0,40));
}
async function updateNotices(manual=false){
  if(document.hidden||(!manual&&document.querySelector("dialog[open]")))return;
  const film=latest?.film;
  if(!noticeRequest)noticeRequest=api("notices").catch(()=>({items:[],incomplete:true})).finally(()=>{noticeRequest=null});
  const result=await noticeRequest;
  if(film===latest?.film)showNotices(result,manual);
}
async function api(path,data){
  const res=await fetch("/api/"+path,data===undefined?{cache:"no-store"}:{
    method:"POST",headers:{"Content-Type":"application/json","X-Ticket-Desk":"1"},
    body:JSON.stringify(data)
  });
  if(!res.ok){
    const msg=await res.json().catch(()=>({}));
    throw Object.assign(new Error(typeof msg.detail==="string"?msg.detail:"Could not update your alert. Try again."),
      {permanent:msg.permanent||res.status<500,retryAfter:msg.retryAfter||0});
  }
  return res.json();
}
function unlock(){
  try{
    if(!audio)audio=new AudioContext();
    if(audio.state==="suspended")audio.resume().catch(()=>{});
  }catch{}
}
function chime(){
  if(!audio)return;
  for(const [i,hz] of [740,988,1245].entries()){
    const tone=audio.createOscillator(),amp=audio.createGain(),start=audio.currentTime+i*.17;
    tone.frequency.value=hz;amp.gain.setValueAtTime(.001,start);
    amp.gain.exponentialRampToValueAtTime(.18,start+.015);
    amp.gain.exponentialRampToValueAtTime(.001,start+.4);
    tone.connect(amp);amp.connect(audio.destination);tone.start(start);tone.stop(start+.41);
  }
}
function quiet(){
  clearInterval(alarmTimer);alarmTimer=null;
  document.querySelector(".mute")?.remove();
}
const alertKey=state=>state.started+"-"+(state.notified||state.alerted);
function ring(state){
  if(!state.alerted || !(state.shows?.length) || saved("heard")===alertKey(state))return;
  remember("heard",alertKey(state));
  quiet();chime();navigator.vibrate?.([180,100,180]);
  let repeats=0;
  alarmTimer=setInterval(()=>{if(++repeats>=5)quiet();else chime()},4000);
}
function seatZone(){return saved("seat-zone")||"middle-center"}
function showPeriod(){return saved("show-period")||"any"}
// Bangladesh weeks start on Saturday. Days are Dhaka weekdays, 0 for Sunday.
const weekdays=[[6,"Sat"],[0,"Sun"],[1,"Mon"],[2,"Tue"],[3,"Wed"],[4,"Thu"],[5,"Fri"]];
function showDays(){const days=saved("show-days");return Array.isArray(days)?days.filter(d=>Number.isInteger(d)&&d>=0&&d<=6):[]}
function showAgain(){return saved("show-again")!==false}
function seatClasses(){const list=saved("seat-classes");return Array.isArray(list)?list.filter(c=>typeof c==="string"&&/^[a-z-]{1,30}$/.test(c)):[]}
const classSummary=list=>list.map(categoryName).join(" or ");
// Current prices per branch and class. One request per page.
let priceRequest=null;
function loadPrices(){
  priceRequest??=api("prices").then(d=>Array.isArray(d.prices)?d.prices:[]).catch(()=>{priceRequest=null;return []});
  return priceRequest;
}
// Price range of each class at these branches, cheapest first.
function classPrices(list,branches){
  const found=new Map();
  for(const p of list){
    if(branches.length&&!branches.includes(p.branch))continue;
    const known=found.get(p.category);
    found.set(p.category,known?{...known,min:Math.min(known.min,p.min),max:Math.max(known.max,p.max)}:{category:p.category,min:p.min,max:p.max});
  }
  return [...found.values()].sort((a,b)=>a.min-b.min||a.max-b.max);
}
const priceRange=c=>c.min===c.max?taka(c.min):taka(c.min)+"–"+taka(c.max).replace("৳","");
function daySummary(days=[]){return days.length?weekdays.filter(([d])=>days.includes(d)).map(([,name])=>name).join(", "):"Any day"}
let savePrefs=Promise.resolve();
function persistPrefs(info){
  if(!latest)return;
  const values={zone:seatZone(),period:showPeriod(),days:showDays(),again:showAgain(),classes:seatClasses()};
  const say=text=>{if(info)info.textContent=text};
  say("Saving…");
  savePrefs=savePrefs.then(()=>api("preferences",values)).then(()=>{
    say("Saved for this watch.");
  }).catch(()=>{say("Could not save. Check your connection and select again.")});
}
// One class choice drives the alert, its suggested seats and auto-booking, wherever it is made.
function setClasses(list){
  remember("seat-classes",list);
  checkedSeats.clear();
  persistPrefs(document.querySelector(".prefs-status"));
  document.dispatchEvent(new Event("showbell-classes"));
  refreshAutoBook();
}
// Class chips with today's price range at the watched branches.
function classChips(parent,withNote){
  const box=node(parent,"div","","day-picker class-picker");
  box.setAttribute("role","group");box.setAttribute("aria-label","Seat class");
  const note=withNote?node(parent,"small","Loading today’s prices…"):null;
  box.paint=()=>loadPrices().then(list=>{
    if(!box.isConnected)return;
    const branches=latest?.active?latest.branches:pickedBranches();
    const options=classPrices(list,branches);
    const chosen=seatClasses();
    for(const c of chosen)if(!options.some(o=>o.category===c))options.push({category:c});
    box.replaceChildren();
    const any=button(box,"Any class",()=>setClasses([]),"outline");
    any.setAttribute("aria-pressed",String(!chosen.length));
    for(const o of options){
      const b=button(box,categoryName(o.category)+(o.min?" "+priceRange(o):""),()=>{
        const now=new Set(seatClasses());
        if(now.has(o.category))now.delete(o.category);else now.add(o.category);
        setClasses([...now]);
      },"outline");
      b.dataset.category=o.category;
      b.setAttribute("aria-pressed",String(chosen.includes(o.category)));
    }
    if(note)note.textContent=options.some(o=>o.min)?"Today’s prices at your branches, per ticket. A new release can cost more.":
      "Prices are unavailable right now. You can still choose Any class.";
  });
  box.paint();
  return box;
}
function preferredZone(parent){
  const region=node(parent,"details","","zone-picker");
  const label=node(region,"summary");
  // Seat class comes first. Suggested seats, alerts and auto-booking stay in it.
  node(region,"strong","Seat class","picker-title");
  const classBox=classChips(region,true);
  region.addEventListener("toggle",()=>{if(region.open)classBox.paint()});
  // A class chosen in the Auto-book box shows here too.
  const onClasses=()=>{
    if(!region.isConnected)return document.removeEventListener("showbell-classes",onClasses);
    classBox.paint();summary();
  };
  document.addEventListener("showbell-classes",onClasses);
  node(region,"strong","Showtime and days","picker-title");
  const times=node(region,"select","","show-filter");
  times.setAttribute("aria-label","Preferred showtime");
  for(const [value,name] of [["any","Any showtime"],["day","Before 5 PM"],["evening","5 PM or later"]]){
    const option=node(times,"option",name);option.value=value;
  }
  times.value=showPeriod();
  times.onchange=()=>{remember("show-period",times.value);persistPrefs(info);summary()};
  const dayBox=node(region,"div","","day-picker");
  dayBox.setAttribute("role","group");dayBox.setAttribute("aria-label","Days to alert");
  const anyDay=button(dayBox,"Any day",()=>{remember("show-days",[]);changeDays()},"outline");
  for(const [day,name] of weekdays){
    const b=button(dayBox,name,()=>{
      const days=new Set(showDays());
      if(days.has(day))days.delete(day);else days.add(day);
      remember("show-days",days.size===7?[]:[...days].sort((a,b)=>a-b));changeDays();
    },"outline");
    b.dataset.day=day;
  }
  function paintDays(){
    const days=showDays();
    for(const b of dayBox.querySelectorAll("button"))
      b.setAttribute("aria-pressed",String(b===anyDay?!days.length:days.includes(Number(b.dataset.day))));
  }
  function changeDays(){paintDays();summary();persistPrefs(info)}
  paintDays();
  node(region,"small","No release date yet? Keep Any day. You’ll get the first matching show whenever it opens.");
  const againChoice=node(region,"label","","again-choice");
  const again=node(againChoice,"input");again.type="checkbox";again.checked=showAgain();
  node(againChoice,"span","Alert me again when new shows open");
  again.onchange=()=>{remember("show-again",again.checked);persistPrefs(info)};
  const area=node(region,"div","","zone-grid");
  node(area,"div","Screen","seat-screen");
  node(area,"small","Front rows skipped");
  for(const depth of ["Middle","Back"])for(const side of ["Left","Center","Right"]){
    const name=depth+" "+side.toLowerCase();
    const zone=name.replace(" ","-").toLowerCase();
    const b=button(area,name,()=>{
      remember("seat-zone",zone);checkedSeats.clear();
      for(const el of area.querySelectorAll("button"))el.setAttribute("aria-pressed",String(el===b));
      summary();persistPrefs(info);
    },"outline");
    b.setAttribute("aria-pressed",String(zone===seatZone()));
  }
  function summary(){
    const where=area.querySelector('[aria-pressed="true"]')?.textContent||"Middle center";
    const classes=seatClasses();
    label.textContent=(classes.length?classSummary(classes):"Any class")+" · "+where+" · "+times.selectedOptions[0].textContent+" · "+daySummary(showDays());
  }
  summary();
  node(region,"small","Days decide which shows alert you. Seat class, showtime and seat area choose the suggested seats.");
  const info=node(region,"small","","prefs-status");
  info.setAttribute("role","status");
}
// Open before a watch starts, so people see class, days and seat area. Closing it sticks for this visit.
let setupPrefsOpen=true;
function phoneSettings(side){
  const prefs=node(side,"div","","phone-prefs");
  if(cloud){
    preferredZone(prefs);
    const picker=prefs.querySelector(".zone-picker");
    picker.open=setupPrefsOpen;
    picker.addEventListener("toggle",()=>{setupPrefsOpen=picker.open});
    node(prefs,"small","Manage this alert in the same browser. You can turn on notifications after you start.");
    return;
  }
  phoneButton(prefs);
  const test=button(prefs,"Test alert sound",()=>{
    unlock();chime();
    test.textContent="Play again";
  },"quiet","bell");
  node(prefs,"small",linked?deliveryHint():"For alerts while the screen is locked, connect your phone before starting.");
}
function phoneButton(parent){
  return button(parent,phoneLabel(),phoneDialog,"outline phone-connect","bell");
}
function phoneLabel(){
  return linked?"Phone connected":"Phone alerts";
}
async function phoneDialog(){
  if(document.querySelector(".pairing"))return;
  const box=node(document.body,"dialog","","pairing");
  box.setAttribute("aria-label","Phone alerts");
  const top=node(box,"div","","quantity");
  node(top,"h2","Phone alerts");
  button(top,"Close",()=>box.close(),"quiet");
  box.onclose=()=>box.remove();box.showModal();
  const status=node(box,"p","Preparing your link…");
  status.setAttribute("role","status");
  try{
    const pair=await api("phone",{});
    const url="https://ntfy.sh/"+pair.topic;
    status.textContent=pair.enabled?"Phone alerts are on. Open ntfy at least once a week.":"Subscribe once on your phone. Then choose a film here in this browser.";
    const picture=node(box,"img","","qr");picture.alt="Scan to open your ntfy topic";picture.src="/api/qr";
    const a=node(box,"a","Open ntfy on this phone","primary");
    a.href=url;a.target="_blank";a.rel="noopener noreferrer";
    node(box,"p","Android · Open in Chrome, subscribe and allow notifications. Turn on background notifications in ntfy settings.");
    node(box,"p","iPhone · In Safari, add ntfy to your Home Screen. Open it there, subscribe and allow notifications.");
    const details=node(box,"details");
    node(details,"summary","Copy topic if asked");
    const topic=node(details,"input","","map-link");topic.readOnly=true;topic.value=pair.topic;
    topic.setAttribute("aria-label","Your ntfy topic");
    topic.onclick=()=>topic.select();
    node(box,"small","ntfy.sh receives the film, branch, time and official film link. Anyone with this topic can read or post alerts. Keep it private. No cinema login details are sent.");
    const info=node(box,"p","","notice-text");
    info.setAttribute("role","status");
    const test=button(box,"Send test alert",async()=>{
      test.disabled=true;info.textContent="Sending…";
      try{
        await api("phone/test",{});
        info.textContent="Sent to ntfy. Check your phone, including the lock screen.";
        if(!pair.enabled)confirm.hidden=false;
      }catch(e){info.textContent=e.message}
      finally{test.disabled=false}
    },"outline");
    const confirm=button(box,pair.enabled?"Disconnect phone":"I received it · Enable alerts",async()=>{
      confirm.disabled=true;
      try{
        await api(pair.enabled?"phone/off":"phone/enable",{});
        linked=!pair.enabled;box.close();
        for(const el of document.querySelectorAll(".phone-connect")){
          el.textContent=phoneLabel();icon(el,"bell");
        }
        const helper=document.querySelector(".phone-prefs small");
        if(helper)helper.textContent=linked?deliveryHint():"Phone disconnected.";
        if(latest){displayKey="";await refresh()}
      }catch(e){info.textContent=e.message;confirm.disabled=false}
    },"primary");
    confirm.hidden=!pair.enabled&&!pair.tested;
  }catch{status.textContent="Unable to connect. Check that the server is running."}
}
function pushAvailable(){
  return Boolean(pushKey && window.isSecureContext && "serviceWorker" in navigator &&
    "PushManager" in window && "Notification" in window);
}
async function togglePush(b,state){
  if(pushBusy)return;
  b.disabled=pushBusy=true;
  testReceipt=null;
  pushMessage=state.subscribed?"Turning off alerts…":"Connecting this browser. This can take a minute…";
  const progress=document.querySelector(".push-info");
  if(progress)progress.textContent=pushMessage;
  try{
    if(state.subscribed){
      await api("unsubscribe",{});
      const reg=await navigator.serviceWorker.getRegistration();
      await (await reg?.pushManager.getSubscription())?.unsubscribe();
      pushMessage="Browser alerts are off.";
    }else{
      if(await Notification.requestPermission()!=="granted")throw Error("Allow notifications in your browser settings, then try again.");
      const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error("Reload ShowBell and try again.")),10000))]);
      const raw=atob(pushKey.replaceAll("-","+").replaceAll("_","/")+"=");
      const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(raw,c=>c.charCodeAt(0))});
      const result=await api("subscribe",sub.toJSON());
      testReceipt=result.receipt;
      pushMessage=cloud?"Test sent. Waiting for this browser to confirm delivery…":"Browser alerts enabled.";
      if(testReceipt){
        if(receipts.has(testReceipt))updateReceipt({id:testReceipt,at:receipts.get(testReceipt)});
        else loadReceipts();
        setTimeout(()=>{
          if(testReceipt!==result.receipt||receipts.has(testReceipt))return;
          pushMessage="No delivery confirmation yet. Check notification permissions and your connection.";
          const info=document.querySelector(".push-info");
          if(info)info.textContent=pushMessage;
        },60000);
      }
    }
  }catch(e){pushMessage=e.message||"Notifications unavailable. Try again."}
  finally{
    b.disabled=pushBusy=false;
    const info=document.querySelector(".push-info");
    if(info)info.textContent=pushMessage;
    displayKey="";await refresh();
  }
}
function openOfficial(url){
  if(!url.startsWith(cineplex+"/"))return;
  window.open(url,"_blank","noopener,noreferrer");
}
function showFirstSteps({email={},telegram={}}={}){
  main.querySelector(".first-steps")?.remove();
  const title=main.querySelector(".headline");
  if(!title||saved("setupHidden")||saved("settings")||startup.has("trial")||startup.has("seat"))return;
  const extension=desktopBrowser&&document.documentElement.dataset.showbellExtension!=="1";
  const offerTelegram=!telegram.connected&&telegram.ready!==false;
  if(email.connected&&!extension&&!offerTelegram)return;
  const row=node(main,"section","","first-steps");
  row.setAttribute("aria-label","Get started with ShowBell");
  title.before(row);
  if(offerTelegram){
    const connect=button(row,"",()=>alertMethods("",false,"connect"),"setup-action","telegram");
    node(connect,"strong",telegram.pending?"Finish Telegram setup":"Connect Telegram");
    node(connect,"span","Fastest alerts, with suggested seats.");
  }
  if(!email.connected){
    const connect=button(row,"",()=>alertMethods("",true),"setup-action","mail");
    node(connect,"strong",email.pending?"Verify email":"Connect email");
    node(connect,"span",email.pending?"Enter your 6-digit code.":"Backup alert by email.");
  }
  if(extension){
    const guide=node(row,"a","","setup-action");
    guide.href="/?setup=1";
    icon(guide,"chair");
    node(guide,"strong","Set up extension");
    node(guide,"span","Auto-select seats in "+desktopBrowser+".");
  }
  tool(row,"close","Hide setup",()=>{remember("setupHidden",true);row.remove()},"hide-setup");
}
function phoneHome(){
  nearbyObserver?.disconnect();
  quiet();latest=null;displayKey="";clearTimeout(pollTimer);
  branchFilter="";
  document.title="ShowBell";
  render({view:"home",films});
  const signin=account.querySelector("button");
  if(cloud){
    if(!saved("settings")&&!saved("setupHidden")&&!startup.has("trial")&&!startup.has("seat")&&!startup.has("email")&&!startup.has("telegram")){
      const title=main.querySelector(".headline");
      showFirstSteps();
      api("channels").catch(()=>({})).then(data=>{
        if(title.isConnected&&data.email&&!document.querySelector(".channels[open]"))showFirstSteps(data);
      });
    }
    if(browseMode){
      document.title="Now Showing | ShowBell";
      nav.replaceChildren();
      button(nav,"Back to ShowBell",()=>location.assign("/"),"quiet");
    }
    signin.textContent="My tickets";
    signin.title="Open Star Cineplex";
    signin.className="quiet";
    icon(signin,"external");
    return;
  }
  if(saved("loginOpened")){signin.textContent="My tickets";signin.title="Check sign-in on Star Cineplex"}
  phoneButton(document.querySelector(".searchbar"));
}
async function browseShowtimes(film,qty,ids,resume=""){
  if(mutating||!ids.length)return;
  mutating=true;
  const query="film="+encodeURIComponent(film.slug)+"&count="+qty;
  const back=()=>{history.replaceState(null,"",browseMode?"/?now=1":"/");phoneHome()};
  const branchesChosen=ids.map(i=>branchLabels[i].split(",")[0]);
  const route="/?now=1&"+query+"&branches="+ids.join(",");
  history.replaceState(null,"",route);
  main.replaceChildren();nav.replaceChildren();window.scrollTo(0,0);
  const section=node(main,"section","","phone-watch");
  const header=node(section,"div","","inline");
  image(header,film.poster,"thumb");
  const info=node(header,"div");
  node(info,"div","Now showing","watch-label");
  node(info,"h1",film.title);
  node(info,"small",qty+(qty===1?" ticket":" tickets")+" · Before fees");
  const tools=node(section,"div","","tools");
  const message=node(section,"p","Checking showtimes…");
  message.setAttribute("role","status");
  const list=node(section,"div");
  try{
    const data=await api("showtimes?"+query);
    const shows=data.shows.filter(s=>branchesChosen.includes(s.branch));
    const state={film:film.slug,count:qty,browse:true,route,query};
    message.textContent=shows.length?"":"No matching shows. Try other branches or fewer tickets.";
    const draw=filter=>{
      list.replaceChildren();let day="";
      for(const show of shows){
        if(filter&&show.branch!==filter)continue;
        if(day!==show.day){day=show.day;node(list,"h2",day)}
        const row=node(list,"article","","phone-show");
        node(row,"h3",show.branch);node(row,"p",show.label+" · "+show.available+" listed");
        fareLines(node(row,"div","","show-fares"),listedFares(show),qty);
        button(row,"Choose seats",()=>seatPlanner(show,state),"primary","chair");
      }
    };
    if(new Set(shows.map(s=>s.branch)).size>1)list.before(showFilter(section,shows.map(s=>s.branch),"",draw));
    draw("");
    const chosen=shows.find(s=>s.id===resume);
    if(chosen)seatPlanner(chosen,state);
    else if(resume)message.textContent="That show is no longer available.";
  }catch(e){message.textContent=e.message}
  finally{
    mutating=false;
    button(tools,"Back to films",back,"quiet");
    button(tools,"Refresh shows",()=>browseShowtimes(film,qty,ids),"outline","refresh");
  }
}
async function phoneAction(type,values={}){
  if(mutating)return;
  unlock();
  if(type==="login"){
    remember("loginOpened",true);
    openOfficial(cineplex+"/tickets");
    if(latest||cloud)return;
    type="guest";
  }
  if(type==="guest"){remember("entered",true);return showCatalogue()}
  if(type==="refresh")return showCatalogue();
  mutating=true;clearTimeout(pollTimer);
  try{
    if(type==="start"){
      const selection={film:films[values.index].slug,branches:values.branches,count:values.count};
      if(cloud)Object.assign(selection,{zone:seatZone(),period:showPeriod(),days:showDays(),again:showAgain(),classes:seatClasses()});
      pushMessage="";testReceipt=null;
      remember("settings",selection);
      const watch=await api("watch",selection);
      latest=watch;displayKey="";paintWatch(watch);updateNotices();
    }else if(type==="stop"){
      await api("stop",{});phoneHome();
    }
  }catch(error){
    node(main,"p",error.message||"Unable to reach ShowBell. Check your connection and try again.","offline");
  }finally{
    mutating=false;
    if(latest)schedulePoll();
  }
}
function schedulePoll(){
  clearTimeout(pollTimer);
  const picking=cloud&&latest?.shows?.length&&!latest.shows[0].compared&&Date.now()/1000-latest.updated<15;
  if(!latest)return;
  // Cloud delivery runs independently. Hidden tabs refresh when the user returns.
  if(cloud&&document.hidden)return;
  const waiting=cloud&&!latest.alerted&&(latest.updated||latest.status?.includes("unavailable"));
  pollTimer=setTimeout(refresh,document.hidden?30000:picking?1500:latest.plan?.state==="checking"?2500:waiting?20000:cloud&&latest.updated?8000:2500);
}
async function refresh(){
  if(refreshing||mutating)return;
  refreshing=true;
  const before=latest?.started;
  try{
    const state=await api("status");
    if(mutating||before!==latest?.started)return;
    document.querySelector(".offline")?.remove();
    if(!state.active)return phoneHome();
    latest=state;paintWatch(state);
  }catch{
    if(!document.querySelector(".offline"))node(main,"p","Connection lost. Retrying…","offline");
  }finally{refreshing=false;schedulePoll()}
}
function timeString(timestamp){
  return new Date(timestamp*1000).toLocaleTimeString("en-GB",{timeZone:"Asia/Dhaka",hour:"2-digit",minute:"2-digit",second:"2-digit"});
}
// Armed auto-booking runs in the desktop extension. ShowBell only shows its status and limits.
const newer=(version,min)=>{
  const a=String(version||"0").split(".").map(Number),b=min.split(".").map(Number);
  for(let i=0;i<3;i++)if((a[i]||0)!==b[i])return (a[i]||0)>b[i];
  return true;
};
function armedStatus(){
  try{return JSON.parse(document.documentElement.dataset.showbellArmed||"null")}catch{return null}
}
// The extension speaks when tickets open and when the security check needs the person.
function voiceTest(box){
  const b=button(box,"Test voice",()=>{},"quiet");
  b.dataset.showbellVoice="1";
}
function autoBook(box,state,movie){
  box.replaceChildren();
  node(box,"strong","Auto-book on this computer");
  const root=document.documentElement.dataset;
  if(root.showbellExtension!=="1"||!newer(root.showbellVersion,"1.3.1")){
    node(box,"p",(root.showbellExtension==="1"?"Update the ShowBell extension to 1.3.1":"Install the ShowBell extension")+
      " to select seats in your class and go to checkout the moment tickets open.");
    const guide=node(box,"a","Extension setup","quiet");guide.href="/?setup=1";
    return;
  }
  const armed=armedStatus();
  const keep="Keep this computer awake with this browser open and signed in to Star Cineplex. You finish any security check and pay yourself.";
  const tickets=n=>n+(n===1?" ticket":" tickets");
  if(armed?.film===state.film&&["armed","triggered","booking"].includes(armed.state)){
    const limits=tickets(armed.count)+" · "+(armed.classes?.length?classSummary(armed.classes):"Any class")+
      " · "+armed.branches+(armed.branches===1?" branch":" branches")+" · up to ৳"+armed.maxPrice.toLocaleString("en-US")+" each";
    node(box,"p",{armed:"Armed · "+limits+".",triggered:"Tickets opened. Picking seats in the new tab.",booking:"Checkout started. Check the Cineplex tab."}[armed.state]).setAttribute("role","status");
    if(armed.state==="armed")node(box,"small",armed.lastCheck?"Checked "+timeString(armed.lastCheck/1000)+(armed.lastError?" · "+armed.lastError:" · every 30 seconds"):"Checking…");
    const anyClass=armed.state==="armed"&&!armed.classes?.length;
    if(anyClass)node(box,"small","Books whichever class has the best seats within your price. To book one class only, tap Change class, choose it and arm again.");
    const row=node(box,"div","","arm-actions");
    // Changing the class means arming again, so this disarms first and shows the classes.
    if(anyClass){const change=button(row,"Change class",()=>{},"outline");change.dataset.showbellDisarm="1"}
    const off=button(row,"Disarm",()=>{},"outline");off.dataset.showbellDisarm="1";
    voiceTest(row);
    node(box,"small",keep);
    return;
  }
  if(armed?.film===state.film&&armed.ended)node(box,"small",armed.ended);
  if(armed?.state==="armed")node(box,"small","Armed for "+armed.title+". Arming this film replaces it.");
  // The alert's tickets and branches decide what to book. Class and price are set here too.
  const classes=seatClasses();
  node(box,"p",tickets(state.count)+" · "+(classes.length?classSummary(classes):"Any class")+" · "+branchSummary(state.branches),"auto-what");
  node(box,"strong","Seat class","picker-title");
  classChips(box,false);
  const seats=state.count+(state.count===1?" seat":" seats");
  node(box,"p",state.shows?.length?"Shows are open. Arming books the earliest one within your price right away: the extension picks the best "+
    seats+" and goes to checkout once.":"When a matching show opens, the extension opens it, picks the best "+seats+" within your price and goes to checkout once.");
  const row=node(box,"label","","max-price");
  node(row,"span","Max price per ticket (৳)");
  const input=node(row,"input");
  input.type="number";input.min="50";input.max="10000";input.step="50";input.inputMode="numeric";input.placeholder="1000";
  const key="auto-max."+state.film+"."+classes.join(",");
  input.dataset.key="auto-max";input.value=saved(key)||"";
  const hint=node(box,"small",classes.length?"":"Any class books whichever class has the best seats within your price. Choose a class above to fill in its price.");
  const actions=node(box,"div","","arm-actions");
  const go=button(actions,"Arm auto-booking",()=>{},"primary","bell");
  voiceTest(actions);
  const ids=state.branches.map(i=>venues[i]);
  function update(){
    const max=Number(input.value);
    const ok=Number.isInteger(max)&&max>=50&&max<=10000&&!!movie?.id&&ids.every(Boolean);
    go.disabled=!ok;
    if(!ok)return void delete go.dataset.showbellArm;
    remember(key,max);
    go.dataset.showbellArm=JSON.stringify({film:state.film,movieId:movie.id,title:movie.title,count:state.count,maxPrice:max,classes,
      branches:state.branches,venues:ids,days:state.days||[],period:state.period||"any",zone:state.zone||"middle-center"});
  }
  input.oninput=update;update();
  // Fill the limit from today's top price for the chosen class at these branches.
  if(classes.length)loadPrices().then(list=>{
    const known=classPrices(list,state.branches).filter(c=>classes.includes(c.category));
    if(!box.isConnected||!known.length)return;
    hint.textContent=known.map(c=>categoryName(c.category)+" "+priceRange(c)).join(" · ")+" at your branches today. A new release can cost more.";
    if(!input.value){input.value=String(Math.max(...known.map(c=>c.max))/100);update()}
  });
  node(box,"small",keep);
}
function refreshAutoBook(){
  const box=main.querySelector(".auto-book");
  if(box&&latest?.active)autoBook(box,latest,films.find(f=>f.slug===latest.film));
}
document.addEventListener("showbell-armed",refreshAutoBook);
function paintWatch(state){
  const movie=films.find(f=>f.slug===state.film);
  const change=JSON.stringify(state);
  if(change===displayKey)return;
  nearbyObserver?.disconnect();
  if(cloud)nearbyObserver=new IntersectionObserver(checkVisible,{rootMargin:"150px"});
  const sameWatch=displayKey!=="" && !!document.querySelector(".phone-watch");
  // Only a redraw of the same watch page keeps it open; the open setup panel does not carry over.
  const zoneOpen=sameWatch&&!!main.querySelector(".zone-picker[open]");
  const expanded=[...document.querySelectorAll("details[open]")].map(d=>d.dataset.key);
  const scroll=window.scrollY;
  displayKey=change;
  const keepFocus=document.activeElement?.dataset.key;
  main.replaceChildren();nav.replaceChildren();account.replaceChildren();
  const section=node(main,"section","","phone-watch");
  button(account,"My tickets",()=>openOfficial(cineplex+"/tickets"),"quiet","external");
  if(cloud)button(nav,"Now Showing",()=>location.assign("/?now=1"),"quiet");
  const hasShows=state.shows.length>0;
  linked=state.phone;
  if(cloud&&Array.isArray(state.days)){remember("show-days",state.days);remember("show-again",state.again!==false)}
  if(cloud&&Array.isArray(state.classes))remember("seat-classes",state.classes);
  if(hasShows&&state.alerted&&saved("heard")!==alertKey(state))
    document.querySelector(".notices:not(.channels)")?.close();
  ring(state);
  document.title=hasShows?"Shows available | "+movie?.title:"Watching | "+movie?.title;
  const top=node(section,"div","","inline");
  image(top,movie?.poster,"thumb");
  const copy=node(top,"div");
  node(copy,"div",state.stale?"Previous alert":hasShows?"Shows available":"Watching for shows","watch-label").setAttribute("role","status");
  node(copy,"h1",movie?.title||state.film);
  node(copy,"small",state.count+(state.count===1?" ticket":" tickets")+" · "+branchSummary(state.branches)+(state.days?.length?" · "+daySummary(state.days):""));
  const tools=node(section,"div","","tools");
  if(alarmTimer)button(tools,"Silence alert",quiet,"primary mute","bell");
  if(pushAvailable()){
    const label=state.subscribed?"Turn off push":cloud?"Enable browser alerts":"Enable push";
    const push=button(tools,label,()=>togglePush(push,state),state.subscribed?"quiet":"primary","bell");
    push.disabled=pushBusy;
  }else if(cloud){
    node(section,"p","On iPhone, use Safari → Share → Add to Home Screen, then open ShowBell from there. On Android, use Chrome.");
  }
  if(!cloud)phoneButton(tools);
  button(tools,hasShows?"Change alert":"Stop watching",()=>phoneAction("stop"),"outline");
  node(section,"small",pushMessage,"push-info").setAttribute("role","status");
  if(!movie||state.stale){
    node(section,"p","This alert has ended. Change your alert to check availability again.");
    return;
  }
  if(!hasShows){
    if(cloud){preferredZone(section);section.querySelector(".zone-picker").open=zoneOpen}
    node(section,"p",state.status);
    if(state.alerted&&cloud){
      node(section,"small","Last alert at "+timeString(state.notified||state.alerted)+" in Dhaka. New matching shows will alert you again.");
      button(section,"Book current shows",()=>location.assign("/?now=1&film="+encodeURIComponent(state.film)+
        "&count="+state.count+"&branches="+state.branches.join(",")),"primary","chair");
    }
    if(state.updated)node(section,"small","Last check at "+timeString(state.updated)+" in Dhaka. "+(cloud&&Date.now()/1000-state.updated>180?"Checks are delayed. Check Star Cineplex directly.":"Checking again automatically."));
    if(cloud&&desktopBrowser)autoBook(node(section,"section","","auto-book"),state,movie);
    node(section,"p",state.subscribed||state.phone?deliveryHint():cloud?"Browser alerts are optional. Email and Telegram work even with this tab closed.":"Connect your phone for background alerts, or keep this tab open for sound.","phone-tip");
    button(section,"Test alert sound",()=>{unlock();chime()},"quiet","bell");
    button(section,"Open film on Star Cineplex",()=>openOfficial(movie.url),"quiet","external");
  }else{
    const best=state.shows.find(s=>s.recommended&&Date.now()-s.checkedAt<90000);
    if(cloud&&best&&!state.plan){
      const panel=node(section,"section","","auto-pick");
      node(panel,"small",best.pick.split?"Nearby seats · Split group":"Suggested show");
      node(panel,"h3",best.branch+" · "+best.day);
      node(panel,"p",best.label);
      node(panel,"strong",best.pick.label.replaceAll(" | "," · "));
      node(panel,"small","Checked "+timeString(best.checkedAt/1000)+" · Before fees · No hold");
      button(panel,"Review seats",()=>{quiet();seatPlanner(best,state)},"primary","chair");
    }else if(cloud&&!state.shows[0].compared&&!state.plan)node(section,"p","Comparing seats across shows…","phone-tip");
    else if(!cloud)node(section,"p","Tap a show to open it on Star Cineplex. Select the suggested seats there. Group totals exclude fees.","phone-tip");
    if(cloud&&state.plan){
      const target=state.shows.find(s=>s.id===state.plan.id);
      const status={checking:"Checking seats",retry:"Waiting for Cineplex",changed:"Seats or price changed",ready:"View checked seats",expired:"Checks ended",manual:"Review on Cineplex"};
      const label=status[state.plan.state]||"View seats";
      if(target)button(section,label+" · "+state.plan.choice.map(s=>s.seatId).join(", "),()=>seatPlanner(target,state),"quiet","chair");
      else node(section,"p","The selected show is no longer listed. Check other shows.");
    }
    // Armed status stays visible after the release, and a film already selling can be armed too.
    if(cloud&&desktopBrowser)autoBook(node(section,"section","","auto-book"),state,movie);
    if(state.alerted)node(section,"small","First detected at "+timeString(state.alerted)+" in Dhaka.");
    if(state.delivery||state.subscribed)node(section,"small",receiptLabel(state)||"","delivery-status").setAttribute("role","status");
    const matching=state.shows.map(show=>show.branch);
    if(!matching.includes(branchFilter))branchFilter="";
    if(new Set(matching).size>1){
      const filter=showFilter(section,matching,branchFilter,value=>{
        branchFilter=value;displayKey="filter";paintWatch(state);
      });
      filter.dataset.key="filter";
      if(keepFocus==="filter")filter.focus({preventScroll:true});
    }
    if(cloud){
      const order=node(section,"label","","price-order");
      const sort=node(order,"input");sort.type="checkbox";sort.checked=lowestFirst;
      node(order,"span","Lowest listed price first");
      node(order,"small","Before fees");
      sort.onchange=()=>{lowestFirst=sort.checked;displayKey="sort";paintWatch(state)};
    }
    let day="";
    const byPrice=cloud&&lowestFirst;
    const listed=byPrice?[...state.shows].sort((a,b)=>(listedFares(a)[0]?.price??Infinity)-(listedFares(b)[0]?.price??Infinity)):state.shows;
    for(const show of listed){
      if(branchFilter&&branchFilter!==show.branch)continue;
      if(show.day!==day){day=show.day;if(!byPrice)node(section,"h2",day)}
      const row=node(section,"article","","phone-show");
      const id=day+show.branch+show.label;
      node(row,"h3",show.branch);
      node(row,"p",(byPrice?show.day+" · ":"")+show.label);
      if(cloud&&show.id){
        const fares=node(row,"div","","show-fares");
        fareLines(fares,listedFares(show),state.count);
        const area=node(row,"div","","seat-suggestions");
        const seatKey=state.started+"-"+show.id;
        const cache=checkedSeats.get(seatKey);
        area.dataset.seatId=show.id;area.dataset.seatKey=seatKey;
        area.dataset.quantity=state.count;
        if(show.pick&&Date.now()-show.checkedAt<60000){
          if(show.fares)fareLines(fares,show.fares,state.count);
          showGroups(area,show.groups);
        }else if(cache&&Date.now()-cache.time<60000){
          if(cache.fares)fareLines(fares,cache.fares,state.count);
          showGroups(area,cache.groups);
        }
        else{
          node(area,"small",show.available+" seats listed · Checking groups…");
          nearbyObserver.observe(area);
        }
      }else if(show.groups.length){
        const first=show.groups[0].split(" | ");
        node(row,"strong",first.slice(0,-1).join(" · ")+ " — "+first.at(-1));
        if(show.groups.length>1){
          const more=node(row,"details");
          more.dataset.key=id;more.open=expanded.includes(id);
          node(more,"summary","Other nearby seats");
          show.groups.slice(1).forEach(group=>node(more,"p",group.replaceAll(" | "," · ")));
        }
      }else node(row,"small",show.checked?"No suitable group. Check the full map.":show.price+" per ticket. Checking seats…");
      const go=button(row,cloud?(state.plan?.id===show.id?"Your seats":"Choose seats"):show.checked?"Open seat map":"Open film",()=>{
        quiet();if(cloud)seatPlanner(show,state);else openOfficial(show.link);
      },"primary",cloud?"chair":"external");
      if(cloud&&show.link)button(row,"Manual booking",()=>openOfficial(show.link),"quiet","external");
      go.dataset.key=id;
      if(id===keepFocus)go.focus({preventScroll:true});
    }
  }
  window.scrollTo(0,sameWatch?scroll:0);
  if(cloud&&startup.has("suggested")&&state.shows[0]?.compared&&!document.querySelector("dialog[open]")){
    const best=state.shows.find(s=>s.recommended&&Date.now()-s.checkedAt<90000);
    startup.delete("suggested");history.replaceState(null,"","/");
    if(best&&!state.plan)seatPlanner(best,state);
  }
  if(cloud&&startup.has("show")&&!document.querySelector("dialog[open]")){
    const chosen=state.shows.find(s=>s.id===startup.get("show"));
    if(chosen){startup.delete("show");history.replaceState(null,"","/");seatPlanner(chosen,state)}
  }
}
async function showCatalogue(){
  clearTimeout(pollTimer);
  render({view:"busy",message:"Loading Star Cineplex films…"});
  try{
    let data,offlineCatalogue=false;
    try{
      data=await api("films");
      if(data.cloud&&data.films.length)remember("catalogue",{at:Date.now(),data});
    }catch(err){
      const cached=saved("catalogue");
      if(!cached?.data?.cloud||Date.now()-cached.at>86400000)throw err;
      data=cached.data;offlineCatalogue=true;
    }
    if(!data.films.length){
      if(data.failed)throw Error();
      pollTimer=setTimeout(showCatalogue,2000);return;
    }
    pushKey=data.pushKey;
    linked=data.phone;
    hosted=Boolean(data.hosted);
    cloud=Boolean(data.cloud);
    if(cloud)pairingRequested=false;
    films=data.films;
    setLocations(data.locations);
    venues=Array.isArray(data.venues)?data.venues:[];
    if(cloud&&!saved("settings")&&index<0){
      count=1;
      branches=cinemas.map(()=>true);
    }
    if(cloud&&browseMode){
      // Advance sales can start while the catalogue still says Coming soon.
      films=films.filter(f=>f.status==="now-showing"||f.slug===startup.get("film"));
      if(!films.length){main.replaceChildren();node(main,"p","No films listed right now.");button(main,"Back to ShowBell",()=>location.assign("/"),"quiet");return}
      tab="now-showing";
      index=Math.max(0,films.findIndex(f=>f.slug===startup.get("film")));
      const ids=(startup.get("branches")||"").split(",").filter(v=>/^\d+$/.test(v)).map(Number);
      branches=cinemas.map((_,i)=>!ids.length||ids.includes(i));
      if(!branches.some(Boolean))branches=cinemas.map(()=>true);
      count=/^(?:[1-9]|10)$/.test(startup.get("count"))?Number(startup.get("count")):1;
      phoneHome();
      if(startup.get("film")===films[index].slug)await browseShowtimes(films[index],count,pickedBranches(),startup.get("seat"));
      return;
    }
    const state=await api("status");
    const prefs=state.active?state:saved("settings");
    if(prefs){
      count=prefs.count;branches=cinemas.map((_,i)=>prefs.branches.includes(i));
      index=films.findIndex(f=>f.slug===prefs.film);
    }
    if(pairingRequested && !state.active && startup.has("film")){
      index=films.findIndex(f=>f.slug===startup.get("film"));
    }
    if(state.active){latest=state;displayKey="";paintWatch(state);schedulePoll()}
    else phoneHome();
    if(offlineCatalogue){
      const message=node(main,"p","Showing a saved film list. Live catalogue unavailable.","offline");
      main.prepend(message);
    }
    if(pairingRequested){
      pairingRequested=false;
      history.replaceState(null,"","/");
      remember("entered",true);
      await phoneDialog();
    }else if(cloud&&startup.get("telegram")==="1"){
      startup.delete("telegram");
      history.replaceState(null,"","/");
      alertMethods("",false,"view");
    }else if(cloud&&startup.get("email")==="1"){
      startup.delete("email");
      history.replaceState(null,"","/");
      alertMethods("",true);
    }else if(cloud&&startup.has("trial")){
      const id=startup.get("trial");
      startup.delete("trial");history.replaceState(null,"","/");
      const {trial}=await api("channels").catch(()=>({}));
      if(trial?.show?.id===id)seatPlanner(trial.show,{film:trial.film,count:trial.count,trial:true});
      else alertMethods();
    }else updateNotices();
  }catch{
    render({view:"pause",message:"The cinema catalogue is unavailable. Tap below to try again."});
    main.querySelector("button").onclick=showCatalogue;
  }
}
function extensionGuide(parent,inPlanner){
  const steps=node(parent,"div","","notice-body setup-steps");
  node(steps,"p","Confirm your seats once. ShowBell retries busy pages for up to 10 minutes and alerts you when payment options appear. You sign in and pay on Cineplex.");
  const download=node(steps,"a","Download extension","primary");
  download.href="/assets/ShowBell-Chrome.zip";download.download="ShowBell-Chrome.zip";
  node(steps,"small","Free ZIP for desktop Chrome and Edge");
  const list=node(steps,"ol");
  function step(title,detail){
    const item=node(list,"li");
    node(item,"strong",title);
    node(item,"p",detail);
    return item;
  }
  step("Extract the ZIP","In Downloads, right-click ShowBell-Chrome.zip and choose Extract All → Extract. Keep the new folder in place.");
  const address=step("Open Extensions","Copy the address for your browser, paste it into a new tab and press Enter.");
  for(const name of desktopBrowser?[desktopBrowser]:["Chrome","Edge"]){
    const line=node(address,"div","","inline");
    const path=node(line,"code",name.toLowerCase()+"://extensions");
    const copy=button(line,"Copy",async()=>{
      try{await navigator.clipboard.writeText(path.textContent);copy.textContent="Copied"}
      catch{window.getSelection()?.selectAllChildren(path);copy.textContent="Ctrl+C"}
    },"quiet");
    copy.setAttribute("aria-label","Copy "+name+" address");
  }
  step("Add the extension","Turn on Developer mode and click Load unpacked. Choose the extracted folder containing manifest.json and click Select Folder.");
  step("Return to ShowBell",inPlanner?
    "Click Refresh & restore seats below. If all your seats are still available, you’ll see Select & continue.":
    "Click Check installation below. Sign in to Cineplex in the same browser profile, then choose a show and seats in ShowBell.");
  const more=node(steps,"details");
  node(more,"summary","Having trouble with setup?");
  node(more,"p","Enable ShowBell | Star Cineplex and allow access to showbell.pages.dev and starcineplex.com. If the extension is already installed, click its reload icon, then refresh ShowBell.");
  node(more,"p","If prices or availability change, choose your seats again. Complete any verification Cineplex requests.");
}
function showGuide(){
  document.title="Extension setup | ShowBell";
  main.replaceChildren();nav.remove();account.replaceChildren();
  const home=node(account,"a","Open ShowBell","quiet");home.href="/";
  const section=node(main,"section","","guide-page");
  if(!desktopBrowser){
    document.title="Ticket alerts | ShowBell";
    node(section,"h1","Ticket alerts");
    node(section,"p","Choose a film, your branches and the number of tickets. Tap Watch for shows to get a release alert.");
    node(section,"p","Check seat maps here and book on Star Cineplex. Automatic seat selection requires Chrome or Edge on a computer.");
    button(section,"Browse films",()=>location.assign("/"),"primary","chair");
    button(section,"Connect email",()=>location.assign("/?email=1"),"quiet","mail");
    return;
  }
  node(section,"h1","Extension setup");
  if(document.documentElement.dataset.showbellExtension==="1"){
    const upgraded=!!document.documentElement.dataset.showbellVersion;
    node(section,"p","The ShowBell extension is active in this browser. "+(upgraded?"You’re ready to choose seats.":"Update to v1.2.0 for retries and payment alerts.")).setAttribute("role","status");
    if(!upgraded){
      node(section,"p","Extract the new ZIP over your existing extension folder. Reload ShowBell on your browser’s Extensions page, approve the new permissions and refresh this tab.");
      const link=node(section,"a","Download update","quiet");link.href="/assets/ShowBell-Chrome.zip";
    }
    button(section,"Now showing",()=>location.assign("/?now=1"),"primary","chair");
    return;
  }
  if(startup.has("check")){
    node(section,"p","Extension not detected. Enable ShowBell in this browser profile and check again.").setAttribute("role","status");
  }
  extensionGuide(section,false);
  button(section,"Check installation",()=>location.replace("/?setup=1&check=1"),"outline","refresh");
}
if(guideMode){
  // Wait for the browser's document_end content script to announce itself.
  if(document.readyState==="complete")showGuide();
  else window.addEventListener("load",showGuide,{once:true});
}else if(demoMode){
  import("./demo.js").then(module=>module.startDemo()).catch(()=>{
    main.replaceChildren();
    node(main,"p","The demo could not load.");
    button(main,"Try again",()=>location.reload(),"quiet");
  });
}else if(webMode){
  if(location.hash.startsWith("#")&&location.hash.length===49)history.replaceState(null,"","/"+location.search);
  document.body.classList.add("phone-site");
  const manifest=node(document.head,"link");manifest.rel="manifest";manifest.href="/assets/desk.webmanifest";
  if("serviceWorker" in navigator && window.isSecureContext){
    navigator.serviceWorker.addEventListener("message",event=>{
      if(event.data?.type==="showbell-received")updateReceipt(event.data.receipt);
    });
    navigator.serviceWorker.register("/sw.js").catch(()=>{});
    loadReceipts();
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){if(latest)refresh();updateNotices()}});
  setInterval(()=>updateNotices(false),180000);
  if(pairingRequested||saved("entered")||document.querySelector('meta[name="showbell-cloud"]'))showCatalogue();else render({view:"welcome"});
}

// Prefer the closest intact blocks to the chosen seats. Never cross an aisle,
// split the party, change the fare or silently substitute a front-row group.
function backupGroups(map,choice){
  if(!choice.length||!choice.every(s=>s.category===choice[0].category&&s.price===choice[0].price))return [];
  const used=new Set(choice.map(s=>s.seatId));
  const original=map.seats.filter(s=>used.has(s.seatId));
  const middle=(group,value)=>group.reduce((sum,s)=>sum+value(s),0)/group.length;
  const row=s=>map.rows.indexOf(s.row),col=s=>s.column;
  const x=middle(original,col),y=middle(original,row);
  const options=[],result=[];
  const seats=map.seats.filter(s=>s.available&&!used.has(s.seatId)&&s.category===choice[0].category&&
    s.price===choice[0].price&&row(s)>=Math.ceil(map.rows.length/3));
  for(let i=0;i+choice.length<=seats.length;i++){
    const group=seats.slice(i,i+choice.length),first=group[0];
    if(!group.every((s,j)=>s.row===first.row&&s.section===first.section&&s.column===first.column+j))continue;
    options.push({group,score:Math.abs(middle(group,col)-x)+2*Math.abs(row(first)-y)});
  }
  for(const {group} of options.sort((a,b)=>a.score-b.score)){
    if(group.some(s=>used.has(s.seatId)))continue;
    result.push(group);
    group.forEach(s=>used.add(s.seatId));
    if(result.length===3)break;
  }
  return result;
}
function seatPlanner(show,state){
  if(document.querySelector("dialog[open]"))return;
  const movie=state.sample?.movie||films.find(f=>f.slug===state.film);
  const box=node(document.body,"dialog","","seat-plan");
  box.setAttribute("aria-label","Choose seats");
  const header=node(box,"div","","branch-header");
  const info=node(header,"div");
  node(info,"strong",(state.sample?"Demo · ":"")+(movie?.title||state.film));
  node(info,"small",show.branch+" · "+show.day+" · "+show.label);
  button(header,"Close",()=>box.close(),"quiet");
  const body=node(box,"div","","plan-body");
  const text=node(body,"p","Loading seats…","map-status");
  const classes=node(body,"div","","seat-classes");
  const suggest=node(body,"div","","suggested");
  const chart=node(body,"div","","seat-chart");
  const footer=node(box,"div","","plan-footer");
  const summary=node(footer,"strong");
  const note=node(footer,"small");note.setAttribute("role","status");
  const actions=node(footer,"div","","plan-actions");
  const localKey=(state.browse?"browse-choice.":state.trial?"trial-choice.":"choice.")+show.id;
  const resumeUrl=state.browse?state.route+"&seat="+encodeURIComponent(show.id):"/?"+(state.trial?"trial":"show")+"="+encodeURIComponent(show.id);
  let plan=state.plan?.id===show.id?state.plan:null;
  let choice=state.sample?[]:plan?.choice||saved(localKey)||[];
  if(choice.length>state.count)choice=[];
  let map,live=false,attempt=0,timer,busy=false,zoom=window.matchMedia("(max-width: 600px)").matches,submitting=false;
  let handoff=false,notice="",nextRefresh=0,allowBackups=true,autoTried=false;
  // The extension marks the tab it opened for an armed release. Pick seats within the approved price once.
  const autobook=()=>{
    try{const a=JSON.parse(document.documentElement.dataset.showbellAutobook||"null");return a?.showId===show.id&&a.count===state.count?a:null}
    catch{return null}
  };
  function autoPick(){
    const a=autobook();
    if(!a||autoTried||!box.open||!live||!map?.open||pending()||handoff||state.sample)return;
    autoTried=true;
    const max=a.maxPrice*100,classes=a.classes||[];
    const within=list=>list.length===state.count&&list.every(s=>s?.available&&s.price<=max&&(!classes.length||classes.includes(s.category)));
    const current=choice.map(c=>map.seats.find(s=>same(s,c)));
    const groups=[...map.suggestions,...(map.fares||[]).filter(f=>f.codes.length)];
    const pick=within(current)?current:[...groups.filter(g=>!g.split),...groups.filter(g=>g.split)]
      .map(g=>g.codes.map(id=>map.seats.find(s=>s.seatId===id))).find(within);
    if(!pick){
      notice="Auto-booking found no "+state.count+(state.count===1?" seat":" seats")+(classes.length?" in "+classSummary(classes):"")+
        " within ৳"+a.maxPrice+" each. Pick seats yourself.";
      return draw();
    }
    if(pick!==current)select(pick);
    notice="Auto-booking picked "+pick.map(s=>s.seatId).join(", ")+" within ৳"+a.maxPrice+" each. Opening Cineplex…";
    draw();
  }
  document.addEventListener("showbell-autobook",autoPick);
  const pending=()=>plan&&["checking","retry"].includes(plan.state);
  const same=(s,c)=>s.seatId===c.seatId&&s.price===c.price&&s.category===c.category;
  const picked=s=>choice.some(c=>same(s,c));
  const valid=()=>choice.length===state.count&&new Set(choice.map(s=>s.seatId)).size===state.count&&choice.every(c=>map?.seats.some(s=>s.available&&same(s,c)));
  const price=n=>"৳"+(n/100).toLocaleString("en-US");
  const save=()=>{if(!state.sample)remember(localKey,choice)};
  const code=s=>({seatId:s.seatId,price:s.price,category:s.category});
  const supportsSetup=cloud&&!!desktopBrowser;
  let help,offerSetup=supportsSetup&&!state.sample&&!saved("extensionOffered");
  function setup(){
    if(!box.open||help?.open||!supportsSetup||state.sample||document.documentElement.dataset.showbellExtension==="1")return;
    offerSetup=false;remember("extensionOffered",true);
    help=node(document.body,"dialog","","notices extension-setup");
    help.setAttribute("aria-label","Set up auto-select");
    const bar=node(help,"div","","branch-header");
    node(bar,"strong","Set up auto-select");
    button(bar,"Close",()=>help.close(),"quiet");
    extensionGuide(help,true);
    const bottom=node(help,"div","","branch-footer");
    button(bottom,"Not now",()=>help.close(),"quiet");
    button(bottom,"Refresh & restore seats",()=>{
      save();
      if(JSON.stringify(saved(localKey))!==JSON.stringify(choice)){
        help.close();note.textContent="Enable site storage before refreshing to keep your selection.";return;
      }
      if(location.pathname+location.search===resumeUrl)location.reload();
      else location.replace(resumeUrl);
    },"primary");
    const currentHelp=help;
    help.onclose=()=>currentHelp.remove();
    help.showModal();
  }
  function select(next){
    if(pending()||submitting||handoff)return;
    notice="";
    choice=next.map(code);plan=null;save();draw();
  }
  function draw(){
    if(!map){controls();return}
    const old=chart.querySelector(".auditorium");
    const left=old?.scrollLeft,top=old?.scrollTop;
    chart.replaceChildren();suggest.replaceChildren();classes.replaceChildren();
    const fares=map.fares||[];
    const lowest=fares.find(f=>f.available>=state.count);
    for(const fare of fares){
      const selected=choice.filter(c=>c.category===fare.category&&c.price===fare.price&&
        map.seats.some(s=>s.available&&same(s,c)));
      const complete=selected.length===state.count&&valid();
      const option=button(classes,"",()=>{
        if(complete)return;
        const block=fare.codes.map(id=>map.seats.find(s=>s.seatId===id));
        select(block);
      },"class-choice");
      option.disabled=!fare.codes.length||pending()||submitting||handoff;
      option.setAttribute("aria-pressed",String(selected.length>0));
      if(complete)option.setAttribute("aria-disabled","true");
      const title=node(option,"span",categoryName(fare.category));
      if(fares.length>1&&fare.price===lowest?.price&&fare.available>=state.count)node(title,"em","Lowest");
      node(option,"b",price(fare.price)+(state.count>1?" × "+state.count+" = "+price(fare.price*state.count):""));
      const tags=[fare.available?fare.available+" available":"Unavailable"];
      if(selected.length){
        tags.push("Selected "+selected.map(c=>c.seatId).join(", "));
      }else if(fare.codes.length){
        tags.push("Suggested "+fare.codes.join(", "));
        if(fare.front)tags.push("Front rows");
        if(fare.split)tags.push("Split");
      }else if(fare.available)tags.push(fare.available<state.count?"Too few seats":"Choose on map");
      node(option,"small",tags.join(" · "));
    }
    const legend=node(chart,"div","","seat-legend");
    for(const [name,cls] of [["Available","free"],["Your picks","chosen"],["Unavailable","taken"]])node(legend,"span",name,cls);
    button(legend,zoom?"Fit map":"Zoom",()=>{zoom=!zoom;draw()},"quiet");
    const area=node(chart,"div","",zoom?"auditorium zoomed":"auditorium");
    const sheet=node(area,"div","","seat-sheet");
    node(sheet,"div","Screen","seat-screen");
    const max=Math.max(...map.seats.map(s=>s.column));
    sheet.style.setProperty("--columns",max);
    // Outline the best group until the party is complete. Nothing is selected for you.
    const hint=new Set(choice.length<state.count&&!pending()&&!handoff?map.suggestions[0]?.codes||[]:[]);
    for(const row of map.rows){
      const line=node(sheet,"div","","chair-row");
      node(line,"b",row);
      const seats=map.seats.filter(s=>s.row===row);
      for(let col=1;col<=max;col++){
        const seat=seats.find(s=>s.column===col);
        if(!seat){node(line,"span","","gap");continue}
        const chosen=seat.available&&picked(seat);
        const b=button(line,seat.available?seat.seatId:"",()=>{
          if(chosen)select(choice.filter(c=>!same(c,seat)));
          else if(choice.length<state.count)select([...choice,seat]);
          else select([...choice.slice(1),seat]);
        },"chair"+(chosen?" picked":"")+(!seat.available?" taken":"")+(!chosen&&seat.available&&hint.has(seat.seatId)?" hint":""));
        b.setAttribute("aria-label",seat.seatId+" · "+seat.category+" · "+(seat.available?price(seat.price):"Unavailable")+(!chosen&&seat.available&&hint.has(seat.seatId)?" · Suggested":""));
        b.setAttribute("aria-pressed",String(chosen));
        b.title=b.getAttribute("aria-label");
        b.disabled=!seat.available||pending()||submitting||handoff;
      }
    }
    area.scrollLeft=left||0;area.scrollTop=top||0;
    if(zoom&&!old?.classList.contains("zoomed")){
      const target=sheet.querySelector(".picked")||sheet.querySelector(".hint");
      if(target)area.scrollLeft=target.getBoundingClientRect().left-area.getBoundingClientRect().left-area.clientWidth/2;
      else area.scrollLeft=(area.scrollWidth-area.clientWidth)/2;
    }
    if(!pending()&&!handoff&&map.suggestions.length){
      node(suggest,"small",choice.length?"Suggested seats":"Suggested seats · tap to select, or pick on the map");
      for(const item of map.suggestions.slice(0,3)){
        button(suggest,item.label.replaceAll(" | "," · "),()=>select(item.codes.map(id=>map.seats.find(s=>s.seatId===id))),"quiet");
      }
    }
    controls();
  }
  function controls(){
    actions.replaceChildren();
    const codes=choice.map(s=>s.seatId).join(", ");
    const kind=[...new Set(choice.map(s=>categoryName(s.category)))].join(" + ");
    summary.textContent=choice.length?codes+" · "+kind+" · "+price(choice.reduce((n,s)=>n+s.price,0))+" before fees":"Pick "+state.count+(state.count===1?" seat":" seats")+" · outlined seats are suggested";
    const ready=plan?.state==="ready"&&Date.now()/1000-plan.checked<60&&valid()&&live;
    const changed=plan?.state==="changed"||map&&choice.some(c=>!map.seats.some(s=>s.available&&same(s,c)));
    if(changed&&choice.length)summary.textContent="Previous picks · "+codes;
    note.textContent=pending()?(plan.state==="retry"?"Server busy. Next check around "+timeString(plan.due)+" Dhaka time.":"Checking seats, price and booking page…")+" No seats held.":
      changed?"Availability or price changed. Choose seats again.":ready?"Seats available at last check. No hold yet.":
      plan?.state==="expired"?"Checks ended. Refresh availability.":plan?.state==="manual"?"Open Star Cineplex to finish the on-screen step.":
      "Your choices are saved on this device. No seats held.";
    if(pending()){
      button(actions,"Stop checks",async()=>{
        try{await api("plan/cancel",{});plan=null;draw();await refresh()}
        catch(e){note.textContent=e.message}
      },"outline");
      return;
    }
    if(handoff){
      note.textContent="Check the Cineplex tab. Only its checkout page confirms a hold. Do not submit twice.";
      button(actions,"Return to seat map",()=>{handoff=false;notice="";draw();loadMap()},"outline");
      return;
    }
    if(choice.length)button(actions,"Clear",()=>select([]),"quiet");
    if(state.sample){
      note.textContent="Demo only. No seats will be held or purchased.";
      const preview=button(actions,"Preview checkout",()=>{
        if(!valid())return;
        box.close();state.sample.preview(choice);
      },"primary");
      preview.disabled=!valid();
      return;
    }
    const refreshButton=button(actions,busy?"Updating…":"Refresh seats",()=>{if(!busy&&!pending())loadMap()},"quiet","refresh");
    refreshButton.disabled=busy;
    const connected=document.documentElement.dataset.showbellExtension==="1";
    const autoReady=connected&&movie&&live&&map?.open&&valid()&&!changed&&Date.now()-map.checkedAt<60000;
    if(autoReady&&!busy){
      const upgraded=!!document.documentElement.dataset.showbellVersion;
      const pack=c=>({code:c.seatId,category:c.category,price:c.price/100});
      const backups=upgraded?backupGroups(map,choice).map(group=>group.map(pack)):[];
      if(backups.length){
        const label=node(actions,"label","","backup-choice");
        const opt=node(label,"input","","allow-backups");opt.type="checkbox";opt.checked=allowBackups;
        opt.onchange=()=>{allowBackups=opt.checked};
        node(label,"span","Allow same-price backups if unavailable · "+backups.map(g=>g.map(s=>s.code).join(", ")).join(" or "));
      }
      const auto=button(actions,"Select & continue",()=>{
        if(!auto.disabled){
          if(Date.now()>=map.checkedAt+60000)loadMap();
          return;
        }
        // The extension disables the button only after the user confirms.
        handOff();
      },"primary");
      // Keep the handoff locked across map refreshes.
      function handOff(){
        handoff=true;clearTimeout(timer);
        const observer=new MutationObserver(()=>{
          if(!auto.disabled||/Check seats again/i.test(auto.textContent)){
            observer.disconnect();handoff=false;notice="Cineplex did not open. Check your selection and try again.";loadMap();
          }else if(/Opened in Cineplex/i.test(auto.textContent)){
            observer.disconnect();draw();
          }
        });
        observer.observe(auto,{childList:true,attributes:true,attributeFilter:["disabled"]});
      }
      // An armed booking is handed over by the extension without a click.
      if(autobook())new MutationObserver((_,watch)=>{
        if(auto.disabled&&!handoff){watch.disconnect();handOff()}
      }).observe(auto,{attributes:true,attributeFilter:["disabled"]});
      auto.dataset.showbellPlan=JSON.stringify({title:movie.title,path:new URL(show.link).pathname,
        branch:show.branch,day:show.day,time:show.label.match(/^\d+:\d+ [AP]M/)?.[0],expires:map.checkedAt+60000,
        seats:choice.map(pack),backups});
      note.textContent=upgraded?"Keep both tabs open. Busy pages retry for up to 10 minutes. Wait for Payment ready, then pay on Cineplex.":"Update the extension for automatic retries and payment alerts. Payment is manual.";
    }else if(connected&&live&&map?.open&&!busy&&!changed&&choice.length<state.count){
      note.textContent="Pick "+state.count+(state.count===1?" seat":" seats")+" or tap a suggestion, then Select & continue.";
    }else if(!connected&&live&&map?.open){
      if(supportsSetup){
        note.textContent="Auto-select needs the ShowBell extension for "+desktopBrowser+". No seats held.";
        button(actions,"Set up auto-select",setup,"primary");
      }else{
        note.textContent="This is a preview. Select your seats on Star Cineplex to reserve them.";
      }
    }
    if(notice)note.textContent=notice;
    if(!ready&&!state.trial&&!state.browse){
      const check=button(actions,submitting?"Checking…":"Check & retry",async()=>{
        if(submitting||pending())return;
        submitting=true;draw();
        try{
          plan=await api("plan",{id:show.id,choice});
          save();await refresh();
        }catch(e){submitting=false;draw();note.textContent=e.message;return}
        submitting=false;draw();
      },autoReady?"quiet":"outline","bell");
      check.disabled=submitting||!valid()||changed;
    }
    const manualOnly=!supportsSetup&&!autoReady;
    button(actions,manualOnly?"Choose seats on Cineplex":"Choose manually on Cineplex",()=>openOfficial(show.link),manualOnly?"primary":"quiet","external");
  }
  async function loadMap(){
    if(busy||handoff||!box.open||Date.now()<nextRefresh)return;
    busy=true;clearTimeout(timer);controls();
    try{
      const endpoint=state.browse?"showtimes?"+state.query:"seats?map=1";
      const auto=state.browse&&autobook();
      const result=await api(endpoint+"&id="+encodeURIComponent(show.id)+"&zone="+encodeURIComponent(seatZone())+(state.trial?"&trial=1":"")+
        (auto?.classes?.length?"&classes="+auto.classes.join(","):""));
      if(!box.open)return;
      map=result;live=true;attempt=0;
      const removed=choice.filter(c=>!map.seats.some(s=>s.available&&same(s,c)));
      if(removed.length&&!pending()){
        choice=choice.filter(c=>!removed.includes(c));save();
      }
      text.textContent=map.open?"Checked "+timeString(map.checkedAt/1000)+" · "+map.seats.filter(s=>s.available).length+" available":"Online sales closed for this show.";
      draw();
      autoPick();
      if(removed.length){
        notice=removed.map(s=>s.seatId).join(", ")+" unavailable or repriced. Choose again.";
        if(!pending())plan=null;
      }
      timer=setTimeout(()=>{if(!document.hidden&&!pending())loadMap()},15000);
    }catch(e){
      live=false;
      const wait=Math.max(e.retryAfter||0,Math.min(120,10*2**attempt));
      nextRefresh=Date.now()+(e.retryAfter||0)*1000;
      const again=!e.permanent&&attempt++<5&&wait<=300;
      text.textContent=(map?"Previous map · availability unconfirmed. ":"Seat map unavailable. ")+(e.permanent?e.message:again?"Retrying in "+wait+"s.":"Check again later.");
      if(again)timer=setTimeout(loadMap,wait*1000);
      else if(!e.permanent)button(text,"Refresh",()=>{attempt=0;loadMap()},"quiet");
      controls();
    }finally{
      busy=false;
      if(box.open){
        controls();
        if(offerSetup&&live&&map?.open&&!pending()&&!handoff&&!document.hidden)setup();
      }
    }
  }
  function resume(){if(!document.hidden&&!pending()&&!busy&&!handoff&&(!map||Date.now()-map.checkedAt>5000))loadMap()}
  box.showModal();
  if(state.sample){
    map=state.sample.map;
    text.textContent="Sample seat map · "+map.seats.filter(s=>s.available).length+" available";
    box.onclose=()=>{box.remove();state.sample.closed()};
    draw();
    if(zoom)sheetFocus();
    function sheetFocus(){
      const pick=chart.querySelector(".picked")||chart.querySelector(".hint");
      if(pick)body.scrollTop=Math.max(0,pick.getBoundingClientRect().top-body.getBoundingClientRect().top-body.clientHeight/2);
    }
    return;
  }
  if(cloud)history.replaceState(null,"",resumeUrl);
  controls();loadMap();
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("focus",resume);
  const sync=setInterval(()=>{
    if(state.trial||state.browse)return;
    if(!latest||latest.started!==state.started){box.close();return}
    if(submitting)return;
    const incoming=latest.plan;
    if(plan&&incoming?.id===show.id&&incoming.expires===plan.expires&&
       (incoming.state!==plan.state||incoming.due!==plan.due)){
      plan=incoming;draw();if(!pending())loadMap();
    }
    if(plan?.state==="ready"&&Date.now()/1000-plan.checked>=60){plan=null;controls()}
  },1000);
  box.onclose=()=>{
    if(help?.open)help.close();
    if(cloud&&location.pathname+location.search===resumeUrl)history.replaceState(null,"",state.route||"/");
    clearInterval(sync);clearTimeout(timer);document.removeEventListener("visibilitychange",resume);window.removeEventListener("focus",resume);box.remove();
  };
}

// Feedback reaches the owner's inbox through the ShowBell mail sender.
function feedbackForm(){
  const dialog=node(document.body,"dialog","","notices channels feedback");
  dialog.setAttribute("aria-label","Send feedback");
  const bar=node(dialog,"div","","branch-header");
  node(bar,"strong","Send feedback");
  button(bar,"Close",()=>dialog.close(),"quiet");
  const body=node(dialog,"div","","notice-body");
  const status=node(dialog,"p","","channel-message");
  status.setAttribute("role","status");
  dialog.onclose=()=>dialog.remove();
  const section=node(body,"section");
  node(section,"p","What’s bothering you, or what would make ShowBell better? Bangla or English is fine.");
  const topic=node(section,"select","","show-filter");
  topic.setAttribute("aria-label","Topic");
  for(const [value,name] of [["alert","Alert late or missing"],["seats","Seat map or booking"],["extension","Chrome extension"],["idea","Idea or request"],["other","Something else"]]){
    const option=node(topic,"option",name);option.value=value;
  }
  const message=node(section,"textarea");
  message.rows=5;message.maxLength=1000;message.required=true;
  message.placeholder="What happened, or what would you like?";
  message.setAttribute("aria-label","Your feedback");
  const contact=node(section,"input");
  contact.maxLength=100;contact.autocomplete="email";
  contact.placeholder="Email or Telegram @username (optional)";
  contact.setAttribute("aria-label","Contact for a reply (optional)");
  node(section,"small","Add a contact only if you want a reply. We also send your film, alert settings and device type, never passwords or payment details.");
  const send=button(section,"Send feedback",async()=>{
    if([...message.value.trim()].length<3){status.textContent="Write a little more so we can understand.";message.focus();return}
    send.disabled=true;status.textContent="Sending…";
    try{
      await api("feedback",{topic:topic.value,message:message.value,contact:contact.value,
        film:films[index]?.slug,extension:document.documentElement.dataset.showbellExtension==="1"});
      section.replaceChildren();
      node(section,"p","Thanks! Your feedback was sent.");
      status.textContent="";
      button(section,"Close",()=>dialog.close(),"primary");
    }catch(error){status.textContent=error.message;send.disabled=false}
  },"primary");
  dialog.showModal();
  message.focus();
}
async function telegramQR(area,link){
  if(!matchMedia("(min-width: 720px)").matches)return;
  try{
    const {encode}=await import("/assets/qr.js");
    if(!area.isConnected||area.querySelector("a")?.href!==link)return;
    const {size,data}=encode(link,{border:4});
    const image=node(area,"canvas","","telegram-qr");
    image.setAttribute("role","img");
    image.setAttribute("aria-label","Scan with your phone to open the private Telegram link");
    image.width=image.height=size;
    const ctx=image.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,size,size);
    ctx.fillStyle="#000";
    data.forEach((row,y)=>row.forEach((black,x)=>{if(black)ctx.fillRect(x,y,1,1)}));
    area.prepend(image);
  }catch{} // The private link also works without the optional QR code.
}
function alertMethods(token="",focusEmail=false,telegramMode=""){
  const dialog=node(document.body,"dialog","","notices channels");
  dialog.setAttribute("aria-label","Email & Telegram");
  const bar=node(dialog,"div","","branch-header");
  node(bar,"strong","Email & Telegram");
  button(bar,"Close",()=>dialog.close(),"quiet");
  const body=node(dialog,"div","","notice-body");
  const status=node(dialog,"p","Loading…","channel-message");
  status.setAttribute("role","status");
  let busy=false,timer,countdown,waiting=false,refreshing=false,testingTelegram=false;
  dialog.onclose=()=>{
    clearTimeout(timer);clearInterval(countdown);
    document.removeEventListener("visibilitychange",resume);
    dialog.remove();
  };
  dialog.showModal();
  function action(parent,label,task,cls="primary"){
    return button(parent,label,async e=>{
      if(busy)return;
      busy=true;
      const btn=e.currentTarget;
      btn.disabled=true;
      try{await task()}catch(error){status.textContent=error.message}
      finally{busy=false;btn.disabled=false}
    },cls);
  }
  if(token){
    status.textContent="";
    node(body,"p","Stop email alerts for the browser linked to this message?");
    action(body,"Unsubscribe",async()=>{
      await api("channels/unsubscribe",{token});
      body.replaceChildren();node(body,"p","Email alerts stopped for this link.");
    });
    return;
  }
  // Telegram is instant and has no daily limit, so it comes first. Email is a backup.
  const telegramBlock=node(body,"section"),emailBlock=node(body,"section"),trialBlock=node(body,"section");
  document.addEventListener("visibilitychange",resume);
  function resume(){
    if(waiting&&!document.hidden)poll();
  }
  function poll(){
    if(!dialog.open||refreshing)return;
    clearTimeout(timer);
    if(busy){timer=setTimeout(poll,2000);return}
    draw().catch(e=>{status.textContent=e.message;if(dialog.open)timer=setTimeout(poll,12000)});
  }
  trialBlock.className="live-trial";
  node(body,"small","Connected accounts receive alerts for watches in this browser for 90 days. You can use both email and Telegram.");
  let previous={};
  async function draw(message=""){
    clearTimeout(timer);
    refreshing=true;
    let data;
    try{data=await api("channels")}finally{refreshing=false}
    if(!dialog.open)return;
    let firstConnect;
    if(waiting&&data.telegram.connected)message="Telegram connected. Send a test to check your phone.";
    if(waiting&&!data.telegram.connected&&!data.telegram.pending)message="Link expired. Connect Telegram again.";
    waiting=!!data.telegram.pending;
    if(previous.email!==JSON.stringify(data.email)||previous.telegram!==JSON.stringify(data.telegram))showFirstSteps(data);
    for(const kind of ["email","telegram"]){
      const item=data[kind],email=kind==="email",area=email?emailBlock:telegramBlock;
      if(previous[kind]===JSON.stringify(item))continue;
      previous[kind]=JSON.stringify(item);
      const oldValue=area.querySelector("input")?.value;
      const refocus=email&&area.querySelector("input")===document.activeElement;
      if(email)clearInterval(countdown);
      area.replaceChildren();
      node(area,"strong",email?"Email · Backup":"Telegram · Recommended");
      if(item.connected){
        node(area,"p",(email?item.address:"Private chat")+" · "+(item.ready?"Connected":"Service unavailable"));
        if(!email&&item.ready)node(area,"small","You can set and change alerts in the chat too. Send /new or /alerts.");
        const actions=node(area,"div","","inline");
        if(item.ready)action(actions,"Send test",async()=>{
          await api("channels/test",{kind});
          if(!email)testingTelegram=true;
          await draw("Test queued. Check "+(email?"your inbox and spam folder.":"Telegram."));
        },"outline");
      }else if(!item.ready&&!(email&&item.pending)){
        node(area,"p",email?"Email is unavailable. The sender may be offline or out of quota.":"Telegram setup is pending.");
      }else if(email){
        const pending=item.pending;
        const delivery=item.last?.result;
        node(area,"p",!pending?"Backup alerts by email. They can arrive a minute or two after Telegram and may land in Spam.":
          delivery==="sent"?"Gmail sent the code to "+item.address+". Check Spam or All Mail for “Verify your ShowBell email”. If it’s in Spam, tap Not spam so your ticket alerts reach your inbox.":
          delivery==="failed"?"Gmail could not send your code. Try resending or change your email.":
          "Waiting for Gmail to send your code to "+item.address+". Usually about a minute.");
        const input=node(area,"input");
        input.type=pending?"text":"email";
        input.autocomplete=pending?"one-time-code":"email";
        input.inputMode=pending?"numeric":"email";input.maxLength=pending?6:254;
        input.placeholder=pending?"6-digit code":"you@example.com";
        input.setAttribute("aria-label",pending?"Email code":"Email address");
        if(pending&&oldValue&&/^\d+$/.test(oldValue))input.value=oldValue;
        input.required=true;
        if(refocus||focusEmail)input.focus({preventScroll:true});
        focusEmail=false;
        const actions=node(area,"div","","inline");
        const submit=action(actions,pending?"Verify email":"Send code",async()=>{
          if(!input.reportValidity())return;
          await api("channels/"+(pending?"verify":"connect"),{kind,...(pending?{code:input.value.trim()}:{email:input.value})});
          await draw(pending?"Email connected.":"");
        });
        input.onkeydown=e=>{if(e.key==="Enter")submit.click()};
        if(pending&&item.ready){
          const resend=action(actions,"Resend code",async()=>{
            await api("channels/resend",{kind});
            input.value="";previous.email=null;
            await draw("Use the newest code. Your previous code has expired.");
          },"quiet");
          const tick=()=>{
            const wait=Math.max(0,Math.ceil(item.resendAt-Date.now()/1000));
            resend.disabled=busy||wait>0;
            resend.textContent=wait?"Resend in "+wait+"s":"Resend code";
          };
          tick();countdown=setInterval(tick,1000);
        }
      }else{
        if(item.pending&&item.link){
          node(area,"p","Open Telegram and tap Start. This private link lasts 10 minutes.");
          const actions=node(area,"div","","inline");
          const a=node(actions,"a","Open Telegram","primary");
          a.href=item.link;a.target="_blank";a.rel="noopener noreferrer";
          action(actions,"Copy link",async()=>{
            await navigator.clipboard.writeText(item.link);
            status.textContent="Private link copied. Open it on your own phone.";
          },"quiet");
          telegramQR(area,item.link);
        }else{
          node(area,"p","Instant ticket alerts in a private chat, with the suggested seats and a Book button. No email required.");
          const connect=action(area,"Connect Telegram",async()=>{
            status.textContent="Creating your private link…";
            await api("channels/connect",{kind});
            await draw();
          },"outline");
          if(telegramMode==="connect")firstConnect=connect;
        }
      }
      if(item.connected||item.pending)action(area.querySelector(".inline")||area,item.connected?"Disconnect":email?"Change email":"Cancel",async()=>{
        await api("channels/off",{kind});await draw(item.connected?"Disconnected.":"Cancelled.");
      },"quiet");
      if(item.last)node(area,"small",({verify:"Verification",test:"Test",trial:"Live test",release:"Ticket alert",ready:"Booking page back",changed:"Seat update"})[item.last.event]+" · "+
        (item.last.result==="sent"?(email?"Sent by Gmail":"Accepted by Telegram"):item.last.result));
    }
    const trial=data.trial,connected=data.telegram.connected||data.email.connected;
    const stamp=JSON.stringify([trial,connected,latest?.started,films.length]);
    if(stamp!==previous.trial){
      previous.trial=stamp;
      const expanded=trialBlock.querySelector("details")?.open;
      trialBlock.replaceChildren();
      trialBlock.hidden=!connected;
      if(connected){
        const testPanel=node(trialBlock,"details");
        testPanel.open=Boolean(expanded||trial?.active);
        node(testPanel,"summary","Live release test");
        if(trial){
          node(testPanel,"p",trial.title+" · "+trial.description);
          const detail=trial.found?"Match at "+timeString(trial.found):trial.checked?"Checked at "+timeString(trial.checked):"Started at "+timeString(trial.started);
          node(testPanel,"small",detail+" · Dhaka time");
          if(trial.show){
            const links=node(testPanel,"div","","inline");
            button(links,"Review seats",()=>{
              dialog.close();
              seatPlanner(trial.show,{film:trial.film,count:trial.count,trial:true});
            },"quiet","chair");
            button(links,"Manual booking",()=>openOfficial(trial.show.link),"quiet","external");
          }
        }
        if(!trial||trial.next<=Date.now()/1000){
          const options=films.filter(f=>f.status==="now-showing"&&f.slug!==latest?.film);
          if(options.length){
            node(testPanel,"p","Check a current film for up to 5 minutes using "+(latest?.active?"your branches and ticket count":"one ticket at any branch")+". A match sends a test to connected accounts. Your watch stays on.");
            const select=node(testPanel,"select");
            select.setAttribute("aria-label","Test film");
            for(const film of options)node(select,"option",film.title).value=film.slug;
            action(testPanel,"Run live test",async()=>{
              status.textContent="Scheduling test…";
              await api("channels/trial",{film:select.value});
              await draw("You can close this tab. Check your connected accounts.");
            });
          }
        }else if(!trial.active)node(testPanel,"small","Next test available at "+timeString(trial.next)+".");
      }
    }
    telegramMode="";
    status.textContent=message;
    if(testingTelegram&&data.telegram.last?.event==="test"){
      const result=data.telegram.last.result;
      testingTelegram=result==="queued";
      status.textContent=testingTelegram?"Sending your Telegram test…":result==="sent"?
        "Telegram accepted the test. Check the bot chat on your phone.":
        "Telegram could not deliver the test. Check that the bot is unblocked and try again.";
    }
    firstConnect?.click();
    if(trial?.active||data.telegram.pending||data.email.pending||data.email.last?.result==="queued"||data.telegram.last?.result==="queued"){
      timer=setTimeout(poll,waiting?3000:data.email.pending&&data.email.last?.result==="sent"&&!trial?.active?30000:6000);
    }
  }
  draw().catch(e=>status.textContent=e.message);
}
if(webMode&&!demoMode&&!guideMode&&document.querySelector('meta[name="showbell-cloud"]')){
  const footer=document.querySelector("footer");
  if(desktopBrowser){
    footer.append(" ");
    const guide=node(footer,"a","Extension setup","quiet");
    guide.href="/?setup=1";guide.target="_blank";guide.rel="noopener";
  }
  const tools=document.querySelector(".utility .wrap");
  tools.classList.add("with-channels");
  button(tools,"Feedback",feedbackForm,"notice-link wide-only");
  button(tools,"Email & Telegram",()=>alertMethods(),"notice-link");
  footer.append(" ");
  button(footer,"Send feedback",feedbackForm,"quiet feedback-link");
  const token=location.hash.match(/^#unsubscribe=([a-f0-9]{32})$/)?.[1];
  if(token){history.replaceState(null,"","/");alertMethods(token)}
}

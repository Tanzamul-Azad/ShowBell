// ShowBell inside Telegram: set an alert, see or change it, and look at other seats and shows.
// One message is the screen. Buttons edit it in place, and unfinished choices wait in bot_drafts.
// The bot never books: seats are held and paid for on Star Cineplex, in the person's own account.
import {movies,locations,prices,classLabel,seatsFor,matches} from "./cinema.mjs";
import {origin,hash,limit,telegram,dayOf,bdt} from "./channels.mjs";
import {schedule} from "./recovery.mjs";

const now=()=>Math.floor(Date.now()/1000);
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(...args)=>stmt(...args).first();
const run=async(...args)=>(await stmt(...args).run()).meta.changes;
const reply=(body={ok:true},status=200)=>Response.json(body,{status,headers:{"cache-control":"private, no-store"}});
const lifetime=90*86400,slots=3,pageSize=8,showsPerPage=12;
const hookURL=origin+"/api/channel/telegram",updates=["message","callback_query"];
// Bangladesh weeks start on Saturday. 0 is Sunday, as in the schedule.
const weekdays=[[6,"Sat"],[0,"Sun"],[1,"Mon"],[2,"Tue"],[3,"Wed"],[4,"Thu"],[5,"Fri"]];
const periods={any:"Any showtime",day:"Before 5 PM",evening:"5 PM or later"};
const zones=["middle-left","middle-center","middle-right","back-left","back-center","back-right"];
const zoneName=z=>{const name=z.replace("-"," ");return name[0].toUpperCase()+name.slice(1)};
const branchName=i=>locations[i].split(",")[0];
const short=name=>name.replace(" Shopping Mall","").replace("Bangladesh ","");
const people=n=>n+(n===1?" ticket":" tickets");
const clock=(t,seconds=false)=>new Date(t*1000).toLocaleTimeString("en-GB",
  {timeZone:"Asia/Dhaka",hour:"2-digit",minute:"2-digit",...(seconds?{second:"2-digit"}:{})});
const branchList=list=>list.length===locations.length?"All branches":list.map(i=>short(branchName(i))).join(", ");
const classList=list=>list.length?list.map(classLabel).join(" or "):"Any class";
const dayList=list=>list.length?weekdays.filter(([d])=>list.includes(d)).map(([,name])=>name).join(", "):"Any day";
const key=(text,data)=>({text,callback_data:data});
const link=(text,url)=>({text,url});
const tick=(on,text,data)=>key((on?"✓ ":"")+text,data);
const rows=(list,width)=>Array.from({length:Math.ceil(list.length/width)},(_,i)=>list.slice(i*width,i*width+width));
const screen=(text,buttons=[])=>({text,buttons});
const toast=text=>({toast:text});
const cinemaDown=again=>screen("Star Cineplex did not answer. Try again in a minute. Your alerts keep running.",[[key("Try again",again)]]);

// Alerts this chat receives: its own, and any linked from a browser.
async function linked(db,chat){
  const {results}=await stmt(db,"SELECT c.device AS owner,a.* FROM channels c LEFT JOIN alerts a ON a.device=c.device WHERE c.kind='telegram' AND c.destination=? AND c.confirmed IS NOT NULL AND c.expires>? ORDER BY c.confirmed,c.device",chat,now()).all();
  return results;
}
const watching=list=>list.filter(r=>r.watch);
const byStart=(list,started)=>watching(list).find(r=>String(r.started)===started);
// Never collides with a browser identifier, which is 64 hex characters.
const ownDevice=async(chat,slot)=>"tg:"+await hash("telegram-chat:"+chat)+":"+slot;
async function freeSlot(chat,list){
  for(let i=0;i<slots;i++){
    const device=await ownDevice(chat,i);
    if(!list.some(r=>r.owner===device&&r.watch))return device;
  }
  return null;
}

// Two quick taps can arrive together, so a choice is saved only over the draft it was made on.
async function change(db,chat,apply){
  for(let i=0;i<5;i++){
    const row=await first(db,"SELECT draft FROM bot_drafts WHERE chat=? AND expires>?",chat,now());
    if(!row)return null;
    const draft=JSON.parse(row.draft);
    apply(draft);
    const next=JSON.stringify(draft);
    if(next===row.draft||await run(db,"UPDATE bot_drafts SET draft=?,expires=? WHERE chat=? AND draft=?",next,now()+86400,chat,row.draft))return draft;
  }
  return null;
}
const keep=(db,chat,draft)=>run(db,"INSERT INTO bot_drafts(chat,draft,expires) VALUES(?,?,?) ON CONFLICT(chat) DO UPDATE SET draft=excluded.draft,expires=excluded.expires",
  chat,JSON.stringify(draft),now()+86400);
const toggle=(list,value)=>list.includes(value)?list.filter(v=>v!==value):[...list,value];

function home(list){
  const active=watching(list).length;
  const text=list.length
    ?"ShowBell is connected. Ticket alerts arrive in this chat.\n\nSet an alert here, or see and change the ones you have."
    :"ShowBell watches Star Cineplex and messages you here when tickets open.\n\nPick a film, your branches, tickets and seat class. You don’t need the website or a computer.\n\nAlready have an alert in your browser? Link it: "+origin+"/?telegram=1";
  return screen(text,[[key("Set an alert","p:0")],...(active?[[key("My alerts","mine")]]:[])]);
}
const help=()=>screen("Set an alert: /new, or type a film name.\nSee, change or stop alerts: /alerts\nDisconnect this chat: /stop\n\n"+
  "ShowBell checks about once a minute. When tickets open you get the cinema, time, suggested seats and price, with a button for that show’s seat map.\n\n"+
  "You choose the seats and pay on Star Cineplex. ShowBell never holds seats and never asks for a password, card, PIN or OTP.",[[key("Set an alert","p:0")]]);

// Coming films first: they are what most people are waiting for.
async function filmList(page,search=""){
  const all=await movies();
  const wanted=search.toLowerCase();
  const list=[...all].sort((a,b)=>Number(a.status==="now-showing")-Number(b.status==="now-showing"))
    .filter(f=>f.title.toLowerCase().includes(wanted));
  if(!list.length)return screen("No film matches “"+search+"”. Try part of its name, or choose from the list.",[[key("All films","p:0")]]);
  const pages=Math.ceil(list.length/pageSize),at=Math.min(Math.max(0,page),pages-1);
  const buttons=list.slice(at*pageSize,at*pageSize+pageSize).map(f=>[key(f.title.slice(0,60)+(f.status==="now-showing"?" · Now showing":" · Coming soon"),"f:"+f.id)]);
  const move=[...(at?[key("‹ Back","p:"+(at-1))]:[]),...(at<pages-1?[key("More films ›","p:"+(at+1))]:[])];
  if(move.length&&!search)buttons.push(move);
  return screen(search?"Which film?":"Which film? Tap one, or type its name.",buttons);
}

const describe=w=>["Branches: "+branchList(w.branches),"Tickets: "+w.count,"Seat class: "+classList(w.classes||[]),
  "Days: "+dayList(w.days||[]),"Showtime: "+periods[w.period||"any"],"Seat area: "+zoneName(w.zone||"middle-center"),
  "Later shows: "+(w.again?"Alert me again":"First alert only")].join("\n");
async function step(d){
  const title=d.film.title+"\n\n",done=d.review?"Done":"Next";
  if(d.step==="branches")return screen(title+"Which branches? Choose one or more.",[
    ...locations.map((name,i)=>[tick(d.branches.includes(i),name,"b:"+i)]),
    [tick(d.branches.length===locations.length,"All branches","b:all"),key(done+" ›","next")]]);
  if(d.step==="tickets")return screen(title+"How many tickets?",
    rows(Array.from({length:10},(_,i)=>tick(d.count===i+1,String(i+1),"n:"+(i+1))),5));
  if(d.step==="classes"){
    const found=new Map(d.classes.map(c=>[c,null]));
    for(const p of await prices().catch(()=>[])){
      if(!d.branches.includes(p.branch))continue;
      const known=found.get(p.category);
      found.set(p.category,known?{min:Math.min(known.min,p.min),max:Math.max(known.max,p.max)}:{min:p.min,max:p.max});
    }
    const priced=[...found.values()].some(Boolean);
    const list=[...found].sort((a,b)=>(a[1]?.min??0)-(b[1]?.min??0));
    return screen(title+"Which seat class?\n"+(priced?"Today’s prices at your branches, per ticket. A new release can cost more.":"Prices are unavailable right now. Any class still works."),[
      [tick(!d.classes.length,"Any class","c:any")],
      ...list.map(([c,p])=>[tick(d.classes.includes(c),classLabel(c)+(p?" · "+bdt(p.min)+(p.max>p.min?"–"+(p.max/100).toLocaleString("en-US"):""):""),"c:"+c)]),
      [key(done+" ›","next")]]);
  }
  if(d.step==="days")return screen(title+"Which days? No release date yet? Keep Any day.",[
    [tick(!d.days.length,"Any day","d:any")],...rows(weekdays.map(([n,name])=>tick(d.days.includes(n),name,"d:"+n)),4),[key(done+" ›","next")]]);
  if(d.step==="time")return screen(title+"Which showtime do you prefer? This only decides which seats are suggested first.",
    Object.entries(periods).map(([value,name])=>[tick(d.period===value,name,"t:"+value)]));
  if(d.step==="area")return screen(title+"Where do you like to sit? The screen is in front, and front rows are skipped.",
    rows(zones.map(z=>tick(d.zone===z,zoneName(z),"z:"+z)),3));
  return screen(title+describe(d)+(d.film.showing&&!d.started?"\n\nThis film is already showing. Matching shows arrive right after you start.":""),[
    [key(d.started?"Save changes":"Start alert","start")],
    [key("Branches","go:branches"),key("Tickets","go:tickets")],[key("Seat class","go:classes"),key("Days","go:days")],
    [key("Showtime","go:time"),key("Seat area","go:area")],
    [key("Alert me again: "+(d.again?"On":"Off"),"again")],
    [d.started?key("Cancel","mine"):key("Choose another film","p:0")]]);
}
const expired=()=>screen("This setup has expired. Start again and it takes a few taps.",[[key("Set an alert","p:0")]]);
const order=["branches","tickets","classes","review"];
function advance(d){
  d.step=d.review?"review":order[order.indexOf(d.step)+1]||"review";
  if(d.step==="review")d.review=true;
}

async function pick(db,chat,id){
  const film=(await movies()).find(f=>f.id===id);
  if(!film)return toast("This film is no longer listed. Choose another.");
  const list=await linked(db,chat);
  const same=watching(list).find(r=>JSON.parse(r.watch).id===id);
  if(same)return edit(db,chat,same,"You already have an alert for this film. Change it here.\n\n");
  if(!await freeSlot(chat,list))return screen("You have "+slots+" alerts set in this chat. Stop one before adding another.",[[key("My alerts","mine")]]);
  // Start from the last alert's choices, so a second film takes fewer taps.
  const last=watching(list).sort((a,b)=>b.started-a.started)[0],w=last?JSON.parse(last.watch):{};
  const draft={step:"branches",film:{id,slug:film.slug,title:film.title.slice(0,100),showing:film.status==="now-showing"},branches:w.branches||[],count:w.count||2,
    classes:w.classes||[],days:[],period:w.period||"any",zone:w.zone||"middle-center",again:true};
  await keep(db,chat,draft);
  return step(draft);
}
async function edit(db,chat,row,intro=""){
  const w=JSON.parse(row.watch);
  const draft={step:"review",review:true,started:row.started,film:{id:w.id,slug:w.film,title:w.title.slice(0,100)},branches:w.branches,count:w.count,
    classes:w.classes||[],days:w.days||[],period:w.period||"any",zone:w.zone||"middle-center",again:w.again!==false};
  await keep(db,chat,draft);
  const view=await step(draft);
  return {...view,text:intro+view.text};
}
async function start(env,ctx,chat,watches){
  const db=env.DB,t=now();
  const row=await first(db,"SELECT draft FROM bot_drafts WHERE chat=? AND expires>?",chat,t);
  // Only one of two quick taps gets the draft.
  if(!row||!await run(db,"DELETE FROM bot_drafts WHERE chat=? AND draft=?",chat,row.draft))return mine(env,chat,watches);
  const d=JSON.parse(row.draft);
  const retry=async text=>{await keep(db,chat,d);return toast(text)};
  if(!d.branches.length)return retry("Choose at least one branch.");
  if(!await limit(db,"bot-start:"+chat,20,3600))return retry("Too many changes. Try again in a few minutes.");
  const list=await linked(db,chat);
  const current=d.started&&byStart(list,String(d.started));
  if(d.started&&!current)return screen("That alert was stopped or changed somewhere else.",[[key("My alerts","mine")]]);
  const input={film:d.film.slug,branches:d.branches,count:d.count,zone:d.zone,period:d.period,days:d.days,again:d.again,classes:d.classes};
  const w=current&&JSON.parse(current.watch);
  const same=w&&w.count===d.count&&w.branches.length===d.branches.length&&w.branches.every(i=>d.branches.includes(i));
  try{
    let result;
    // Changing only preferences keeps what was already announced, so old shows are not sent again.
    if(same&&!(current.alerted&&w.again===false))result=await watches.prefer(db,env,ctx,current.owner,current,input);
    else{
      const device=current?.owner||await freeSlot(chat,list);
      if(!device)return retry("You have "+slots+" alerts here. Stop one first.");
      if(device.startsWith("tg:"))await run(db,"INSERT INTO channels(device,kind,destination,confirmed,requested,expires,optout) VALUES(?,'telegram',?,?,?,?,?) ON CONFLICT(device,kind) DO UPDATE SET destination=excluded.destination,confirmed=coalesce(confirmed,excluded.confirmed),expires=excluded.expires",
        device,chat,t,t,t+lifetime,crypto.randomUUID().replaceAll("-",""));
      result=await watches.start(db,env,ctx,device,input);
    }
    if(result.detail)return retry(result.detail);
  }catch(e){
    await keep(db,chat,d);
    throw e;
  }
  return screen((d.started?"Changes saved.":"Alert is on.")+"\n\n"+d.film.title+"\n"+describe(d)+
    "\n\nShowBell checks about once a minute and messages you here when tickets open. You can close Telegram.",[[key("My alerts","mine")]]);
}

async function mine(env,chat,watches){
  const list=await linked(env.DB,chat),active=watching(list);
  if(!active.length)return screen("No alerts yet. Pick a film and ShowBell tells you here when its tickets open.",[[key("Set an alert","p:0")]]);
  const many=active.length>1,buttons=[],parts=[];
  for(const [i,row] of active.entries()){
    const w=JSON.parse(row.watch),state=await watches.state(env.DB,row),n=many?(i+1)+" · ":"";
    parts.push((many?(i+1)+". ":"")+w.title+"\n"+people(w.count)+" · "+classList(w.classes||[])+" · "+branchList(w.branches)+"\n"+
      [dayList(w.days||[]),periods[w.period||"any"],zoneName(w.zone||"middle-center")].join(" · ")+"\n"+
      (state.stale?"Ended after its alert. Tap Change and save to start it again.":state.status.replace(/([^.…])$/,"$1.")+(state.updated?" Last check "+clock(state.updated)+".":""))+
      (row.owner.startsWith("tg:")?"":"\nLinked from your browser."));
    buttons.push([key(n+"Shows","l:"+row.started+":0"),key(n+"Change","e:"+row.started),key(n+"Stop","x:"+row.started)]);
  }
  return screen(parts.join("\n\n"),[...buttons,[key("Set another alert","p:0")]]);
}
async function stop(env,chat,started,watches){
  const row=byStart(await linked(env.DB,chat),started);
  if(row)await watches.stop(env.DB,row.owner);
  const title=row&&JSON.parse(row.watch).title;
  return screen(row?"Stopped. No more alerts for "+title+".":"That alert was already stopped.",[[key("Set an alert","p:0"),key("My alerts","mine")]]);
}

const gone=()=>screen("That alert has changed. Open your current alerts to see its shows.",[[key("My alerts","mine")]]);
// Live matching shows for one alert, from the same schedule the minute check reads.
async function current(db,chat,started){
  const row=byStart(await linked(db,chat),started);
  if(!row)return null;
  const watch=JSON.parse(row.watch);
  return {watch,shows:(await schedule(db,{id:watch.id},false)).filter(s=>matches(s,watch))};
}
async function showList(db,chat,started,page){
  const found=await current(db,chat,started);
  if(!found)return gone();
  const {watch,shows}=found;
  if(!shows.length)return screen(watch.title+"\n\nNo matching shows are on sale right now. Your alert stays on.",[[key("Check again","l:"+started+":0"),key("My alerts","mine")]]);
  // One day at a time. A busy day continues on the next page.
  const days=Map.groupBy(shows,s=>s.date),pages=[...days.values()].flatMap(list=>rows(list,showsPerPage));
  const at=Math.min(page,pages.length-1),list=pages[at],day=dayOf(list[0]);
  const turn=(to,earlier)=>{
    if(!pages[to])return [];
    const name=pages[to][0].date===list[0].date?(earlier?"Earlier":"Later"):dayOf(pages[to][0]);
    return [key(earlier?"‹ "+name:name+" ›","l:"+started+":"+to)];
  };
  const move=[...turn(at-1,true),...turn(at+1,false)];
  return screen(watch.title+"\n"+day+"\n\n"+shows.length+(shows.length===1?" show has ":" shows have ")+"room for "+people(watch.count)+
    (days.size>1?" over "+days.size+" days":"")+". Tap one to see open seats.\nChecked "+clock(now(),true)+" in Dhaka.",[
    ...list.map(s=>[key(s.label+" · "+short(s.branch),"s:"+started+":"+s.id)]),...(move.length?[move]:[])]);
}
async function seatList(db,chat,started,id){
  const found=await current(db,chat,started);
  if(!found)return gone();
  const {watch,shows}=found,show=shows.find(s=>s.id===id),others=key("Other shows","l:"+started+":0");
  if(!show)return screen("This show no longer has room for "+people(watch.count)+", or online sales have closed.",[[others]]);
  const classes=watch.classes||[],map=await seatsFor(show,watch.count,watch.zone||"",classes);
  const groups=map.suggestions.slice(0,5),lines=[watch.title,show.branch,dayOf(show)+", "+show.label,""];
  if(!map.open)lines.push("Online sales are closed for this show.");
  else{
    if(groups.length)lines.push("Best open seats for "+watch.count+(classes.length?" in "+classList(classes):"")+":",
      ...groups.map((g,i)=>(i+1)+". "+g.codes.join(", ")+" · "+classLabel(g.category)+" · "+bdt(g.price)+(watch.count>1?" each":"")+(g.split?" · not all together":"")));
    else lines.push("No "+(watch.count>1?"group of "+watch.count:"seat")+" is open"+(classes.length?" in "+classList(classes):"")+".");
    const rest=map.fares.filter(f=>f.available>0&&!classes.includes(f.category));
    if(rest.length)lines.push("",classes.length?"Other classes:":"By class:",...rest.map(f=>classLabel(f.category)+" · "+bdt(f.price)+" · "+f.available+" left"+
      (f.codes.length?" · best "+f.codes.join(", ")+(f.front?" (front rows)":""):"")));
  }
  lines.push("","Checked "+clock(now(),true)+" in Dhaka. No seats are held. Tap your seats on Star Cineplex, then pay there.");
  return screen(lines.join("\n"),[[link("Open this seat map on Star Cineplex","https://starcineplex.com/shows/"+show.id+"/seats")],[key("Refresh seats","s:"+started+":"+id),others]]);
}

async function press(env,ctx,chat,data,watches){
  const db=env.DB,[name,a="",b=""]=data.split(":");
  const choose=async(apply,next=false)=>{
    const d=await change(db,chat,draft=>{apply(draft);if(next)advance(draft)});
    return d?step(d):expired();
  };
  const n=/^\d{1,2}$/.test(a)?Number(a):-1;
  if(name==="p")return filmList(n);
  if(name==="f"&&/^[0-9a-f-]{36}$/.test(a))return pick(db,chat,a);
  if(name==="go"&&["branches","tickets","classes","days","time","area","review"].includes(a))return choose(d=>{d.step=a});
  if(name==="b"&&a==="all")return choose(d=>{d.branches=d.branches.length===locations.length?[]:locations.map((_,i)=>i)});
  if(name==="b"&&locations[n])return choose(d=>{d.branches=toggle(d.branches,n).sort((x,y)=>x-y)});
  if(name==="n"&&n>=1&&n<=10)return choose(d=>{d.count=n},true);
  if(name==="c"&&/^[a-z-]{1,30}$/.test(a))return choose(d=>{d.classes=a==="any"?[]:toggle(d.classes,a).slice(-10)});
  if(name==="d"&&(a==="any"||n>=0&&n<=6))return choose(d=>{
    const days=a==="any"?[]:toggle(d.days,n).sort((x,y)=>x-y);
    d.days=days.length===7?[]:days;
  });
  if(name==="t"&&Object.hasOwn(periods,a))return choose(d=>{d.period=a},true);
  if(name==="z"&&zones.includes(a))return choose(d=>{d.zone=a},true);
  if(name==="again")return choose(d=>{d.again=!d.again});
  if(name==="next"){
    let empty=false;
    const d=await change(db,chat,draft=>{empty=draft.step==="branches"&&!draft.branches.length;if(!empty)advance(draft)});
    return empty?toast("Choose at least one branch."):d?step(d):expired();
  }
  if(name==="start")return start(env,ctx,chat,watches);
  if(name==="mine")return mine(env,chat,watches);
  if(!/^\d{1,16}$/.test(a))return home(await linked(db,chat));
  if(name==="x")return stop(env,chat,a,watches);
  if(name==="e"){
    const row=byStart(await linked(db,chat),a);
    return row?edit(db,chat,row):gone();
  }
  // Capital letters come from an alert. They answer in a new message, so the alert stays as it is.
  const list=name.toLowerCase();
  if(list==="l"||list==="s"&&/^[0-9a-f-]{36}$/.test(b)){
    if(!await limit(db,"bot-look:"+chat,40,600))return toast("That’s a lot of checks. Try again in a few minutes.");
    try{
      const view=await(list==="l"?showList(db,chat,a,/^\d{1,3}$/.test(b)?Number(b):0):seatList(db,chat,a,b));
      return {...view,fresh:list!==name};
    }catch{return {...cinemaDown(list+":"+a+":"+(b||0)),fresh:list!==name}}
  }
  return home(await linked(db,chat));
}
async function type(env,chat,text,watches){
  const command=text.match(/^\/(\w+)/)?.[1];
  if(command==="new")return filmList(0);
  if(command==="alerts")return mine(env,chat,watches);
  if(command==="start")return home(await linked(env.DB,chat));
  if(command)return help();
  const search=text.replace(/\s+/g," ").trim().slice(0,60);
  return search.length<2?help():filmList(0,search);
}

export async function bot(req,env,ctx,watches){
  const db=env.DB;
  if(req.method!=="POST")return reply({detail:"POST required"},405);
  if(!env.TELEGRAM_BOT_TOKEN||req.headers.get("X-Telegram-Bot-Api-Secret-Token")!==await hash("showbell-webhook-"+env.TELEGRAM_BOT_TOKEN))return reply({detail:"Unauthorized"},403);
  // A button press carries the whole message it sits under, with its links and keyboard.
  if(Number(req.headers.get("content-length"))>65536)return reply({detail:"Too large"},413);
  const update=await req.json(),q=update.callback_query,m=q?q.message:update.message,from=q?q.from:m?.from;
  if(m?.chat?.type!=="private"||!Number.isSafeInteger(m.chat.id)||m.chat.id<=0||m.chat.id!==from?.id||from.is_bot)return reply();
  const chat=String(m.chat.id);
  const show=view=>reply({method:view.edit?"editMessageText":"sendMessage",chat_id:m.chat.id,...(view.edit?{message_id:m.message_id}:{}),
    text:view.text.slice(0,4000),reply_markup:{inline_keyboard:view.buttons||[]},link_preview_options:{is_disabled:true}});
  const notice=text=>reply({method:"answerCallbackQuery",callback_query_id:q.id,text:text.slice(0,190)});
  if(!q){
    if(typeof m.text!=="string")return reply();
    if(/^\/stop\b/.test(m.text)){
      for(let i=0;i<slots;i++)await run(db,"DELETE FROM alerts WHERE device=?",await ownDevice(chat,i));
      await run(db,"DELETE FROM channels WHERE destination=? AND kind='telegram'",chat);
      await run(db,"DELETE FROM bot_drafts WHERE chat=?",chat);
      return show({text:"Disconnected from ShowBell. This chat gets no more alerts. Send /start to begin again."});
    }
    const code=m.text.match(/^\/start ([a-f0-9]{32})$/)?.[1];
    if(code){
      const ok=await run(db,"UPDATE channels SET destination=?,confirmed=?,challenge=NULL,deadline=NULL,expires=? WHERE kind='telegram' AND challenge=? AND deadline>? AND confirmed IS NULL",
        chat,now(),now()+lifetime,await hash(code),now());
      return show(ok?screen("ShowBell connected. Your ticket alerts will arrive here.\n\nYou can also set and change alerts right in this chat. Send /stop to disconnect.",[[key("My alerts","mine"),key("Set an alert","p:0")]])
        :screen("Link expired or used. Connect again from ShowBell, or set an alert right here.",[[key("Set an alert","p:0")]]));
    }
  }
  if(!await limit(db,"bot:"+chat,60,60))return q?notice("Slow down a little and try again."):reply();
  // Always answer with 200 from here. Telegram repeats failed updates, and a repeat would act twice.
  try{
    if(!q)return show(await type(env,chat,m.text,watches));
    if(typeof q.data!=="string"||q.data.length>64)return reply();
    const view=await press(env,ctx,chat,q.data,watches);
    if(view.toast)return notice(view.toast);
    ctx.waitUntil(telegram(env,"answerCallbackQuery",{callback_query_id:q.id}).catch(()=>{}));
    return show({...view,edit:!view.fresh});
  }catch(e){
    console.error("Bot update failed:",e?.message||e);
    return q?notice("Star Cineplex or ShowBell did not answer. Try again."):show(cinemaDown("p:0"));
  }
}

// Older installs receive only typed messages. Ask Telegram for button presses too, and list the commands.
let prepared=false;
export async function prepareBot(env){
  if(prepared||!env.TELEGRAM_BOT_TOKEN)return;
  const name="bot-setup:1";
  if(await limit(env.DB,name,1,30*86400)){
    try{
      const hook=await telegram(env,"getWebhookInfo",{});
      if(!hook)throw Error("Telegram unavailable");
      // A webhook that points somewhere else belongs to another install. Leave it alone.
      if(hook.url===hookURL){
        if(hook.allowed_updates&&!updates.every(u=>hook.allowed_updates.includes(u))&&!await telegram(env,"setWebhook",
          {url:hookURL,allowed_updates:updates,secret_token:await hash("showbell-webhook-"+env.TELEGRAM_BOT_TOKEN)}))throw Error("Webhook not updated");
        if(!await telegram(env,"setMyCommands",{commands:[{command:"new",description:"Set a ticket alert"},{command:"alerts",description:"See, change or stop alerts"},
          {command:"help",description:"How ShowBell works"},{command:"stop",description:"Disconnect this chat"}]}))throw Error("Commands not updated");
      }
    }catch(e){
      await run(env.DB,"DELETE FROM channel_limits WHERE key=?",name);
      throw e;
    }
  }
  prepared=true;
}

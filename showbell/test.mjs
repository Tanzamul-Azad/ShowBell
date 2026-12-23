import {test} from "node:test";
import assert from "node:assert/strict";
import {eligible,venueIds,locations,rank,layout,preferredShows,recommend,priceGuide} from "./cinema.mjs";
import {planFor,startPlan,retryPlans} from "./plans.mjs";
import worker,{tick} from "./worker.mjs";
import {pushInfo,validSub} from "./push.mjs";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";

const watch={id:"abc",film:"sample",title:"Sample",count:2,branches:[0,1]};
const sample={movieId:watch.id,ownerOrgId:"0ab00001-0000-0000-0000-000000000001",
  id:"33333333-1234-1234-4444-123456789012",date:"2099-01-01",time:"13:10",venueId:venueIds[1],
  availableSeats:2,onlineSeats:2,status:"Selling",format:"2D"};
test("reject withdrawn, expired, other movie, branch and insufficient stock",()=>{
  for(const attrs of [{date:"2020-01-01"},{status:"Cancelled"},{status:"Draft"},{availableSeats:1},
    {venueId:venueIds[2]},{movieId:"different"},{onlineSeats:0,sharedSeats:0}]){
    assert.deepEqual(eligible([{...sample,...attrs}],watch),[]);
  }
  assert.equal(eligible([sample],watch)[0].label,"1:10 PM 2D");
});
test("avoid front and prefer adjacent over split",()=>{
  const seats=["A","B","C"].flatMap(row=>[1,2,3].map(column=>({row,column,category:"premium",seatId:row+column,status:"Available"})));
  for(const s of seats)if(s.row==="B"&&s.column===2)s.onlineHold=true;
  assert.match(rank(seats,2,{premium:45000})[0],/^C1 C2 .*900$/);
  assert.match(rank(seats.slice(0,6),2,{premium:45000})[0],/^SPLIT/);
});
const migrations=["schema.sql","push.sql","devices.sql","plans.sql","channels.sql","recovery.sql","trial.sql","scale.sql","feedback.sql","bot.sql"];
function database(t){
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const file of migrations)db.exec(readFileSync(file,"utf8"));
  const D1={prepare(sql){
    const stmt=db.prepare(sql);let values=[];
    return {bind(...v){values=v;return this},first(){return stmt.get(...values)},all(){return {results:stmt.all(...values)}},run(){return {meta:stmt.run(...values)}}};
  },batch(list){
    // D1 runs a batch as one transaction.
    db.exec("BEGIN");
    try{const results=list.map(s=>s.run());db.exec("COMMIT");return results}
    catch(e){db.exec("ROLLBACK");throw e}
  }};
  return {db,D1};
}
test("Now Showing checks a real schedule and seat map without changing alerts",async t=>{
  const {db,D1}=database(t),movieId="dded1001-0000-0000-0000-000000000001";
  const cookie="a".repeat(64),device=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(cookie))).toString("hex");
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES(?,42,?)").run(device,JSON.stringify(watch));
  const visit=path=>worker.fetch(new Request("https://showbell.pages.dev/api/showtimes?film=live&"+path,
    {headers:{cookie:"__Host-sbdevice="+cookie}}),{DB:D1},{});
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("/movies?"))return Response.json([{id:movieId,slug:"live",title:{en:"Now selling"},isNowShowing:true}]);
    if(url.endsWith(movieId))return Response.json([{...sample,movieId,pricing:[{category:"premium",price:50000}]}]);
    if(url.endsWith(sample.id+"/availability"))return Response.json({showId:sample.id,seats:[1,2].map(i=>({
      row:"A",column:i,seatId:"A0"+i,status:"Available",category:"premium"}))});
    throw Error("unexpected request");
  });
  assert.equal((await (await visit("count=2")).json()).shows.length,1);
  assert.equal((await (await visit("count=3")).json()).shows.length,0);
  assert.equal((await visit("count=0")).status,400);
  assert.equal((await visit("count=2&id=wrong")).status,400);
  const map=await (await visit("count=2&id="+sample.id)).json();
  assert.equal(map.seats.length,2);
  assert.equal(db.prepare("SELECT watch FROM alerts WHERE device=?").get(device).watch,JSON.stringify(watch));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM alerts").get().n,1);
});
test("alerts are independent, retry after failure and use one inventory request per movie",async t=>{
  const {db,D1}=database(t);
  const p=await pushInfo(D1);
  const sub={endpoint:"https://fcm.googleapis.com/fcm/send/example",keys:{p256dh:p.publicKey,auth:"A".repeat(22)}};
  assert.ok(validSub(sub));
  assert.ok(!validSub({...sub,endpoint:"https://invalid.example.com/test"}));
  const insert=db.prepare("INSERT INTO alerts(device,started,watch,subscription) VALUES(?,1,?,?)");
  insert.run("a",JSON.stringify(watch),JSON.stringify(sub));
  insert.run("b",JSON.stringify({...watch,count:3}),null);
  insert.run("c",JSON.stringify({...watch,branches:[0]}),null);
  let requests=0,pushes=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url===sub.endpoint){
      pushes.push(options);
      return new Response("",{status:pushes.length===1?503:201});
    }
    if(url.includes("inventory")&&!url.endsWith("/availability"))requests++;
    return Response.json(url.includes("inventory")?[sample]:[]);
  });
  await tick(D1);
  assert.equal(requests,1);
  assert.equal(db.prepare("SELECT device FROM alerts WHERE alerted IS NOT NULL").all().length,1);
  assert.equal(pushes.length,1);
  assert.match(pushes[0].headers.authorization,/^vapid /);
  assert.equal(pushes[0].body.byteLength,4096);
  db.exec("UPDATE alerts SET due=1 WHERE device='a'");
  await tick(D1);await tick(D1);
  assert.equal(pushes.length,2);
  assert.equal(db.prepare("SELECT due FROM alerts WHERE device='a'").get().due,null);
});
test("no access screen, separate watches even for simultaneous visitors",async t=>{
  const {D1,db}=database(t);
  const origin="https://showbell.pages.dev";
  const pending=[];
  const env={DB:D1,ASSETS:{fetch:req=>new Response(new URL(req.url).pathname)}};
  function visit(path,cookie="",data){
    const req=new Request(origin+path,{headers:{cookie,origin,"X-Ticket-Desk":"1"},method:data?"POST":"GET",body:JSON.stringify(data)});
    return worker.fetch(req,env,{waitUntil:p=>pending.push(p)});
  }
  t.mock.method(globalThis,"fetch",async url=>Response.json(url.includes("/movies?")?[{
    id:sample.id,slug:"sample",title:{en:"Sample"},isUpcoming:true}]:[]));
  assert.equal(await (await visit("/")).text(),"/index.html");
  const newDevice=async()=>(await visit("/api/films")).headers.get("set-cookie").split(";")[0];
  const a=await newDevice(),b=await newDevice();
  assert.notEqual(a,b);
  assert.equal((await visit("/api/watch","",watch)).status,400);
  assert.equal((await visit("/api/watch",a,watch)).status,200);
  assert.equal((await (await visit("/api/status",b)).json()).active,false);
  await visit("/api/watch",b,{...watch,count:5});
  await Promise.all(pending);
  await visit("/api/stop",b,{});
  assert.equal((await (await visit("/api/status",a)).json()).count,2);
  assert.equal((await (await visit("/api/status",b)).json()).active,false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE watch IS NOT NULL").get().n,1);
  assert.equal((await visit("/api/qr",a)).status,404);
  assert.equal((await visit("/api/unlock",a,{})).status,410);
});

test("website notices use explicit labels, ignore hidden text and deduplicate",async t=>{
  const {Miniflare}=await import("miniflare");
  const mf=new Miniflare({workers:[{config:{name:'test',
    compatibilityDate:"2026-10-01",
    manifest:{mainModule:"entry.mjs",modules:{
      "entry.mjs":{type:"esm",contents:'import {websiteNotices} from "./notices.mjs"; export default {async fetch(){return Response.json(await websiteNotices("https://starcineplex.com",{watch:JSON.stringify({film:"example"})}))}}'},
      "notices.mjs":{type:"esm",contents:readFileSync("notices.mjs","utf8")}}}},
    dev:{outboundService:{type:"fetcher",handler(req){
      const path=new URL(req.url).pathname;
      if(path==="/showtimes")return new Response("Unavailable",{status:503});
      const card=path==="/"?"":'<aside data-notice><h3>Notice</h3><p>Screen 1 closed</p></aside>';
      return new Response('<main>Coming soon<div hidden class="notice">Hidden notice</div><section class="site-announcement">New <strong>opening hours</strong><script>ignore()</script></section>'+card+'</main>',{headers:{"content-type":"text/html"}});
    }}}
  }]});
  t.after(()=>mf.dispose());
  const result=await (await mf.dispatchFetch("https://localhost/")).json();
  assert.deepEqual(result.items.map(it=>it.text),["New opening hours","Notice Screen 1 closed"]);
  assert.equal(result.incomplete,true);
});

const chairs=["A","B","C"].flatMap(row=>[1,2,3,4].map(column=>({row,column,category:"premium",seatId:row+column,status:"Available"})));
const selection=chairs.slice(-2).map(({seatId,category})=>({seatId,category,price:50000}));
test("map respects screen orientation, aisles, sales window and locked seats",()=>{
  const data={showId:sample.id,seats:chairs,orientation:{reverseRowOrder:true,reverseColumnOrder:true},aisleLayout:{aisleAfterColumns:[2]}};
  const show={id:sample.id,start:Date.now()+60000,prices:{premium:50000}};
  const map=layout(data,show,2);
  assert.equal(map.seats[0].seatId,"A4");
  assert.ok(map.suggestions.length>0);
  assert.deepEqual(map.fares[0].codes,map.suggestions[0].codes);
  assert.equal(map.fares[0].front,false);
  for(const {codes} of map.suggestions){
    assert.ok(codes.every(c=>!c.startsWith("A")));
    assert.ok(codes.every(c=>/[34]$/.test(c))||codes.every(c=>/[12]$/.test(c)));
  }
  assert.deepEqual(layout(data,show,2,"back-left").suggestions[0].codes,["C4","C3"]);
  assert.deepEqual(layout(data,show,2,"middle-right").suggestions[0].codes,["B2","B1"]);
  const blocked=chairs.map(s=>({...s,onlineLocked:true}));
  assert.equal(layout({...data,seats:blocked},show,2).suggestions.length,0);
  assert.equal(layout({...data,salesWindowOpen:false},show,2).suggestions.length,0);
});
test("server retries GET only after transient errors and stops on seat change",async t=>{
  const {db,D1}=database(t),pending=[];
  const ctx={waitUntil(p){pending.push(p)}};
  const row={device:"a",started:1,watch:JSON.stringify(watch)};
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES(?,?,?)").run(row.device,row.started,row.watch);
  let calls=0,changed=false;
  const methods=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    methods.push(options.method||"GET");
    if(url.endsWith("/availability"))return Response.json({showId:sample.id,seats:changed?chairs.slice(0,-1):chairs});
    if(url.includes("/inventory/"))return Response.json([{...sample,pricing:[{category:"premium",price:50000}]}]);
    if(url.endsWith("/seats")){
      calls++;
      return calls===1?new Response("",{status:503,headers:{"Retry-After":"95"}}):new Response("<main>"+sample.id+"</main>");
    }
    return Response.json([]);
  });
  const show={id:sample.id,start:Date.now()+3000000};
  await startPlan(D1,row,show,selection,ctx);await Promise.all(pending);
  const retry=await planFor(D1,row);
  assert.equal(retry.state,"retry");
  assert.ok(retry.due-retry.checked>=94);
  await retryPlans(D1);assert.equal(calls,1);
  db.exec("UPDATE seat_plans SET due=1");await retryPlans(D1);
  assert.equal((await planFor(D1,row)).state,"ready");
  changed=true;
  await startPlan(D1,row,show,selection,ctx);await Promise.all(pending);
  assert.equal((await planFor(D1,row)).state,"changed");
  assert.equal(calls,2);
  assert.ok(methods.every(m=>m==="GET"));
});

test("compare preferred times across branches, favour adjacent seats and keep a fallback",async t=>{
  const candidates=["One","One","One","Two","Three"].map((branch,i)=>({
    id:String(i),branch,prices:{premium:50000},start:Date.parse("2099-01-01T"+(16+i)+":00:00+06:00")
  }));
  assert.deepEqual(preferredShows(candidates,"evening").map(s=>s.id),["1","3","4"]);
  assert.equal(preferredShows(candidates,"day")[0].id,"0");
  let calls=0;
  t.mock.method(globalThis,"fetch",async url=>{
    calls++;
    const id=url.split("/").at(-2);
    if(id==="4")return new Response("",{status:503});
    return Response.json({showId:id,seats:id==="1"?chairs.filter(s=>s.column%2===1):chairs});
  });
  const inventory=new Map();
  const prefs={count:2,period:"evening",zone:"back-center"};
  const options=await recommend(candidates,prefs,inventory);
  assert.deepEqual(options.map(p=>p.id),["3","1"]);
  assert.equal(options[0].first.split,false);
  assert.equal(options[1].first.split,true);
  await recommend(candidates,{...prefs,count:1},inventory);
  assert.equal(calls,3);
});

test("lowest category includes front rows on explicit choice and reports sold-out seats",()=>{
  const show={id:sample.id,start:Date.now()+60000,prices:{premium:45000,regular:40000}};
  const data={showId:sample.id,seats:chairs.map(s=>s.row==="A"?{...s,category:"regular"}:s)};
  const map=layout(data,show,2);
  assert.deepEqual(map.fares.map(f=>[f.category,f.price*2]),[["regular",80000],["premium",90000]]);
  assert.equal(map.fares[0].front,true);
  assert.equal(map.fares[0].codes.length,2);
  assert.ok(map.suggestions.every(g=>g.codes.every(c=>!c.startsWith("A"))));
  const sold=layout({...data,seats:data.seats.map(s=>s.row==="A"?{...s,status:"Booked"}:s)},show,2);
  assert.equal(sold.fares[0].available,0);
  assert.deepEqual(sold.fares[0].codes,[]);
  assert.equal(sold.fares[1].codes.length,2);
});

test("a chosen seat class narrows suggestions and uses front rows only as a fallback",()=>{
  const show={id:sample.id,start:Date.now()+60000,prices:{premium:45000,vip:90000}};
  const back={showId:sample.id,seats:chairs.map(s=>s.row==="C"?{...s,category:"vip"}:s)};
  const vip=layout(back,show,2,"",["vip"]).suggestions;
  assert.ok(vip.length&&vip.every(g=>g.codes.every(c=>c.startsWith("C"))));
  assert.match(vip[0].label,/ \| VIP \| BDT 1,800$/);
  const front={showId:sample.id,seats:chairs.map(s=>s.row==="A"?{...s,category:"vip"}:s)};
  assert.ok(layout(front,show,2,"",["vip"]).suggestions[0].codes.every(c=>c.startsWith("A")));
  assert.ok(layout(front,show,2).suggestions[0].codes.every(c=>!c.startsWith("A")),"no class: front rows stay out");
  assert.equal(layout(back,show,2,"",["royal"]).suggestions.length,0);
  assert.equal(layout(back,show,2,"",["vip"]).seats.length,chairs.length,"the map keeps every seat");
});
test("price guide lists current prices per branch and class from selling shows only",()=>{
  const show=(venue,pricing,extra={})=>({...sample,venueId:venueIds[venue],pricing,...extra});
  const guide=priceGuide([
    show(0,[{category:"premium",price:40000},{category:"vip",price:90000}]),
    show(0,[{category:"premium",price:80000}]),
    show(0,[{category:"premium",price:99000}],{status:"Cancelled"}),
    show(1,[{category:"regular",price:40000},{category:"VIP",price:1}]),
    show(1,[{category:"regular",price:35000}],{ownerOrgId:"other"}),
    {...sample,venueId:"elsewhere",pricing:[{category:"premium",price:1}]}
  ]);
  assert.deepEqual(guide,[{branch:0,category:"premium",min:40000,max:80000},{branch:0,category:"vip",min:90000,max:90000},
    {branch:1,category:"regular",min:40000,max:40000}]);
  assert.deepEqual(priceGuide("busy"),[]);
});
test("browser keeps the matching receipt only after accepting the notification",async()=>{
  const {runInNewContext}=await import("node:vm");
  const handlers={},order=[],stored=new Map();
  const self={
    addEventListener(name,handler){handlers[name]=handler},
    registration:{async showNotification(){order.push("shown")}},
    clients:{async matchAll(){return [{postMessage:()=>order.push("message")}]}},
  };
  const caches={async open(){return {async put(path,r){stored.set(path,await r.json())}}}};
  runInNewContext(readFileSync("../assets/sw.js","utf8"),{self,caches,Response,console:{warn(){}}});
  async function trigger(link,receipt){
    let done;
    handlers.push({data:{json:()=>({title:"ShowBell",body:"Test",link,receipt})},waitUntil(p){done=p}});
    await done;
  }
  await trigger("/","test-one");
  await trigger("/?suggested=1","watch-123");
  assert.deepEqual(order,["shown","message","shown","message"]);
  assert.equal(stored.get("/.delivery/test").id,"test-one");
  assert.equal(stored.get("/.delivery/watch").id,"watch-123");
  const opened=[];
  self.clients.openWindow=async url=>{opened.push(url)};
  const target="https://starcineplex.com/shows/"+sample.id+"/seats";
  let action;
  handlers.notificationclick({notification:{data:{link:target},close(){}},waitUntil:p=>action=p});
  await action;
  assert.deepEqual(opened,[target]);
  self.registration.showNotification=async()=>{throw Error("notifications blocked")};
  await trigger("/","test-blocked");
  assert.equal(stored.get("/.delivery/test").id,"test-one");
});

import {hash,flushTelegram} from "./channels.mjs";
import {emailTemplate} from "./email.mjs";
test("release email escapes cinema fields and limits links to trusted destinations",()=>{
  const html=emailTemplate("release",{title:'A & B <img src=x>',count:2,
    show:{branch:"Hall <script>",day:"17 Dec",label:"1:10 PM"},
    booking:"https://starcineplex.com.fake.example/shows/id/seats",
    review:"https://showbell.pages.dev.fake.example/"});
  assert.match(html,/A &amp; B &lt;img/);
  assert.doesNotMatch(html,/<script|<img|fake\.example|undefined/);
});
import {runInNewContext} from "node:vm";
async function harness(t){
  const {db,D1}=database(t),env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  const origin="https://showbell.pages.dev",pending=[];
  const cookie="1".repeat(64),device=await hash(cookie),secret="2".repeat(64);
  const visit=(path,data,extra={},id=cookie)=>worker.fetch(new Request(origin+"/api/"+path,{
    headers:{origin,cookie:"__Host-sbdevice="+id,"X-Ticket-Desk":"1",...extra},
    method:data?"POST":"GET",body:JSON.stringify(data)}),env,{waitUntil:p=>pending.push(p)});
  const mail=async(acks=[])=> (await visit("mail-worker",{remaining:50,acks},{Authorization:"Bearer "+secret})).json();
  db.prepare("INSERT INTO mail_service(id,fingerprint) VALUES(1,?)").run(await hash(secret));
  await mail();
  const open=()=>{
    db.prepare("INSERT INTO alerts(device,started,watch,hits) VALUES(?,1,?,?)").run(device,JSON.stringify(watch),JSON.stringify(eligible([sample],watch)));
    db.exec("UPDATE alerts SET alerted=unixepoch();UPDATE alerts SET alerted=unixepoch()");
  };
  return {db,env,visit,mail,pending,open};
}
test("verification status and resend are scoped to the original pending mailbox",async t=>{
  const {db,visit,mail}=await harness(t);
  const kind="email",email="viewer@example.org";
  assert.equal((await visit("channels/connect",{kind,email})).status,200);
  const initial=(await (await visit("channels")).json()).email;
  assert.equal(initial.last.result,"queued");
  assert.equal(initial.expiresAt-initial.resendAt,540);
  const [old]=(await mail()).jobs;
  await mail([{id:old.id,ok:true}]);
  assert.equal((await (await visit("channels")).json()).email.last.result,"sent");
  assert.equal((await visit("channels/resend",{kind})).status,429);
  db.exec("UPDATE channels SET requested=requested-61;UPDATE channel_limits SET expires=0 WHERE key LIKE 'minute:%'");
  assert.equal((await visit("channels/resend",{kind,email:"different@example.org"})).status,200);
  const [fresh]=(await mail()).jobs;
  assert.equal(fresh.to,email);
  assert.notEqual(fresh.id,old.id);
  assert.equal((await visit("channels/verify",{kind,code:fresh.body.match(/\d{6}/)[0]})).status,200);
  assert.equal((await visit("channels/resend",{kind})).status,400);
});
test("email confirmation, delivery, no duplicate on retry, opt-out and isolation",async t=>{
  const {visit,mail,open}=await harness(t);
  const kind="email",email="viewer@example.org";
  assert.equal((await visit("mail-worker",{})).status,403);
  assert.equal((await visit("channels/connect",{kind,email:email+",a@example.net"})).status,400);
  assert.equal((await visit("channels/connect",{kind,email})).status,200);
  assert.equal((await visit("channels/connect",{kind,email})).status,429);
  assert.equal((await visit("channels/test",{kind})).status,400);
  const [job]=(await mail()).jobs;
  assert.equal(job.to,email);
  assert.equal((await mail()).jobs.length,0);
  const code=job.body.match(/\d{6}/)[0];
  assert.ok(job.htmlBody.includes(code));
  assert.doesNotMatch(job.htmlBody,/unsubscribe/);
  assert.equal((await visit("channels/verify",{kind,code},{},"3".repeat(64))).status,400);
  assert.equal((await visit("channels/verify",{kind,code:"000000"})).status,400);
  assert.equal((await visit("channels/verify",{kind,code})).status,200);
  assert.equal((await visit("channels/verify",{kind,code})).status,400);
  assert.equal((await visit("channels/test",{kind})).status,200);
  const [test]=(await mail()).jobs;
  await mail([{id:test.id,ok:true}]);
  assert.equal((await (await visit("channels")).json()).email.last.result,"sent");
  open();
  const jobs=(await mail()).jobs;
  assert.equal(jobs.length,1);
  assert.match(jobs[0].body,/Sample/);
  assert.ok(jobs[0].htmlBody.includes("https://starcineplex.com/shows/"+sample.id+"/seats"));
  assert.ok(jobs[0].htmlBody.includes("?now=1&amp;film=sample&amp;count=2&amp;branches=0,1&amp;seat="+sample.id));
  assert.equal((await visit("channels/unsubscribe",{token:jobs[0].body.split("#unsubscribe=")[1]},{},"")).status,200);
  assert.equal((await (await visit("channels")).json()).email.connected,undefined);
});
test("Telegram requires authenticated private /start, retries and stops",async t=>{
  const {db,env,visit,open}=await harness(t);
  let sent=0;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url.endsWith("/getMe"))return Response.json({result:{username:"TestDemoBot"}});
    assert.equal(JSON.parse(options.body).chat_id,"123");
    sent++;
    return sent===1?new Response(null,{status:503}):Response.json({result:{message_id:2}});
  });
  const {link}=await (await visit("channels/connect",{kind:"telegram"})).json();
  const start="/start "+link.split("=")[1];
  const hook=(text,type="private",id=123,signature=true)=>visit("channel/telegram",
    {message:{text,chat:{id,type},from:{id}}},signature?{"X-Telegram-Bot-Api-Secret-Token":sig}:{});
  const sig=await hash("showbell-webhook-fake");
  assert.match((await (await hook("/start")).json()).text,/\?telegram=1/);
  assert.equal((await (await visit("channels")).json()).telegram.link,link);
  assert.equal((await hook(start,"private",123,false)).status,403);
  await hook(start,"group");
  assert.ok((await (await visit("channels")).json()).telegram.pending);
  await hook(start);await hook(start,"private",999);
  assert.equal((await (await visit("channels")).json()).telegram.link,undefined);
  assert.match((await (await hook("/start")).json()).text,/is connected/);
  open();
  await Promise.all([flushTelegram(env),flushTelegram(env)]);
  assert.equal(sent,1);
  db.exec("UPDATE channel_messages SET due=1");
  await flushTelegram(env);await flushTelegram(env);
  assert.equal(sent,2);
  await visit("stop",{});
  assert.equal(db.prepare("SELECT count(*) n FROM channel_messages").get().n,0);
  await hook("/stop");
  assert.equal((await (await visit("channels")).json()).telegram.connected,undefined);
});
test("Apps Script names the sender ShowBell, deduplicates lost ACKs and rejects extra recipients",()=>{
  const sent=[],props=new Map([["secret","a".repeat(64)]]),acks=[];
  const job={id:"123",subject:"ShowBell test alert",body:"Sample",htmlBody:"<p>Sample</p>",to:"example@example.org"};
  runInNewContext(readFileSync("ShowBell.gs","utf8")+"\nsendShowBell();sendShowBell()",{
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    MailApp:{getRemainingDailyQuota:()=>100,sendEmail:m=>sent.push(m)},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
    UrlFetchApp:{fetch:(url,opts)=>{
      assert.equal(url,"https://showbell.pages.dev/api/mail-worker");
      const data=JSON.parse(opts.payload);
      if(data.acks.length)acks.push(...data.acks);
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({jobs:[job,{...job,id:"2",to:job.to+","+job.to}]})};
    }}
  });
  assert.equal(sent.length,1);
  assert.equal(sent[0].name,"ShowBell");
  assert.equal(sent[0].htmlBody,job.htmlBody);
  assert.equal(sent[0].body,job.body);
  assert.deepEqual(acks.map(a=>a.ok),[true,false,true,false]);
});

test("feedback is limited per browser and mailed to the sender's own account as one digest",async t=>{
  const {db,visit,mail}=await harness(t);
  const sender=data=>visit("mail-worker",{remaining:50,acks:[],...data},{Authorization:"Bearer "+"2".repeat(64)});
  assert.equal((await visit("feedback",{topic:"alert",message:"  "})).status,400);
  assert.equal((await visit("feedback",{topic:"alert",message:"x".repeat(1001)})).status,400);
  assert.equal((await visit("feedback",{topic:"alert",message:"Telegram alert came late\r\nবাংলা ঠিক আছে",contact:"me@example.org",film:"sample"})).status,200);
  for(let i=0;i<4;i++)assert.equal((await visit("feedback",{topic:"bogus",message:"note "+i})).status,200);
  assert.equal((await visit("feedback",{message:"sixth"})).status,429);
  const first=db.prepare("SELECT * FROM feedback WHERE topic='alert'").get();
  assert.equal(first.message,"Telegram alert came late\nবাংলা ঠিক আছে");
  assert.match(first.context,/Viewing sample \| No email or Telegram/);
  assert.equal(db.prepare("SELECT count(*) n FROM feedback WHERE topic='other'").get().n,4);
  // Fresh notes wait so one email covers several.
  assert.deepEqual((await mail()).feedback,[]);
  db.exec("UPDATE feedback SET created=created-601");
  assert.deepEqual((await (await sender({remaining:15})).json()).feedback,[],"alert emails keep the last of the quota");
  const batch=(await mail()).feedback;
  assert.equal(batch.length,5);
  assert.equal(batch[0].topic,"Alert late or missing");
  assert.deepEqual((await mail()).feedback,[],"handed-out notes are leased");
  await sender({feedbackAcks:batch.map(f=>f.id)});
  assert.equal(db.prepare("SELECT count(*) n FROM feedback WHERE sent IS NOT NULL").get().n,5);
  db.exec("UPDATE feedback SET due=0");
  assert.deepEqual((await mail()).feedback,[]);
});
test("Apps Script mails feedback to its own account and acknowledges it",()=>{
  const sent=[],props=new Map([["secret","a".repeat(64)]]),posted=[];
  const note={id:"6f1f8a52-1111-4222-8333-123456789abc",created:1797436000,topic:"Seat map or booking",message:"Map was slow",contact:"fan@example.org",context:"Android · Chrome"};
  runInNewContext(readFileSync("ShowBell.gs","utf8")+"\nsendShowBell()",{
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    MailApp:{getRemainingDailyQuota:()=>100,sendEmail:m=>sent.push(m)},
    Session:{getEffectiveUser:()=>({getEmail:()=>"owner@example.org"})},
    Utilities:{formatDate:()=>"16 Dec, 9:46 PM"},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
    UrlFetchApp:{fetch:(url,opts)=>{
      posted.push(JSON.parse(opts.payload));
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({jobs:[],feedback:posted.length===1?[note]:[]})};
    }}
  });
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,"owner@example.org");
  assert.equal(sent[0].replyTo,"fan@example.org");
  assert.equal(sent[0].subject,"ShowBell feedback (1)");
  assert.match(sent[0].body,/Seat map or booking\nMap was slow\nContact: fan@example.org\nContext: Android · Chrome/);
  assert.deepEqual(posted[1].feedbackAcks,[note.id]);
});

import {createRequire} from "node:module";
test("armed auto-booking matches only bookable shows within the approved limits",()=>{
  const armed=createRequire(import.meta.url)("../Chrome-Extension/armed.js");
  const movieId="dded1001-0000-0000-0000-000000000009",now=Date.parse("2026-12-16T12:00:00+06:00");
  const a={film:"sample",movieId,title:"Sample",count:2,maxPrice:500,branches:[1],venues:[venueIds[1]],days:[],period:"any",zone:"middle-center"};
  assert.ok(armed.valid(a));
  for(const bad of [{count:11},{maxPrice:20},{maxPrice:500.5},{venues:[]},{days:[7]},{period:"night"},{movieId:"x"},{branches:[1,1],venues:[venueIds[1],venueIds[1]]}])
    assert.ok(!armed.valid({...a,...bad}),JSON.stringify(bad));
  const show=(id,date,time,extra={})=>({...sample,id:"33333333-1234-1234-4444-00000000000"+id,movieId,date,time,venueId:venueIds[1],
    availableSeats:50,onlineSeats:50,pricing:[{category:"premium",price:45000}],...extra});
  const shows=[
    show(1,"2026-12-18","19:00"),
    show(2,"2026-12-18","10:30"),
    show(3,"2026-12-17","10:00",{pricing:[{category:"premium",price:120000}]}),
    show(4,"2026-12-17","11:00",{venueId:venueIds[2]}),
    show(5,"2026-12-17","12:00",{status:"Draft"}),
    show(6,"2026-12-17","13:00",{availableSeats:1}),
    show(7,"2026-12-16","12:10"),
    show(8,"2026-12-17","14:00",{onlineSeats:0})
  ];
  assert.deepEqual(armed.matches(shows,a,now).map(s=>s.id.slice(-1)),["2","1"],"earliest affordable show at an approved branch");
  assert.deepEqual(armed.matches(shows,{...a,period:"evening"},now).map(s=>s.id.slice(-1)),["1","2"],"preferred time first");
  assert.deepEqual(armed.matches(shows,{...a,days:[5]},now).map(s=>s.id.slice(-1)),["2","1"],"18 Dec 2026 is a Friday");
  assert.deepEqual(armed.matches(shows,{...a,days:[0]},now),[],"no Sunday shows");
  assert.deepEqual(armed.matches(shows,{...a,days:[4],maxPrice:2000},now).map(s=>s.id.slice(-1)),["3"],"17 Dec is a Thursday");
  assert.deepEqual(armed.matches("busy",a,now),[]);
  // A chosen class must be on sale within the price. Other classes do not count.
  const classy=[show(1,"2026-12-18","10:30",{pricing:[{category:"premium",price:40000},{category:"vip",price:90000}]})];
  assert.equal(armed.matches(classy,{...a,classes:["vip"]},now).length,0,"VIP costs more than the limit");
  assert.equal(armed.matches(classy,{...a,classes:["vip"],maxPrice:900},now).length,1);
  assert.equal(armed.matches(classy,{...a,classes:["royal"],maxPrice:2000},now).length,0);
  assert.ok(armed.valid({...a,classes:["vip","semi-recliner"]}));
  for(const classes of [["VIP"],["vip","vip"],"vip"])assert.ok(!armed.valid({...a,classes}));
  assert.ok(armed.allowed({price:900,category:"vip"},{...a,classes:["vip"],maxPrice:900}));
  assert.ok(!armed.allowed({price:450,category:"premium"},{...a,classes:["vip"],maxPrice:900}));
  assert.ok(!armed.allowed({price:950,category:"vip"},{...a,classes:["vip"],maxPrice:900}));
});

import {schedule} from "./recovery.mjs";
test("one early retry after a brief 503, no polling burst on persistent failures",async t=>{
  const {D1,db}=database(t);
  let calls=0,success=true;
  const waits=[],wait=async delay=>waits.push(delay);
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;
    return success&&calls===2?Response.json([sample]):new Response("",{status:503});
  });
  assert.equal((await schedule(D1,watch,true,wait)).length,1);
  assert.deepEqual(waits,[10000]);
  success=false;
  await assert.rejects(schedule(D1,watch,true,wait));
  assert.equal(calls,4);
  await assert.rejects(schedule(D1,watch,true,wait));
  assert.equal(calls,4);
  db.exec("UPDATE schedule_failures SET retry_at=0");
  await assert.rejects(schedule(D1,watch,true,wait));
  assert.equal(calls,5);
  assert.deepEqual(waits,[10000,10000]);
});
test("throttling, access errors and Retry-After prevent early schedule retries",async t=>{
  const {D1,db}=database(t);
  let calls=0,status=429;
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;
    return new Response("",{status,headers:{"Retry-After":"240"}});
  });
  for(status of [429,403,503]){
    db.exec("DELETE FROM schedule_failures");
    await assert.rejects(schedule(D1,watch,true,async()=>assert.fail("unexpected retry")),e=>e.status===status);
    await assert.rejects(schedule(D1,watch,false),e=>e.retryAfter>=239);
  }
  assert.equal(calls,3);
});
test("release queued before optional hall metadata, once even during simultaneous checks",async t=>{
  const {db,D1}=database(t);
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES('owner',1,?)").run(JSON.stringify(watch));
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires) VALUES('owner','telegram','123',1,unixepoch()+900)");
  let notified=false,checked=false;
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("api.telegram.org")){notified=true;return Response.json({result:true})}
    if(url.endsWith("/halls")){checked=notified;return Response.json([])}
    if(url.endsWith("/availability"))return Response.json({showId:sample.id,seats:chairs});
    return Response.json([sample]);
  });
  const env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  await Promise.all([tick(D1,env),tick(D1,env)]);
  assert.ok(checked);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM channel_messages WHERE result='sent'").get().n,1);
});
test("booking-page recovery after a failed check reaches email and Telegram exactly once",async t=>{
  const {db,D1}=database(t);
  const row={device:"owner",started:1,watch:JSON.stringify(watch)};
  db.prepare("INSERT INTO alerts(device,started,watch,alerted) VALUES('owner',1,?,unixepoch())").run(row.watch);
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires) VALUES('owner','telegram','123',1,unixepoch()+900),('owner','email','demo@example.org',1,unixepoch()+900)");
  const env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  const secret="4".repeat(64);
  db.prepare("INSERT INTO mail_service(id,fingerprint) VALUES(1,?)").run(await hash(secret));
  let attempts=0;const messages=[],pending=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url.includes("api.telegram.org")){messages.push(JSON.parse(options.body).text);return Response.json({result:true})}
    if(url.endsWith("/availability"))return Response.json({showId:sample.id,seats:chairs});
    if(url.includes("/inventory/"))return Response.json([{...sample,pricing:[{category:"premium",price:50000}]}]);
    if(url.endsWith("/seats"))return ++attempts===1?new Response("",{status:503}):new Response("<main>"+sample.id+"</main>");
    return Response.json([]);
  });
  await startPlan(D1,row,{id:sample.id,start:Date.now()+3000000},selection,{waitUntil:p=>pending.push(p)});
  await Promise.all(pending);
  assert.equal(messages.length,0);
  db.exec("UPDATE seat_plans SET due=1");
  await retryPlans(D1,env);await retryPlans(D1,env);
  assert.equal(messages.length,1);
  assert.match(messages[0],/C3, C4/);
  assert.match(messages[0],/No seats held/);
  const res=await worker.fetch(new Request("https://showbell.pages.dev/api/mail-worker",{method:"POST",headers:{Authorization:"Bearer "+secret},body:JSON.stringify({remaining:1})}),env,{});
  const jobs=(await res.json()).jobs;
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].body.split("\n\n")[0],messages[0].split("\n\n")[0]);
});

test("live trial waits for cron, matches the saved preferences once and preserves the original watch",async t=>{
  const {db,D1}=database(t),device=await hash("1".repeat(64)),origin="https://showbell.pages.dev",env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  const request=(path,data)=>worker.fetch(new Request(origin+"/api/"+path,{headers:{origin,cookie:"__Host-sbdevice="+"1".repeat(64),"X-Ticket-Desk":"1"},method:data?"POST":"GET",body:JSON.stringify(data)}),env,{});
  const trial=()=>request("channels/trial",{film:"live"});
  assert.equal((await trial()).status,400);
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES(?,42,?)").run(device,JSON.stringify({...watch,branches:[1]}));
  for(const kind of ["email","telegram"])db.prepare("INSERT INTO channels(device,kind,confirmed,expires,destination,optout) VALUES(?,?,1,unixepoch()+3600,?,?)").run(device,kind,kind==="email"?"demo@example.org":"123",kind);
  const secret="5".repeat(64);
  db.prepare("INSERT INTO mail_service(id,fingerprint,heartbeat,remaining) VALUES(1,?,unixepoch(),100)").run(await hash(secret));
  const trialId="dded1001-0000-0000-0000-000000000001",chats=[];
  let stock=1,actual=false;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.includes("/movies?"))return Response.json([{id:trialId,slug:"live",title:{en:"Now selling"},isNowShowing:true}]);
    if(url.includes("api.telegram.org")){chats.push(JSON.parse(options.body));return Response.json({result:true})}
    if(url.endsWith(trialId))return Response.json([{...sample,movieId:trialId,availableSeats:stock}]);
    if(url.endsWith(watch.id)&&actual)return Response.json([sample]);
    return Response.json([]);
  });
  assert.equal((await trial()).status,200);
  assert.equal((await trial()).status,429);
  assert.equal(chats.length,0);
  await tick(D1,env);
  assert.equal(chats.length,0);
  stock=3;actual=true;
  await tick(D1,env);await tick(D1,env);
  assert.equal(chats.length,2);
  assert.equal(chats.filter(x=>x.text.startsWith("TEST")).length,1);
  assert.equal(chats.find(x=>x.text.startsWith("TEST")).reply_markup,undefined);
  assert.equal(chats.find(x=>!x.text.startsWith("TEST")).reply_markup.inline_keyboard[0][0].url,"https://starcineplex.com/shows/"+sample.id+"/seats");
  const state=await (await request("status")).json();
  assert.equal(state.started,42);
  assert.equal(state.film,"sample");assert.ok(state.alerted);
  const report=await (await request("channels")).json();
  assert.equal(report.trial.title,"Now selling");assert.ok(report.trial.found);
  assert.equal(report.trial.show.id,sample.id);
  assert.equal((await request("seats?trial=1&id=invalid")).status,400);
  const mail=await worker.fetch(new Request(origin+"/api/mail-worker",{method:"POST",headers:{Authorization:"Bearer "+secret},body:JSON.stringify({remaining:10})}),env,{});
  const {jobs}=await mail.json();
  assert.deepEqual(jobs.map(j=>j.event),["release","trial"]);
  assert.match(jobs[1].subject,/TEST/);
  assert.match(jobs[1].htmlBody,/This was a test/);
  assert.doesNotMatch(jobs[1].htmlBody,/starcineplex\.com\/shows/);
  assert.ok(!jobs[1].body.includes("suggested=1"));
});

// Scale, day filters, later alerts and Telegram delivery.
import {fanOut,deliverBatch} from "./worker.mjs";
function counted(D1){
  const log={writes:0,reads:0};
  return {log,D1:{...D1,prepare(sql){
    const s=D1.prepare(sql);
    return {bind(...v){s.bind(...v);return this},first:()=>{log.reads++;return s.first()},all:()=>{log.reads++;return s.all()},
      run:()=>{if(/^\s*(UPDATE|INSERT|DELETE)\s+(OR \w+ )?(INTO )?alerts\b/i.test(sql))log.writes++;return s.run()}};
  }}};
}
const friday=s=>new Date(s.date+"T00:00:00Z").getUTCDay();
const priced={...sample,pricing:[{category:"premium",price:50000}]};
test("hundreds of watches are alerted in one check with one schedule request and no idle writes",async t=>{
  const {db,D1:base}=database(t);
  const {D1,log}=counted(base);
  const insert=db.prepare("INSERT INTO alerts(device,started,watch,subscription) VALUES(?,1,?,NULL)");
  for(let i=0;i<250;i++)insert.run("d"+i,JSON.stringify({...watch,count:1+(i%3)}));
  let selling=false,requests=0;
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("/inventory/api/shows?")){requests++;return Response.json(selling?[priced]:[])}
    if(url.endsWith("/availability"))return Response.json({showId:sample.id,seats:chairs});
    return Response.json([]);
  });
  await tick(D1);
  assert.equal(requests,1);
  const before=log.writes;
  await tick(D1);await tick(D1);
  // Before release each check writes only the film's status row.
  assert.equal(log.writes,before);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE alerted IS NOT NULL").get().n,0);
  selling=true;
  await tick(D1);
  assert.equal(requests,4);
  // sample has two seats: one- and two-ticket watches match, three-ticket ones do not.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE alerted IS NOT NULL").get().n,167);
  const hits=JSON.parse(db.prepare("SELECT hits FROM alerts WHERE device='d1'").get().hits);
  assert.match(hits[0].pick.label,/^B2 B3 \| Premium/);
  const writes=log.writes;
  await tick(D1);
  assert.equal(log.writes,writes);
});
test("weekday filter waits for a matching day and an alert can repeat only for new shows",async t=>{
  const {db,D1}=database(t);
  const day=friday(sample),other=(day+1)%7;
  const later={...priced,id:"33333333-1234-1234-4444-123456789099",date:"2099-01-02"};
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES('weekday',1,?),('again',1,?),('once',1,?)").run(
    JSON.stringify({...watch,days:[(day+1)%7]}),JSON.stringify({...watch,again:true}),JSON.stringify(watch));
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires,optout) VALUES('again','telegram','123',1,unixepoch()+900,'x'),('once','telegram','456',1,unixepoch()+900,'y')");
  let listed=[priced];const chats=[];
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.includes("api.telegram.org")){chats.push(JSON.parse(options.body));return Response.json({ok:true,result:{}})}
    if(url.endsWith("/availability"))return Response.json({showId:url.split("/").at(-2),seats:chairs});
    if(url.includes("/inventory/"))return Response.json(listed);
    return Response.json([]);
  });
  const env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  const alerted=device=>db.prepare("SELECT alerted,notified FROM alerts WHERE device=?").get(device);
  await tick(D1,env);
  assert.equal(alerted("weekday").alerted,null);
  assert.ok(alerted("again").alerted&&alerted("once").alerted);
  assert.equal(chats.length,2);
  assert.match(chats[0].text,/^Sample · tickets are open\nCinema: Shimanto Shambhar\nDate: Thu, 1 Jan\nShowtime: 1:10 PM 2D\nTickets: 2\n/);
  assert.match(chats[0].text,/\nSeats: B2, B3 · Premium\nPrice: BDT 500 each · BDT 1,000 total for 2, before fees\n/);
  assert.match(chats[0].text,/Book B2 B3 on Star Cineplex\. Opens this show's seat map; tap those seats, then pay:\nhttps:\/\/starcineplex\.com\/shows\//);
  assert.equal(chats[0].reply_markup.inline_keyboard[0][0].text,"Book B2 B3 on Star Cineplex");
  assert.deepEqual(chats[0].reply_markup.inline_keyboard[1],[{text:"Other seats",callback_data:"S:1:"+sample.id},{text:"Other shows",callback_data:"L:1:0"}]);
  assert.equal(chats[0].reply_markup.inline_keyboard[2][0].text,"Review seats in ShowBell");
  listed=[priced,later];
  await tick(D1,env);
  assert.equal(friday(later),other);
  assert.ok(alerted("weekday").alerted);
  // A new show within ten minutes of the last alert waits.
  assert.equal(chats.length,2);
  t.mock.timers.enable({apis:["Date"],now:Date.now()+601000});
  const once=alerted("once").notified;
  await tick(D1,env);
  assert.equal(chats.length,3);
  const more=chats.at(-1);
  assert.equal(more.chat_id,"123");
  assert.match(more.text,/^New shows for Sample\nCinema: /);
  assert.equal(more.reply_markup.inline_keyboard[0][0].url,"https://starcineplex.com/shows/"+later.id+"/seats");
  assert.equal(alerted("once").notified,once);
  t.mock.timers.tick(601000);
  await tick(D1,env);
  assert.equal(chats.length,3);
});
test("an alert names seats in the chosen class and links the show those seats are in",async t=>{
  const {db,D1}=database(t);
  const vip={...priced,pricing:[{category:"premium",price:50000},{category:"vip",price:90000}]};
  const second={...priced,id:"33333333-1234-1234-4444-123456789077",venueId:venueIds[0]};
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES('vip',1,?),('royal',1,?)").run(
    JSON.stringify({...watch,branches:[0,1],classes:["vip"]}),JSON.stringify({...watch,branches:[0,1],classes:["royal"]}));
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires,optout) VALUES('vip','telegram','1',1,unixepoch()+900,'x'),('royal','telegram','2',1,unixepoch()+900,'y')");
  const chats=[];
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.includes("api.telegram.org")){chats.push(JSON.parse(options.body));return Response.json({ok:true,result:{}})}
    // Only the second listed show has VIP seats in its map.
    if(url.endsWith("/availability")){
      const id=url.split("/").at(-2);
      return Response.json({showId:id,seats:chairs.map(s=>id===vip.id&&s.row==="C"?{...s,category:"vip"}:s)});
    }
    if(url.includes("/inventory/"))return Response.json([second,vip]);
    return Response.json([]);
  });
  await tick(D1,{DB:D1,TELEGRAM_BOT_TOKEN:"fake"});
  const sent=Object.fromEntries(chats.map(c=>[c.chat_id,c]));
  assert.match(sent[1].text,/\nSeats: C\d, C\d · VIP\nPrice: BDT 900 each · BDT 1,800 total for 2, before fees\n/);
  assert.match(sent[1].text,/\n\nOther matching shows:\nBashundhara City Shopping Mall · 1 Jan, 1:10 PM 2D\n/,"the other listed show is still named");
  assert.equal(sent[1].reply_markup.inline_keyboard[0][0].url,"https://starcineplex.com/shows/"+vip.id+"/seats");
  assert.match(sent[2].text,/No Royal seats together in the shows checked\. Other classes may be open\./);
});
test("watch and preference requests validate days and match shows already on sale",async t=>{
  const {db,D1}=database(t);
  const origin="https://showbell.pages.dev",cookie="__Host-sbdevice="+"7".repeat(64),pending=[],film="dded1001-0000-0000-0000-000000000007";
  const visit=(path,data)=>worker.fetch(new Request(origin+"/api/"+path,{headers:{origin,cookie,"X-Ticket-Desk":"1"},
    method:data?"POST":"GET",body:JSON.stringify(data)}),{DB:D1},{waitUntil:p=>pending.push(p)});
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("/movies?"))return Response.json([{id:film,slug:"live",title:{en:"Live"},isNowShowing:true}]);
    if(url.endsWith("/availability"))return Response.json({showId:sample.id,seats:chairs});
    if(url.includes("/inventory/"))return Response.json([{...priced,movieId:film}]);
    return Response.json([]);
  });
  const base={film:"live",branches:[1],count:2};
  for(const days of [[7],[1,1],"5",[1.5]])assert.equal((await visit("watch",{...base,days})).status,400);
  assert.equal((await visit("watch",{...base,again:"yes"})).status,400);
  for(const classes of [["VIP"],["vip","vip"],"vip",[1]])assert.equal((await visit("watch",{...base,classes})).status,400);
  const other=(friday(sample)+3)%7;
  assert.equal((await visit("watch",{...base,days:[other]})).status,200);
  await Promise.all(pending.splice(0));
  let state=await (await visit("status")).json();
  assert.deepEqual(state.days,[other]);
  assert.equal(state.again,true);
  assert.equal(state.alerted,null);
  assert.equal(state.status,"Watching for matching shows.");
  assert.ok(state.updated);
  assert.deepEqual(state.classes,[]);
  assert.equal((await visit("preferences",{zone:"back-center",period:"any",days:[other,friday(sample)],again:false,classes:["semi-recliner","vip"]})).status,200);
  await Promise.all(pending.splice(0));
  state=await (await visit("status")).json();
  assert.deepEqual(state.classes,["semi-recliner","vip"]);
  assert.ok(state.alerted);
  assert.equal(state.shows[0].id,sample.id);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts").get().n,1);
});
test("Telegram waits after 429, gives up on a blocked chat and paces each batch",async t=>{
  const {db,D1}=database(t);
  const env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  db.prepare("INSERT INTO alerts(device,started,watch,hits,alerted,notified) VALUES('owner',1,?,?,unixepoch(),unixepoch())").run(JSON.stringify(watch),JSON.stringify(eligible([sample],watch)));
  const add=db.prepare("INSERT INTO channel_messages(id,device,kind,started,event,body,due,expires) VALUES(?,'owner','telegram',1,'release','',unixepoch(),unixepoch()+900)");
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires,optout) VALUES('owner','telegram','42',1,unixepoch()+900,'z')");
  for(let i=0;i<9;i++)add.run("m"+i);
  let calls=0;const paced=[];
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;
    if(calls===1)return Response.json({ok:false,description:"Forbidden: bot was blocked by the user"},{status:403});
    if(calls===6)return Response.json({ok:false,parameters:{retry_after:30}},{status:429});
    return Response.json({ok:true,result:{}});
  });
  assert.equal(await flushTelegram(env,{limit:9,pace:async ms=>paced.push(ms)}),9);
  assert.equal(paced.length,2);
  const rows=db.prepare("SELECT result,due-unixepoch() wait,attempts FROM channel_messages ORDER BY id").all();
  assert.equal(rows.filter(r=>r.result==="failed").length,1);
  // Requests already in flight finish. The 429 and the next batch wait 30 seconds without losing an attempt.
  assert.equal(rows.filter(r=>r.result==="sent").length,6);
  const waiting=rows.filter(r=>r.result===null);
  assert.equal(waiting.length,2);
  assert.ok(waiting.every(r=>r.wait>=29&&r.attempts===0));
  assert.equal(calls,8);
});
test("fan-out spreads a large release over parallel deliveries and stops when nothing is left",async t=>{
  const {db,D1}=database(t);
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires,optout) VALUES('owner','telegram','42',1,unixepoch()+900,'z')");
  db.prepare("INSERT INTO alerts(device,started,watch,hits,alerted,notified) VALUES('owner',1,?,'[]',unixepoch(),unixepoch())").run(JSON.stringify(watch));
  const add=db.prepare("INSERT INTO channel_messages(id,device,kind,started,event,body,due,expires) VALUES(?,'owner','telegram',1,'release','',unixepoch(),unixepoch()+900)");
  for(let i=0;i<130;i++)add.run("m"+i);
  let sent=0,runs=0;
  t.mock.method(globalThis,"fetch",async()=>{sent++;return Response.json({ok:true,result:{}})});
  const env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"};
  const target={run:()=>{runs++;return deliverBatch(env,20,async()=>{})}};
  assert.equal(await fanOut(env,target),130);
  assert.equal(sent,130);
  assert.equal(runs,8);
  assert.equal(await fanOut(env,target),0);
  assert.equal(runs,8);
  assert.equal(await fanOut(env,undefined),0);
});

// A Telegram chat with the bot. It checks every screen against Telegram's own limits.
const comingId="dded1001-0000-0000-0000-00000000000a",showingId="dded1001-0000-0000-0000-00000000000b";
async function botChat(t,{id=123}={}){
  const {db,D1}=database(t),env={DB:D1,TELEGRAM_BOT_TOKEN:"fake"},secret=await hash("showbell-webhook-fake");
  const world={down:false,shows:[],films:[{id:showingId,slug:"now",title:{en:"Showing Film"},isNowShowing:true},{id:comingId,slug:"soon",title:{en:"Coming Film"},isUpcoming:true}],calls:[]};
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.includes("api.telegram.org")){
      world.calls.push({method:url.split("/").at(-1),...JSON.parse(options.body)});
      return Response.json({ok:true,result:true});
    }
    if(world.down)return new Response(null,{status:503});
    if(url.includes("/movies?"))return Response.json(world.films);
    if(url.endsWith("/availability"))return Response.json({showId:url.split("/").at(-2),seats:chairs});
    if(url.includes("/shows?date="))return Response.json([{...priced,venueId:venueIds[0]},{...priced,pricing:[{category:"vip",price:90000}]}]);
    if(url.includes("/shows?movieId="))return Response.json(world.shows.filter(s=>url.endsWith(s.movieId)));
    return Response.json([]);
  });
  const send=async(body,token=secret)=>{
    const pending=[];
    const res=await worker.fetch(new Request("https://showbell.pages.dev/api/channel/telegram",{method:"POST",body:JSON.stringify(body),
      headers:{"X-Telegram-Bot-Api-Secret-Token":token}}),env,{waitUntil:p=>pending.push(p)});
    const view=await res.json();
    await Promise.all(pending);
    view.status=res.status;
    view.buttons=(view.reply_markup?.inline_keyboard||[]).flat();
    for(const b of view.buttons){
      assert.ok(b.text&&Boolean(b.url)!==Boolean(b.callback_data),JSON.stringify(b));
      assert.ok(!b.callback_data||Buffer.byteLength(b.callback_data)<=64,b.callback_data);
    }
    assert.ok((view.text||"").length<=4096);
    return view;
  };
  const chat=(who=id)=>({id:who,type:"private"});
  const say=(text,who=id)=>send({message:{message_id:1,text,chat:chat(who),from:{id:who}}});
  const press=(data,who=id,from=who)=>send({callback_query:{id:"q",data,from:{id:from},message:{message_id:7,chat:chat(who)}}});
  const tap=(view,label,who=id)=>{
    const b=view.buttons.find(b=>b.text===label||b.text==="✓ "+label);
    assert.ok(b,label+" not in "+view.buttons.map(b=>b.text).join(" | "));
    return press(b.callback_data,who);
  };
  return {db,D1,env,world,send,say,press,tap};
}
const setAlert=async({say,tap},film="Coming Film · Coming soon")=>{
  let view=await tap(await say("/new"),film);
  if(!view.buttons.some(b=>b.text==="✓ "+locations[1]))view=await tap(view,locations[1]);
  view=await tap(await tap(view,"Next ›"),"2");
  return tap(await tap(view,"Next ›"),"Start alert");
};
test("the Telegram bot sets an alert, delivers it and shows other seats without the website",async t=>{
  const {db,D1,env,world,say,press,tap}=await botChat(t);
  const home=await say("/start");
  assert.equal(home.method,"sendMessage");
  assert.deepEqual(home.buttons.map(b=>b.text),["Set an alert"]);
  let view=await tap(home,"Set an alert");
  assert.equal(view.method,"editMessageText");assert.equal(view.message_id,7);
  assert.deepEqual(view.buttons.map(b=>b.text),["Coming Film · Coming soon","Showing Film · Now showing"]);
  assert.deepEqual((await say("coming f")).buttons.map(b=>b.text),["Coming Film · Coming soon"]);
  assert.match((await say("nothing like it")).text,/No film matches/);
  view=await tap(view,"Coming Film · Coming soon");
  assert.deepEqual(await press("next").then(v=>[v.method,v.text]),["answerCallbackQuery","Choose at least one branch."]);
  view=await tap(view,locations[0]);view=await tap(view,locations[1]);
  view=await tap(await tap(view,"Next ›"),"2");
  assert.deepEqual(view.buttons.map(b=>b.text),["✓ Any class","Premium · BDT 500","VIP · BDT 900","Next ›"]);
  view=await tap(await tap(view,"Premium · BDT 500"),"Next ›");
  assert.match(view.text,/Branches: Bashundhara City, Shimanto Shambhar\nTickets: 2\nSeat class: Premium\nDays: Any day/);
  view=await tap(await tap(await tap(view,"Days"),"Thu"),"Done ›");
  view=await tap(await tap(view,"Showtime"),"5 PM or later");
  view=await tap(await tap(view,"Seat area"),"Back center");
  assert.match(view.text,/Days: Thu\nShowtime: 5 PM or later\nSeat area: Back center/);
  assert.equal(db.prepare("SELECT count(*) n FROM alerts").get().n,0,"nothing starts before Start alert");
  view=await tap(view,"Start alert");
  assert.match(view.text,/^Alert is on\./);
  const row=db.prepare("SELECT * FROM alerts").get(),saved=JSON.parse(row.watch);
  assert.match(row.device,/^tg:[0-9a-f]{64}:0$/);
  assert.deepEqual({...saved},{film:"soon",branches:[0,1],count:2,title:"Coming Film",id:comingId,zone:"back-center",period:"evening",days:[4],again:true,classes:["premium"]});
  // A second tap on the old button does not start it twice.
  assert.match((await press("start")).text,/^Coming Film\n2 tickets · Premium/);
  assert.equal(db.prepare("SELECT count(*) n FROM alerts").get().n,1);
  world.shows=[{...priced,movieId:comingId}];world.calls.length=0;
  await tick(D1,env);
  const alert=world.calls.find(c=>c.method==="sendMessage");
  assert.equal(alert.chat_id,"123");
  assert.match(alert.text,/^Coming Film · tickets are open\n/);
  const [seats,shows]=alert.reply_markup.inline_keyboard[1];
  // From an alert the answer is a new message, so the alert itself stays in the chat.
  view=await press(seats.callback_data);
  assert.equal(view.method,"sendMessage");
  assert.match(view.text,/Thu, 1 Jan, 1:10 PM 2D\n\nBest open seats for 2 in Premium:\n1\. C\d, C\d · Premium · BDT 500 each/);
  assert.equal(view.buttons[0].url,"https://starcineplex.com/shows/"+sample.id+"/seats");
  assert.equal((await tap(view,"Refresh seats")).method,"editMessageText");
  view=await press(shows.callback_data);
  assert.equal(view.method,"sendMessage");
  assert.deepEqual(view.buttons.map(b=>b.text),["1:10 PM 2D · Shimanto Shambhar"]);
  assert.match((await press(view.buttons[0].callback_data)).text,/Best open seats/);
  // Shows are listed a day at a time. Only Thursdays match this alert, and a full day continues on a second page.
  world.shows=[...Array.from({length:13},(_,i)=>({...priced,movieId:comingId,id:sample.id.slice(0,-2)+(10+i),time:String(9+Math.floor(i/4)).padStart(2,"0")+":"+(10+i%4)})),
    {...priced,movieId:comingId,id:sample.id.slice(0,-2)+"50",date:"2099-01-08"}];
  view=await press(shows.callback_data);
  assert.match(view.text,/^Coming Film\nThu, 1 Jan\n\n14 shows have room for 2 tickets over 2 days\./);
  assert.equal(view.buttons.length,13);
  view=await tap(view,"Later ›");
  assert.deepEqual(view.buttons.map(b=>b.text),["12:10 PM 2D · Shimanto Shambhar","‹ Earlier","Thu, 8 Jan ›"]);
  view=await tap(view,"Thu, 8 Jan ›");
  assert.match(view.text,/^Coming Film\nThu, 8 Jan\n/);
  view=await tap(await say("/alerts"),"Stop");
  assert.match(view.text,/^Stopped\. No more alerts for Coming Film/);
  assert.equal(db.prepare("SELECT watch FROM alerts").get().watch,null);
  assert.match((await press(seats.callback_data)).text,/That alert has changed/);
});
test("a chat sees only its own alerts and the bot ignores groups, forged and foreign presses",async t=>{
  const bot=await botChat(t),{db,send,say,press}=bot;
  await setAlert(bot);
  const {started,watch:before}=db.prepare("SELECT started,watch FROM alerts").get();
  assert.match((await say("/alerts",999)).text,/No alerts yet/);
  for(const name of ["x","e","l"])assert.doesNotMatch((await press(name+":"+started+(name==="l"?":0":""),999)).text||"",/Coming Film/);
  assert.equal(db.prepare("SELECT watch FROM alerts").get().watch,before);
  const message={message_id:7,chat:{id:123,type:"private"}};
  assert.equal((await send({callback_query:{id:"q",data:"x:"+started,from:{id:123},message}},"wrong")).status,403);
  assert.equal((await press("x:"+started,123,999)).method,undefined);
  assert.equal((await send({callback_query:{id:"q",data:"x:"+started,from:{id:123},message:{...message,chat:{id:123,type:"group"}}}})).method,undefined);
  for(const odd of [{},{callback_query:{id:"q",from:{id:123},message}},{message:{...message,from:{id:123},photo:[]}}])assert.equal((await send(odd)).status,200);
  assert.equal(db.prepare("SELECT watch FROM alerts").get().watch,before);
  // Malformed button data falls back to the start screen.
  for(const data of ["b:99","n:0","n:11","d:7","z:front","go:nowhere","s:1:../x","f:abc","","x:' OR 1=1"])assert.equal((await press(data)).status,200,data);
  assert.equal(db.prepare("SELECT watch FROM alerts").get().watch,before);
});
test("the bot changes alerts linked from a browser, keeps announced shows and holds three alerts",async t=>{
  const bot=await botChat(t),{db,env,D1,world,say,tap,press}=bot;
  db.prepare("INSERT INTO alerts(device,started,watch) VALUES('browser',42,?)").run(JSON.stringify({...watch,id:showingId,film:"now",title:"Showing Film",branches:[1]}));
  db.exec("INSERT INTO channels(device,kind,destination,confirmed,expires,optout) VALUES('browser','telegram','123',1,unixepoch()+9000,'x')");
  world.shows=[{...priced,movieId:showingId}];
  await tick(D1,env);
  assert.equal(world.calls.filter(c=>c.method==="sendMessage").length,1);
  let view=await say("/alerts");
  assert.match(view.text,/^Showing Film\n2 tickets · Any class · Shimanto Shambhar\n[^]*Linked from your browser\.$/);
  // Changing only a preference does not announce the same show again.
  view=await tap(await tap(view,"Change"),"Alert me again: On");
  view=await tap(await tap(await tap(view,"Alert me again: Off"),"Seat area"),"Back left");
  assert.match((await tap(view,"Save changes")).text,/^Changes saved\./);
  let row=db.prepare("SELECT * FROM alerts WHERE device='browser'").get();
  assert.equal(row.started,42);assert.equal(JSON.parse(row.watch).zone,"back-left");
  await tick(D1,env);
  assert.equal(world.calls.filter(c=>c.method==="sendMessage").length,1);
  // Choosing the same film again opens that alert. A new ticket count starts it over.
  view=await tap(await say("/new"),"Showing Film · Now showing");
  assert.match(view.text,/^You already have an alert for this film/);
  await tap(await tap(await tap(view,"Tickets"),"1"),"Save changes");
  row=db.prepare("SELECT * FROM alerts WHERE device='browser'").get();
  assert.equal(JSON.parse(row.watch).count,1);assert.notEqual(row.started,42);
  assert.equal(world.calls.filter(c=>c.method==="sendMessage").length,2);
  const ids=[1,2,3,4].map(n=>"dded1001-0000-0000-0000-0000000001"+String(n).padStart(2,"0"));
  world.films=ids.map((id,i)=>({id,slug:"extra-"+i,title:{en:"Extra "+i},isUpcoming:true}));
  for(let i=0;i<3;i++)assert.match((await setAlert(bot,"Extra "+i+" · Coming soon")).text,/^Alert is on/);
  assert.match((await tap(await say("/new"),"Extra 3 · Coming soon")).text,/You have 3 alerts set in this chat/);
  view=await say("/alerts");
  assert.equal(view.buttons.length,13);
  await tap(view,"3 · Stop");
  assert.match((await setAlert(bot,"Extra 3 · Coming soon")).text,/^Alert is on/);
  assert.match((await say("/stop")).text,/^Disconnected/);
  assert.deepEqual(db.prepare("SELECT device FROM alerts WHERE watch IS NOT NULL").all().map(r=>r.device),["browser"]);
  assert.equal(db.prepare("SELECT count(*) n FROM channels").get().n,0);
  assert.match((await say("/alerts")).text,/No alerts yet/);
  assert.equal((await press("next")).buttons[0].text,"Set an alert","an unfinished setup is gone too");
});
test("the bot answers calmly when the cinema is down and keeps the choices made so far",async t=>{
  const bot=await botChat(t),{db,D1,env,world,say,tap,press}=bot;
  let view=await tap(await say("/new"),"Coming Film · Coming soon");
  // Slow draft reads make taps that arrive together really collide. All of them must count.
  env.DB={...D1,prepare(sql){
    const s=D1.prepare(sql);
    if(!sql.startsWith("SELECT draft"))return s;
    return {bind(...v){s.bind(...v);return this},async first(){const row=s.first();await new Promise(r=>setTimeout(r,20));return row}};
  }};
  await Promise.all([0,1,2,3].map(i=>press("b:"+i)));
  assert.deepEqual(JSON.parse(db.prepare("SELECT draft FROM bot_drafts").get().draft).branches,[0,1,2,3]);
  view=await tap(await press("go:review"),"Tickets");
  view=await tap(view,"2");
  view=await press("go:review");
  world.down=true;
  const failed=await press("start");
  assert.equal(failed.status,200);assert.equal(failed.method,"answerCallbackQuery");
  assert.equal(db.prepare("SELECT count(*) n FROM bot_drafts").get().n,1);
  assert.match((await say("/new")).text,/did not answer/);
  world.down=false;
  const both=await Promise.all([press("start"),press("start")]);
  assert.equal(both.filter(v=>/^Alert is on/.test(v.text)).length,1,"a double tap starts one alert");
  assert.equal(db.prepare("SELECT count(*) n FROM alerts").get().n,1);
  const {started}=db.prepare("SELECT started FROM alerts").get();
  assert.match((await press("l:"+started+":0")).text,/No matching shows are on sale/);
  world.down=true;
  view=await press("l:"+started+":0");
  assert.equal(view.buttons[0].callback_data,"l:"+started+":0");
  for(let i=0;i<70;i++)view=await press("mine");
  assert.match(view.text,/Slow down/);
});
test("button presses are switched on once, only for this site's own webhook",async t=>{
  const run=async(hook,fails=0)=>{
    const {db,D1}=database(t),calls=[];
    t.mock.method(globalThis,"fetch",async(url,options)=>{
      if(!url.includes("api.telegram.org"))return Response.json([]);
      const method=url.split("/").at(-1);calls.push({method,...JSON.parse(options.body)});
      if(method==="getWebhookInfo")return fails-->0?new Response(null,{status:502}):Response.json({result:hook});
      return Response.json({result:true});
    });
    const {prepareBot}=await import("./bot.mjs?fresh="+Math.random());
    const go=()=>prepareBot({DB:D1,TELEGRAM_BOT_TOKEN:"fake"});
    return {calls,go,db};
  };
  const url="https://showbell.pages.dev/api/channel/telegram";
  let {calls,go}=await run({url,allowed_updates:["message"]},1);
  await assert.rejects(go());
  await go();await go();
  assert.deepEqual(calls.map(c=>c.method),["getWebhookInfo","getWebhookInfo","setWebhook","setMyCommands"]);
  assert.deepEqual(calls[2],{method:"setWebhook",url,allowed_updates:["message","callback_query"],secret_token:await hash("showbell-webhook-fake")});
  ({calls,go}=await run({url,allowed_updates:["message","callback_query"]}));
  await go();
  assert.deepEqual(calls.map(c=>c.method),["getWebhookInfo","setMyCommands"]);
  ({calls,go}=await run({url:"https://example.org/bot",allowed_updates:["message"]}));
  await go();
  assert.deepEqual(calls.map(c=>c.method),["getWebhookInfo"]);
});

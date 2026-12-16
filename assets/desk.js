"use strict";
const main=document.querySelector("main"), nav=document.querySelector("nav"), account=document.querySelector("#account");
let cinemas=[], branchLabels=[];
const tabs={"all":"All films","now-showing":"Now showing","coming-soon":"Coming soon"};
const webMode=location.protocol==="http:"||location.protocol==="https:";
let films=[], index=-1, tab="all", count=2, branches=[true,true], timer, title="", search="";
const paths={
  mail:"M2 5h20v14H2zM2 6l10 7L22 6",
  telegram:"M2 11 22 3l-4 18-7-5-4 3 .8-5.7L18 7 9 15Z",
  close:"M6 6l12 12M18 6L6 18",
  star:"M12 1.6l3.1 7 7.6.7-5.7 5 1.7 7.5L12 17.9 5.3 21.8 7 14.3 1.3 9.3l7.6-.7Z",
  bell:"M18 8a6 6 0 1 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9M10 21q2 2 4 0",
  user:"M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  refresh:"M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m0 5v-5h-5",
  check:"M4 12l5 5L20 6",minus:"M5 12h14",plus:"M5 12h14M12 5v14",
  chair:"M5 11V6q0-3 3-3h8q3 0 3 3v5M6 14V12a2 2 0 0 0-4 0v4a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-4a2 2 0 0 0-4 0v2ZM5 19v2m14-2v2",
  pin:"M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  external:"M14 3h7v7M21 3 10 14M10 4H4v16h16v-6"
};
function icon(parent,name){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",paths[name]);svg.append(path);parent.prepend(svg);
}
function node(parent,tag,text="",cls=""){
  const el=document.createElement(tag);el.className=cls;el.textContent=text;
  parent.append(el);return el;
}
function button(parent,text,handler,cls="",symbol){
  const b=node(parent,"button",text,cls);b.onclick=handler;
  if(symbol)icon(b,symbol);return b;
}
function tool(parent,name,label,handler,cls=""){
  const b=button(parent,"",handler,cls,name);b.title=label;b.setAttribute("aria-label",label);return b;
}
function send(type,values={}){
  if(webMode)return phoneAction(type,values);
  if(window.choice)return;
  window.choice={type,...values};
  document.querySelectorAll("button").forEach(b=>b.disabled=true);
}
function image(parent,src,cls=""){
  if(!src)return;
  const img=node(parent,"img","",cls);img.alt="";img.onerror=()=>img.remove();img.src=src;
}
function rule(parent,text){icon(node(parent,"div",text,"rule"),"star")}
function note(parent,text,symbol){icon(node(parent,"p",text,"preferences"),symbol)}
function tickets(){return count===1?"1 ticket":count+" tickets"}
function setLocations(labels){
  branchLabels=labels;
  cinemas=labels.map(label=>label.split(",")[0].replace(" Shopping Mall",""));
  branches=cinemas.map((_,i)=>Boolean(branches[i]));
}
function branchSummary(ids){
  if(ids.length===cinemas.length)return "All "+ids.length+" branches";
  if(ids.length>3)return ids.length+" branches";
  return ids.map(i=>cinemas[i]).join(", ")||"Choose branches";
}
function pickedBranches(){return cinemas.map((_,i)=>i).filter(i=>branches[i])}
function pickBranches(onApply){
  const box=node(document.body,"dialog","","branch-picker");
  box.setAttribute("aria-label","Choose branches");
  const head=node(box,"div","","branch-header");
  node(head,"h2","Choose branches");
  button(head,"Cancel",()=>box.close(),"quiet");
  const list=node(box,"fieldset");
  const check=(name,area)=>{
    const label=node(list,"label"),input=node(label,"input");
    input.type="checkbox";
    const title=node(label,"span",name);
    if(area)node(title,"small",area);
    return input;
  };
  const all=check("All branches");
  const checks=branchLabels.map((label,i)=>{
    const input=check(cinemas[i],label.split(", ")[1]);
    input.checked=branches[i];input.onchange=update;
    return input;
  });
  const foot=node(box,"div","","branch-footer");
  button(foot,"Clear",()=>selectAll(false),"quiet");
  const apply=button(foot,"",()=>{
    branches=checks.map(c=>c.checked);
    onApply();box.close();
  },"primary");
  function update(){
    const n=checks.filter(c=>c.checked).length;
    all.checked=n===checks.length;
    all.indeterminate=n>0&&!all.checked;
    apply.disabled=n===0;
    apply.textContent=n?"Apply ("+n+")":"Apply";
  }
  function selectAll(value){checks.forEach(c=>c.checked=value);update()}
  all.onchange=()=>selectAll(all.checked);
  box.onclose=()=>box.remove();
  update();box.showModal();
}
function showFilter(parent,names,value,onChange){
  const filter=node(parent,"select","","show-filter");
  filter.setAttribute("aria-label","Filter shows by branch");
  node(filter,"option","All matching branches").value="";
  for(const name of new Set(names))node(filter,"option",name);
  filter.value=value;
  filter.onchange=()=>onChange(filter.value);
  return filter;
}

function home(){
  button(account,"Sign in",()=>send("login"),"primary","external").title="Open Star Cineplex in your default browser";
  const head=node(main,"div","","headline"),heading=node(head,"h1");
  const bar=node(head,"div","","searchbar"),label=node(bar,"label");icon(label,"search");
  const input=node(label,"input");input.type="search";input.placeholder="Search films";input.setAttribute("aria-label","Search films");input.value=search;
  tool(bar,"refresh","Refresh films",()=>send("refresh"),"refresh");
  const layout=node(main,"div","","catalogue"),grid=node(layout,"section","","grid"),side=node(layout,"aside");
  let picked=false;
  for(const [key,text] of Object.entries(tabs)){
    const b=button(nav,text,()=>{
      tab=key;search=input.value="";browse();
      if(webMode&&cloud&&tab!=="all"&&films[index]?.status!==tab){
        const first=films.findIndex(f=>f.status===tab);
        if(first>=0){index=first;picked=false;settings()}
      }
      draw();
    });
    b.dataset.tab=key;
  }
  function browse(){
    side.classList.remove("mobile-review");
  }
  function draw(){
    heading.textContent=tabs[tab];
    nav.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.tab===tab)));
    grid.replaceChildren();
    films.forEach((f,i)=>{
      if((tab!=="all"&&f.status!==tab)||!f.title.toLowerCase().includes(search.trim().toLowerCase()))return;
      const card=button(grid,"",()=>{
        index=i;picked=true;
        grid.querySelectorAll("button").forEach(el=>el.setAttribute("aria-pressed",String(el===card)));
        settings();
        if(matchMedia("(max-width:720px)").matches){
          side.classList.add("mobile-review");window.scrollTo(0,0);
          side.querySelector("button").focus({preventScroll:true});
        }
      },"film");
      card.setAttribute("aria-pressed",String(i===index&&(picked||!matchMedia("(max-width:720px)").matches)));
      const art=node(card,"div","","poster");image(art,f.poster);
      const labels=node(art,"div","","badges");
      for(const tag of f.badges||[])node(labels,"span",tag,tag.endsWith("D")?"":"rating");
      icon(node(art,"div","","selected"),"check");
      node(card,"span",f.title);
      node(card,"small",tab==="all"?tabs[f.status]:(f.details||tabs[f.status]));
    });
    if(!grid.children.length)node(grid,"p","No matching films. Try another title.");
  }
  function settings(){
    side.replaceChildren();
    button(side,"Back to films",browse,"quiet mobile-only");
    const live=webMode&&cloud&&films[index].status==="now-showing";
    rule(side,live?"Your tickets":"Your alert");
    const film=films[index],summary=node(side,"div","","inline");
    image(summary,film.poster,"thumb");
    const info=node(summary,"div");node(info,"h2",film.title);node(info,"small",film.details||tabs[film.status]);
    const locations=node(side,"div","","branch-summary");
    const change=button(locations,"",()=>pickBranches(()=>{
      selected.textContent=branchSummary(pickedBranches());
      start.disabled=!branches.some(Boolean);
    }));
    change.setAttribute("aria-label","Choose branches");
    node(change,"strong","Branches");
    node(change,"span","Change","quiet");
    const selected=node(locations,"p",branchSummary(pickedBranches()));
    const line=node(side,"div","","quantity");node(line,"span","Tickets");
    const control=node(line,"div","","control");
    const minus=tool(control,"minus","One fewer ticket",()=>update(count-1));
    const qty=node(control,"select");qty.setAttribute("aria-label","Tickets");
    for(let i=1;i<=10;i++)node(qty,"option",String(i));
    const plus=tool(control,"plus","One more ticket",()=>update(count+1));
    const pref=node(side,"div");
    function update(n){
      count=n;qty.value=n;minus.disabled=n===1;plus.disabled=n===10;
      pref.replaceChildren();
      note(pref,n===1?"Center seats in the middle or back rows.":"Middle or back rows. Seats together first, then nearby options.","chair");
    }
    qty.onchange=()=>update(Number(qty.value));update(count);
    const start=button(side,live?"View showtimes":"Watch for shows",()=>{
      if(live)browseShowtimes(film,count,pickedBranches());
      else send("start",{index,count,branches:pickedBranches()});
    },"primary",live?"chair":"bell");
    start.disabled=!branches.some(Boolean);
    if(live){
      if(!browseMode)button(side,"Watch for shows",()=>send("start",{index,count,branches:pickedBranches()}),"quiet","bell");
      return;
    }
    if(webMode){phoneSettings(side);return}
    const setup=node(side,"details","","setup");
    node(setup,"summary","Automatic checkout setup");
    node(setup,"small","In Chrome, open chrome://extensions, enable Developer mode, choose Load unpacked and select the Chrome-Extension folder beside ShowBell. Sign in on Star Cineplex in that profile. Use Chrome as your default browser.");
  }
  input.oninput=()=>{search=input.value;draw()};
  draw();settings();
}
function arrival(s){
  const welcome=s.view==="welcome";
  const section=node(main,"section","","intro"),copy=node(section,"div");
  rule(copy,"Star Cineplex");
  node(copy,"h1",welcome?"Ticket alerts":"Finish signing in");
  node(copy,"p",welcome?"Choose a film and get an alert when shows open at your preferred Star Cineplex branches.":"Finish verification and sign in on starcineplex.com. Keep that browser profile open for booking, then return here to choose your film.");
  const actions=node(copy,"div","","actions");
  if(welcome)button(actions,"Sign in with Star Cineplex",()=>send("login"),"primary","external");
  else button(actions,"Continue to films",()=>send("continue"),"primary");
  if(welcome)button(actions,"Browse as guest",()=>send("guest"),"quiet");
  else button(actions,"Open sign-in again",()=>send("login"),"quiet","external");
  node(copy,"small",webMode?"Sign in once in this browser, then return to this tab. Only Star Cineplex sees your login.":welcome?"Sign-in and booking open in your default browser. Already signed in? Browse as a guest here.":"ShowBell can’t check your browser’s sign-in status. You can continue as a guest.");
  const art=node(section,"figure","","feature");
  const base="https://starcineplex.com/_next/image?url=%2Fmedia%2Fmock%2F";
  const poster="movies%2Fuploads%2F0ab00001000000000000000000000001%2Fposter-";
  for(const path of [poster+"5fba0d4c7bd54eadab0399df416cc202.png",poster+"4678445dff774880a6b0da7349faebdc.png","mirrored%2Fmovies%2Fposter%2F00ad2bff936dc4ac3e4a61ae0cdac3b1.jpg"]){
    image(art,base+path+"&w=384&q=75");
  }
}
function watch(s){
  const layout=node(main,"section","","watch");
  image(layout,films[index]?.poster,"thumb");
  const box=node(layout,"div");
  rule(box,"Watching for shows");node(box,"h1",title);
  node(box,"p",s.message,"lead");
  note(box,branchSummary(pickedBranches()),"pin");
  note(box,tickets()+", middle or back rows","chair");
  if(!s.seconds){node(box,"div","","loader");return}
  const end=Date.now()+s.seconds*1000,clock=node(box,"small");
  function tick(){clock.textContent="Next check in "+Math.max(0,Math.ceil((end-Date.now())/1000))+"s. Keep this window open and sound on."}
  tick();timer=setInterval(tick,1000);
  button(box,"Stop watching",()=>send("home"),"outline");
}
function detail(parent,first,second,cls=""){
  const div=node(parent,"div","",cls);node(div,"strong",first);if(second)node(div,"small",second);return div;
}
function updateOffer(i,summary,ready){
  const row=document.querySelectorAll(".results .choices")[i];
  row.querySelector(".summary").textContent=summary.replaceAll(" | ",", ");
  const price=row.querySelector(".price");
  if(ready){
    price.querySelector("strong").textContent=summary.split(" | ").at(-1);
    price.querySelector("small").textContent="group total";
    row.querySelector(".summary").textContent=summary.split(" | ").slice(0,-1).join(", ");
  }
  const actions=row.querySelector(".row-actions");
  actions.replaceChildren();
  if(ready)button(actions,"Select & continue",()=>send("quick",{index:i}),"primary");
  button(actions,ready?"Other seats":"See seats",()=>send("show",{index:i}),ready?"quiet":"outline");
}
function silenceAlarm(){
  document.querySelector(".ringing")?.remove();
  document.querySelectorAll("button").forEach(b=>b.disabled=false);
}
function finishScan(){
  const b=document.querySelector(".scan");
  if(b){b.textContent="Refresh seats";b.onclick=()=>send("compare")}
  for(const label of document.querySelectorAll(".summary")){
    if(label.textContent==="Checking seats…")label.textContent="Not checked";
  }
}
function results(s){
  const shows=s.view==="shows",section=node(main,"section","","results");
  if(shows)document.title="Shows available | "+title;
  rule(section,shows?"Showtimes":"Review seats");node(section,"h1",title);
  node(section,"p",shows?tickets()+". Select & continue approves the listed seats and opens checkout in Chrome. Totals exclude fees. You pay yourself.":s.show.replaceAll(" | ",", "),"lead");
  const tools=node(section,"div","","tools");
  if(shows){
    if(s.ringing)button(tools,"Silence alarm",()=>send("silence"),"primary ringing","bell");
    button(tools,s.scanning?"Stop seat scan":"Refresh seats",()=>send(s.scanning?"stop":"compare"),"outline scan");
    button(tools,"Check again",()=>send("watch"),"outline","refresh");
    button(tools,"Change film or tickets",()=>send("home"),"quiet");
    const names=s.shows.map(text=>text.split(" | ")[1]);
    if(new Set(names).size>1)showFilter(tools,names,"",value=>{
      let day;
      for(const el of section.querySelectorAll("h2,.choices")){
        if(el.tagName==="H2"){day=el;day.hidden=true;continue}
        el.hidden=!!value&&el.dataset.branch!==value;
        if(!el.hidden)day.hidden=false;
      }
    });
    let lastDay="";
    s.shows.forEach((text,i)=>{
      const [day,branch,show,price]=text.split(" | ");
      if(day!==lastDay){node(section,"h2",day);lastDay=day}
      const row=node(section,"div","","choices");
      row.dataset.branch=branch;
      const [when,hall]=show.split(" - ");
      detail(row,when.split(" ").slice(0,2).join(" "),when.split(" ").slice(2).join(" "));
      const place=detail(row,branch,hall,"place");
      node(place,"small","","summary");
      detail(row,price.replace("from ",""),price.startsWith("from ")?"starting price":"","price");
      node(row,"div","","row-actions");
      updateOffer(i,s.summaries[i]||(s.scanning?"Checking seats…":""),s.ready?.[i]);
    });
  }else{
    button(tools,"Back to shows",()=>send("back"),"outline");
    const mode=node(section,"label","Booking window ","booking-mode");
    const method=node(mode,"select");
    node(method,"option","Chrome extension · Automatic").value="auto";
    node(method,"option","My regular browser · Manual").value="browser";
    node(method,"option","ShowBell’s guest Edge window").value="accept";
    const info=node(section,"p","","lead");
    function updateMode(){
      const mode=method.value;
      info.textContent=mode==="auto"?"The ShowBell extension selects your approved seats and presses Continue once. Review the final price and pay in Chrome.":mode==="browser"?"Select the suggested seats yourself in your signed-in browser.":"Select seats in the guest Edge window only. Your sign-in won’t carry over.";
      section.querySelectorAll(".seat button").forEach(el=>el.textContent=mode==="auto"?"Select & continue":mode==="browser"?"Open seat map":"Accept & select");
    }
    method.onchange=updateMode;
    if(!s.groups.length)node(section,"h2","No matching seats. Try another show.");
    const list=node(section,"div","","seat-list");
    s.groups.forEach((text,i)=>{
      const parts=text.split(" | "),split=parts[0]==="SPLIT";
      const [codes,kind,total]=parts.slice(-3);
      const row=node(list,"div","","choices seat"+(split?" split":""));
      detail(row,codes,kind,"codes");
      detail(row,split?"Split seats":count===1?"Single seat":"Together","","kind");
      detail(row,total,split?"Split group":tickets(),"price");
      button(row,"Open seat map",()=>send(method.value,{index:i}),"primary");
    });
    updateMode();
  }
}
function render(s){
  clearInterval(timer);window.choice=null;
  for(const el of [nav,main,account])el.replaceChildren();
  window.scrollTo(0,0);document.title="ShowBell";
  document.querySelector("time").textContent=new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Dhaka"}).format(new Date());
  if(s.film)title=s.film;
  if(s.view==="home"){
    if(s.locations)setLocations(s.locations);
    const prior=films[index]?.url;films=s.films;
    index=prior?films.findIndex(f=>f.url===prior):0;
    if(index<0)index=0;
    return home();
  }
  if(s.view==="welcome"||s.view==="login")return arrival(s);
  if(s.view==="shows"||s.view==="seats")return results(s);
  if(s.view==="watch")return watch(s);
  const box=node(main,"section","","notice");
  if(s.view==="booking"){
    rule(box,"Suggested seats");
    node(box,"h1",title);
    node(box,"p",s.show.replaceAll(" | ",", "));
    node(box,"h2",s.group.replaceAll(" | ",", "),"suggestion");
    node(box,"p",s.status?"Check your Chrome tab. ShowBell can’t confirm payment or booking status.":"Select your seats in your regular browser. ShowBell can’t see your booking or payment status.");
    node(box,"small","If checkout stalls, keep the original tab open. Check My tickets before trying again, especially if a payment might have gone through.");
    const help=node(box,"div","","actions");
    if(s.status)node(box,"p",s.status,"map-status").setAttribute("role","status");
    if(s.checking){node(box,"div","","loader");return}
    if(s.monitoring){
      button(help,"Stop checks",()=>send("stop"),"outline");
      return;
    }
    button(help,"My tickets",()=>send("tickets"),"primary","external");
    button(help,"Alert when map loads",()=>send("monitor"),"outline","bell");
    node(box,"small","A working seat map doesn’t confirm checkout is online. Reopen only if your previous attempt has ended.");
    const link=node(box,"input","","map-link"); link.readOnly=true;link.value=s.link;
    link.setAttribute("aria-label","Seat map link");link.onclick=()=>link.select();
    const actions=node(box,"div","","actions");
    button(actions,"Reopen seat map",()=>send("reopen"),"outline","external");
    button(actions,"Back to shows",()=>send("back"),"outline");
    button(actions,"Return to films",()=>send("home"),"quiet");
    return;
  }
  const headings={busy:"One moment",compare:"Comparing seats",pause:"Check the cinema tab",done:"Seats selected"};
  node(box,"h1",headings[s.view]);node(box,"p",s.message.replaceAll(" | ",", "));
  if(s.view==="busy"||s.view==="compare")node(box,"div","","loader");
  const actions=node(box,"div","","actions");
  if(s.view==="compare")button(actions,"Finish after this map",()=>send("stop"),"outline");
  if(s.view==="pause")button(actions,"Return to films",()=>send("home"),"primary");
  if(s.view==="done")node(box,"p","Check the total and finish your booking in the cinema tab. No payment has been submitted.");
}
render({view:"busy",message:"Opening ShowBell…"});

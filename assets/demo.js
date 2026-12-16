// A standalone rehearsal. Use the same map and alert sound as the app, with
// synthetic availability and no access to watches, bookings or payment data.
export function startDemo(){
  const movie={title:"Dune: Part Three"};
  const shows=[
    {branch:"Shimanto Shambhar",day:"17 Dec",label:"11:45 AM 2D",price:50000,category:"premium"},
    {branch:"Bashundhara City",day:"17 Dec",label:"6:30 PM 2D",price:40000,category:"regular"}
  ];
  let qty=2,branch="",zone="Middle",timeout,playing=false,step="";
  const subset=()=>shows.filter(s=>!branch||s.branch===branch);
  const total=s=>taka(qty*s.price);
  const url=location.origin+"/?demo=1";
  document.body.classList.add("demo-site");
  document.title="ShowBell · Booking demo";
  document.querySelector(".utility time").remove();
  node(document.querySelector(".utility .wrap"),"span","Demo · Sample shows");
  nav.remove();account.replaceChildren();
  const share=button(account,"Share demo",async()=>{
    try{
      if(navigator.share)await navigator.share({title:"ShowBell demo",url});
      else{await navigator.clipboard.writeText(url);share.textContent="Link copied"}
    }catch(e){if(e.name!=="AbortError")window.prompt("Copy the demo link",url)}
  },"quiet");
  const footer=document.querySelector("footer");
  footer.textContent="Demo only. No alerts are sent, seats held or payments taken. ";
  node(footer,"a","Open live ShowBell","quiet").href="/";
  main.setAttribute("aria-live","polite");
  function page(stage,kicker,heading){
    clearTimeout(timeout);step=stage;
    main.replaceChildren();window.scrollTo(0,0);
    const box=node(main,"section","","demo-flow");
    rule(box,kicker);
    node(box,"h1",heading);
    return box;
  }
  function field(box,name,items,current,change){
    const row=node(box,"label","","demo-field");
    node(row,"span",name);
    const select=node(row,"select");
    select.setAttribute("aria-label",name);
    for(const [value,label] of items)node(select,"option",label).value=value;
    select.value=current;select.onchange=()=>change(select.value);
  }
  function setup(){
    playing=false;
    const box=page("setup","01 / Your alert",movie.title);
    node(box,"p","Try a ticket release in seconds. Pick a show and see where automatic seat selection takes you.");
    const fields=node(box,"div","","demo-fields");
    field(fields,"Branch",[["","Both branches"],...shows.map(s=>[s.branch,s.branch])],branch,v=>branch=v);
    field(fields,"Tickets",[1,2,3,4].map(n=>[n,n+" "+(n===1?"ticket":"tickets")]),qty,v=>qty=Number(v));
    field(fields,"Seats",[["Middle","Middle · centre"],["Back","Back · centre"]],zone,v=>zone=v);
    const actions=node(box,"div","","tools");
    button(actions,"Start demo alert",()=>watch(false),"primary","bell");
    button(actions,"Play full walkthrough",()=>watch(true),"quiet");
    node(box,"small","Includes a short alert sound. No sign-in or extension needed for this demo.");
  }
  function watch(auto){
    playing=auto;unlock();
    const box=page("watch","02 / Watching",movie.title);
    node(box,"p",subset().map(s=>s.branch).join(" · ")+" · "+qty+(qty===1?" ticket":" tickets"));
    node(box,"p","Waiting for the sample release…","demo-wait");
    button(box,"Stop demo",setup,"quiet");
    timeout=setTimeout(released,2400);
  }
  function released(){
    const box=page("release","03 / Demo alert","Tickets available");
    chime();
    node(box,"p",movie.title+" · 17 Dec · "+qty+(qty===1?" ticket":" tickets"));
    const list=node(box,"div","","demo-fields");
    for(const s of subset()){
      const row=node(list,"div","","demo-show");
      const name=node(row,"div");node(name,"strong",s.branch);
      node(name,"small",s.label+" · "+categoryName(s.category)+" · "+taka(s.price)+" each");
      node(row,"strong",total(s));
      button(row,"Choose seats",()=>{playing=false;openMap(s)},"primary");
    }
    button(box,"Start over",setup,"quiet");
    if(playing)timeout=setTimeout(()=>openMap(subset()[0]),2800);
  }
  function openMap(show){
    clearTimeout(timeout);step="seats";
    const rows=[..."ABCDEFGHJK"],seats=[];
    const id=(r,n)=>r+String(n).padStart(2,"0");
    const {category,price}=show;
    for(const row of rows)for(let i=1;i<=14;i++){
      const available=![ "B04","C04","C05","D07","D08","E09","G03","G04","H11","H12","J01","K08" ].includes(id(row,i));
      seats.push({seatId:id(row,i),row,column:i+(i>3?1:0)+(i>11?1:0),category,price,available});
    }
    const suggestions=(zone==="Back"?["J","H"]:["F","G"]).map(row=>{
      const codes=Array.from({length:qty},(_,i)=>id(row,Math.floor((14-qty)/2)+1+i));
      return {codes,label:codes.join(", ")+" · "+total(show)};
    });
    const map={rows,seats,suggestions,fares:[{price,category,codes:suggestions[0].codes,available:seats.filter(s=>s.available).length}]};
    seatPlanner(show,{count:qty,sample:{movie,map,
      preview:choice=>checkout(show,choice),
      closed:()=>{if(step==="seats"){clearTimeout(timeout);playing=false;step="release"}}
    }});
    if(playing){
      const box=document.querySelector(".seat-plan[open]");
      box.addEventListener("pointerdown",()=>{clearTimeout(timeout);playing=false},{once:true});
      box.addEventListener("keydown",()=>{clearTimeout(timeout);playing=false},{once:true});
      timeout=setTimeout(()=>{
        if(!box.open||step!=="seats")return;
        const choice=seats.filter(s=>suggestions[0].codes.includes(s.seatId));
        box.close();checkout(show,choice);
      },3800);
    }
  }
  function checkout(show,choice){
    const box=page("checkout","04 / Checkout preview","Payment method");
    node(box,"p",movie.title+" · "+show.branch+" · "+show.day+" · "+show.label);
    const details=node(box,"div","","demo-fields");
    for(const [label,value] of [["Seats",choice.map(s=>s.seatId).join(", ")],[categoryName(show.category),taka(show.price)+" × "+qty],["Demo total",total(show)]]){
      const row=node(details,"div","","demo-show");node(row,"span",label);node(row,"strong",value);
    }
    node(box,"p","Cards & more  /  Bangla QR","demo-methods");
    node(box,"small","This is a preview. Live auto-select needs the desktop Chrome extension. Cineplex must confirm the hold before you can pay on its site.");
    const actions=node(box,"div","","tools");
    button(actions,"Replay demo",()=>watch(true),"primary","refresh");
    button(actions,"Change preferences",setup,"quiet");
  }
  setup();
}

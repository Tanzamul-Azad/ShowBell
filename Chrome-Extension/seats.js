(() => {
  "use strict";
  if(window.top!==window || !/^#(?:ticket-desk=[0-9a-f]{48}|showbell-[a-f0-9-]{36})$/.test(location.hash))return;
  const initial=location.pathname;
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const visible=e=>e && e.getClientRects().length && getComputedStyle(e).visibility!=="hidden";
  const label=e=>e?.getAttribute("aria-label")||"";
  const money=s=>Number(s.replaceAll(",",""));
  const cells=()=>[...document.querySelectorAll('[role=grid] button[role=gridcell][data-seat-id]')].filter(visible);
  const selected=()=>cells().filter(e=>e.getAttribute("aria-selected")==="true"||e.dataset.seatState==="selected").map(e=>e.dataset.seatId);
  const same=(a,b)=>a.length===b.length && a.every(code=>b.includes(code));
  let cancelled=false,activePlan;
  const send=(type,data={})=>chrome.runtime.sendMessage({type,token:activePlan.token,...data});
  function stop(reason){
    cancelled=true;notice.remove();
    if(activePlan?.fromWeb)send("stop",{reason}).catch(()=>{});
  }
  chrome.runtime.onMessage.addListener(msg=>{
    if(msg.type==="stop"&&msg.token===activePlan?.token){cancelled=true;notice.remove()}
    if(msg.type==="waiting"&&location.hash==="#"+msg.token&&!cancelled){
      activePlan??={token:msg.token,fromWeb:true};
      show(msg.text,true);
    }
  });
  const notice=document.createElement("div");
  notice.setAttribute("role","status");
  notice.style.cssText="position:fixed;top:8px;right:8px;max-width:min(420px,95vw);background:white;color:#231f20;border:2px solid #7f3e98;padding:14px;z-index:2147483647;font:16px/1.4 system-ui";
  function show(text,active=false){
    if(!document.body)return;
    notice.textContent="ShowBell — "+text+" ";
    const button=document.createElement("button");
    button.textContent=active?"Stop":"Close";
    button.style.cssText="background:#7f3e98;color:white;padding:4px 10px;cursor:pointer";
    button.onclick=()=>active?stop("Automatic checks stopped."):notice.remove();
    notice.append(button);document.body.append(notice);
  }
  function check(ok,reason){
    if(!ok)throw new Error(reason);
  }
  async function apply(plan){
    if(!plan)return;
    activePlan=plan;
    let seats=plan.seats;
    check(plan.path===initial && Array.isArray(seats) && seats.length>=1 && seats.length<=10 &&
      new Set(seats.map(s=>s.code)).size===seats.length,"Invalid group.");
    const total=seats.reduce((n,s)=>n+s.price,0);
    const expires=plan.fromWeb?plan.expires:Math.min(plan.expires,Date.now()+65000);
    function guard(){
      check(!cancelled && Date.now()<expires && location.pathname===initial,"Approval expired or the page changed.");
      check(![...document.querySelectorAll('dialog[open], [role=dialog], input[type=password]')].some(visible),
        "Please finish the on-screen step yourself.");
    }
    async function until(test,reason,ms){
      const end=Date.now()+ms;
      while(true){
        guard();
        const ready=test();
        if(ready)return ready;
        check(Date.now()<end,reason);
        await delay(150);
      }
    }
    function verify(){
      guard();
      const h=document.querySelector('[data-testid="tenant-seats-title"]');
      const details=h?.parentElement.querySelector("p")?.innerText.replace(/\s+/g," ")||"";
      const when=details.match(/(\d{1,2} \w{3}) \d{4} (\d{1,2}:\d{2} [AP]M)\b/);
      check(h?.querySelector("span")?.innerText.trim()===plan.title && details.includes(plan.branch)
        && when && when[1].replace(/^0/,"")===plan.day.replace(/^0/,"") && when[2]===plan.time,
        "Film, date, branch or time changed.");
    }
    function available(s){
      const matches=cells().filter(e=>e.dataset.seatId===s.code);
      const e=matches[0];
      const parsed=label(e).match(/^Row \w+ seat ([A-Z]+\d+), available, ([^,]+), ৳\s*([\d,]+)$/i);
      const category=v=>v.toLowerCase().replace(/[ -]/g,"");
      check(matches.length===1 && parsed && parsed[1]===s.code && category(parsed[2])===category(s.category) &&
        money(parsed[3])===s.price && (plan.fromWeb||Number(e.getAttribute("aria-colindex"))===s.column) &&
        e.dataset.seatState==="available" && e.getAttribute("aria-selected")==="false" &&
        !e.disabled && !e.closest('[aria-disabled=true]'),"A seat, price or category changed.");
      return e;
    }
    function checkoutButton(){
      const buttons=[...document.querySelectorAll("button")].filter(e=>visible(e) &&
        e.innerText.trim()==="Continue" && /^Proceed to checkout with /.test(label(e)));
      if(buttons.length!==1 || buttons[0].disabled || buttons[0].getAttribute("aria-disabled")==="true")return;
      const m=label(buttons[0]).match(/^Proceed to checkout with (\d+) seats? for ৳\s*([\d,]+)$/);
      const amount=[...document.querySelectorAll('[aria-label^="Total:"]')].find(visible);
      const t=label(amount).match(/^Total:\s*৳\s*([\d,]+)$/);
      if(m && t && Number(m[1])===seats.length && money(m[2])===total && money(t[1])===total)return buttons[0];
    }
    const serverBusy=()=>/^(?:(?:502|503|504)\s*[:-]?\s*)?(?:bad gateway|service (?:temporarily )?unavailable|gateway time-?out|server (?:is )?busy)[.!]?$/i.test(
      document.querySelector("h1")?.innerText.trim()||document.body?.innerText.trim()||"");
    async function retry(type){
      const result=await send(type);
      if(result?.text&&!cancelled)show(result.text,true);
      else if(!cancelled)show("Automatic checks ended. Review Cineplex before trying again.");
    }
    document.addEventListener("click",event=>{
      const clicked=event.target.closest("button");
      if(event.isTrusted&&(clicked?.hasAttribute("data-seat-id")||/^Proceed to checkout with /.test(label(clicked)))){
        stop("You took over the seat map. Automatic selection stopped.");
      }
    },true);
    await until(()=>document.body&&(cells().length||(plan.fromWeb&&serverBusy())),"Seat map unavailable.",30000);
    if(!cells().length&&serverBusy()&&!waitingForSite())return retry("retry");
    verify();
    // A missing or incomplete grid isn't proof that a seat was sold.
    const sold=s=>{
      const matches=cells().filter(e=>e.dataset.seatId===s.code);
      return matches.length===1&&(/^(?:sold|held|reserved|booked|unavailable|occupied)$/i.test(matches[0].dataset.seatState)||
        /\b(?:sold|held|reserved|booked|unavailable|occupied)\b/i.test(label(matches[0])));
    };
    if(plan.fromWeb&&seats.some(sold)){
      const backup=plan.backups.find(group=>group.every(s=>{
        try{return !!available(s)}catch{return false}
      }));
      check(backup,"Your seats are unavailable. No approved alternative is available.");
      seats=backup;
    }
    show((seats===plan.seats?"Checking ":"Using approved backup ")+seats.map(s=>s.code).join(", ")+" before checkout.",true);
    await delay(450);
    const chosen=[];
    for(let i=0;i<seats.length;i++){
      verify();
      check(same(selected(),chosen),"Seat selection changed.");
      const [next]=seats.slice(i).map(available);
      next.click();
      chosen.push(seats[i].code);
      await until(()=>same(selected(),chosen),"Could not confirm selection.",4500);
    }
    // Cineplex can enable Continue while its own on-screen check is still pending.
    // Wait for the site to clear it. Never interact with the verification widget.
    function waitingForSite(){
      return [...document.querySelectorAll('[aria-label="Security check" i]')].some(visible)||
        /This show needs a quick security check before seats are held/i.test(document.body.innerText);
    }
    let readySince=0,waiting=false;
    await until(()=>{
      check(same(selected(),chosen),"Seat selection changed.");
      const blocked=waitingForSite();
      if(blocked!==waiting){
        waiting=blocked;
        show(blocked?"Finish Cineplex verification if prompted. Waiting before Continue.":"Checking the selected seats and total.",true);
        // An armed booking may run while the person is away. Call them for the check.
        if(blocked&&plan.armed)send("attention").catch(()=>{});
      }
      if(blocked||!checkoutButton()){readySince=0;return false}
      if(!readySince)readySince=Date.now();
      return Date.now()-readySince>=800;
    },"Cineplex is not ready. Review the booking summary.",plan.armed?300000:40000);
    verify();
    check(same(selected(),chosen),"Seat selection changed.");
    const next=checkoutButton();
    check(next&&!waitingForSite(),"Checkout changed.");
    const rejected=()=>[...document.querySelectorAll('[role=alert]')].filter(visible).find(el=>
      /^(?:No seats were held|No hold was created|Your seats could not be held)\. (?:Please )?try again(?: later)?\.?$/i.test(el.innerText.trim()));
    if(plan.fromWeb){
      check(!rejected(),"Existing hold error. Review Cineplex.");
      check(await send("submit",{chosen:chosen.join(", ")}),"Another checkout may already exist.");
      verify();
      check(same(selected(),chosen)&&next===checkoutButton()&&!waitingForSite()&&!rejected(),"Checkout changed.");
    }
    show("Continue requested once. Waiting for Cineplex…");
    next.click();
    if(plan.fromWeb){
      let paid=false;
      watchShowBellPayment().then(ready=>{
        if(ready){paid=true;show("Payment ready. Review the total and pay on Cineplex.")}
      }).catch(()=>{});
      const end=Date.now()+45000;
      while(!cancelled&&!paid&&Date.now()<end){
        await delay(400);
        if(paid||cancelled)return;
        if(location.pathname===initial&&cells().length&&rejected()&&!waitingForSite()){
          verify();
          return retry("rejected");
        }
      }
      if(!cancelled&&!paid)show("Checkout status unknown. Check My tickets. Do not submit twice.");
      return;
    }
    for(let n=0;n<40&&!cancelled;n++){
      await delay(250);
      if(location.pathname!==initial||!cells().length){
        notice.remove();return;
      }
    }
    if(!cancelled)show("Still on the seat map. Check the cinema’s message and booking status before continuing manually.");
  }
  chrome.runtime.sendMessage("claim").then(apply).catch(err=>{
    if(!cancelled){
      stop(err.message);
      show("Stopped. "+err.message+" Check the page before trying again.");
    }
  });
})();

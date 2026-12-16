(() => {
  if(window.top!==window)return;
  document.documentElement.dataset.showbellExtension="1";
  document.documentElement.dataset.showbellVersion=chrome.runtime.getManifest().version;
  const active=new Map();
  let audio;
  function ping(){
    if(!audio)return;
    audio.resume().catch(()=>{});
    for(const [i,hz] of [660,880,1100].entries()){
      const tone=audio.createOscillator(),volume=audio.createGain(),at=audio.currentTime+i*.18;
      tone.frequency.value=hz;
      volume.gain.setValueAtTime(.14,at);
      volume.gain.exponentialRampToValueAtTime(.001,at+.35);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);tone.stop(at+.36);
    }
  }
  chrome.runtime.onMessage.addListener(msg=>{
    if(msg.type!=="progress"||!active.has(msg.token))return;
    const {box,tab}=active.get(msg.token);
    const parent=box.open?(box.querySelector(".plan-footer")||box):document.body;
    const panel=parent.querySelector(".showbell-progress")||document.createElement("div");
    panel.className="showbell-progress";
    panel.setAttribute("role","status");
    panel.textContent=msg.text+" ";
    if(!box.open)panel.classList.add("floating");
    function action(text,type){
      const btn=document.createElement("button");
      btn.className="quiet";btn.textContent=text;
      btn.onclick=()=>chrome.runtime.sendMessage({type,tab,token:msg.token});
      panel.append(btn);
    }
    action("Open Cineplex","focus");
    if(msg.state==="waiting")action("Stop retries","stop");
    if(msg.state==="attention"){
      document.title="Your turn · ShowBell";
      ping();
    }
    if(msg.state==="review"||msg.state==="payment"){
      active.delete(msg.token);
      document.title=msg.state==="payment"?"Payment ready · ShowBell":"Check Cineplex · ShowBell";
      const close=document.createElement("button");
      close.textContent="Dismiss";close.className="quiet";close.onclick=()=>panel.remove();panel.append(close);
      ping();
    }
    parent.append(panel);
  });
  // Armed auto-booking. ShowBell shows the status; arming and disarming need a real click here.
  const root=document.documentElement;
  async function refreshArm(){
    const reply=await chrome.runtime.sendMessage({type:"armStatus"}).catch(()=>null);
    const value=reply?.status?JSON.stringify(reply.status):"";
    if((root.dataset.showbellArmed||"")===value)return;
    if(value)root.dataset.showbellArmed=value;else delete root.dataset.showbellArmed;
    document.dispatchEvent(new Event("showbell-armed"));
  }
  refreshArm();
  setInterval(()=>{if(!document.hidden)refreshArm()},15000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshArm()});
  document.addEventListener("click",async event=>{
    const b=event.target.closest("button[data-showbell-arm],button[data-showbell-disarm],button[data-showbell-voice]");
    if(!event.isTrusted||!b||b.disabled)return;
    if(b.hasAttribute("data-showbell-voice")){
      const reply=await chrome.runtime.sendMessage({type:"voice"}).catch(()=>null);
      b.textContent="Test voice · "+(reply?.voice||"unavailable");
      return;
    }
    if(b.hasAttribute("data-showbell-disarm")){
      b.disabled=true;
      await chrome.runtime.sendMessage({type:"disarm"}).catch(()=>{});
      return refreshArm();
    }
    let a;
    try{a=JSON.parse(b.dataset.showbellArm)}catch{return}
    const plural=(n,word)=>n+" "+word+(n===1?"":word.endsWith("ch")?"es":"s");
    const names=(a.classes||[]).map(c=>c.replace(/-/g," ").replace(/\b\w/g,x=>x.toUpperCase()));
    const text=["Arm auto-booking for "+a.title+"?",
      plural(a.count,"ticket")+(names.length?" · "+names.join(" or "):" · any class")+" · up to BDT "+a.maxPrice+" each · "+
        plural(a.branches.length,"branch")+(a.days.length?" · selected days only":" · any day"),
      "When a matching show opens, ShowBell opens it, picks the best seats within your price and continues to checkout once. This can hold real seats.",
      "You finish any security check and pay on Star Cineplex yourself.",
      "Keep this computer awake with this browser open and signed in to Star Cineplex."];
    if(!confirm(text.join("\n\n")))return;
    b.disabled=true;
    const reply=await chrome.runtime.sendMessage({type:"arm",arm:a}).catch(()=>null);
    b.disabled=false;
    if(!reply?.ok)alert("Could not arm auto-booking. Refresh ShowBell and try again.");
    refreshArm();
  },true);
  // The tab the extension opened for a release hands one matching plan back, without a click.
  chrome.runtime.sendMessage({type:"autobook"}).then(a=>{
    if(!a)return;
    root.dataset.showbellAutobook=JSON.stringify(a);
    document.dispatchEvent(new Event("showbell-autobook"));
    let sent=false;
    const observer=new MutationObserver(look);
    function look(){
      const b=document.querySelector("dialog[open] button[data-showbell-plan]");
      if(sent||!b||b.disabled)return;
      let plan;
      try{plan=JSON.parse(b.dataset.showbellPlan)}catch{return}
      const box=b.closest("dialog[open]");
      if(!plan.seats?.length||Date.now()>=plan.expires||plan.seats.length!==a.count||plan.path!=="/shows/"+a.showId+"/seats")return;
      if(!box.querySelector(".allow-backups:checked"))plan.backups=[];
      plan.backups??=[];
      sent=true;observer.disconnect();
      b.disabled=true;
      chrome.runtime.sendMessage({type:"open",plan,autobook:true}).then(result=>{
        if(result?.ok)active.set(result.token,{box,tab:result.tab});
        b.textContent=result?.ok||result?.blocked?"Opened in Cineplex":"Check seats again";
      }).catch(()=>{b.textContent="Check seats again"});
    }
    observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:["data-showbell-plan","disabled","open"]});
    look();
    setTimeout(()=>observer.disconnect(),15*60000);
  }).catch(()=>{});
  document.addEventListener("click",async event=>{
    const b=event.target.closest("button[data-showbell-plan]");
    const box=b?.closest("dialog[open]");
    if(!event.isTrusted||!box||b.disabled)return;
    const plan=JSON.parse(b.dataset.showbellPlan);
    if(!plan.seats?.length||Date.now()>=plan.expires)return;
    if(!box.querySelector(".allow-backups:checked"))plan.backups=[];
    plan.backups??=[];
    const total=plan.seats.reduce((sum,s)=>sum+s.price,0);
    const list=group=>group.map(s=>s.code).join(", ");
    const text=[plan.title,plan.branch+" · "+plan.day+" · "+plan.time,
      list(plan.seats)+" · BDT "+total,
      plan.backups.length?"If unavailable, use one of these same-price groups: "+plan.backups.map(list).join(" or "):"Only the listed seats.",
      "Retry busy pages for up to 10 minutes. Stop if a hold is uncertain. This may hold seats. You pay on Cineplex."];
    if(!confirm(text.join("\n")))return;
    b.disabled=true;
    try{audio??=new AudioContext();audio.resume().catch(()=>{})}catch{}
    try{
      const result=await chrome.runtime.sendMessage({type:"open",plan});
      if(result?.blocked){
        b.textContent="Opened in Cineplex";
        alert("An attempt for this show is active or was recently submitted. Check the Cineplex tab and My tickets before trying again.");
        return;
      }
      if(!result?.ok)throw Error();
      active.set(result.token,{box,tab:result.tab});
      b.textContent="Opened in Cineplex";
    }catch{b.textContent="Check seats again"}
  },true);
})();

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
    if(msg.state==="review"||msg.state==="payment"){
      active.delete(msg.token);
      document.title=msg.state==="payment"?"Payment ready · ShowBell":"Check Cineplex · ShowBell";
      const close=document.createElement("button");
      close.textContent="Dismiss";close.className="quiet";close.onclick=()=>panel.remove();panel.append(close);
      ping();
    }
    parent.append(panel);
  });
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

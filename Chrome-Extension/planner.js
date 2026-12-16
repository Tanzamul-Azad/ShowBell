(() => {
  if(window.top!==window)return;
  document.documentElement.dataset.showbellExtension="1";
  document.addEventListener("click",async event=>{
    const b=event.target.closest("button[data-showbell-plan]");
    if(!event.isTrusted||!b||b.disabled||!b.closest("dialog[open]"))return;
    const plan=JSON.parse(b.dataset.showbellPlan);
    if(!plan.seats?.length||Date.now()>=plan.expires)return;
    const total=plan.seats.reduce((sum,s)=>sum+s.price,0);
    const text=[plan.title,plan.branch+" · "+plan.day+" · "+plan.time,
      plan.seats.map(s=>s.code).join(", ")+" · BDT "+total,
      "Select these seats and press Continue once on Star Cineplex? This may hold seats. Payment stays manual."];
    if(!confirm(text.join("\n")))return;
    b.disabled=true;
    try{
      const result=await chrome.runtime.sendMessage({type:"open",plan});
      if(!result?.ok)throw Error();
      b.textContent="Opened in Cineplex";
    }catch{b.textContent="Check seats again"}
  },true);
})();

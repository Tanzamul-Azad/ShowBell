// Only a top-level Star Cineplex seat page with a fresh ShowBell link may claim a plan.
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message?.type==="open"&&sender.frameId===0&&sender.tab&&new URL(sender.url).origin==="https://showbell.pages.dev"){
    const plan=message.plan;
    if(!/^\/shows\/[0-9a-f-]{36}\/seats$/.test(plan.path)||!Number.isFinite(plan.expires)||
       plan.expires<=Date.now()||plan.expires>Date.now()+90000||!Array.isArray(plan.seats)||
       !plan.seats.length||plan.seats.length>10||!plan.seats.every(s=>/^[A-Z]+\d+$/.test(s.code)&&Number.isFinite(s.price)&&s.price>0))return;
    (async()=>{
      const token="showbell-"+crypto.randomUUID();
      const tab=await chrome.tabs.create({url:"about:blank"});
      await chrome.storage.session.set({[token]:{tab:tab.id,plan}});
      await chrome.tabs.update(tab.id,{url:"https://starcineplex.com"+plan.path+"#"+token});
      reply({ok:true});
    })().catch(()=>reply({ok:false}));
    return true;
  }
  if(message!=="claim" || sender.frameId!==0 || !sender.tab) return;
  const url=new URL(sender.url);
  if(url.origin==="https://starcineplex.com"&&/^#showbell-[a-f0-9-]{36}$/.test(url.hash)){
    const key=url.hash.slice(1);
    (async()=>{
      const item=(await chrome.storage.session.get(key))[key];
      if(!item||item.tab!==sender.tab.id||item.plan.path!==url.pathname||Date.now()>=item.plan.expires)return reply(null);
      await chrome.storage.session.remove(key);
      reply({...item.plan,fromWeb:true});
    })().catch(()=>reply(null));
    return true;
  }
  const token=/^#ticket-desk=([0-9a-f]{48})$/.exec(url.hash);
  if(!token || url.origin!=="https://starcineplex.com" || !/^\/shows\/[\w-]+\/seats$/.test(url.pathname)) return;
  if(!chrome.runtime.getManifest().host_permissions?.includes("http://127.0.0.1/*"))return;
  fetch("http://127.0.0.1:48763/approve/"+token[1]+url.pathname,{
    method:"POST",credentials:"omit",redirect:"error",cache:"no-store",
    signal:AbortSignal.timeout(8000)
  }).then(r=>r.ok?r.json():null).then(reply).catch(()=>reply(null));
  return true;
});

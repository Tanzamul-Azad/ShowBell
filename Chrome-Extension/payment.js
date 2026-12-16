// Observe visible payment headings only. Never inspect payment inputs or click Pay.
async function watchShowBellPayment(){
  const end=Date.now()+60000;
  while(Date.now()<end){
    const heading=[...document.querySelectorAll("h1,h2,h3,h4,legend,[role=heading]")]
      .find(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=="hidden"&&
        /^(?:(?:choose|select) (?:a |your )?)?payment (?:method|option)s?$|^how would you like to pay\??$/i.test(el.innerText.trim()));
    if(heading&&!document.querySelector('[role=grid] [data-seat-id]')){
      if(await chrome.runtime.sendMessage({type:"payment"})){
        document.title="Payment ready · Star Cineplex";
        return true;
      }
      return false;
    }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  return false;
}
if(!/^\/shows\/[^/]+\/seats/.test(location.pathname)){
  chrome.runtime.sendMessage({type:"watchPayment"}).then(active=>{
    if(active)return watchShowBellPayment();
  }).catch(()=>{});
}

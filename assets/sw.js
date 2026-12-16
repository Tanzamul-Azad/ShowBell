"use strict";
// Keep the last delivery time on this device only. No seat or subscription data.
async function rememberDelivery(data){
  if(!data.receipt)return;
  const receipt={id:data.receipt,at:Date.now()};
  const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  for(const tab of clients)tab.postMessage({type:"showbell-received",receipt});
  const cache=await caches.open("showbell-delivery");
  await cache.put("/.delivery/"+(data.link==="/"?"test":"watch"),Response.json(receipt));
}
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("push",event=>{
  const data=event.data.json();
  event.waitUntil(self.registration.showNotification(data.title,{
    body:data.body,icon:"/assets/icon-192.png",tag:data.link==="/"?"showbell-test":"ticket-desk-show",renotify:true,
    data:{link:data.link}
  }).then(()=>rememberDelivery(data)).catch(error=>console.warn("Notification unavailable",error.name)));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const link=event.notification.data?.link;
    if(/^https:\/\/starcineplex\.com\/shows\/[a-f0-9-]{36}\/seats$/.test(link))return self.clients.openWindow(link);
    if(link==="/?suggested=1")return self.clients.openWindow(link);
    const id=link?.match(/^(?:https:\/\/starcineplex\.com\/shows\/|\/\?show=)([a-f0-9-]{36})(?:\/seats)?$/)?.[1];
    if(id)return self.clients.openWindow("/?show="+id);
    const open=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const desk=open.find(tab=>new URL(tab.url).origin===self.location.origin);
    return desk?desk.focus():self.clients.openWindow("/");
  })());
});

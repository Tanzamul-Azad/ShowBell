import {buildPushPayload} from "@block65/webcrypto-web-push";
const hosts=["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"];
const subject="https://showbell.pages.dev/";
const get=db=>db.prepare("SELECT * FROM push WHERE id=1").first();
export async function pushInfo(db){
  const current=await get(db);
  if(current)return current;
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const jwk=await crypto.subtle.exportKey("jwk",pair.privateKey);
  const raw=new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey));
  const pub=btoa(String.fromCharCode(...raw)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
  await db.prepare("INSERT OR IGNORE INTO push(id,publicKey,privateKey) VALUES(1,?,?)").bind(pub,jwk.d).run();
  return get(db);
}
export function validSub(sub){
  if(!sub||typeof sub.endpoint!=="string"||sub.endpoint.length>1600||
     !/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9%_:/+&=?-]+$/.test(sub.endpoint)||
     !hosts.includes(new URL(sub.endpoint).hostname))return false;
  return /^[\w-]{87}$/.test(sub.keys?.p256dh)&&/^[\w-]{22}$/.test(sub.keys?.auth);
}
export async function sendPush(keys,sub,title,body,link,receipt){
  if(!validSub(sub))return 400;
  try{
    const {publicKey,privateKey}=keys;
    const payload=await buildPushPayload({data:{title,body,link,receipt},options:{ttl:900,urgency:"high"}},sub,
      {publicKey,privateKey,subject});
    delete payload.headers["content-length"];
    const r=await fetch(sub.endpoint,{...payload,redirect:"manual",signal:AbortSignal.timeout(8500)});
    return r.ok?200:r.status;
  }catch{return 503}
}

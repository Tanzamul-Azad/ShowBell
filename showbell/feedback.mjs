// Visitors send feedback here. The Gmail sender (ShowBell.gs) mails it to the account that runs it,
// so the owner's address never appears on the site or in this code.
const now=()=>Math.floor(Date.now()/1000);
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
export const topics={alert:"Alert late or missing",seats:"Seat map or booking",extension:"Chrome extension",idea:"Idea or request",other:"Something else"};
const keep=180*86400, perDevice=5, perDay=300, digestAfter=600, digestSize=25, reserve=20;
// Line breaks stay; other control characters go.
const clean=value=>String(value).replace(/\r\n?/g,"\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,"").trim();

function device(agent=""){
  const phone=/Android|iPhone|iPad|Mobile/i.test(agent)?(/Android/i.test(agent)?"Android":/iPhone|iPad/i.test(agent)?"iOS":"Mobile"):"Desktop";
  const browser=/Edg\//.test(agent)?"Edge":/OPR\//.test(agent)?"Opera":/Firefox\//.test(agent)?"Firefox":/Chrome\//.test(agent)?"Chrome":/Safari\//.test(agent)?"Safari":"Other";
  return phone+" · "+browser;
}

// What the owner needs to reproduce a report, without personal details.
async function context(db,deviceId,row,body,req){
  const parts=[device(req.headers.get("user-agent")||"")];
  const watch=row?.watch?JSON.parse(row.watch):null;
  if(watch)parts.push("Watching "+watch.title+" · "+watch.count+(watch.count===1?" ticket · ":" tickets · ")+watch.branches.length+(watch.branches.length===1?" branch":" branches")+
    (watch.days?.length?" · days "+watch.days.join(","):"")+(row.alerted?" · alerted":" · not alerted yet"));
  else if(typeof body.film==="string"&&/^[\w-]{1,160}$/.test(body.film))parts.push("Viewing "+body.film);
  const {results=[]}=deviceId?await stmt(db,"SELECT kind FROM channels WHERE device=? AND confirmed IS NOT NULL AND expires>?",deviceId,now()).all():{};
  parts.push(results.length?"Connected: "+results.map(r=>r.kind).sort().join(", "):"No email or Telegram");
  if(body.extension===true)parts.push("Extension installed");
  return parts.join(" | ");
}

export async function submitFeedback(req,db,deviceId,row,limit){
  const body=await req.json().catch(()=>null);
  if(!body||typeof body!=="object")return {status:400,detail:"Write your feedback first."};
  const topic=Object.hasOwn(topics,body.topic)?body.topic:"other";
  const message=typeof body.message==="string"?clean(body.message):"";
  const contact=typeof body.contact==="string"?clean(body.contact).replace(/\n/g," "):"";
  if([...message].length<3)return {status:400,detail:"Write a little more so we can understand."};
  if([...message].length>1000)return {status:400,detail:"Keep feedback under 1,000 characters."};
  if([...contact].length>100)return {status:400,detail:"Keep the contact under 100 characters."};
  if(!await limit(db,"feedback:"+deviceId,perDevice,86400))return {status:429,detail:"Thanks! You’ve sent a lot today. Try again tomorrow."};
  if(!await limit(db,"feedback:all",perDay,86400))return {status:429,detail:"Feedback is full for today. Try again tomorrow."};
  const t=now();
  await stmt(db,"INSERT INTO feedback(id,created,topic,message,contact,context,due,expires) VALUES(?,?,?,?,?,?,?,?)",
    crypto.randomUUID(),t,topic,message,contact||null,await context(db,deviceId,row,body,req),t,t+keep).run();
  return {status:200};
}

// Hand out one digest at a time: after the oldest note has waited ten minutes, or once 10 are waiting.
// Alert emails come first, so feedback waits while the daily quota is low.
export async function feedbackDue(db,remaining){
  if(remaining<=reserve)return [];
  const t=now();
  const {results=[]}=await stmt(db,"SELECT id,created,topic,message,contact,context FROM feedback WHERE sent IS NULL AND due<=? ORDER BY created LIMIT ?",t,digestSize).all();
  if(!results.length||results.length<10&&results[0].created>t-digestAfter)return [];
  // Lease the notes so a failed run sends them again later, not twice now.
  await db.batch(results.map(f=>stmt(db,"UPDATE feedback SET due=? WHERE id=?",t+900,f.id)));
  return results.map(f=>({...f,topic:topics[f.topic]||f.topic}));
}
export async function feedbackSent(db,ids){
  const list=ids.filter(id=>typeof id==="string"&&/^[0-9a-f-]{36}$/.test(id));
  if(list.length)await db.batch(list.map(id=>stmt(db,"UPDATE feedback SET sent=? WHERE id=?",now(),id)));
}
export async function cleanupFeedback(db){
  await stmt(db,"DELETE FROM feedback WHERE expires<=?",now()).run();
}

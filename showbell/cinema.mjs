const api="https://api.kichole.com";
export const site="https://starcineplex.com";
const org="0ab00001-0000-0000-0000-000000000001";
export const locations=[
  "Bashundhara City Shopping Mall, Panthapath","Shimanto Shambhar, Dhanmondi 2",
  "Bangladesh Military Museum, Bijoy Shoroni","Centrepoint, Uttara","SKS Tower, Mohakhali",
  "Sony Square, Mirpur","Shimanto Tower, Narayanganj","Bali Arcade, Chattogram","Finlay Square, Chattogram"
];
export const venueIds=[
  "8be12859-1385-45b6-89da-46ab8154ea3d","9dfeb55a-5db5-48a1-b54b-312b94be94b6",
  "c4671ef9-2d06-4d4a-b0aa-d7754aad7e4c","1ab63a71-af64-444f-85aa-d682bfd2609c",
  "b6bfb03a-e6ca-402c-a115-02ecef7ed060","07ce0273-2b9f-4563-a02c-bb160284cb3b",
  "3b3e2a8a-49d2-42a7-b89d-b170ec54e149","429925b0-b1a5-42bd-b109-4d189c608797",
  "ec41bb92-83ea-4eeb-939f-67b1c6ab51bd"
];
const uuid=/^[0-9a-f-]{36}$/;
const money=paisa=>"BDT "+(paisa/100).toLocaleString("en-US");
async function read(path,ttl=0){
  const response=await fetch(api+path,{redirect:"manual",signal:AbortSignal.timeout(12000),
    cf:ttl?{cacheEverything:true,cacheTtl:ttl}:{cacheTtl:0,cacheEverything:false}});
  if(!response.ok)throw responseError(response);
  if(!response.headers.get("Content-Type")?.includes("json"))throw Error("Unexpected response format");
  return response.json();
}
export async function movies(){
  const data=await read("/catalog/api/movies?listing=active&orgId="+org,120);
  const films=data.filter(m=>uuid.test(m.id)&&/^[\w-]+$/.test(m.slug)&&m.title?.en&&(m.isNowShowing||m.isUpcoming)).map(m=>{
    const poster=m.posterUrl?.startsWith("https://cdn.kichole.com/")?site+"/_next/image?url="+
      encodeURIComponent("/media"+new URL(m.posterUrl).pathname)+"&w=384&q=75":"";
    return {slug:m.slug,id:m.id,title:m.title.en,url:site+"/movies/"+m.slug,
      status:m.isNowShowing?"now-showing":"coming-soon",poster,mode:m.bdReleaseMode,
      bdDate:m.bdReleaseMode==="coming-soon"?null:m.localReleaseDate,
      badges:[m.certificate,...(m.formats||[])].filter(Boolean),
      details:[({en:"English",bn:"Bangla"})[m.language],m.duration&&m.duration+" min"].filter(Boolean).join(" / ")};
  });
  if(!films.length)throw Error("No films");
  return films.sort((a,b)=>Number(b.status==="now-showing")-Number(a.status==="now-showing"));
}
export function eligible(data,watch,now=Date.now()){
  if(!Array.isArray(data))throw Error("Schedule unavailable");
  const result=[];
  for(const s of data){
    if(s.movieId!==watch.id || s.ownerOrgId!==org || !uuid.test(s.id) || s.status!=="Selling" ||
       !(s.availableSeats>=watch.count) || s.onlineSeats===0&&!(s.sharedSeats>0))continue;
    const venue=venueIds.indexOf(s.venueId);
    if(venue<0||!watch.branches.includes(venue))continue;
    const start=Date.parse(s.date+"T"+s.time+"+06:00");
    if(!Number.isFinite(start)||start<=now+Math.max(0,s.onlineSalesCutoffMinutes||0)*60000)continue;
    const [,month,day]=s.date.split("-").map(Number);
    const [h,m]=s.time.split(":");
    const clock=(+h%12||12)+":"+m+(+h>=12?" PM":" AM");
    const prices=Object.fromEntries((s.pricing||[]).map(p=>[p.category,p.price]));
    result.push({id:s.id,branch:locations[venue].split(",")[0],start,date:s.date,weekday:new Date(s.date+"T00:00:00Z").getUTCDay(),
      cutoff:start-Math.max(0,s.onlineSalesCutoffMinutes||0)*60000,
      day:day+" "+"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month-1],
      label:clock+" "+s.format, hallId:s.hallId, prices, available:s.availableSeats,
      price:s.priceRange?.minPaisa?"from "+money(s.priceRange.minPaisa):"See map",
      link:site+"/shows/"+s.id+"/seats",groups:[],checked:true});
  }
  return result.sort((a,b)=>a.start-b.start);
}
// Days are Dhaka calendar weekdays, 0 for Sunday. An empty list means any day.
export const validDays=days=>Array.isArray(days)&&days.length<=7&&new Set(days).size===days.length&&
  days.every(d=>Number.isInteger(d)&&d>=0&&d<=6);
export function matches(show,watch){
  return watch.branches.some(i=>locations[i]?.split(",")[0]===show.branch)&&show.available>=watch.count&&
    (!watch.days?.length||watch.days.includes(show.weekday));
}
export async function shows(watch){
  const data=await read("/inventory/api/shows?movieId="+watch.id);
  return eligible(data,watch);
}
// Current ticket prices per branch and class, used to suggest an auto-booking limit.
export function priceGuide(data){
  const found=new Map();
  for(const s of Array.isArray(data)?data:[]){
    const branch=venueIds.indexOf(s?.venueId);
    if(branch<0||s.ownerOrgId!==org||s.status!=="Selling")continue;
    for(const p of Array.isArray(s.pricing)?s.pricing:[]){
      if(!Number.isSafeInteger(p?.price)||p.price<=0||!/^[a-z-]{1,30}$/.test(p?.category))continue;
      const key=branch+"|"+p.category,known=found.get(key);
      found.set(key,known?{...known,min:Math.min(known.min,p.price),max:Math.max(known.max,p.price)}:
        {branch,category:p.category,min:p.price,max:p.price});
    }
  }
  return [...found.values()].sort((a,b)=>a.branch-b.branch||a.max-b.max);
}
let guide={at:0,value:null};
// One request for tomorrow's full schedule covers every branch. Prices change rarely.
export async function prices(now=Date.now()){
  if(guide.value&&now-guide.at<3600000)return guide.value;
  const day=new Date(now+30*3600000).toISOString().slice(0,10);
  const value=priceGuide(await read("/inventory/api/shows?date="+day,21600));
  guide={at:now,value};
  return value;
}
// Only decorate the list after the release alert is queued.
export async function hallLabels(inventory){
  if(!inventory.has("halls"))inventory.set("halls",read("/catalog/api/halls",3600)
    .then(halls=>new Map(halls.map(h=>[h.id,h.name.en]))).catch(()=>new Map()));
  return inventory.get("halls");
}
export function rank(seats,count,prices,structured=false,zone="",includeFront=false){
  const rows=[...new Set(seats.map(s=>s.row))];
  const columns=seats.map(s=>s.column);
  const left=Math.min(...columns),right=Math.max(...columns);
  const pools=new Map(),together=[],near=[];
  for(const s of seats){
    const i=rows.indexOf(s.row);
    if((!includeFront&&rows.length>1&&i<Math.ceil(rows.length/3))||s.status!=="Available"||s.onlineLocked||
       s.onlineHold||s.wheelchair||!Number.isFinite(prices[s.category])||!Number.isInteger(s.column))continue;
    const key=i+"/"+s.category+"/"+(s.section||0);
    if(!pools.has(key))pools.set(key,[]);
    pools.get(key).push(s);
  }
  const horizontal=zone.endsWith("left")?.22:zone.endsWith("right")?.78:.5;
  const depth=zone.startsWith("back")?.86:zone.startsWith("middle")?.55:.67;
  const score=(block,i)=>2*Math.abs((block.reduce((n,s)=>n+s.column,0)/count-left)/
    Math.max(1,right-left)-horizontal)+Math.abs(i/Math.max(1,rows.length-1)-depth);
  for(const list of pools.values())list.sort((a,b)=>a.column-b.column);
  for(const list of pools.values()){
    const i=rows.indexOf(list[0].row);
    for(let j=0;j+count<=list.length;j++){
      const block=list.slice(j,j+count), gap=block.at(-1).column-block[0].column+1-count;
      if(gap>=0&&gap<=2)(gap?near:together).push({block,score:score(block,i)+gap});
    }
  }
  if(!together.length&&count>1){
    for(const list of pools.values()){
      const i=rows.indexOf(list[0].row), next=pools.get((i+1)+"/"+list[0].category+"/"+(list[0].section||0));
      if(!next)continue;
      for(let n=1;n<count;n++)for(let j=0;j+n<=list.length;j++){
        const a=list.slice(j,j+n);
        if(a.at(-1).column-a[0].column!==n-1)continue;
        for(let k=0;k+count-n<=next.length;k++){
          const b=next.slice(k,k+count-n);
          if(b.at(-1).column-b[0].column!==b.length-1)continue;
          const d=Math.abs(a[0].column+a.at(-1).column-b[0].column-b.at(-1).column);
          if(d<=2)near.push({block:a.concat(b),score:score(a.concat(b),i)+1+d/2});
        }
      }
    }
  }
  return (together.length?together:near).sort((a,b)=>a.score-b.score).slice(0,6).map(({block})=>{
    const c=block[0].category;
    const codes=block.map(s=>s.seatId);
    const label=(together.length?"":"SPLIT | ")+codes.join(" ")+" | "+
      classLabel(c)+" | "+money(prices[c]*count);
    return structured?{codes,label,split:!together.length,category:c,price:prices[c],score:score(block,rows.indexOf(block[0].row))}:label;
  });
}
export function responseError(response){
  const error=Error("Cinema response "+response.status);
  error.status=response.status;
  const value=response.headers.get("Retry-After");
  error.retryAfter=value?Math.max(0,Number(value)||Math.ceil((Date.parse(value)-Date.now())/1000)||0):0;
  error.permanent=response.status>=400&&response.status<500&&![408,429].includes(response.status);
  return error;
}
export const classLabel=c=>c==="vip"?"VIP":c[0].toUpperCase()+c.slice(1);
// Seat classes a person chose, such as premium or vip. Empty means any class.
export const validClasses=list=>Array.isArray(list)&&list.length<=10&&list.every(c=>typeof c==="string"&&/^[a-z-]{1,30}$/.test(c))&&
  new Set(list).size===list.length;
export function layout(data,show,count,zone="",classes=[]){
  if(data.showId!==show.id||!Array.isArray(data.seats))throw Error("Map unavailable");
  const open=data.onlineSalesOpen!==false&&data.salesWindowOpen!==false&&
    data.salesChannel!=="Counter"&&(show.cutoff||show.start)>Date.now();
  const max=Math.max(...data.seats.map(s=>s.column));
  const aisles=data.aisleLayout?.aisleAfterColumns||[];
  const rows=[...new Set(data.seats.map(s=>s.row))].sort((a,b)=>a.length-b.length||a.localeCompare(b));
  if(data.orientation?.reverseRowOrder===false)rows.reverse();
  const seats=data.seats.map(s=>{
    const price=show.prices[s.category];
    const section=aisles.filter(n=>s.column>n).length;
    const pos=s.column+section;
    const column=data.orientation?.reverseColumnOrder?max+aisles.length+1-pos:pos;
    const available=open&&s.status==="Available"&&!s.onlineLocked&&!s.onlineHold&&
      !s.wheelchair&&Number.isInteger(price)&&price>0&&s.width!==2;
    return {row:s.row,column,section,seatId:s.seatId,category:s.category,
      price,available,status:available?"Available":"Unavailable"};
  }).sort((a,b)=>rows.indexOf(a.row)-rows.indexOf(b.row)||a.column-b.column);
  // A chosen class narrows the suggested groups. The map still shows every seat.
  const pool=classes.length?seats.map(s=>classes.includes(s.category)?s:{...s,status:"Unavailable"}):seats;
  const suggestions=rank(pool,count,show.prices,true,zone);
  if(classes.length&&!suggestions.length)suggestions.push(...rank(pool,count,show.prices,true,zone,true).slice(0,1));
  const fares=Object.entries(show.prices).filter(([,price])=>Number.isSafeInteger(price)&&price>0)
    .sort((a,b)=>a[1]-b[1]).map(([category,price])=>{
      const stock=seats.filter(s=>s.category===category&&s.available);
      const available=stock.length;
      // Preserve the full hall geometry when evaluating a single class.
      const inClass=seats.map(s=>s.category===category?s:{...s,status:"Unavailable"});
      const group=available>=count?(rank(inClass,count,show.prices,true,zone)[0]||
        rank(inClass,count,show.prices,true,zone,true)[0]):null;
      const codes=group?.codes||[];
      const front=rows.length>1&&stock.some(s=>codes.includes(s.seatId)&&rows.indexOf(s.row)<Math.ceil(rows.length/3));
      return {category,price,available,codes,front,split:!!group?.split};
    });
  return {open,rows,seats,fares,suggestions,groups:suggestions.map(g=>g.label),checkedAt:Date.now()};
}
export async function seatsFor(show,count,zone="",classes=[]){
  return layout(await read("/inventory/api/shows/"+show.id+"/availability"),show,count,zone,classes);
}

export function preferredShows(shows,period){
  const matches=s=>{
    const h=new Date(s.start+6*3600000).getUTCHours();
    return period==="evening"?h>=17:period==="day"?h<17:true;
  };
  const ranked=shows.filter(matches);
  const pool=ranked.length?ranked:shows;
  const distinct=[...new Map(pool.map(s=>[s.branch,null])).keys()].map(branch=>pool.find(s=>s.branch===branch));
  return [...new Set([...distinct,...pool])].slice(0,3);
}
export async function recommend(shows,watch,inventory){
  const candidates=preferredShows(shows,watch.period);
  const results=await Promise.allSettled(candidates.map(async show=>{
    const key="map:"+show.id;
    if(!inventory.has(key)){
      if([...inventory.keys()].filter(k=>k.startsWith("map:")).length>=12)return;
      inventory.set(key,read("/inventory/api/shows/"+show.id+"/availability"));
    }
    // Many watches share a ticket count and seat area. Rank each combination once per check.
    const classes=watch.classes||[];
    const memo="layout:"+show.id+":"+watch.count+":"+(watch.zone||"")+":"+classes.join(",");
    if(!inventory.has(memo))inventory.set(memo,inventory.get(key).then(data=>layout(data,show,watch.count,watch.zone,classes)));
    const map=await inventory.get(memo);
    const first=map.suggestions[0];
    if(!first)return;
    return {id:show.id,first,checkedAt:map.checkedAt,groups:map.groups,fares:map.fares};
  }));
  const available=results.map(r=>r.value).filter(Boolean);
  available.sort((a,b)=>Number(a.first.split)-Number(b.first.split)||a.first.score-b.first.score);
  return available;
}

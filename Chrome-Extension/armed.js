// Armed auto-booking limits and show matching. Loaded by worker.js and by the Node tests.
var ShowBellArmed=(()=>{
  const org="0ab00001-0000-0000-0000-000000000001";
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  // Shows starting sooner than this are left to the person.
  const lead=20*60000;
  const whole=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  // Seat classes to book, such as premium or vip. Empty means any class within the price.
  const classes=a=>a.classes||[];
  const fits=(p,a)=>Number.isSafeInteger(p?.price)&&p.price>0&&p.price<=a.maxPrice*100&&
    (!classes(a).length||classes(a).includes(p.category));
  function valid(a){
    return !!a&&uuid.test(a.movieId)&&/^[\w-]{1,160}$/.test(a.film)&&typeof a.title==="string"&&a.title.length>0&&a.title.length<=200&&
      whole(a.count,1,10)&&whole(a.maxPrice,50,10000)&&
      Array.isArray(a.branches)&&a.branches.length>=1&&a.branches.length<=20&&a.branches.every(i=>whole(i,0,49))&&
      new Set(a.branches).size===a.branches.length&&
      Array.isArray(a.venues)&&a.venues.length===a.branches.length&&a.venues.every(v=>uuid.test(v))&&
      Array.isArray(a.days)&&a.days.length<=7&&a.days.every(d=>whole(d,0,6))&&new Set(a.days).size===a.days.length&&
      ["any","day","evening"].includes(a.period)&&/^[a-z-]{1,20}$/.test(a.zone)&&
      (a.classes===undefined||Array.isArray(a.classes)&&a.classes.length<=10&&a.classes.every(c=>/^[a-z-]{1,30}$/.test(c))&&
        new Set(a.classes).size===a.classes.length);
  }
  const preferred=(s,a)=>a.period==="any"?0:(a.period==="day")===(Number(s.time.slice(0,2))<17)?1:0;
  // Bookable shows within the approved limits: preferred time first, then the earliest show.
  function matches(shows,a,now=Date.now()){
    if(!Array.isArray(shows))return [];
    return shows.filter(s=>s&&s.movieId===a.movieId&&s.ownerOrgId===org&&uuid.test(s.id)&&s.status==="Selling"&&
        a.venues.includes(s.venueId)&&s.availableSeats>=a.count&&!(s.onlineSeats===0&&!(s.sharedSeats>0))&&
        /^\d{4}-\d{2}-\d{2}$/.test(s.date)&&/^\d{2}:\d{2}/.test(s.time)&&
        (s.pricing||[]).some(p=>fits(p,a)))
      .map(s=>({s,start:Date.parse(s.date+"T"+s.time.slice(0,5)+":00+06:00")}))
      .filter(({s,start})=>Number.isFinite(start)&&start>now+Math.max(0,s.onlineSalesCutoffMinutes||0)*60000+lead&&
        (!a.days.length||a.days.includes(new Date(s.date+"T00:00:00Z").getUTCDay())))
      .sort((x,y)=>preferred(y.s,a)-preferred(x.s,a)||x.start-y.start)
      .map(({s})=>s);
  }
  // A seat ShowBell may book for this approval.
  const allowed=(seat,a)=>fits({price:Math.round(seat.price*100),category:seat.category},a);
  return {valid,matches,allowed};
})();
if(typeof module!=="undefined")module.exports=ShowBellArmed;

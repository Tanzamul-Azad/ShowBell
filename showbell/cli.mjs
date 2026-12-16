// Query the Star Cineplex read-only API from a terminal. Nothing here holds seats or signs in.
// See CINEPLEX_API.md for the endpoints behind each command.
import {movies,shows,seatsFor,locations} from "./cinema.mjs";

const [command,...args]=process.argv.slice(2).filter(a=>a!=="--json");
const asJson=process.argv.includes("--json");
const allBranches=locations.map((_,i)=>i);
const taka=paisa=>"BDT "+(paisa/100).toLocaleString("en-US");
const usage=`Usage:
  node cli.mjs films                                   Films now showing and coming soon
  node cli.mjs shows <film-slug> [tickets]             Selling shows with enough seats
  node cli.mjs seats <film-slug> <show-id> [tickets] [zone]
                                                       Live seat map summary and suggested seats
Add --json for the raw result. Zones: middle-center, middle-left, middle-right, back-center, back-left, back-right.`;

function print(data,text){
  console.log(asJson?JSON.stringify(data,null,2):text());
}
async function film(slug){
  const found=(await movies()).find(f=>f.slug===slug);
  if(!found)throw Error("No listed film has the slug "+slug+". Run: node cli.mjs films");
  return found;
}
function tickets(value){
  const n=Number(value??1);
  if(!Number.isInteger(n)||n<1||n>10)throw Error("Tickets must be 1 to 10.");
  return n;
}

try{
  if(command==="films"){
    const list=await movies();
    print(list,()=>list.map(f=>`${f.status==="now-showing"?"Now  ":"Soon "} ${f.slug.padEnd(42)} ${f.title}${f.bdDate?" · "+f.bdDate:""}`).join("\n"));
  }else if(command==="shows"&&args[0]){
    const f=await film(args[0]),count=tickets(args[1]);
    const list=await shows({id:f.id,count,branches:allBranches});
    print(list,()=>list.length?list.map(s=>`${s.id}  ${s.day.padEnd(6)} ${s.label.padEnd(12)} ${s.branch.padEnd(32)} ${String(s.available).padStart(4)} left · ${s.price}`).join("\n")
      :`No shows on sale for ${f.title} with ${count} free seats yet.`);
  }else if(command==="seats"&&args[1]){
    const f=await film(args[0]),count=tickets(args[2]);
    const show=(await shows({id:f.id,count,branches:allBranches})).find(s=>s.id===args[1]);
    if(!show)throw Error("That show is not selling with "+count+" free seats. Run: node cli.mjs shows "+f.slug);
    const map=await seatsFor(show,count,args[3]||"middle-center");
    print(map,()=>[
      `${f.title} · ${show.branch} · ${show.day} ${show.label}`,
      map.open?`${map.seats.filter(s=>s.available).length} of ${map.seats.length} seats free`:"Online sales are closed for this show.",
      ...map.fares.map(c=>`  ${c.category.padEnd(10)} ${taka(c.price).padEnd(10)} ${String(c.available).padStart(4)} free${c.codes.length?" · best "+c.codes.join(" "):""}`),
      "Suggested:",...map.suggestions.slice(0,3).map(s=>"  "+s.label.replaceAll(" | "," · ")),
      "Book: "+show.link
    ].join("\n"));
  }else{
    console.log(usage);
    process.exitCode=command?1:0;
  }
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}

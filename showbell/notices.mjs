// Only read explicitly marked public notices. Never forward page markup or linked URLs.
const noticeLabel=/(?:^|[\s_-])(?:notices?|announcements?|বিজ্ঞপ্তি|নোটিশ)(?:$|[\s_:-])/i;
async function pageNotices(site,path){
  const res=await fetch(site+path,{redirect:"manual",signal:AbortSignal.timeout(7000),
    cf:{cacheEverything:true,cacheTtl:120}});
  if(!res.ok||!res.headers.get("content-type")?.includes("text/html"))throw Error("Website unavailable");
  const items=[];
  let active=null,ignored=0,hasMain=false;
  const parser=new HTMLRewriter().on("main",{element(){hasMain=true}})
    .on("script,style,template,noscript,[hidden],[aria-hidden=true]",{element(el){
      if(!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(el.tagName)){
        ignored++;
        el.onEndTag(()=>ignored--);
      }
    }})
    .on("article,aside,section,div,dialog,header,li,p,span,marquee,blockquote",{
      element(el){
        if(active||ignored||items.length>=10)return;
        const attr=name=>el.getAttribute(name);
        const label=["aria-label","class","id","data-testid"].map(attr).join(" ");
        if(!noticeLabel.test(label)&&attr("data-notice")===null&&attr("data-announcement")===null&&
           attr("role")!=="alert")return;
        active=[];
        el.onEndTag(()=>{
          const text=active.join("").replace(/\s+/g," ").trim();
          if(text.length>=8&&!/^(?:notices?|announcements?)\s*:?$/i.test(text))items.push({path,text:text.slice(0,1600)});
          active=null;
        });
      }
    }).on("br,h1,h2,h3,h4,p,li",{element(){if(active&&!ignored)active.push(" ")}})
    .onDocument({text(chunk){if(active&&!ignored)active.push(chunk.text)}});
  await parser.transform(res).arrayBuffer();
  if(!hasMain&&!items.length)throw Error("Unrecognized page");
  return items;
}
export async function websiteNotices(site,row){
  const pages=["/","/showtimes"];
  const slug=row.watch&&JSON.parse(row.watch).film;
  if(slug&&/^[\w-]+$/.test(slug))pages.push("/movies/"+slug);
  const results=await Promise.allSettled(pages.map(path=>pageNotices(site,path)));
  const items=new Map();
  for(const r of results)if(r.status==="fulfilled")for(const item of r.value)items.set(item.text,item);
  return {items:[...items.values()],incomplete:results.some(r=>r.status==="rejected")};
}

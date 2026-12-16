import {mkdirSync,readFileSync,writeFileSync,copyFileSync,existsSync} from "node:fs";
import {rmSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {zipSync} from "fflate";
process.chdir(fileURLToPath(new URL(".",import.meta.url)));
const old=existsSync("wrangler.jsonc")?JSON.parse(readFileSync("wrangler.jsonc","utf8")):{};
const id=process.argv[2]||old.d1_databases?.[0]?.database_id||"00000000-0000-0000-0000-000000000000";
if(!/^[a-f0-9-]{36}$/.test(id))throw Error("Invalid D1 ID");
// SELF lets one scheduled run spread a large release over parallel deliveries.
// Set SHOWBELL_FANOUT=0 for the very first deploy on a new account, then deploy again without it.
const fanout=process.env.SHOWBELL_FANOUT!=="0";
writeFileSync("wrangler.jsonc",JSON.stringify({
  name:"showbell",main:"entry.mjs",compatibility_date:"2026-10-01",
  workers_dev:false,preview_urls:false,
  assets:{directory:"./public",binding:"ASSETS",run_worker_first:true,html_handling:"none"},
  triggers:{crons:["* * * * *"]},
  d1_databases:[{binding:"DB",database_name:"showbell-watches",database_id:id}],
  ...(fanout?{services:[{binding:"SELF",service:"showbell",entrypoint:"Deliver"}]}:{}),
  observability:{enabled:false}
},null,2));
mkdirSync("public/assets",{recursive:true});
const qrLicense=readFileSync("node_modules/uqr/LICENSE","utf8");
writeFileSync("public/assets/qr.js","/*!\n"+qrLicense+"\n*/\n"+readFileSync("node_modules/uqr/dist/index.mjs","utf8"));
// The web edition never needs to connect to the Windows helper.
const extension=JSON.parse(readFileSync("../Chrome-Extension/manifest.json","utf8"));
extension.host_permissions=extension.host_permissions.filter(host=>!host.includes("127.0.0.1"));
const files={"manifest.json":Buffer.from(JSON.stringify(extension,null,2))};
for(const file of ["planner.js","seats.js","worker.js","armed.js","payment.js","icon-192.png"])files[file]=readFileSync("../Chrome-Extension/"+file);
writeFileSync("public/assets/ShowBell-Chrome.zip",zipSync(files,{level:9,mtime:new Date(2020,0,1)}));
for(const name of ["desk.css","desk.js","phone.js","demo.js","desk.webmanifest","sw.js","OFL.txt","Outfit.ttf","icon-192.png","icon-512.png","share.png"]){
  const source="../assets/"+name, dest="public/"+(name==="sw.js"?name:"assets/"+name);
  copyFileSync(source,dest);
}
const page=readFileSync("../dashboard.html","utf8").replace("<head>",'<head><meta name="showbell-cloud" content="1">');
writeFileSync("public/index.html",page);
for(const file of ["public/unlock.html","public/assets/unlock.js"])rmSync(file,{force:true});

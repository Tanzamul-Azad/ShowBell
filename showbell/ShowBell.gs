// Private Google Apps Script project. Run setupShowBell once as the sender.
function setupShowBell() {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty("secret") || (Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,"");
  props.setProperty("secret", secret);
  const fingerprint = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,secret)
    .map(b=>("0"+(b&255).toString(16)).slice(-2)).join("");
  if (!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==="sendShowBell")) {
    ScriptApp.newTrigger("sendShowBell").timeBased().everyMinutes(1).create();
  }
  console.log("ShowBell public fingerprint " + fingerprint);
  sendShowBell();
}

function sendShowBell() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty("secret");
    if (!secret) return;
    const post = acks => {
      const r = UrlFetchApp.fetch("https://showbell.pages.dev/api/mail-worker",{
        method:"post", contentType:"application/json",followRedirects:false,muteHttpExceptions:true,
        headers:{Authorization:"Bearer "+secret},
        payload:JSON.stringify({remaining:MailApp.getRemainingDailyQuota(),acks})
      });
      if (r.getResponseCode()===403) return [];
      if (r.getResponseCode()!==200) throw Error("ShowBell connection unavailable");
      return JSON.parse(r.getContentText()).jobs;
    };
    const sent = JSON.parse(props.getProperty("sent")||"[]");
    const acks = [];
    for (const job of post([]).slice(0,10)) {
      let ok = sent.includes(job.id);
      if (!ok && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(job.to)
          && /^(ShowBell |Verify your ShowBell email)/.test(job.subject)
          && !/[\r\n]/.test(job.subject) && job.body.length<2000) {
        try {
          MailApp.sendEmail({to:job.to,subject:job.subject,body:job.body,htmlBody:job.htmlBody || undefined,name:"ShowBell"});
          ok = true;
          sent.push(job.id);
          props.setProperty("sent",JSON.stringify(sent.slice(-100)));
        } catch (_) {}
      }
      acks.push({id:job.id,ok});
    }
    if (acks.length) post(acks);
  } finally {lock.releaseLock();}
}

function stopShowBell() {
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="sendShowBell")
    .forEach(t=>ScriptApp.deleteTrigger(t));
  PropertiesService.getScriptProperties().deleteProperty("secret");
}

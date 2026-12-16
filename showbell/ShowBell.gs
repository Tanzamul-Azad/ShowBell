// Private Google Apps Script project. Run setupShowBell once as the sender.
// After replacing this code, run setupShowBell again and approve the new permission:
// feedback from the site is mailed to this Google account, so it needs to read its own address.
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
    const post = (acks, feedbackAcks) => {
      const r = UrlFetchApp.fetch("https://showbell.pages.dev/api/mail-worker",{
        method:"post", contentType:"application/json",followRedirects:false,muteHttpExceptions:true,
        headers:{Authorization:"Bearer "+secret},
        payload:JSON.stringify({remaining:MailApp.getRemainingDailyQuota(),acks,feedbackAcks:feedbackAcks||[]})
      });
      if (r.getResponseCode()===403) return {jobs:[],feedback:[]};
      if (r.getResponseCode()!==200) throw Error("ShowBell connection unavailable");
      return JSON.parse(r.getContentText());
    };
    const sent = JSON.parse(props.getProperty("sent")||"[]");
    const acks = [];
    const batch = post([]);
    for (const job of (batch.jobs||[]).slice(0,10)) {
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
    const feedbackAcks = mailFeedback((batch.feedback||[]).slice(0,25));
    if (acks.length || feedbackAcks.length) post(acks, feedbackAcks);
  } finally {lock.releaseLock();}
}

// One digest email to the account running this script. Reply goes to the visitor when they left an email.
function mailFeedback(notes) {
  if (!notes.length) return [];
  try {
    const owner = Session.getEffectiveUser().getEmail();
    if (!owner) return [];
    const when = f => Utilities.formatDate(new Date(f.created*1000),"Asia/Dhaka","d MMM, h:mm a");
    const body = notes.map(f => [
      when(f) + " · " + f.topic,
      String(f.message),
      f.contact ? "Contact: " + f.contact : "",
      f.context ? "Context: " + f.context : ""
    ].filter(Boolean).join("\n")).join("\n\n----------\n\n");
    const email = notes.length===1 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(notes[0].contact||"") ? notes[0].contact : undefined;
    MailApp.sendEmail({to:owner,subject:"ShowBell feedback (" + notes.length + ")",body:body,name:"ShowBell",replyTo:email});
    return notes.map(f => f.id);
  } catch (_) { return []; }
}

function stopShowBell() {
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="sendShowBell")
    .forEach(t=>ScriptApp.deleteTrigger(t));
  PropertiesService.getScriptProperties().deleteProperty("secret");
}

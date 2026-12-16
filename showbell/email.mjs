// Transactional mail uses inline styles so the layout survives Gmail and Outlook.
const home = "https://showbell.pages.dev/";
const ink = "#231f20", plum = "#7f3e98", muted = "#605962";
const text = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[c]);
const copy = message => `<p style="font-size:15px;line-height:23px;color:${muted};margin:14px 0 0">${text(message)}</p>`;
// What a button opens, right under it.
const caption = message => `<p style="font-size:13px;line-height:19px;color:${muted};margin:6px 0 0;text-align:center">${text(message)}</p>`;
const inbox = "Not in your inbox? Mark this email Not spam, or move it to Primary, and add this sender to your contacts so ticket alerts arrive on time.";

function button(label,url,primary=true){
  if (!url?.startsWith(home) && !/^https:\/\/starcineplex\.com\/shows\/[a-f0-9-]{36}\/seats$/.test(url)) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td style="padding-top:12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td align="center" bgcolor="${primary?plum:"#ffffff"}" style="border:1px solid ${primary?plum:"#dacde0"};border-radius:5px">
          <a href="${text(url)}" style="display:block;padding:14px 8px;color:${primary?"#ffffff":plum};font:bold 16px/21px Arial,sans-serif;text-decoration:none">${text(label)}</a>
        </td>
      </tr></table>
    </td></tr>
  </table>`;
}

function details(rows){
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;border-top:1px solid #ded9dc">
    ${rows.map(([name,value])=>`<tr>
      <td valign="top" width="32%" style="padding:12px 8px 12px 0;border-bottom:1px solid #ede9eb;color:${muted};font-size:14px;line-height:21px">${text(name)}</td>
      <td valign="top" style="padding:12px 0;border-bottom:1px solid #ede9eb;color:${ink};font-size:15px;line-height:21px;font-weight:bold">${[].concat(value).map(text).join("<br>")}</td>
    </tr>`).join("")}
  </table>`;
}

export function emailTemplate(event,{title,show,count,seats,seat,note,others=[],extra=0,bookLabel,code,review,booking,optout}){
  let label,heading,preview,content;
  if(event==="verify"){
    label="Email verification";
    heading="Verify your email";
    preview="Your ShowBell verification code expires in 10 minutes.";
    content=copy("Enter this code in the ShowBell tab where you requested it.")+
      `<div style="font:bold 32px/44px Arial,sans-serif;letter-spacing:5px;background:#f8f4fa;color:${plum};text-align:center;margin-top:20px;padding:16px 0">${text(code)}</div>`+
      copy("This code expires in 10 minutes. Keep it private. If you didn’t request a code, you can ignore this email.")+copy(inbox);
  }else if(event==="release"||event==="trial"||event==="more"){
    const test=event==="trial";
    label=test?"Test · Live schedule":event==="more"?"New shows available":"Tickets available";
    heading=title;
    preview=(test?"Test only. ":"")+(show?`${show.branch} · ${show.day} · ${show.label}`:"A show matches your alert.");
    const where=show?`${show.branch}, ${show.day}, ${show.label}`:"";
    content=show?details([["Cinema",show.branch],["Date",show.day],["Showtime",show.label],["Tickets",String(count)],
      ...(seat&&!test?[["Seats",seat.codes.join(", ")+(seat.split?" (not all together)":"")],...(seat.className?[["Class",seat.className]]:[]),["Price",seat.price]]:
        note&&!test?[["Seats",note]]:[])]):copy("A show matches your alert.");
    content+=copy("All times are local to Bangladesh. Availability can change. No seats are held.");
    content+=test
      ?copy("This was a test. Your regular alert is still in place.")+button("Open ShowBell",home)
      :button(bookLabel||"Choose seats on Star Cineplex",booking)+
        (booking?caption("Opens the seat map for "+where+(seat?". Tap "+seat.codes.join(" ")+", then pay on Star Cineplex.":".")):"")+
        button("Review seats in ShowBell",review,!booking)+
        caption("Opens the same show in ShowBell with the suggested seats outlined. On desktop with the extension, ShowBell can select them for you.")+
        (others.length?details([["Other shows",[...others,...(extra?["+"+extra+" more"]:[])]]]):"");
  }else if(event==="ready"||event==="changed"){
    label=event==="ready"?"Booking page responding":"Seat availability changed";
    heading=title;
    preview=label+" · "+seats;
    content=details([["Your picks",seats]])+
      copy(event==="ready"?"The booking page responded at the last check. Review your seats again. No seats are held.":"Availability or pricing changed. Choose seats again before continuing. No seats are held.")+
      button("Review seats in ShowBell",review)+caption("Opens your seat plan in ShowBell.")+
      (booking?button("Open Star Cineplex",booking,false)+caption("Opens this show’s seat map on Star Cineplex. Choose "+seats+", then pay there."):"");
  }else{
    label="Test alert";
    heading="Your email is connected";
    preview="Your ShowBell test alert has arrived.";
    content=copy("You’re ready to receive ticket alerts. Choose a film and your branches, then tap Watch for shows. If you already have an alert, it will keep running.")+
      copy(inbox)+button("Open ShowBell",home);
  }
  const unsubscribe=event!=="verify"&&/^[0-9a-f]{32}$/.test(optout)
    ?`<br><a style="color:${plum};text-decoration:underline" href="${home}#unsubscribe=${optout}">Stop email alerts</a>`:"";
  return `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="utf-8"><title>${text(heading)}</title></head>
  <body style="margin:0;background:#f6f5f4;font-family:Arial,Helvetica,sans-serif">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0">${text(preview)}</div>
    <table role="presentation" width="100%" bgcolor="#f6f5f4" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px">
      <table role="presentation" width="100%" bgcolor="#ffffff" cellpadding="0" cellspacing="0" style="max-width:540px;border:1px solid #e7e3e5;border-top:4px solid ${plum}">
        <tr><td style="padding:20px 24px;border-bottom:1px solid #ede9eb">
          <a href="${home}" style="font:bold 24px/30px Arial,sans-serif;color:${plum};letter-spacing:-1px;text-decoration:none">ShowBell</a>
        </td></tr>
        <tr><td style="padding:26px 24px;font-family:Arial,Helvetica,sans-serif">
          <div style="color:${plum};font-size:12px;line-height:18px;letter-spacing:1.4px;font-weight:bold;text-transform:uppercase">${text(label)}</div>
          <h1 style="font:bold 27px/33px Arial,sans-serif;letter-spacing:-.6px;margin:7px 0 0;color:${ink};overflow-wrap:anywhere">${text(heading)}</h1>
          ${content}
        </td></tr>
        <tr><td style="padding:17px 24px;border-top:1px dashed #d7cfd6;font:13px/21px Arial,sans-serif;color:${muted}">ShowBell is an independent alert service. Sign in and pay only on Star Cineplex.${unsubscribe}</td></tr>
      </table>
    </td></tr></table>
  </body></html>`;
}

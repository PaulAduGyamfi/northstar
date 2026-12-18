// Text and the link stay readable when images, gradients and web fonts are blocked.
export function confirmation(origin) {
  const tour = origin + "/#demo";
  const subject = "You’re on the Northstar waitlist!";
  const next = "Thanks for joining Northstar. We’ll email you when your early access is ready.";
  const why =
    "You received this because your email was used to join the Northstar waitlist. If that wasn’t you, you can ignore this email.";
  const textContent = [subject, next, "Try the demo at " + tour, why].join("\n\n");
  const htmlContent = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${subject}</title>
<style>
@font-face{font-family:Inter;src:url('${origin}/assets/inter.woff2') format('woff2');font-weight:100 900}
@font-face{font-family:Editorial;src:url('${origin}/assets/serif.woff2') format('woff2');font-style:italic}
@supports (-webkit-background-clip:text) {
  .accent{background-image:linear-gradient(105deg,#125bff 5%,#6842ff 57%,#bb42da 84%,#fa737a);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
}
@media screen and (max-width:480px){
  .outer{padding:10px 5px!important}
  h1{font-size:38px!important;line-height:42px!important}
  .accent{font-size:50px!important;line-height:53px!important}
  .copy{padding:8px 19px 30px!important}
}
@media (forced-colors:active){.accent{-webkit-text-fill-color:currentColor!important}}
</style>
</head>
<body style="margin:0;padding:0;background:#f1f5ff;color:#10131e">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${next}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f1f5ff">
<tr><td class="outer" align="center" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="580" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="max-width:580px;border-radius:26px;font-family:Inter,Arial,sans-serif;text-align:center;color:#10131e">
<tr><td align="center" style="padding:30px 10px 0;font-size:21px;font-weight:700;letter-spacing:-1px">
<img src="${origin}/assets/northstar-mark.png" alt="" width="32" style="height:auto;display:inline-block;vertical-align:middle;border:0">&nbsp;Northstar
</td></tr>
<tr><td align="center" style="padding:29px 10px 0">
<h1 style="font-family:Inter,Arial,sans-serif;margin:0;font-size:46px;line-height:51px;font-weight:600;letter-spacing:-2.5px">You’re on the<br><i class="accent" style="font-family:Editorial,Georgia,serif;color:#4454e7;font-size:60px;line-height:64px;font-weight:400;letter-spacing:-1.8px">waitlist.</i></h1>
</td></tr>
<tr><td style="font-size:0;line-height:0"><img src="${origin}/assets/waitlist-sky.jpg" alt="" width="580" style="width:100%;max-width:580px;height:auto;display:block;border:0"></td></tr>
<tr><td class="copy" align="center" style="padding:8px 64px 38px">
<p style="max-width:360px;margin:0 auto 22px;color:#424b68;font-size:16px;line-height:25px;letter-spacing:-.25px">${next}</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center"><tr>
<td bgcolor="#284df4" style="border-radius:30px;mso-padding-alt:14px 24px;background-image:linear-gradient(180deg,#346aff,#243ced);box-shadow:0 6px 17px #2b57ff35">
<a href="${tour}" style="color:#ffffff;display:inline-block;font-family:Inter,Arial,sans-serif;font-weight:600;font-size:15px;line-height:21px;letter-spacing:-.35px;padding:14px 24px;text-decoration:none;border-radius:30px;border:1px solid #617dff">Try the demo&nbsp; &#8594;</a>
</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
<p style="margin:20px auto 4px;max-width:395px;padding:0 14px;font:12px/18px Inter,Arial,sans-serif;color:#58637e;text-align:center">${why}</p>
</td></tr></table>
</body></html>`;
  return { subject, textContent, htmlContent };
}

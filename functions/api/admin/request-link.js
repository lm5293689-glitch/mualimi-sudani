const AUTH_URL = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";
const ALLOWED_ADMIN = "aloooosh.m.k@gmail.com";
const APP_ORIGIN = "https://mualimi-sudani.pages.dev";
const ALLOWED_ORIGINS = new Set([
  APP_ORIGIN,
  "https://feat-platform-expansion-v2.mualimi-sudani.pages.dev",
  "https://feat-primary-navigation-hier.mualimi-sudani.pages.dev"
]);

export async function onRequestPost({request}) {
  const origin=request.headers.get("Origin")||"";
  if(!ALLOWED_ORIGINS.has(origin))return Response.json({sent:false,error:"origin_not_allowed"},{status:403,headers:{"Cache-Control":"no-store"}});
  let body;
  try{body=await request.json();}catch{return Response.json({sent:false,error:"invalid_request"},{status:400,headers:{"Cache-Control":"no-store"}});}
  const email=typeof body?.email==="string"?body.email.trim().toLowerCase():"";
  if(email!==ALLOWED_ADMIN)return Response.json({sent:false,error:"not_authorized",message:"هذا البريد غير مفوض لدخول بوابة المشرفين."},{status:403,headers:{"Cache-Control":"no-store"}});
  try{
    const sent=await fetch(AUTH_URL+"/sign-in/magic-link",{
      method:"POST",
      headers:{"Content-Type":"application/json","Accept":"application/json","Origin":APP_ORIGIN},
      body:JSON.stringify({email,callbackURL:APP_ORIGIN+"/admin.html"}),
      redirect:"error"
    });
    if(!sent.ok){
      const payload=await sent.json().catch(()=>({}));
      console.error("Admin magic-link request rejected",sent.status,payload?.code||payload?.error||"auth_error");
      return Response.json({sent:false,error:"email_send_failed",message:"تعذر إرسال رابط الدخول الآن. تحقق من إعدادات البريد وحاول مجدداً."},{status:502,headers:{"Cache-Control":"no-store"}});
    }
    return Response.json({sent:true,message:"إذا كان الحساب مفوضاً ومسجلاً، أُرسل رابط دخول مؤقت إلى البريد المعتمد."},{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    console.error("Admin magic-link service unavailable",error?.name||"UnknownError");
    return Response.json({sent:false,error:"auth_unavailable",message:"خدمة تسجيل الدخول غير متاحة مؤقتاً."},{status:502,headers:{"Cache-Control":"no-store"}});
  }
}

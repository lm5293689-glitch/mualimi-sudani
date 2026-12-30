import { neon } from "@neondatabase/serverless";
import { createRemoteJWKSet, jwtVerify } from "jose";

const AUTH_BASE_URL = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";
const AUTH_ISSUER = new URL(AUTH_BASE_URL).origin;
const JWKS = createRemoteJWKSet(new URL(AUTH_BASE_URL + "/.well-known/jwks.json"));
const ALLOWED_ORIGINS = new Set([
  "https://mualimi-sudani.pages.dev",
  "https://feat-platform-expansion-v2.mualimi-sudani.pages.dev",
  "https://feat-primary-navigation-hier.mualimi-sudani.pages.dev"
]);
function reply(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store, private","X-Content-Type-Options":"nosniff"}});}

export async function onRequestPost({request,env}){
  const origin=request.headers.get("Origin")||"";
  if(!ALLOWED_ORIGINS.has(origin))return reply({authorized:false,error:"origin_not_allowed"},403);
  let body;
  try{body=await request.json();}catch{return reply({authorized:false,error:"invalid_request"},400);}
  const token=typeof body?.sessionToken==="string"?body.sessionToken.trim():"";
  if(token.length<40||token.length>8192||/[;\r\n]/.test(token))return reply({authorized:false,error:"invalid_session"},401);
  if(!env.DATABASE_URL)return reply({authorized:false,error:"admin_verification_not_configured"},503);

  let payload;
  try{
    const verified=await jwtVerify(token,JWKS,{issuer:AUTH_ISSUER,algorithms:["EdDSA"]});
    payload=verified.payload;
    if(typeof payload.sub!=="string"||!payload.sub)return reply({authorized:false},401);
  }catch(error){
    console.warn("Admin JWT verification rejected",error?.name||"JWTError");
    return reply({authorized:false,error:"invalid_session"},401);
  }

  try{
    const sql=neon(env.DATABASE_URL);
    const rows=await sql`SELECT email,full_name,role,is_super_admin FROM public.app_profiles WHERE auth_user_id=${payload.sub} LIMIT 1`;
    const profile=rows[0];
    const authorized=Boolean(profile&&profile.role==="admin"&&profile.is_super_admin===true&&String(profile.email||"").toLowerCase()==="aloooosh.m.k@gmail.com");
    if(!authorized)return reply({authorized:false,error:"admin_access_required"},403);
    return reply({authorized:true,user:{email:profile.email,name:profile.full_name||profile.email,role:"admin"}});
  }catch(error){
    console.error("Admin profile lookup failed",error?.name||"DatabaseError");
    return reply({authorized:false,error:"admin_verification_unavailable"},503);
  }
}

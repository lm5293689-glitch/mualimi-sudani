import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";

const { Pool } = pg;
const ISSUER = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech";
const JWKS = createRemoteJWKSet(new URL(ISSUER + "/neondb/auth/.well-known/jwks.json"));
const OWNER_ID = "53bb61c4-6e15-43b5-a9fd-66169336d396";
const OWNER_EMAIL = "aloooosh.m.k@gmail.com";
const ALLOWED = new Set(["https://mualimi-sudani.vercel.app","https://mualimi-sudani-alooooshmk-6487.vercel.app","https://mualimi-sudani-git-main-alooooshmk-6487.vercel.app"]);
const PERMISSIONS = new Set(["books","summaries","audio","video","exams","osce","events","jobs","announcements"]);
let pool;
function db(){ if(!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured"); return pool ||= new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:true},max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:5000}); }
async function verifyOwner(req){
 const h=String(req.headers.authorization||"");
 const token=h.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
 if(!token||token.length>8192) return false;
 try{
  const {payload}=await jwtVerify(token,JWKS,{issuer:ISSUER,audience:ISSUER,algorithms:["EdDSA"]});
  return String(payload.sub||"")===OWNER_ID && String(payload.email||"").toLowerCase()===OWNER_EMAIL;
 }catch{return false;}
}
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store, private");
 res.setHeader("Vary","Origin, Authorization");
 res.setHeader("Access-Control-Allow-Origin",req.headers.origin||"");
 res.setHeader("Access-Control-Allow-Methods","GET, POST, PATCH, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
 if(req.method==="OPTIONS") return res.status(204).end();
 if(!ALLOWED.has(req.headers.origin||"")) return res.status(403).json({error:"origin_not_allowed"});
 if(!["GET","POST","PATCH"].includes(req.method)){res.setHeader("Allow","GET, POST, PATCH, OPTIONS");return res.status(405).json({error:"method_not_allowed"});}
 if(!(await verifyOwner(req))) return res.status(403).json({error:"owner_only"});
 try{
  const pool=db();
  if(req.method==="GET"){
   const q=await pool.query("SELECT id,email,permissions,is_active,created_at FROM public.platform_publishers ORDER BY created_at DESC");
   return res.status(200).json({publishers:q.rows});
  }
  const body=typeof req.body==="string"?JSON.parse(req.body):req.body||{};
  if(req.method==="POST"){
   const email=String(body.email||"").trim().toLowerCase();
   const permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(x=>PERMISSIONS.has(x)))]:[];
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!permissions.length) return res.status(400).json({error:"valid_email_and_permissions_required"});
   const q=await pool.query(`INSERT INTO public.platform_publishers(email,permissions,invited_by)
    VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE SET permissions=EXCLUDED.permissions,is_active=true,updated_at=now()
    RETURNING id,email,permissions,is_active,created_at`,[email,permissions,OWNER_EMAIL]);
   return res.status(201).json({publisher:q.rows[0]});
  }
  const id=String(body.id||"");
  if(!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({error:"valid_publisher_id_required"});
  if(body.action==="deactivate"){
   const q=await pool.query("UPDATE public.platform_publishers SET is_active=false,updated_at=now() WHERE id=$1 RETURNING id,email,permissions,is_active",[id]);
   if(!q.rowCount) return res.status(404).json({error:"publisher_not_found"});
   return res.status(200).json({publisher:q.rows[0]});
  }
  if(body.action==="update"){
   const permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(x=>PERMISSIONS.has(x)))]:[];
   if(!permissions.length) return res.status(400).json({error:"at_least_one_permission_required"});
   const q=await pool.query("UPDATE public.platform_publishers SET permissions=$2,updated_at=now() WHERE id=$1 RETURNING id,email,permissions,is_active",[id,permissions]);
   if(!q.rowCount) return res.status(404).json({error:"publisher_not_found"});
   return res.status(200).json({publisher:q.rows[0]});
  }
  return res.status(400).json({error:"unknown_action"});
 }catch(error){console.error("Publisher management API error",error?.message||"unknown");return res.status(500).json({error:"publisher_service_unavailable"});}
}

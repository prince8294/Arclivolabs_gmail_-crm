
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
export const PRIVATE_HOME = "https://arclivolabs-mail-crm-prince-kumars-projects-48af0c5b.vercel.app";
export const CUSTOM_HOME = "https://mailcrm.arclivolabs.com";
const nonceName="__Host-arclivo_login", sessionName="__Host-arclivo_session";
const random=()=>randomBytes(32).toString("base64url");
const digest=s=>createHash("sha256").update(s).digest("base64url");
const tokenOK=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
const cookie=(name,value,max)=>name+"="+value+"; Path=/; Max-Age="+max+"; Secure; HttpOnly; SameSite=Lax";
const readCookie=(req,k)=>String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(k+"="))?.slice(k.length+1)||"";
const nav=(cookies,url,headers={})=>({type:"redirect",cookies,url,headers});
const reject=(status,message)=>({type:"error",status,message});
const sign=(key,payload)=>createHmac("sha256",key).update("arclivo-custom-workspace-v1\n"+payload).digest("base64url");
export function hasSession(req,key,now=Date.now()){
 if(!key)return false;
 const [expiration,id,signature,...rest]=readCookie(req,sessionName).split(".");
 if(rest.length||!tokenOK(id)||!tokenOK(signature)||!/^\d{10}$/.test(expiration||""))return false;
 const exp=Number(expiration),time=Math.floor(now/1000);
 if(exp<=time||exp>time+8*3600+60)return false;
 const expected=sign(key,expiration+"."+id);
 return timingSafeEqual(Buffer.from(signature),Buffer.from(expected));
}
export async function gateway(req,url,storeFn,key,now=Date.now()){
 const custom=url.origin===CUSTOM_HOME,original=url.origin===PRIVATE_HOME;
 if(!custom&&!original)return reject(404,"Unknown workspace hostname.");
 if(custom&&url.pathname==="/login"){
   if(req.method!=="GET")return reject(405,"Method not allowed.");
   if(!key)return reject(503,"Workspace sign-in is not configured.");
   return hasSession(req,key,now)?nav([],CUSTOM_HOME+"/"):{type:"login"};
 }
 if(custom&&url.pathname==="/brand.png"&&req.method==="GET")return {type:"allow"};
 if(custom&&["/auth/workspace/login","/auth/workspace/logout"].includes(url.pathname)){
   if(req.method!=="POST")return reject(405,"Method not allowed.");
   if(req.headers.origin!==CUSTOM_HOME)return reject(403,"Open the workspace before signing in or out.");
   if(!key)return reject(503,"Workspace sign-in is not configured.");
   if(url.pathname.endsWith("/logout"))return nav([cookie(nonceName,"",0),cookie(sessionName,"",0)],CUSTOM_HOME+"/login");
   if(hasSession(req,key,now))return nav([],CUSTOM_HOME+"/");
   const nonce=random();
   return nav([cookie(nonceName,nonce,300)],PRIVATE_HOME+"/auth/workspace/issue?challenge="+encodeURIComponent(digest(nonce)));
 }
 if(url.pathname==="/auth/workspace/issue"){
   if(!original||req.method!=="GET")return reject(404,"Not found.");
   if(!key)return reject(503,"Workspace sign-in is not configured.");
   const challenge=url.searchParams.get("challenge");
   if(!tokenOK(challenge))return reject(400,"Start sign-in from the custom workspace URL.");
   const ticket=random(),db=await storeFn();
   await db.createWorkspaceTicket(digest(ticket),challenge,now+90000);
   return nav([],CUSTOM_HOME+"/auth/workspace/return?ticket="+encodeURIComponent(ticket));
 }
 if(url.pathname==="/auth/workspace/return"){
   if(!custom||req.method!=="GET")return reject(404,"Not found.");
   if(!key)return reject(503,"Workspace sign-in is not configured.");
   const ticket=url.searchParams.get("ticket"),nonce=readCookie(req,nonceName);
   if(!tokenOK(ticket)||!tokenOK(nonce))return reject(401,"Sign-in expired. Open mailcrm.arclivolabs.com again.");
   const db=await storeFn();
   if(!await db.consumeWorkspaceTicket(digest(ticket),digest(nonce),now))return reject(401,"Sign-in expired. Open mailcrm.arclivolabs.com again.");
   const payload=(Math.floor(now/1000)+8*3600)+"."+random();
   return nav([cookie(nonceName,"",0),cookie(sessionName,payload+"."+sign(key,payload),8*3600)],CUSTOM_HOME+"/");
 }
 if(custom){
  if(!key)return reject(503,"Workspace sign-in is not configured.");
  if(!hasSession(req,key,now)){
   if(req.method==="GET"&&url.pathname==="/")return nav([],CUSTOM_HOME+"/login");
   return reject(401,"Sign in at mailcrm.arclivolabs.com before opening this page.");
  }
 }
 return {type:"allow"};
}

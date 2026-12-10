
import app,{runWorker} from '../lib/core.mjs';
import { verifyWorker } from '../lib/worker.mjs';
import { loginPage } from '../lib/login.mjs';
import { dataStore } from '../lib/store.mjs';
import { gateway, PRIVATE_HOME as HOME, CUSTOM_HOME } from '../lib/gateway.mjs';
const approvedHomes=[HOME,CUSTOM_HOME];
const effectiveDbUri=()=>process.env.MAILCRM_MONGODB_URI || process.env.MONGODB_URI;
const owner="arclivolabs-private-workspace";
const runtime=(DB,signout=false)=>({DB,CRM_CONFIG_KEY:process.env.CRM_CONFIG_KEY,GMAIL_REDIRECT_ORIGIN:HOME,CRM_SIGNOUT:signout,GOOGLE_CLIENT_ID:process.env.GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET:process.env.GOOGLE_CLIENT_SECRET,OPENAI_API_KEY:process.env.OPENAI_API_KEY,OPENAI_MODEL:process.env.OPENAI_MODEL,GROQ_API_KEY:process.env.GROQ_API_KEY,CRM_GROQ_PRIVACY_APPROVED:process.env.CRM_GROQ_PRIVACY_APPROVED,CRM_AGENCY_KNOWLEDGE:process.env.CRM_AGENCY_KNOWLEDGE});
const safePaths=/^(?:\/|\/setup(?:\.js)?|\/dashboard\.(?:css|js)|\/brand\.png|\/auth\/google\/(?:start|return)|\/api\/(?:state|overview|sync|thread|mail\/(?:messages|thread)|influencer\/(?:overview|replies|contacts|draft|chat|ai-settings)|configure|lead|stop|suggest|reply|campaign\/(?:create|run|detail|refresh|thread|stage)|decisions(?:\/review)?|outbox(?:\/(?:save|discard|queue|cancel))?))$/;
const unavailable = (res,status,text)=>{res.setHeader("Cache-Control","private, no-store");return res.status(status).json({error:text})};
export default async function handler(req,res){
 const siteHost=String(req.headers.host||"").toLowerCase();
 const site=approvedHomes.find(x=>new URL(x).host===siteHost);
 if(!site)return unavailable(res,404,"Open the approved workspace URL.");
 const url=new URL(req.url,site);
 if(url.origin!==site)return unavailable(res,404,"Unknown workspace origin.");
 const route=url.searchParams.get("__route");
 if(url.pathname==="/api/entry"&&route!==null)url.pathname=route.startsWith("/")?route:"/"+route;
 url.searchParams.delete("__route");
 if(["/api/worker/tick","/api/worker/pulse"].includes(url.pathname)){
  const pulse=url.pathname.endsWith("/pulse");
  if(url.origin!==CUSTOM_HOME||req.method!=="POST")return unavailable(res,404,"Page not found.");
  const identity=await verifyWorker(req.headers.authorization);
  if(!identity||pulse&&identity.event!=="push")return unavailable(res,401,"Worker authentication required.");
  try{const DB=await dataStore(effectiveDbUri());const result=await runWorker(runtime(DB),{...identity,pulse},owner);res.setHeader("Cache-Control","private, no-store");if(result?.waiting)return res.status(425).end();return res.status(204).end();}
  catch{return unavailable(res,503,"Worker could not complete the cycle.");}
 }
 if(url.origin===CUSTOM_HOME||url.pathname.startsWith("/auth/workspace/")){
  let gate;try{gate=await gateway(req,url,()=>dataStore(effectiveDbUri()),process.env.CRM_CONFIG_KEY);}
  catch{return unavailable(res,503,"Workspace sign-in could not reach the database.");}
  if(gate.type==="error")return unavailable(res,gate.status,gate.message);
  if(gate.type==="login"){
   res.setHeader("Cache-Control","private, no-store");
   res.setHeader("Content-Type","text/html; charset=UTF-8");
   res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' https://arclivolabs-mail-crm-prince-kumars-projects-48af0c5b.vercel.app https://vercel.com; base-uri 'none'; frame-ancestors 'none'");
   // Preserve Origin on Chrome same-origin form POSTs without sending a cross-site referrer.
   res.setHeader("Referrer-Policy","same-origin");
   res.setHeader("X-Content-Type-Options","nosniff");
   return res.status(200).send(loginPage);
  }
  if(gate.type==="redirect"){
   res.setHeader("Cache-Control","private, no-store");res.setHeader("Referrer-Policy","no-referrer");
   if(gate.cookies.length)res.setHeader("Set-Cookie",gate.cookies);
   return res.redirect(303,gate.url);
  }
 }
 if(!safePaths.test(url.pathname))return unavailable(res,404,"Page not found.");
 if(url.pathname==="/api/state"&&!effectiveDbUri()){res.setHeader("Cache-Control","private, no-store");return res.status(200).json({connected:false,oauthReady:false,storageReady:false,inbox:[],leads:[]});}
 const h=new Headers();
 for(const [k,v] of Object.entries(req.headers))if(typeof v==="string")h.set(k,v);
 h.delete("oai-authenticated-user-id");
 // This generated hostname remains under the owner's Vercel Deployment Protection.
 // Refuse alternate or custom hosts instead of relying on protection there.
 h.set("oai-authenticated-user-id",owner);
 h.delete("host");h.delete("content-length");
 const hasBody=!["GET","HEAD"].includes(req.method);let body;
 if(hasBody){
 if(Number(req.headers["content-length"]||0)>35000)return unavailable(res,413,"Request is too large.");
 if(req.body!==undefined)body=Buffer.isBuffer(req.body)||typeof req.body==="string"?req.body:JSON.stringify(req.body);
 else {const pieces=[];let total=0;for await(const part of req){total+=part.length;if(total>35000)return unavailable(res,413,"Request is too large.");pieces.push(part)}body=Buffer.concat(pieces)}
 }
 const assets=["/","/brand.png","/dashboard.js","/dashboard.css"].includes(url.pathname);
 let DB;
 if(!assets&&effectiveDbUri()){try{DB=await dataStore(effectiveDbUri());}catch{return unavailable(res,503,"The server could not connect to MongoDB. Check the connection and Atlas network access.")}}
 if(!assets&&!DB){if(url.pathname==="/setup")return res.redirect(303,"/?setup=database");return unavailable(res,503,"Add MONGODB_URI in the Vercel project settings and redeploy.")}
 const request=new Request(url,{method:req.method,headers:h,...(hasBody?{body}:{})});
 try{
 const reply=await app.fetch(request,runtime(DB,url.origin===CUSTOM_HOME));
 for(const [k,v] of reply.headers)res.setHeader(k,v);
 return res.status(reply.status).send(Buffer.from(await reply.arrayBuffer()));
 }catch{return unavailable(res,500,"The workspace could not complete the request.")}
}

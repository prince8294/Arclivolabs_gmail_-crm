import { createPublicKey, verify } from "node:crypto";
const issuer="https://token.actions.githubusercontent.com";
const audience="urn:arclivolabs:mailcrm:worker";
const repository="prince8294/Arclivolabs_gmail_-crm";
const workflow=repository+"/.github/workflows/mailcrm-worker.yml@refs/heads/main";
let keys,keysUntil=0;
export async function verifyWorker(auth,now=Math.floor(Date.now()/1000),loadKeys=undefined){
 try{
  if(typeof auth!=="string"||auth.length>13000||!auth.startsWith("Bearer "))return null;
  const pieces=auth.slice(7).split(".");if(pieces.length!==3||pieces.some(p=>!/^[A-Za-z0-9_-]+$/.test(p)))return null;
  const [h,p,s]=pieces,decode=x=>JSON.parse(Buffer.from(x,"base64url").toString("utf8"));
  const header=decode(h),claim=decode(p);
  if(header.alg!=="RS256"||typeof header.kid!=="string"||header.kid.length>150)return null;
  if(claim.iss!==issuer||claim.aud!==audience||claim.repository_id!=="1483188665"||claim.repository_owner_id!=="162807297"||
     claim.repository?.toLowerCase()!==repository.toLowerCase()||claim.ref!=="refs/heads/main"||claim.workflow_ref?.toLowerCase()!==workflow.toLowerCase()||
     !["schedule","workflow_dispatch","push"].includes(claim.event_name)||!Number.isFinite(claim.iat)||!Number.isFinite(claim.exp)||!Number.isFinite(claim.nbf)||
     claim.exp<=now||claim.nbf>now+10||claim.iat>now+10||claim.iat<now-900||claim.exp-claim.iat>900)return null;
  if(!loadKeys)loadKeys=async()=>{const response=await fetch(issuer+"/.well-known/jwks",{signal:AbortSignal.timeout(4000),redirect:"error"});if(!response.ok)throw Error("worker_jwks");return (await response.json()).keys};
  if(!keys||now>=keysUntil){keys=await loadKeys();keysUntil=now+300;}
  let key=keys.find(k=>k.kid===header.kid&&k.kty==="RSA");
  if(!key){keys=await loadKeys();keysUntil=now+300;key=keys.find(k=>k.kid===header.kid&&k.kty==="RSA")}
  if(!key||!verify("RSA-SHA256",Buffer.from(h+"."+p),createPublicKey({key,format:"jwk"}),Buffer.from(s,"base64url")))return null;
  if(typeof claim.sha!=="string"||!/^\p{ASCII}{40}$/u.test(claim.sha)||!/^[a-f0-9]{40}$/.test(claim.sha))return null;
  return {event:claim.event_name,sha:claim.sha};
 }catch{return null}
}

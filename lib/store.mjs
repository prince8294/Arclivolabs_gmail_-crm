
import { MongoClient } from 'mongodb';
let live;
export async function dataStore(uri){
 if(!live){const c=new MongoClient(uri,{serverSelectionTimeoutMS:4500,maxPoolSize:8});live=c.connect().catch(e=>{live=null;throw e})}
 const client=await live, db=client.db("arclivolabs_mail_crm");
 const fdb=name=>db.collection(name);
 const tz="Asia/Kolkata";
 const day=(ms)=>new Intl.DateTimeFormat("en-CA",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ms));
 return {
 async recordActivity(owner,kind,message,at){
  await db.collection("crm_activity").updateOne({_id:JSON.stringify([owner,kind,message])},{$setOnInsert:{owner,kind,at}},{upsert:true});
 },
 async overview(owner){
  const start=Date.parse(day(Date.now())+"T00:00:00+05:30")-29*86400000;
  const days=Array.from({length:30},(_,i)=>({date:day(start+i*86400000),sent:0,replies:0,leads:0}));
  const byDay=new Map(days.map(d=>[d.date,d]));
  const grouped=(field,more)=>[
   {$group:{_id:{date:{$dateToString:{date:{$toDate:field},format:"%Y-%m-%d",timezone:tz}},...more},n:{$sum:1}}}
  ];
  const timeMatch={$gte:start,$lt:start+30*86400000};
  const [events,leadDays,modernSends,history]=await Promise.all([
   db.collection("crm_activity").aggregate([{$match:{owner,at:timeMatch,kind:{$in:["sent","replies"]}}},...grouped("$at",{kind:"$kind"})]).toArray(),
   db.collection("leads").aggregate([{$match:{owner,created:timeMatch}},...grouped("$created",{})]).toArray(),
   db.collection("campaign_items").aggregate([{$match:{owner,status:"sent",sentAt:timeMatch}},...grouped("$sentAt",{})]).toArray(),
   db.collection("campaigns").aggregate([
    {$match:{owner}},{$sort:{created:-1}},{$limit:15},
    {$lookup:{from:"campaign_items",let:{campaign:"$id"},pipeline:[
      {$match:{owner,$expr:{$eq:["$campaign","$campaign"]}}},
      {$group:{_id:"$status",n:{$sum:1}}}
    ],as:"counts"}},
    {$project:{_id:0,id:1,subject:1,created:1,counts:1}}
   ]).toArray()
  ]);
  for(const { _id:{date,kind}, n } of events){const d=byDay.get(date);if(d)d[kind]+=n}
  for(const {_id:{date},n} of leadDays){const d=byDay.get(date);if(d)d.leads+=n}
  for(const {_id:{date},n} of modernSends){const d=byDay.get(date);if(d)d.sent+=n}
  const campaigns=history.map(x=>{
   const out={id:x.id,subject:x.subject,date:day(x.created),sent:0,skipped:0,failed:0,pending:0,uncertain:0};
   for(const {_id,n} of x.counts){const key=_id==="sending"?"uncertain":_id;if(["sent","skipped","failed","pending","uncertain"].includes(key))out[key]+=n;}
   return out;
  });
  return {days,campaigns};
 },
 async workerReady(owner){return fdb("crm_worker").findOne({_id:owner,okAt:{$gt:Date.now()-105*60000}},{projection:{_id:0,okAt:1}})},
 async noteWorker(owner){await fdb("crm_worker").updateOne({_id:owner},{$set:{okAt:Date.now()}},{upsert:true})},
 async claimScan(owner,now){
  return fdb("campaigns").findOneAndUpdate({owner,created:{$gte:now-60*86400000},$or:[{lastHourlyScanAt:{$exists:false}},{scanAfter:{$lte:now+90000}}]},{$set:{scanAfter:now+3600000,lastHourlyScanAt:now}},{sort:{lastHourlyScanAt:1,created:-1},projection:{_id:0,id:1},returnDocument:"after",includeResultMetadata:false});
 },
 async retryScan(owner,id){await fdb("campaigns").updateOne({owner,id},{$min:{scanAfter:Date.now()+20*60000}});},
 async queueOutbox(owner,entry){
  const id=JSON.stringify([owner,entry.id]),now=Date.now();
  try{const r=await fdb("campaign_outbox").updateOne({_id:id,owner,status:{$nin:["queued","running","finished","uncertain"]}},{$set:{...entry,owner,status:"queued",updatedAt:now,approvedAt:now,discardedAt:null},$unset:{manualPulseSha:"",startedAt:"",lease:"",lockUntil:"",stats:""},$setOnInsert:{createdAt:now}},{upsert:true});return !!(r.upsertedCount||r.modifiedCount);}
  catch(e){if(e.code===11000)return false;throw e}
 },
 async cancelOutbox(owner,id){
  const r=await fdb("campaign_outbox").updateOne({_id:JSON.stringify([owner,id]),owner,status:{$in:["queued","running"]}},{$set:{status:"cancelled",updatedAt:Date.now()}});
  return !!r.modifiedCount;
 },
 async readWorkerPulse(owner,sha){return fdb("campaign_outbox").findOne({owner,manualPulseSha:sha},{projection:{_id:0,status:1,plannedAt:1,lockUntil:1}})},
 async takeCampaignSlot(owner,now,gapMs,scheduled){
  const c=fdb("crm_send_rate");
  try{await c.updateOne({_id:owner},{$setOnInsert:{slots:[]}},{upsert:true});}catch(e){if(e.code!==11000)throw e;}
  const fresh={$filter:{input:{$ifNull:["$slots",[]]},as:"t",cond:{$gt:["$t",now-3600000]}}};
  // One atomic reservation shared by manual and scheduled campaign requests.
  // MongoDB clock prevents overlapping browser tabs or server instances from bypassing the gap.
  const clock={$toLong:"$$NOW"};
  const eligible=[{$lte:[{$ifNull:["$lastCampaignAttemptAt",0]},{$subtract:[clock,gapMs]}]}];
  if(scheduled)eligible.push({$lt:[{$size:fresh},10]});
  const patch={lastCampaignAttemptAt:clock};
  if(scheduled)patch.slots={$concatArrays:[fresh,[now]]};
  return !!await c.findOneAndUpdate({_id:owner,$expr:{$and:eligible}},[{$set:patch}],{projection:{_id:1},returnDocument:"after",includeResultMetadata:false});
 },
 async deferCampaignRecipient(owner,campaign,n){
  await fdb("campaign_items").updateOne({_id:JSON.stringify([owner,campaign,n]),owner,campaign,n,status:"sending"},{$set:{status:"pending"}});
 },
 async claimDueOutbox(owner,now,sha=null){
  const scope=sha?{manualPulseSha:sha}:{manualPulseSha:{$exists:false}};
  const unlocked={$or:[{lockUntil:{$exists:false}},{lockUntil:{$lte:now}}]};
  await fdb("campaign_outbox").updateMany({owner,...scope,status:{$in:["queued","running"]},$and:[unlocked,{$or:[{startedAt:{$exists:false},plannedAt:{$lt:now-2*3600000}},{startedAt:{$lt:now-8*3600000}}]}]},{$set:{status:"expired",updatedAt:now}});
  return fdb("campaign_outbox").findOneAndUpdate({owner,...scope,status:{$in:["queued","running"]},plannedAt:{$lte:now},...unlocked},[{$set:{status:"running",lockUntil:now+4*60000,updatedAt:now,startedAt:{$ifNull:["$startedAt",now]},lease:{$add:[{$ifNull:["$lease",0]},1]}}}],{sort:{plannedAt:1},returnDocument:"after",includeResultMetadata:false});
 },
 async outboxCanContinue(owner,id,lease){
  return !!await fdb("campaign_outbox").findOne({_id:JSON.stringify([owner,id]),owner,status:"running",lease},{projection:{_id:1}});
 },
 async finishOutbox(owner,id,lease,status,stats){
  await fdb("campaign_outbox").updateOne({_id:JSON.stringify([owner,id]),owner,status:"running",lease},{$set:{status,stats,lockUntil:0,updatedAt:Date.now()}});
 },
 async listOutbox(owner){return db.collection("campaign_outbox").find({owner,discardedAt:null},{projection:{_id:0,id:1,subject:1,count:1,plannedAt:1,status:1,stats:1}}).sort({updatedAt:-1}).limit(40).toArray()},
 async getOutbox(owner,id){return db.collection("campaign_outbox").findOne({_id:JSON.stringify([owner,id]),owner,discardedAt:null},{projection:{_id:0,owner:0,createdAt:0}})},
 async saveOutbox(owner,entry){
  const now=Date.now();
  try{const r=await fdb("campaign_outbox").updateOne({_id:JSON.stringify([owner,entry.id]),owner,status:{$nin:["queued","running","finished","uncertain"]}},{$set:{...entry,owner,status:"draft",updatedAt:now,discardedAt:null},$setOnInsert:{createdAt:now}},{upsert:true});return !!(r.upsertedCount||r.matchedCount);}
  catch(e){if(e.code===11000)return false;throw e}
 },
 async discardOutbox(owner,id){await db.collection("campaign_outbox").updateOne({_id:JSON.stringify([owner,id]),owner,discardedAt:null,status:{$nin:["queued","running"]}},{$set:{discardedAt:Date.now()}})},
 async recordDecision(owner,item){
  const key=JSON.stringify([item.campaign,item.recipient,item.reply]);
  await db.collection("campaign_decisions").updateOne({_id:JSON.stringify([owner,key]),owner},{$setOnInsert:{...item,id:key,owner,reviewedAt:null}},{upsert:true});
 },
 async readAiSettings(owner){
  return fdb("crm_ai_settings").findOne({_id:owner},{projection:{_id:0,sealed:1,disabled:1}});
 },
 async writeAiSettings(owner,sealed){
  const update=sealed?{$set:{sealed,disabled:false,updatedAt:Date.now()}}:{$set:{disabled:true,updatedAt:Date.now()},$unset:{sealed:""}};
  await fdb("crm_ai_settings").updateOne({_id:owner},update,{upsert:true});
 },
 async reserveAiTest(owner){
  try{return !!(await fdb("crm_ai_test").findOneAndUpdate({_id:owner,$or:[{at:{$lt:Date.now()-60000}},{at:{$exists:false}}]},{$set:{at:Date.now()}},{upsert:true,returnDocument:"after",includeResultMetadata:false}));}
  catch(e){if(e.code===11000)return false;throw e;}
 },
 async reserveChatAssistant(owner){
  try{return !!(await fdb("crm_chat_rate").findOneAndUpdate({_id:owner,$or:[{at:{$lt:Date.now()-20000}},{at:{$exists:false}}]},{$set:{at:Date.now()}},{upsert:true,returnDocument:"after",includeResultMetadata:false}));}
  catch(e){if(e.code===11000)return false;throw e;}
 },
 async influencerChatStats(owner,since){
  const sentWindow=since?{status:"sent",sentAt:{$gte:since}}:{status:"sent"};
  const [counts,checks,decisions]=await Promise.all([
   fdb("campaign_items").aggregate([
    {$match:{owner,status:"sent",...(since?{$or:[{sentAt:{$gte:since}},{replyAt:{$gte:since}}]}:{})}},
    {$facet:{
     totals:[{$group:{_id:null,sent:{$sum:{$cond:[{$and:[{$eq:["$status","sent"]},since?{$gte:["$sentAt",since]}:true]},1,0]}},replies:{$sum:{$cond:[{$and:[{$eq:["$status","sent"]},{$gt:["$replyAt",Math.max(0,since-1)]}]},1,0]}},repliedToSent:{$sum:{$cond:[{$and:[since?{$gte:["$sentAt",since]}:true,{$gt:["$replyAt",0]}]},1,0]}}}}],
     campaigns:[{$match:sentWindow},{$group:{_id:"$campaign",sent:{$sum:1},replied:{$sum:{$cond:[{$gt:["$replyAt",0]},1,0]}}}},{$sort:{replied:-1,sent:-1,_id:1}},{$limit:8},{$lookup:{from:"campaigns",let:{cid:"$_id"},pipeline:[{$match:{owner,$expr:{$eq:["$id","$cid"]}}},{$project:{_id:0,subject:1}}],as:"parent"}},{$project:{_id:0,id:"$_id",sent:1,replied:1,subject:{$arrayElemAt:["$parent.subject",0]}}}],
     replies:[{$match:{status:"sent",replyAt:{$gt:Math.max(0,since-1)}}},{$sort:{replyAt:-1}},{$limit:8},{$project:{_id:0,campaign:1,n:1,company:1,name:1,doNotContact:1}}]
    }}
   ]).next(),
   fdb("campaign_items").find({owner,status:"sent",verifiedAt:{$gt:0}},{projection:{_id:0,verifiedAt:1}}).sort({verifiedAt:-1}).limit(1).next(),
   fdb("campaign_decisions").find({owner,reviewedAt:null,kind:{$in:["Pricing","Terms","Delivery","Interested lead"]}},{projection:{_id:0,campaign:1,recipient:1,kind:1,brand:1}}).sort({at:-1}).limit(75).toArray()
  ]);
  return {counts:counts||{},checkedAt:checks?.verifiedAt||null,decisions};
 },
 async influencerReplies(owner){
  return fdb("campaign_items").aggregate([
   {$match:{owner,status:"sent",replyAt:{$gt:0},thread:{$type:"string"}}},{$sort:{replyAt:-1}},{$limit:100},
   {$lookup:{from:"campaigns",let:{cid:"$campaign"},pipeline:[{$match:{owner,$expr:{$eq:["$id","$cid"]}}},{$project:{_id:0,subject:1}}],as:"parent"}},
   {$project:{_id:0,campaign:1,n:1,thread:1,replyAt:1,company:1,name:1,email:1,stage:1,doNotContact:1,due:{$literal:null},subject:{$arrayElemAt:["$parent.subject",0]}}}
  ]).toArray();
 },
 async influencerContacts(owner,emails){
  const [sent,stopped]=await Promise.all([
   fdb("campaign_items").distinct("email",{owner,email:{$in:emails},status:{$in:["sent","sending","uncertain"]}}),
   fdb("suppressed").distinct("email",{owner,email:{$in:emails}})
  ]);return {previous:sent,blocked:stopped};
 },
 async influencerOverview(owner,since){
  const dates=key=>({$dateToString:{format:"%Y-%m-%d",date:{$convert:{input:key,to:"date",onError:null,onNull:null}},timezone:"Asia/Kolkata"}});
  const [counts,interest]=await Promise.all([
   fdb("campaign_items").aggregate([
    {$match:{owner,status:"sent",$or:[{sentAt:{$gte:since}},{replyAt:{$gte:since}}]}},
    {$facet:{
     sent:[{$match:{sentAt:{$gte:since}}},{$group:{_id:dates("$sentAt"),n:{$sum:1}}}],
     replies:[{$match:{replyAt:{$gte:since}}},{$group:{_id:dates("$replyAt"),n:{$sum:1}}}],
     byCampaign:[{$match:{sentAt:{$gte:since}}},{$group:{_id:"$campaign",sent:{$sum:1},replied:{$sum:{$cond:[{$gt:["$replyAt",0]},1,0]}}}},{$sort:{sent:-1,_id:1}},{$limit:12},{$lookup:{from:"campaigns",let:{cid:"$_id"},pipeline:[{$match:{owner,$expr:{$eq:["$id","$cid"]}}},{$project:{_id:0,subject:1}}],as:"parent"}},{$project:{_id:0,id:"$_id",sent:1,replied:1,subject:{$arrayElemAt:["$parent.subject",0]}}}],
     cohort:[{$match:{sentAt:{$gte:since}}},{$group:{_id:null,sent:{$sum:1},replied:{$sum:{$cond:[{$gt:["$replyAt",0]},1,0]}}}}]
    }}
   ]).next(),
   fdb("campaign_decisions").aggregate([{$match:{owner,at:{$gte:since},kind:"Interested lead"}},{$group:{_id:{$toLower:"$brand"}}},{$count:"n"}]).next()
  ]);
  return {...counts,interested:interest?.n||0};
 },
 async listDecisions(owner){return db.collection("campaign_decisions").find({owner,reviewedAt:null},{projection:{_id:0,id:1,campaign:1,recipient:1,kind:1,at:1,brand:1,subject:1,summary:1}}).sort({at:-1}).limit(75).toArray()},
 async reviewDecision(owner,key){await db.collection("campaign_decisions").updateOne({_id:JSON.stringify([owner,key]),owner,reviewedAt:null},{$set:{reviewedAt:Date.now()}})},
 async campaignRows(owner,campaign){
  const c=await db.collection("campaigns").findOne({owner,id:campaign},{projection:{_id:0,id:1,subject:1,created:1}});
  if(!c)return null;
  const recipients=await db.collection("campaign_items").find({owner,campaign},{projection:{_id:0,n:1,email:1,name:1,company:1,product:1,idea:1,status:1,sentAt:1,thread:1,message:1,replyAt:1,verifiedAt:1,doNotContact:1,decisionCheckedReply:1,stage:1}}).sort({n:1}).limit(50).toArray();
  const ids=recipients.filter(x=>x.thread).map(x=>JSON.stringify([owner,x.thread]));
  const leads=ids.length?await db.collection("leads").find({owner,_id:{$in:ids}},{projection:{_id:0,id:1,due:1,last_inbound:1}}).toArray():[];
  const duemap=new Map(leads.map(x=>[x.id,x.due]));
  return {...c,recipients:recipients.map(x=>({...x,due:duemap.get(x.thread)||null}))};
 },
 async saveBrandStage(owner,campaign,n,stage){
  const r=await db.collection("campaign_items").updateOne({_id:JSON.stringify([owner,campaign,n]),owner,campaign,n,status:"sent"},{$set:{stage}});
  return r.matchedCount===1;
 },
 async campaignRecipient(owner,campaign,n){
  return db.collection("campaign_items").findOne({_id:JSON.stringify([owner,campaign,n]),owner,campaign,n,status:"sent"},{projection:{_id:0,email:1,thread:1,message:1,doNotContact:1,company:1,product:1}});
 },
 async finishCampaignRecipient(owner,campaign,n,status,link){
  const data={status,...(status==="sent"?{sentAt:Date.now(),...(link||{})}:{})};
  await db.collection("campaign_items").updateOne({_id:JSON.stringify([owner,campaign,n]),owner,campaign,n,status:"sending"},{$set:data});
 },
 async campaignSentMessages(owner,thread){
  return db.collection("campaign_items").find({owner,thread,status:"sent"},{projection:{_id:0,message:1}}).sort({sentAt:-1}).limit(50).toArray();
 },
 async campaignCandidates(owner,email,subject){
  return db.collection("leads").find({owner,email,subject},{projection:{_id:0,id:1}}).limit(8).toArray();
 },
 async noteCampaignCheck(owner,campaign,n,result){
  await db.collection("campaign_items").updateOne({_id:JSON.stringify([owner,campaign,n]),owner,campaign,n,status:"sent"},
   {$max:{verifiedAt:result.verifiedAt,...(result.replyAt?{replyAt:result.replyAt}:{})},
    $set:{...(result.thread?{thread:result.thread,message:result.message,sentAt:result.sentAt}:{}),...(result.doNotContact?{doNotContact:true}:{}),...(result.decisionCheckedReply?{decisionCheckedReply:result.decisionCheckedReply}:{})}});
 },
 async noticeCampaignReply(owner,thread,inbound,at,doNotContact){
  const set={due:null,last_inbound:inbound,reply:1};
  if(doNotContact){await db.collection("leads").updateOne({_id:JSON.stringify([owner,thread]),owner},{$set:{due:null}})}
  await db.collection("leads").updateOne({_id:JSON.stringify([owner,thread]),owner,last_inbound:{$ne:inbound},$and:[{$or:[{last_inbound_at:{$exists:false}},{last_inbound_at:{$lt:at}}]},{$or:[{dueSetAt:{$lt:at}},{due:null},{dueSetAt:{$exists:false},updated:{$lt:at}}]}]},{$set:{...set,last_inbound_at:at}});
 },
 async createWorkspaceTicket(token,challenge,expires){
  const c=db.collection("workspace_tickets");
  await c.deleteMany({expires:{$lt:Date.now()}});
  await c.insertOne({_id:token,challenge,expires});
 },
 async consumeWorkspaceTicket(token,challenge,now){
  return !!await db.collection("workspace_tickets").findOneAndDelete({_id:token,challenge,expires:{$gt:now}});
 },
 prepare(sql){return {bind(...a){return binder(sql,a)}}},async batch(stmts){
 const session=client.startSession();try{return await session.withTransaction(async()=>{const results=[];for(const s of stmts)results.push(await s.run(session));return results;});}finally{await session.endSession()}
 }};
 function binder(sql,a){
 const f=(n,i=0)=>db.collection(n);
 const id=(...r)=>JSON.stringify(r);
 const changes=n=>({meta:{changes:n}});
 const put=async(c,k,fields,session,only=false)=>{
   const spec=only?{$setOnInsert:fields}:{$set:fields};const r=await c.updateOne({_id:k},spec,{upsert:true,session});return changes(r.upsertedCount+r.modifiedCount);
 };
 return {async first(){
 const [u,x,y]=a;
 if(sql.startsWith("SELECT client_id"))return f("gmail_config").findOne({_id:u},{projection:{_id:0}});
 if(sql.startsWith("SELECT owner FROM account"))return f("account").findOne({_id:u},{projection:{_id:0,owner:1}});
 if(sql.startsWith("SELECT refresh"))return f("account").findOne({_id:u},{projection:{_id:0,refresh:1}});
 if(sql.startsWith("SELECT body FROM drafts"))return f("drafts").findOne({_id:id(u,x)},{projection:{_id:0,body:1}});
 if(sql.startsWith("SELECT gmail_id FROM drafts"))return f("drafts").findOne({_id:id(u,x)},{projection:{_id:0,gmail_id:1}});
 if(sql.includes("FROM suppressed")&&x!==undefined)return f("suppressed").findOne({_id:id(u,x)},{projection:{_id:0,email:1}});
 if(sql.startsWith("SELECT subject,body FROM campaigns"))return f("campaigns").findOne({_id:id(u,x)},{projection:{_id:0,subject:1,body:1,scheduled:1}});
 if(sql.startsWith("DELETE FROM oauth_pending")&&sql.includes("RETURNING"))return f("oauth_pending").findOneAndDelete({_id:u,owner:x,expires:{$gt:y}},{projection:{_id:0,verifier:1}});
 throw Error("Unsupported storage read.");
 },async all(){
 const [u,x]=a;
 if(sql.includes("FROM leads")){const rows=await f("leads").find({owner:u},{projection:{_id:0,owner:0}}).sort({updated:-1}).limit(240).toArray();return {results:rows.map(({sender,...r})=>({...r,from:sender}))}}
 if(sql.includes("FROM suppressed"))return {results:await f("suppressed").find({owner:u},{projection:{_id:0,email:1}}).toArray()};
 if(sql.includes("COUNT(*)"))return {results:await f("campaign_items").aggregate([{$match:{owner:u,campaign:x}},{$group:{_id:"$status",n:{$sum:1}}},{$project:{_id:0,status:"$_id",n:1}}]).toArray()};
 if(sql.includes("FROM campaign_items"))return {results:await f("campaign_items").find({owner:u,campaign:x,status:"pending"},{projection:{_id:0,n:1,email:1,name:1,company:1,product:1,idea:1}}).sort({n:1}).limit(5).toArray()};
 throw Error("Unsupported storage query.");
 },async run(session){
 const [u,x,y,z,v,k,l,product,idea,notes]=a;
 if(sql.startsWith("DELETE FROM oauth_pending"))return changes((await f("oauth_pending").deleteMany({expires:{$lt:u}},{session})).deletedCount);
 if(sql.startsWith("INSERT INTO oauth_pending"))return put(f("oauth_pending"),u,{owner:x,verifier:y,expires:z},session,true);
 if(sql.startsWith("INSERT INTO gmail_config"))return put(f("gmail_config"),u,{client_id:x,client_secret:y},session);
 if(sql.startsWith("DELETE FROM account"))return changes((await f("account").deleteOne({_id:u},{session})).deletedCount);
 if(sql.startsWith("INSERT INTO account"))return put(f("account"),u,{owner:u,refresh:x},session);
 if(sql.startsWith("INSERT OR IGNORE INTO suppressed"))return put(f("suppressed"),id(u,x),{owner:u,email:x},session,true);
 if(sql.startsWith("INSERT INTO drafts"))return put(f("drafts"),id(u,x),{owner:u,thread:x,gmail_id:y,body:z},session);
 if(sql.startsWith("INSERT OR IGNORE INTO send_log"))return put(f("send_log"),id(u,x),{owner:u,id:x,created:y},session,true);
 if(sql.startsWith("INSERT INTO leads")){const r=await f("leads").updateOne({_id:id(u,x)},{$set:{email:y,subject:z,sender:v,updated:l},$setOnInsert:{owner:u,id:x,last_inbound:k||"",due:null,reply:0,created:l}},{upsert:true,session});return changes(r.upsertedCount+r.modifiedCount);}
 if(sql.startsWith("INSERT OR IGNORE INTO leads"))return put(f("leads"),id(u,x),{owner:u,id:x,email:y,subject:z,sender:v,last_inbound:"",due:null,reply:0,updated:k,created:k},session,true);
 if(sql.startsWith("UPDATE leads SET due=NULL, reply=1"))return changes((await f("leads").updateOne({_id:id(y,z)},{$set:{due:null,reply:1,last_inbound:u,updated:x}},{session})).modifiedCount);
 if(sql.startsWith("UPDATE leads SET due=?, last_inbound="))return changes((await f("leads").updateOne({_id:id(y,z)},{$set:{due:u,last_inbound:x,reply:0,dueSetAt:Date.now()}},{session})).modifiedCount);
 if(sql.startsWith("UPDATE leads SET reply=0,"))return changes((await f("leads").updateOne({_id:id(x,y)},{$set:{reply:0,last_inbound:u}},{session})).modifiedCount);
 if(sql.startsWith("UPDATE leads SET due=NULL"))return changes((await f("leads").updateOne({_id:id(u,x)},{$set:{due:null}},{session})).modifiedCount);
 if(sql.startsWith("INSERT OR IGNORE INTO campaigns"))return put(f("campaigns"),id(u,x),{owner:u,id:x,subject:y,body:z,created:v,scheduled:k===true,scanAfter:v},session,true);
 if(sql.startsWith("INSERT OR IGNORE INTO campaign_items"))return put(f("campaign_items"),id(u,x,y),{owner:u,campaign:x,n:y,email:z,name:v,company:k,status:l,product:product||"",idea:idea||"",notes:notes||""},session,true);
 if(sql.startsWith("UPDATE campaign_items SET status='sending'"))return changes((await f("campaign_items").updateOne({_id:id(u,x,y),status:"pending"},{$set:{status:"sending"}},{session})).modifiedCount);
 if(sql.startsWith("UPDATE campaign_items SET status=?"))return changes((await f("campaign_items").updateOne({_id:id(x,y,z)},{$set:{status:u,...(u==="sent"?{sentAt:Date.now()}:{})}},{session})).modifiedCount);
 throw Error("Unsupported storage write.");
 }};
 }
}

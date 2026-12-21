// WATOGET real-time server (UNTESTED reference implementation).
// Setup: npm i express socket.io jsonwebtoken ; set JWT_SECRET and ORIGIN ; node watoget-server.js
// Serve behind HTTPS (required for microphones). Replace the Maps with PostgreSQL/Supabase for persistence.
const express=require("express"),http=require("http"),{Server}=require("socket.io"),jwt=require("jsonwebtoken"),crypto=require("crypto");
const SECRET=process.env.JWT_SECRET;if(!SECRET)throw new Error("Set JWT_SECRET");
const app=express(),srv=http.createServer(app),io=new Server(srv,{cors:{origin:process.env.ORIGIN||true}});
app.use(express.json({limit:"300kb"}));
app.use(express.static(require("path").join(__dirname,"..","public"))); // serves the WATOGET frontend over the same origin/HTTPS
const users=new Map(),rooms=new Map(),hits=new Map(),id=()=>crypto.randomBytes(9).toString("base64url");
const hash=(p,s)=>crypto.scryptSync(p,s,32).toString("hex");
const limit=(req,res,next)=>{const k=req.ip,n=(hits.get(k)||0)+1;hits.set(k,n);setTimeout(()=>hits.set(k,(hits.get(k)||1)-1),60000);n>60?res.status(429).json({error:"Too many requests"}):next()};
const auth=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||"").replace("Bearer ",""),SECRET);next()}catch{res.status(401).json({error:"Sign in required"})}};
const pub=r=>({id:r.id,name:r.name,code:r.code,hostId:r.hostId,controllerId:r.controllerId,ended:r.ended,members:[...r.members]});
app.post("/api/register",limit,(req,res)=>{const{email,name,password}=req.body||{};if(!/^\S+@\S+\.\S+$/.test(email||"")||!name||name.length>20||(password||"").length<8)return res.status(400).json({error:"Invalid input"});
if(users.has(email))return res.status(409).json({error:"Email already registered"});const salt=id(),u={id:id(),email,name,salt,h:hash(password,salt),seen:false,bio:"",avatar:null};users.set(email,u);res.json({token:jwt.sign({id:u.id,email},SECRET,{expiresIn:"7d"}),firstTime:true,name})});
app.post("/api/login",limit,(req,res)=>{const u=users.get((req.body||{}).email);if(!u||u.h!==hash(req.body.password||"",u.salt))return res.status(401).json({error:"Wrong email or password"});const first=!u.seen;u.seen=true;res.json({token:jwt.sign({id:u.id,email:u.email},SECRET,{expiresIn:"7d"}),firstTime:first,name:u.name})});
app.patch("/api/profile",auth,(req,res)=>{const u=users.get(req.user.email),{name,bio,avatar}=req.body||{};if(name&&(name.length<2||name.length>20))return res.status(400).json({error:"Bad username"});if(name)u.name=name;if(typeof bio=="string")u.bio=bio.slice(0,80);if(avatar&&avatar.length<200000)u.avatar=avatar;res.json({name:u.name,bio:u.bio,avatar:u.avatar})});
app.post("/api/rooms",auth,(req,res)=>{const r={id:id(),name:String(req.body.name||"Room").slice(0,40),code:crypto.randomBytes(4).toString("hex").toUpperCase(),hostId:req.user.id,controllerId:null,ended:false,members:new Set([req.user.id]),kicked:new Set(),pw:req.body.password?hash(req.body.password,"room"):null};rooms.set(r.code,r);res.json(pub(r))});
app.delete("/api/rooms/:code",auth,(req,res)=>{const r=rooms.get(req.params.code);if(!r)return res.sendStatus(404);if(r.hostId!==req.user.id)return res.status(403).json({error:"Only the creator can delete this room"});io.to(r.code).emit("room:ended");rooms.delete(r.code);res.sendStatus(204)});
io.use((s,next)=>{try{s.user=jwt.verify(s.handshake.auth.token,SECRET);next()}catch{next(new Error("auth"))}});
io.on("connection",s=>{let R=null;const host=()=>R&&R.hostId===s.user.id,canCtl=()=>R&&(host()||R.controllerId===s.user.id);
s.on("join",({code,password},ack)=>{const r=rooms.get(code);if(!r||r.ended)return ack?.({error:"Room not found or ended"});if(r.kicked.has(s.user.id))return ack?.({error:"Removed"});if(r.pw&&!r.members.has(s.user.id)&&r.pw!==hash(password||"","room"))return ack?.({error:"Wrong password"});
r.members.add(s.user.id);R=r;s.join(code);s.to(code).emit("member:joined",s.user.id);ack?.({room:pub(r)})});
s.on("playback",p=>{if(!canCtl())return s.emit("denied","Only the admin or the chosen member can control playback");s.to(R.code).emit("playback",{t:+p.t||0,paused:!!p.paused,rate:+p.rate||1,by:s.user.id})}); // SERVER-SIDE AUTHORIZATION
s.on("give_control",uid=>{if(!host()||!R.members.has(uid))return;R.controllerId=uid;io.to(R.code).emit("control",uid)});
s.on("revoke_control",()=>{if(!host())return;R.controllerId=null;io.to(R.code).emit("control",null)});
s.on("end_room",()=>{if(!host())return;R.ended=true;io.to(R.code).emit("room:ended")});
s.on("kick",uid=>{if(!host()||uid===s.user.id)return;R.kicked.add(uid);R.members.delete(uid);io.to(R.code).emit("kicked",uid)});
s.on("chat",x=>{if(R)io.to(R.code).emit("chat",{by:s.user.id,x:String(x).slice(0,300),ts:Date.now()})});
s.on("reaction",e=>{if(R)io.to(R.code).emit("reaction",{by:s.user.id,e:String(e).slice(0,8)})});
s.on("signal",({to,data})=>{if(!R)return;for(const[,o]of io.sockets.sockets)if(o.user.id===to&&o.rooms.has(R.code))o.emit("signal",{from:s.user.id,data})}); // WebRTC offer/answer/ICE relay
s.on("disconnect",()=>{if(R)s.to(R.code).emit("member:left",s.user.id)})});

// ===== LIVE ROOMS (UNTESTED): join requests, roles, XP, ranking, follows, reports. Same io/jwt as above. =====
// For real audio/video at scale put LiveKit (or another SFU) behind this; mint LiveKit tokens here only for accepted members.
const live=new Map(),follows=new Map(),reports=[],MSTONES=[100,500,1000,2000,5000,10000];
const lrole=(r,id)=>r.hostId===id?"host":r.adminId===id?"admin":r.members.has(id)?"member":"none",lmod=(r,id)=>["host","admin"].includes(lrole(r,id));
const lpub=r=>({id:r.id,title:r.title,cat:r.cat,lang:r.lang,cast:r.cast,desc:r.desc,hostId:r.hostId,xp:r.xp,viewers:r.viewers.size,live:!r.ended});
const rank=()=>[...live.values()].filter(r=>!r.ended&&r.xp>=1000&&r.xpBy.size>=3).sort((a,b)=>b.xp-a.xp); // fraud rule: 3+ distinct contributors
const toUser=(uid,ev,d)=>{for(const[,s]of io.sockets.sockets)if(s.user.id===uid)s.emit(ev,d)};
app.post("/api/live",auth,(req,res)=>{const b=req.body||{};if(!["anime","movies","series"].includes(b.cat)||!b.title)return res.status(400).json({error:"Invalid"});const r={id:id(),title:String(b.title).slice(0,60),cat:b.cat,lang:b.lang,cast:b.cast,desc:String(b.desc||"").slice(0,240),hostId:req.user.id,adminId:null,members:new Set([req.user.id]),pending:new Set(),kicked:new Set(),muted:new Set(),viewers:new Set(),xp:0,xpBy:new Map(),ms:new Set(),top1:false,ended:false};live.set(r.id,r);res.json(lpub(r))});
app.get("/api/live",auth,(req,res)=>res.json({rooms:[...live.values()].map(lpub),ranking:rank().map(r=>r.id)}));
app.post("/api/follow/:uid",auth,(req,res)=>{const s=follows.get(req.user.id)||new Set();s.has(req.params.uid)?s.delete(req.params.uid):s.add(req.params.uid);follows.set(req.user.id,s);res.json({following:s.has(req.params.uid)})}); // a Set prevents duplicate follows
app.post("/api/report",auth,(req,res)=>{const{roomId,targetId,reason,text}=req.body||{};reports.push({id:id(),roomId,targetId,by:req.user.id,reason:String(reason).slice(0,40),text:String(text||"").slice(0,200),status:"open",ts:Date.now()});res.sendStatus(201)});
io.on("connection",s=>{let L=null;const need=f=>(...a)=>{if(!L)return;f(...a)};
s.on("live:join",(rid,ack)=>{const r=live.get(rid);if(!r||r.ended)return ack?.({error:"Not live"});if(r.kicked.has(s.user.id))return ack?.({error:"Removed"});
 if(lrole(r,s.user.id)==="none"){r.pending.add(s.user.id);toUser(r.hostId,"live:request",{roomId:rid,userId:s.user.id});if(r.adminId)toUser(r.adminId,"live:request",{roomId:rid,userId:s.user.id});return ack?.({pending:true})}
 L=r;s.join("L"+rid);r.viewers.add(s.user.id);io.to("L"+rid).emit("live:viewers",r.viewers.size);ack?.({ok:true})});
s.on("live:answer",(rid,uid,ok)=>{const r=live.get(rid);if(!r||!lmod(r,s.user.id)||!r.pending.delete(uid))return;if(ok)r.members.add(uid);toUser(uid,"live:answer",{roomId:rid,ok})});
s.on("live:xp",need(()=>{const r=L,u=s.user.id;if(lmod(r,u)||r.muted.has(u))return;const now=Date.now();if(now-(s.lastXp||0)<800)return;if((r.xpBy.get(u)||0)>=500)return;s.lastXp=now; // rate limit + per-user cap
 r.xp++;r.xpBy.set(u,(r.xpBy.get(u)||0)+1);io.to("L"+r.id).emit("live:xp",r.xp);for(const m of MSTONES)if(r.xp>=m&&!r.ms.has(m)){r.ms.add(m);toUser(r.hostId,"notify",{type:"milestone",xp:m,title:r.title})}
 const t=rank()[0];if(t&&!t.top1){t.top1=true;toUser(t.hostId,"notify",{type:"top1",title:t.title})}}));
s.on("live:kick",need(uid=>{const r=L;if(!lmod(r,s.user.id)||uid===r.hostId||(lrole(r,s.user.id)==="admin"&&lrole(r,uid)!=="member"))return;r.members.delete(uid);r.kicked.add(uid);r.viewers.delete(uid);toUser(uid,"live:kicked",{roomId:r.id})}));
s.on("live:mute",need((uid,on)=>{if(!lmod(L,s.user.id)||uid===L.hostId)return;on?L.muted.add(uid):L.muted.delete(uid)}));
s.on("live:admin",need(uid=>{if(L.hostId!==s.user.id)return;if(uid&&!L.members.has(uid))return;const old=L.adminId;L.adminId=uid||null;if(old)toUser(old,"notify",{type:"admin_removed"});if(uid)toUser(uid,"notify",{type:"admin_appointed",title:L.title})})); // only the host appoints/removes
s.on("live:playback",need(p=>{if(!lmod(L,s.user.id))return s.emit("denied","Only admins control playback");s.to("L"+L.id).emit("live:playback",p)}));
s.on("live:chat",need(x=>{if(L.muted.has(s.user.id)||!L.members.has(s.user.id))return;const now=Date.now();s.msgs=(s.msgs||[]).filter(t=>now-t<10000);if(s.msgs.length>=5)return;s.msgs.push(now);io.to("L"+L.id).emit("live:chat",{by:s.user.id,x:String(x).slice(0,200),ts:now})}));
s.on("live:end",need(()=>{if(L.hostId!==s.user.id)return;L.ended=true;io.to("L"+L.id).emit("live:ended")}));});

// ===== v6 (UNTESTED): catalog, private rooms, platform linking =====
// Trending posters/metadata: proxy TMDB (free API key, set TMDB_KEY). Show TMDB attribution in the UI as their terms require.
app.get("/api/trending/:type",auth,async(req,res)=>{try{const t=["movie","tv"].includes(req.params.type)?req.params.type:"movie",r=await fetch(`https://api.themoviedb.org/3/trending/${t}/week?api_key=${process.env.TMDB_KEY}`);res.json((await r.json()).results.map(x=>({id:x.id,title:x.title||x.name,poster:x.poster_path&&"https://image.tmdb.org/t/p/w342"+x.poster_path,overview:x.overview})))}catch{res.status(502).json({error:"Catalog provider unavailable"})}});
// Sports fixtures: call a licensed provider (API-Football, CricAPI, ...) here and cache; never label a discussion room as an official broadcast.
// Platform linking: only YouTube offers app OAuth (Google OAuth 2.0 + YouTube Data API v3). Netflix, Disney+, Apple TV, MX Player and Prime have no public sign-in for third parties, so WATOGET opens them and syncs with a countdown.
const priv=new Map(); // code -> {hostId,invited:Set,token,pwHash,members:Set}
app.post("/api/private",auth,(req,res)=>{const code=crypto.randomBytes(4).toString("hex").toUpperCase(),token=crypto.randomBytes(8).toString("hex");priv.set(code,{hostId:req.user.id,invited:new Set(),token,pwHash:req.body.password?hash(req.body.password,code):null,members:new Set([req.user.id]),name:String(req.body.name||"Room").slice(0,60)});res.json({code,token})});
app.post("/api/private/:code/invite",auth,(req,res)=>{const r=priv.get(req.params.code);if(!r||r.hostId!==req.user.id)return res.sendStatus(403);(req.body.userIds||[]).forEach(u=>r.invited.add(u));res.sendStatus(204)});
app.post("/api/private/:code/join",auth,(req,res)=>{const r=priv.get(req.params.code),u=req.user.id;if(!r)return res.sendStatus(404);const ok=r.members.has(u)||r.invited.has(u)||req.body.token===r.token||(r.pwHash&&r.pwHash===hash(req.body.password||"",req.params.code));if(!ok)return res.status(403).json({error:"Invitation required"});r.members.add(u);res.sendStatus(204)}); // private rooms never appear in /api/live

// ===== v7 (UNTESTED): scheduled TMDB catalog with caching + rate limiting. Needs TMDB_KEY (free key at themoviedb.org). =====
// Serves real posters, overviews, genres, release dates, languages, official trailers and watch-provider availability (JustWatch data via TMDB; show TMDB attribution).
const REGION=process.env.REGION||"US",IMG="https://image.tmdb.org/t/p/",cat={ts:0,items:[],upcoming:[]},sleep=ms=>new Promise(r=>setTimeout(r,ms));
/* Phase 0: resilient catalog. A failing list, detail, trailer or provider call no longer discards the whole catalog. */
const tkey=()=>(process.env.TMDB_KEY||"").trim();
// A v3 API key is sent as ?api_key=; a v4 "API Read Access Token" (long JWT) is sent as a Bearer header. Both work.
const tmdb=async(p,tries=3)=>{const k=tkey(),v4=k.length>40,url=`https://api.themoviedb.org/3${p}${v4?"":(p.includes("?")?"&":"?")+"api_key="+encodeURIComponent(k)}`,headers=v4?{Authorization:"Bearer "+k,accept:"application/json"}:{accept:"application/json"};
 for(let i=1;;i++){let r;try{r=await fetch(url,{headers,signal:AbortSignal.timeout(8000)})}catch(e){if(i>=tries)throw e;await sleep(500*i);continue}
  if(r.ok)return r.json();
  if((r.status===429||r.status>=500)&&i<tries){const ra=+(r.headers&&r.headers.get("retry-after"))||0;await sleep(Math.max(ra*1000,500*i));continue}
  throw new Error("TMDB "+r.status+" "+p)}};
const lite=(x,c)=>({id:x.id,t:x.title||x.name||"",c,g:"",d:(x.overview||"").slice(0,240),poster:x.poster_path?IMG+"w342"+x.poster_path:null,backdrop:x.backdrop_path?IMG+"w780"+x.backdrop_path:null,rel:x.release_date||x.first_air_date||"",langs:[],trailer:undefined,prov:[]});
async function enrich(x,kind,c){await sleep(350); // ~3 req/s keeps well under TMDB's rate limit
 const base=lite(x,c);let d;try{d=await tmdb(`/${kind}/${x.id}`)}catch(e){console.error("catalog detail failed",kind,x.id,e.message||e);return base} // keep the list-level title and poster
 const opt=async p=>{try{return await tmdb(p)}catch(e){console.error("catalog optional call failed",p,e.message||e);return{}}};
 const[v,w]=await Promise.all([opt(`/${kind}/${x.id}/videos`),opt(`/${kind}/${x.id}/watch/providers`)]),reg=(w.results||{})[REGION]||{},yt=(v.results||[]).filter(y=>y.site==="YouTube"&&y.type==="Trailer"),tr=yt.find(y=>y.official)||yt[0];
 return{id:x.id,t:d.title||d.name||base.t,c,g:(d.genres||[]).map(g=>g.name).join(" · "),d:(d.overview||x.overview||"").slice(0,240),poster:d.poster_path?IMG+"w342"+d.poster_path:base.poster,backdrop:d.backdrop_path?IMG+"w780"+d.backdrop_path:base.backdrop,rel:d.release_date||d.first_air_date||"",langs:(d.spoken_languages||[]).map(l=>l.english_name),trailer:tr&&tr.key,prov:(reg.flatrate||[]).map(p=>({n:p.provider_name,link:reg.link}))}}
let refreshing=false;
async function refreshCatalog(){if(refreshing)return;refreshing=true;try{
 const list=async(p,n,f)=>{try{const r=(await tmdb(p)).results||[];return(f?r.filter(f):r).slice(0,n)}catch(e){console.error("catalog list failed",p,e.message||e);return[]}},
 one=async(x,kind,c)=>{try{return await enrich(x,kind,c)}catch(e){console.error("catalog item failed",kind,x&&x.id,e.message||e);return null}},
 anime=await list("/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc",8),mv=await list("/trending/movie/week",8),tv=await list("/trending/tv/week",8,x=>!(x.genre_ids||[]).includes(16)),up=await list("/movie/upcoming",8),items=[],upcoming=[];
 for(const x of anime)items.push(await one(x,"tv","anime"));for(const x of mv)items.push(await one(x,"movie","movies"));for(const x of tv)items.push(await one(x,"tv","series"));for(const x of up)upcoming.push(await one(x,"movie","movies"));
 const okI=items.filter(Boolean),okU=upcoming.filter(Boolean);
 if(okI.length){cat.items=okI;cat.upcoming=okU;cat.ts=Date.now()}else console.error("catalog refresh produced no items; keeping previous data")
}catch(e){console.error("catalog refresh failed",e)}finally{refreshing=false}}
// first build runs now; refresh every 6 hours, or retry after 60 seconds while the catalog is still empty
if(tkey()){const run=async()=>{await refreshCatalog();setTimeout(run,cat.items.length?6*36e5:6e4)};run()}
app.get("/api/catalog",(req,res)=>{res.set("Access-Control-Allow-Origin",process.env.ORIGIN||"*");
 if(!tkey())return res.status(501).json({error:"Catalog disabled: TMDB_KEY is not set on the server"});
 if(!cat.items.length){res.set("Retry-After","5");return res.status(503).json({error:"Catalog not ready",retry:true})}
 res.set("Cache-Control","public, max-age=300");res.json(cat)});
srv.listen(process.env.PORT||3000);

const TelegramBot = require("node-telegram-bot-api");
const express = require("express");
const { Pool } = require("pg");
const crypto = require("crypto");

const required=["BOT_TOKEN","ADMIN_ID","DATABASE_URL","PUBLIC_URL"];
for(const k of required){if(!process.env[k]) throw new Error(`Missing environment variable: ${k}`);}
const ADMIN_ID=String(process.env.ADMIN_ID);
const PUBLIC_URL=process.env.PUBLIC_URL.replace(/\/+$/,"");
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
const bot=new TelegramBot(process.env.BOT_TOKEN,{polling:true});
const app=express();
app.use(express.json({limit:"2mb"}));

async function init(){
 await pool.query(`CREATE TABLE IF NOT EXISTS customers(
 code VARCHAR(6) PRIMARY KEY, name TEXT NOT NULL, telegram_id TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
 blocked BOOLEAN NOT NULL DEFAULT FALSE
 )`);
 await pool.query(`CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)`);
 await pool.query(`CREATE TABLE IF NOT EXISTS user_state(telegram_id TEXT PRIMARY KEY,state TEXT NOT NULL,data JSONB NOT NULL DEFAULT '{}'::jsonb)`);
}
const isAdmin=id=>String(id)===ADMIN_ID;
const mainKeyboard=(admin)=>({reply_markup:{keyboard:[
 [{text:"🆔 Create ID"},{text:"♻️ Renew ID"}],
 [{text:"💰 Balance"},{text:"📋 My Customers"}],
 [{text:"📅 Expired IDs"}],
 ...(admin?[[{text:"📤 Upload Playlist (Admin)"},{text:"🛠 Admin"}]]:[])
],resize_keyboard:true}});
async function setState(id,state,data={}){await pool.query(`INSERT INTO user_state(telegram_id,state,data) VALUES($1,$2,$3) ON CONFLICT(telegram_id) DO UPDATE SET state=EXCLUDED.state,data=EXCLUDED.data`,[String(id),state,JSON.stringify(data)]);}
async function getState(id){const r=await pool.query("SELECT state,data FROM user_state WHERE telegram_id=$1",[String(id)]);return r.rows[0]||null;}
async function clearState(id){await pool.query("DELETE FROM user_state WHERE telegram_id=$1",[String(id)]);}
function dateString(d){return new Date(d).toISOString().slice(0,10);}
async function makeCode(){for(let i=0;i<30;i++){const c=String(crypto.randomInt(100000,1000000));const r=await pool.query("SELECT 1 FROM customers WHERE code=$1",[c]);if(!r.rowCount)return c;}throw new Error("Could not generate unique code");}
async function playlistPresent(){const r=await pool.query("SELECT value FROM settings WHERE key='master_playlist'");return !!r.rowCount;}
bot.onText(/\/start/,async msg=>{
 await clearState(msg.from.id);
 await bot.sendMessage(msg.chat.id,`Welcome ULTRA TV PROVIDER\nTelegram ID: ${msg.from.id}\nBalance: 0\n\nPilih fungsi di menu.`,mainKeyboard(isAdmin(msg.from.id)));
});
bot.on("message",async msg=>{
 if(!msg.text || msg.text.startsWith("/start")) return;
 const id=msg.from.id, chat=msg.chat.id, text=msg.text.trim(), admin=isAdmin(id);
 try{
  const st=await getState(id);
  if(st){
   if(st.state==="create_name"){
    const {months}=st.data;
    const code=await makeCode();
    const exp=new Date(); exp.setMonth(exp.getMonth()+Number(months));
    await pool.query("INSERT INTO customers(code,name,telegram_id,expires_at) VALUES($1,$2,$3,$4)",[code,text,String(id),exp]);
    await clearState(id);
    const link=`${PUBLIC_URL}/playlist/${code}.m3u`;
    await bot.sendMessage(chat,`🌐 ULTRA TV PROVIDER\n\nUsername : ${code}\nLink : ${link}\nExpired on : ${dateString(exp)}\n\n${GUIDE}`,mainKeyboard(admin));
    return;
   }
   if(st.state==="renew_code"){
    const code=text.replace(/\D/g,"");
    const r=await pool.query("SELECT * FROM customers WHERE code=$1",[code]);
    if(!r.rowCount){await bot.sendMessage(chat,"Kod tidak ditemui. Masukkan kod 6 angka yang sah.");return;}
    const months=Number(st.data.months);
    const old=new Date(r.rows[0].expires_at), now=new Date();
    const from=old>now?old:now; from.setMonth(from.getMonth()+months);
    await pool.query("UPDATE customers SET expires_at=$1,blocked=FALSE WHERE code=$2",[from,code]);
    await clearState(id);
    await bot.sendMessage(chat,`✅ ID diperbaharui\nUsername : ${code}\nLink : ${PUBLIC_URL}/playlist/${code}.m3u\nExpired on : ${dateString(from)}`,mainKeyboard(admin));return;
   }
   if(st.state==="upload_playlist" && admin){
    if(!msg.document){await bot.sendMessage(chat,"Sila hantar fail .m3u sebagai dokumen.");return;}
    const file=await bot.getFile(msg.document.file_id);
    const url=`https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
    const response=await fetch(url);
    if(!response.ok) throw new Error("Telegram file download failed");
    const content=await response.text();
    if(!content.trim().startsWith("#EXTM3U")){await bot.sendMessage(chat,"Fail ini tidak nampak seperti M3U (#EXTM3U). Cuba fail playlist yang sah.");return;}
    await pool.query("INSERT INTO settings(key,value) VALUES('master_playlist',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[content]);
    await clearState(id);
    await bot.sendMessage(chat,`✅ Playlist utama disimpan (${content.length} aksara). URL pelanggan akan menggunakan gateway bot ini.`,mainKeyboard(true));return;
   }
  }
  if(text==="🆔 Create ID"){
   if(!await playlistPresent()){await bot.sendMessage(chat,"⚠️ Admin perlu upload playlist utama dahulu.");return;}
   await bot.sendMessage(chat,"Pilih tempoh langganan:",{reply_markup:{inline_keyboard:[[1,3,6,12].map(m=>({text:`${m} bulan`,callback_data:`create:${m}`}))]}});
  } else if(text==="♻️ Renew ID"){
   await bot.sendMessage(chat,"Pilih tempoh renewal:",{reply_markup:{inline_keyboard:[[1,3,6,12].map(m=>({text:`${m} bulan`,callback_data:`renew:${m}`}))]}});
  } else if(text==="💰 Balance"){
   await bot.sendMessage(chat,"Balance: 0\nSistem kredit reseller belum diaktifkan.",mainKeyboard(admin));
  } else if(text==="📋 My Customers"){
   const r=await pool.query("SELECT code,name,expires_at,blocked FROM customers WHERE telegram_id=$1 ORDER BY created_at DESC LIMIT 50",[String(id)]);
   await bot.sendMessage(chat,r.rowCount?r.rows.map(x=>`${x.code} • ${x.name} • ${dateString(x.expires_at)} • ${x.blocked?"BLOCKED":"ACTIVE"}`).join("\n"):"Tiada pelanggan direkodkan.",mainKeyboard(admin));
  } else if(text==="📅 Expired IDs"){
   const r=await pool.query("SELECT code,name,expires_at FROM customers WHERE expires_at<=NOW() ORDER BY expires_at DESC LIMIT 50");
   await bot.sendMessage(chat,r.rowCount?r.rows.map(x=>`${x.code} • ${x.name} • ${dateString(x.expires_at)}`).join("\n"):"Tiada ID luput.",mainKeyboard(admin));
  } else if(text==="📤 Upload Playlist (Admin)" && admin){
   await setState(id,"upload_playlist"); await bot.sendMessage(chat,"Hantar fail M3U sebagai dokumen. Ini akan menggantikan playlist utama yang tersimpan.");
  } else if(text==="🛠 Admin" && admin){
   const r=await pool.query("SELECT COUNT(*)::int n FROM customers");
   await bot.sendMessage(chat,`Admin dashboard ringkas\nJumlah pelanggan: ${r.rows[0].n}\nGunakan Upload Playlist (Admin) untuk kemas kini playlist.`,mainKeyboard(true));
  } else if(text==="🆔 Create ID" && !admin){ /* handled above */ }
 }catch(e){console.error(e);await bot.sendMessage(chat,`Ralat: ${e.message}`);}
});
bot.on("callback_query",async q=>{
 try{
  const [action,months]=q.data.split(":");
  await bot.answerCallbackQuery(q.id);
  if(action==="create"){await setState(q.from.id,"create_name",{months});await bot.sendMessage(q.message.chat.id,"Hantar nama pelanggan untuk ID baharu.");}
  if(action==="renew"){await setState(q.from.id,"renew_code",{months});await bot.sendMessage(q.message.chat.id,"Hantar kod pelanggan 6 angka untuk renewal.");}
 }catch(e){console.error(e);}
});
const GUIDE=`━━━━━━━━━━━━━━━━━━\n📺 • OTT NAVIGATOR •\n\nCara Masukkan Playlist\n- Buka apps OTT\n- Setting\n- Provider\n- Add Provider\n- Playlist\n- Masukkan URL ADDRESS\n- Apply dan Activate\n\n⚠️ Cara Setting List Playlist (PENTING)\n- Setting\n- List Setting\n- Select Sort Order\n- Sort Channel By\n- Pilih Order From Provider\n\nCara Reload Media Library\n- Setting\n- Media Library\n- Reload Data\n\nCara Reload EPG\n- Setting\n- EPG Teleguide\n- Reload EPG\n\n⛔️ AMARAN\n- Jangan Share Playlist/Link Kepada Sesiapa\n- Jangan Multiple Login\n- 1 ID = 1 Device SAHAJA\n- Dilarang Uninstall App OTT Tanpa Pengetahuan Reseller\n- Pelanggaran amaran boleh menyebabkan ID disekat (tiada refund).`;
app.get("/",(req,res)=>res.type("text").send("MSJ Premium Bot is running."));
app.get("/health",async(req,res)=>{try{await pool.query("SELECT 1");res.json({ok:true});}catch(e){res.status(500).json({ok:false});}});
app.get("/playlist/:code.m3u",async(req,res)=>{
 const code=String(req.params.code);
 const r=await pool.query("SELECT expires_at,blocked FROM customers WHERE code=$1",[code]);
 if(!r.rowCount || r.rows[0].blocked || new Date(r.rows[0].expires_at)<=new Date())return res.status(403).type("text").send("Playlist access denied: expired or blocked.");
 const p=await pool.query("SELECT value FROM settings WHERE key='master_playlist'");
 if(!p.rowCount)return res.status(404).type("text").send("Master playlist not uploaded.");
 res.set("Content-Type","application/vnd.apple.mpegurl");
 res.set("Cache-Control","no-store");
 res.send(p.rows[0].value);
});
const port=process.env.PORT||3000;
init().then(()=>app.listen(port,()=>console.log(`MSJ Premium Bot listening on ${port}`))).catch(e=>{console.error(e);process.exit(1);});

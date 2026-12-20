const { Telegraf, Markup } = require("telegraf");
const express = require("express");
const Database = require("better-sqlite3");

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
if (!BOT_TOKEN || !ADMIN_ID) {
  console.error("Set BOT_TOKEN and ADMIN_ID environment variables.");
  process.exit(1);
}

const db = new Database(process.env.DB_PATH || "msj_bot.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 telegram_id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'reseller',
 balance REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customers (
 code TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id INTEGER NOT NULL,
 plan_months INTEGER NOT NULL, price REAL NOT NULL, expires_at TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS prices (
 months INTEGER PRIMARY KEY, price REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL,
 kind TEXT NOT NULL, amount REAL NOT NULL, customer_code TEXT,
 note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);
for (const [m,p] of [[1,8],[3,21],[6,37],[12,59]]) {
 db.prepare("INSERT OR IGNORE INTO prices(months,price) VALUES(?,?)").run(m,p);
}
db.prepare("INSERT OR IGNORE INTO users(telegram_id,role,balance) VALUES(?,?,?)").run(ADMIN_ID,"admin",0);

const bot = new Telegraf(BOT_TOKEN);
const web = express();
web.get("/", (_q,s)=>s.send("MSJ Premium Android Bot is running."));
web.get("/health", (_q,s)=>s.json({ok:true}));
web.listen(process.env.PORT || 3000,()=>console.log("Health server running"));

const pending = new Map();
const isAdmin = ctx => Number(ctx.from.id) === ADMIN_ID;
function user(ctx) {
  if (isAdmin(ctx)) return {telegram_id:ADMIN_ID,role:"admin",balance:0,active:1};
  return db.prepare("SELECT * FROM users WHERE telegram_id=?").get(Number(ctx.from.id));
}
function menu(ctx) {
 const u=user(ctx);
 const rows=[
  [Markup.button.callback("🆔 Create ID","create"),Markup.button.callback("♻️ Renew ID","renew")],
  [Markup.button.callback("💰 Balance","balance"),Markup.button.callback("📋 My Customers","customers")],
  [Markup.button.callback("📅 Expired IDs","expired")]
 ];
 if (u && u.role==="admin") rows.push(
  [Markup.button.callback("👥 Reseller Management","resellers"),Markup.button.callback("➕ Add Credit","credit")],
  [Markup.button.callback("💵 Set Prices","prices"),Markup.button.callback("🗑 Delete Customer","delete")]
 );
 return Markup.inlineKeyboard(rows);
}
function monthsKeyboard(action) {
 return Markup.inlineKeyboard([[1,3,6,12].map(m=>Markup.button.callback(`${m} month(s)`,`${action}_${m}`))],
 [[Markup.button.callback("⬅️ Menu","home")]]);
}
function addMonths(date,months) {
 const d=new Date(date); const day=d.getDate();
 d.setMonth(d.getMonth()+months);
 if(d.getDate()<day) d.setDate(0);
 return d;
}
function dateText(d) { return d.toISOString().slice(0,10); }
function codeGen() {
 let code;
 do { code=Math.random().toString(36).slice(2,8).toUpperCase(); }
 while(db.prepare("SELECT code FROM customers WHERE code=?").get(code));
 return code;
}
function requireUser(ctx) {
 const u=user(ctx);
 if(!u || !u.active) { ctx.reply("Akses belum diaktifkan. Hubungi admin."); return null; }
 return u;
}
bot.start(ctx=>{
 const u=user(ctx);
 if(!u && !isAdmin(ctx)) return ctx.reply(`Selamat datang ke MSJ PREMIUM ANDROID.\\nTelegram ID anda: ${ctx.from.id}\\nMinta admin aktifkan akaun reseller anda.`);
 if(u && !u.active) return ctx.reply("Akaun reseller disekat. Hubungi admin.");
 return ctx.reply("🤖 MSJ PREMIUM ANDROID\\nPilih menu:",menu(ctx));
});
bot.command("menu",ctx=>ctx.reply("Menu utama:",menu(ctx)));
bot.command("myid",ctx=>ctx.reply(`Telegram ID: ${ctx.from.id}`));
bot.action("home",async ctx=>{await ctx.answerCbQuery(); await ctx.editMessageText("Menu utama:",menu(ctx));});

bot.action("balance",async ctx=>{
 await ctx.answerCbQuery(); const u=requireUser(ctx); if(!u)return;
 const bal=isAdmin(ctx)?"Admin":`RM ${Number(u.balance).toFixed(2)}`;
 await ctx.reply(`💰 Baki: ${bal}`);
});
bot.action("create",async ctx=>{
 await ctx.answerCbQuery(); if(!requireUser(ctx))return;
 pending.set(ctx.from.id,{step:"create_month"});
 await ctx.reply("Pilih tempoh langganan:",monthsKeyboard("cm"));
});
bot.action(/^cm_(\d+)$/,async ctx=>{
 await ctx.answerCbQuery(); const u=requireUser(ctx); if(!u)return;
 const m=Number(ctx.match[1]); const price=db.prepare("SELECT price FROM prices WHERE months=?").get(m)?.price;
 if(price===undefined)return ctx.reply("Tempoh ini tiada harga.");
 if(!isAdmin(ctx)&&u.balance<price)return ctx.reply(`Baki tidak cukup. Harga RM ${price.toFixed(2)}; baki RM ${u.balance.toFixed(2)}.`);
 pending.set(ctx.from.id,{step:"create_name",months:m,price});
 await ctx.reply(`Harga ${m} bulan: RM ${price.toFixed(2)}\\nHantar nama pelanggan:`);
});
bot.action("renew",async ctx=>{
 await ctx.answerCbQuery(); if(!requireUser(ctx))return;
 pending.set(ctx.from.id,{step:"renew_code"});
 await ctx.reply("Hantar kod ID pelanggan 6 aksara untuk renew:");
});
bot.action(/^rm_(\d+)$/,async ctx=>{
 await ctx.answerCbQuery(); const p=pending.get(ctx.from.id); const u=requireUser(ctx); if(!p||p.step!=="renew_month"||!u)return;
 const m=Number(ctx.match[1]); const price=db.prepare("SELECT price FROM prices WHERE months=?").get(m)?.price;
 const c=db.prepare("SELECT * FROM customers WHERE code=?").get(p.code);
 if(!c)return ctx.reply("ID pelanggan tidak ditemui.");
 if(!isAdmin(ctx)&&c.owner_id!==Number(ctx.from.id))return ctx.reply("ID ini bukan milik reseller anda.");
 if(!isAdmin(ctx)&&u.balance<price)return ctx.reply(`Baki tidak cukup. Perlu RM ${price.toFixed(2)}.`);
 const start=new Date(c.expires_at)>new Date()?new Date(c.expires_at):new Date();
 const expiry=dateText(addMonths(start,m));
 db.prepare("UPDATE customers SET plan_months=plan_months+?,price=price+?,expires_at=?,active=1 WHERE code=?").run(m,price,expiry,p.code);
 if(!isAdmin(ctx))db.prepare("UPDATE users SET balance=balance-? WHERE telegram_id=?").run(price,Number(ctx.from.id));
 db.prepare("INSERT INTO transactions(actor_id,kind,amount,customer_code,note) VALUES(?,?,?,?,?)").run(Number(ctx.from.id),"renew",-price,p.code,`${m} months`);
 pending.delete(ctx.from.id);
 ctx.reply(`✅ Renew berjaya\\nID: ${p.code}\\nTempoh tambah: ${m} bulan\\nExpired: ${expiry}\\nCaj: RM ${price.toFixed(2)}`);
});
bot.action("customers",async ctx=>{
 await ctx.answerCbQuery(); const u=requireUser(ctx); if(!u)return;
 const rows=isAdmin(ctx)?db.prepare("SELECT * FROM customers ORDER BY expires_at").all():db.prepare("SELECT * FROM customers WHERE owner_id=? ORDER BY expires_at").all(Number(ctx.from.id));
 if(!rows.length)return ctx.reply("Belum ada customer.");
 ctx.reply("📋 Customer list:\\n"+rows.slice(0,50).map(c=>`${c.code} | ${c.name} | ${c.expires_at} | ${c.active?"Aktif":"Blocked"}`).join("\\n"));
});
bot.action("expired",async ctx=>{
 await ctx.answerCbQuery(); const u=requireUser(ctx);if(!u)return;
 const rows=isAdmin(ctx)?db.prepare("SELECT * FROM customers WHERE expires_at<=date('now') ORDER BY expires_at").all():db.prepare("SELECT * FROM customers WHERE owner_id=? AND expires_at<=date('now') ORDER BY expires_at").all(Number(ctx.from.id));
 ctx.reply(rows.length? "📅 Expired IDs:\\n"+rows.map(c=>`${c.code} | ${c.name} | ${c.expires_at}`).join("\\n"):"Tiada ID expired.");
});
bot.action("resellers",async ctx=>{
 await ctx.answerCbQuery(); if(!isAdmin(ctx))return ctx.reply("Admin sahaja.");
 const rows=db.prepare("SELECT telegram_id,balance,active,created_at FROM users WHERE role='reseller' ORDER BY created_at DESC").all();
 ctx.reply(rows.length? "👥 Resellers:\\n"+rows.map(r=>`${r.telegram_id} | RM ${r.balance.toFixed(2)} | ${r.active?"Aktif":"Blocked"}`).join("\\n"):"Tiada reseller.");
});
bot.action("credit",async ctx=>{
 await ctx.answerCbQuery();if(!isAdmin(ctx))return ctx.reply("Admin sahaja.");
 pending.set(ctx.from.id,{step:"credit_id"});ctx.reply("Hantar Telegram ID reseller:");
});
bot.action("prices",async ctx=>{
 await ctx.answerCbQuery();if(!isAdmin(ctx))return ctx.reply("Admin sahaja.");
 const rows=db.prepare("SELECT * FROM prices ORDER BY months").all();
 pending.set(ctx.from.id,{step:"price_month"});
 ctx.reply("Harga semasa:\\n"+rows.map(x=>`${x.months} bulan = RM ${x.price.toFixed(2)}`).join("\\n")+"\\n\\nUntuk ubah harga, hantar bilangan bulan (1, 3, 6, 12):");
});
bot.action("delete",async ctx=>{
 await ctx.answerCbQuery();if(!isAdmin(ctx))return ctx.reply("Admin sahaja.");
 pending.set(ctx.from.id,{step:"delete_code"});ctx.reply("Hantar kod customer yang hendak dipadam:");
});
bot.on("text",async ctx=>{
 const p=pending.get(ctx.from.id); if(!p)return;
 const t=ctx.message.text.trim();
 if(p.step==="create_name"){
  if(t.length>80)return ctx.reply("Nama terlalu panjang. Cuba nama ringkas.");
  const code=codeGen(), expiry=dateText(addMonths(new Date(),p.months));
  db.prepare("INSERT INTO customers(code,name,owner_id,plan_months,price,expires_at) VALUES(?,?,?,?,?,?)").run(code,t,Number(ctx.from.id),p.months,p.price,expiry);
  if(!isAdmin(ctx))db.prepare("UPDATE users SET balance=balance-? WHERE telegram_id=?").run(p.price,Number(ctx.from.id));
  db.prepare("INSERT INTO transactions(actor_id,kind,amount,customer_code,note) VALUES(?,?,?,?,?)").run(Number(ctx.from.id),"create",-p.price,code,`${p.months} months`);
  pending.delete(ctx.from.id);
  return ctx.reply(`✅ ID berjaya dicipta\\nKod: ${code}\\nNama: ${t}\\nTempoh: ${p.months} bulan\\nExpired: ${expiry}\\nHarga: RM ${p.price.toFixed(2)}\\n\\nNota: Ini rekod pengurusan langganan; integrasi ke platform OTT perlu API penyedia yang sah.`);
 }
 if(p.step==="renew_code"){
  const code=t.toUpperCase(); const c=db.prepare("SELECT * FROM customers WHERE code=?").get(code);
  if(!c)return ctx.reply("Kod tidak dijumpai. Cuba semula:");
  if(!isAdmin(ctx)&&c.owner_id!==Number(ctx.from.id))return ctx.reply("Kod ini bukan milik anda. Hantar kod lain:");
  pending.set(ctx.from.id,{step:"renew_month",code});
  return ctx.reply("Pilih tempoh renew:",monthsKeyboard("rm"));
 }
 if(p.step==="credit_id"){
  const id=Number(t);if(!Number.isSafeInteger(id)||id<=0)return ctx.reply("Telegram ID tidak sah.");
  pending.set(ctx.from.id,{step:"credit_amount",target:id});
  return ctx.reply("Hantar jumlah kredit RM (contoh 50):");
 }
 if(p.step==="credit_amount"){
  const amount=Number(t);if(!Number.isFinite(amount)||amount<=0||amount>100000)return ctx.reply("Jumlah tidak sah.");
  db.prepare("INSERT INTO users(telegram_id,role,balance) VALUES(?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET role='reseller',balance=balance+?,active=1").run(p.target,"reseller",amount,amount);
  db.prepare("INSERT INTO transactions(actor_id,kind,amount,note) VALUES(?,?,?,?)").run(ADMIN_ID,"credit",amount,`to reseller ${p.target}`);
  pending.delete(ctx.from.id);return ctx.reply(`Kredit RM ${amount.toFixed(2)} ditambah kepada ${p.target}.`);
 }
 if(p.step==="price_month"){
  const m=Number(t);if(![1,3,6,12].includes(m))return ctx.reply("Masukkan 1, 3, 6 atau 12:");
  pending.set(ctx.from.id,{step:"price_amount",months:m});return ctx.reply("Hantar harga baharu RM:");
 }
 if(p.step==="price_amount"){
  const amount=Number(t);if(!Number.isFinite(amount)||amount<0||amount>10000)return ctx.reply("Harga tidak sah.");
  db.prepare("INSERT INTO prices(months,price) VALUES(?,?) ON CONFLICT(months) DO UPDATE SET price=excluded.price").run(p.months,amount);
  pending.delete(ctx.from.id);return ctx.reply(`Harga ${p.months} bulan ditetapkan RM ${amount.toFixed(2)}.`);
 }
 if(p.step==="delete_code"){
  const code=t.toUpperCase();const c=db.prepare("SELECT * FROM customers WHERE code=?").get(code);
  if(!c)return ctx.reply("Kod tidak ditemui. Cuba semula:");
  db.prepare("DELETE FROM customers WHERE code=?").run(code);
  db.prepare("INSERT INTO transactions(actor_id,kind,amount,customer_code,note) VALUES(?,?,?,?,?)").run(ADMIN_ID,"delete",0,code,c.name);
  pending.delete(ctx.from.id);return ctx.reply(`Customer ${code} (${c.name}) dipadam dari rekod.`);
 }
});
bot.catch(err=>console.error("Bot error",err));
bot.launch().then(()=>console.log("Bot polling started."));
process.once("SIGINT",()=>bot.stop("SIGINT"));
process.once("SIGTERM",()=>bot.stop("SIGTERM"));

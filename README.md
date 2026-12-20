# MSJ PREMIUM ANDROID BOT — Functional management version

## What is implemented
- Telegram bot menu
- Create customer records with generated 6-character code
- Renew customer records by code
- Reseller credit balance; admin can add reseller credit
- Price settings for 1, 3, 6, 12 month plans
- Customer list, expired list, admin delete customer record
- SQLite database and `/health` endpoint

## Environment variables
- `BOT_TOKEN` — secret token from @BotFather
- `ADMIN_ID` — your numeric Telegram ID (get it via bot `/myid`)
- `DB_PATH` — optional SQLite path

## Render setup
Build: `npm install`
Start: `npm start`
Set `BOT_TOKEN` and `ADMIN_ID` under Environment.

IMPORTANT: Render free filesystem is ephemeral; SQLite data can be lost after redeploy/restart. Use a persistent disk or managed database for durable production records. The bot records subscriptions only; it does not create credentials or stream links in a third-party OTT platform. Connect only a provider API you are authorized to use.

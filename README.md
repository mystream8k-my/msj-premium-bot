# MSJ PREMIUM BOT v2

This package is a separate new system. It does not modify the existing MSJ OTT Cloudflare panel.

## Render settings
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Add environment variables:
  - `BOT_TOKEN` = full Telegram bot token
  - `ADMIN_ID` = numeric Telegram user ID
  - `DATABASE_URL` = PostgreSQL connection string
  - `PUBLIC_URL` = Render service base URL, e.g. `https://your-service.onrender.com`

## Database
Use a PostgreSQL database and set DATABASE_URL. Ensure external connections are enabled and SSL is supported.

## Initial setup
1. Deploy the repository.
2. Start the Telegram bot with `/start`.
3. Admin selects `Upload Playlist (Admin)` and sends a permitted `.m3u` file as a Telegram document.
4. Resellers can create IDs. The generated URL is served from this app and checks expiration/block status.

## Important
- This is a starter implementation, not yet a complete commercial reseller credit/role system.
- Render Free services can sleep. Persistent database must be PostgreSQL; playlist is stored in the DB.
- Use only playlists you own or are authorized to distribute.
- Before production use, add audit logging, admin-only customer management, reseller credits, pricing, and stronger rate limiting.

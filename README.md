# Bansal Garments

Online shop and admin portal for **Bansal Garments**, Main Bazaar, Farrukhnagar, Gurugram, Haryana 122506.

## Run it
Needs [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm start
```

- Website: http://localhost:3000
- Admin portal: http://localhost:3000/admin

The first time, the server window prints a **setup code**. Enter it in the admin portal to create the owner account.

## Email for verification codes
Copy `.env.example` to `.env` and fill in the SMTP lines. Until then the codes are printed in the server window (test mode).

## Where things are
| Path | What |
|---|---|
| `data/shop.db` | The database (SQLite). Back this up, along with `data/uploads`. |
| `data/uploads/` | Photos added in the admin portal |
| `src/db.js` | All table definitions |
| `src/store.js`, `src/views.js` | Website pages |
| `src/admin.js`, `public/admin/` | Admin portal |
| `index.html` | The old one-page website, still used by the live Vercel site. The new server does not use it. |

## Going live
The database is a file, so the host must run Node.js all the time and have a permanent disk. **Vercel does not**, so data would be lost there. On the live server set `NODE_ENV=production`, `SITE_URL`, `TRUST_PROXY=1` (if behind a proxy), `DATA_DIR` and the SMTP settings in `.env`, and use https.

Clothing photos are from [Unsplash](https://unsplash.com).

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
| `data/shop.db` | The test database on your own computer. The online shop uses its own database on Turso. |
| `src/db.js` | All table definitions. Raise `VERSION` after changing them. |
| `netlify/functions/` | Runs the shop on Netlify, plus a daily clean-up |
| `src/store.js`, `src/views.js` | Website pages |
| `src/admin.js`, `public/admin/` | Admin portal |
| `index.html` | The old one-page website, still used by the live Vercel site. The new server does not use it. |

## Online
Netlify runs the shop from the `shop-app` branch, and Turso holds the database and photos. These settings are entered in Netlify under Project configuration > Environment variables. Redeploy after changing them, and never put them in this repository.

| Setting | What |
|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | From the Turso dashboard |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Email account that sends the codes |
| `SETUP_CODE` | Needed once, to create the first admin |

Orders stay closed until an admin confirms the sample prices. Download a backup from Database in the admin portal regularly.

Clothing photos are from [Unsplash](https://unsplash.com).

// Runs the shop on your own computer. Online, netlify/functions/shop.mjs does this job.
import path from 'node:path';
import fs from 'node:fs';

process.chdir(import.meta.dirname);
if (fs.existsSync('.env')) process.loadEnvFile('.env');

// Loaded after .env so every module sees the settings.
const { init, tidy } = await import('./src/db.js');
const { app } = await import('./src/app.js');
const { printSetupCode } = await import('./src/admin.js');
const { mailReady } = await import('./src/mailer.js');

await init();
await tidy();
setInterval(() => tidy().catch(e => console.error(e)), 86400_000).unref();

const port = Number(process.env.PORT) || 3000;
app.listen(port, async () => {
  console.log(`Website:      http://localhost:${port}\nAdmin portal: http://localhost:${port}/admin`);
  if (!mailReady) console.log('Test mode: verification codes are printed here until email is set up in .env.');
  await printSetupCode();
});

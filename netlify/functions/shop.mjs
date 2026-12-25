// Runs the whole shop on Netlify. Settings are fixed here, before the app loads.
import serverless from 'serverless-http';

process.env.NODE_ENV = 'production';
process.env.SITE_URL ||= process.env.URL;
process.env.CLIENT_IP_HEADER = 'x-nf-client-connection-ip'; // set by Netlify itself
if (!process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL is not set in Netlify.');

const { app } = await import('../../src/app.js');
export const handler = serverless(app, { binary: ['image/*'] });

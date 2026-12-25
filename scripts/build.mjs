// Collects the files Netlify may serve publicly. Source code and the old index.html stay out.
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('public', 'dist', { recursive: true });
fs.cpSync('images', 'dist/images', { recursive: true });
fs.copyFileSync('googlefc4ca630c34176a2.html', 'dist/googlefc4ca630c34176a2.html');

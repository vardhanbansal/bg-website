// Once a day: clean up old sessions, and keep the free database from being archived as unused.
import { tidy } from '../../src/db.js';

export default async () => { await tidy(); };
export const config = { schedule: '@daily' };

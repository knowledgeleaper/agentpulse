import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const trackerScript = readFileSync(fileURLToPath(new URL('./tracker.js', import.meta.url)), 'utf8');

// Changes whenever the script does; a ?v= on our own pages gets past browser and CDN caches the moment a new tracker ships
export const trackerVersion = createHash('sha256').update(trackerScript).digest('hex').slice(0, 10);

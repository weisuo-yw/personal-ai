import { writeFileSync } from 'node:fs';
import { currentLayout } from '../../src/scene/town/layout-metrics';

const out = process.argv[2];
if (!out) throw new Error('usage: vite-node scripts/lib/dump-town-layout.ts <out.json>');
writeFileSync(out, JSON.stringify(currentLayout(), null, 2) + '\n');
console.log('wrote', out);

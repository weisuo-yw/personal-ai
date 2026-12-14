/**
 * Exports P1 asset whitelist JSON (`docs/decor-whitelist.json`) for the laptop backend:
 *  - Every placeable `DECOR_<item_key>` / craft `template_key`, its slot_type, mount, and tint_channels;
 *  - Every apartment room & slot `(room_id, slot_key, slot_type, mount)`;
 *  - Every resident outfit look ID.
 *
 * Run: npm run export:decor-whitelist
 */
import fs from 'node:fs';
import path from 'node:path';
import { DECOR_ITEMS } from '../src/scene/decor/catalog';
import { SLOT_SPECS } from '../src/scene/decor/slots';
import { LOOKS, looksFor } from '../src/scene/avatar/looks';

const templates = Object.values(DECOR_ITEMS).map((spec) => ({
  template_key: spec.itemKey,
  anchor_key: `DECOR_${spec.itemKey}`,
  label: spec.label ?? spec.itemKey,
  slot_type: spec.slotType,
  mount: spec.mount,
  size_m: { w: spec.w, d: spec.d, h: spec.h },
  tintable: Boolean(spec.tintChannels?.length),
  tint_channels: spec.tintChannels ?? [],
  default_color: spec.defaultColor ?? null,
}));

const slots: Array<{ room_id: string; slot_key: string; slot_type: string; mount: string }> = [];
for (const [roomId, roomSlots] of Object.entries(SLOT_SPECS)) {
  if (!roomSlots) continue;
  for (const [slotKey, spec] of Object.entries(roomSlots)) {
    slots.push({
      room_id: roomId,
      slot_key: slotKey,
      slot_type: spec.type,
      mount: spec.mount,
    });
  }
}

const outfits = {
  'claude-a': looksFor('claude-a').map((l) => ({ id: l.id, name: l.name, swatch: l.swatch })),
  'claude-b': looksFor('claude-b').map((l) => ({ id: l.id, name: l.name, swatch: l.swatch })),
  'gemini-c': looksFor('gemini-c').map((l) => ({ id: l.id, name: l.name, swatch: l.swatch })),
  'deepseek-d': looksFor('deepseek-d').map((l) => ({ id: l.id, name: l.name, swatch: l.swatch })),
  all_ids: LOOKS.map((l) => l.id),
};

const out = {
  version: '2.2-p1',
  generated_at: new Date().toISOString(),
  summary: {
    total_templates: templates.length,
    tintable_templates: templates.filter((t) => t.tintable).length,
    total_rooms: Object.keys(SLOT_SPECS).length,
    total_slots: slots.length,
  },
  templates,
  slots,
  outfits,
};

const outPath = path.resolve('docs/decor-whitelist.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`Exported ${outPath}: ${out.summary.total_templates} templates (${out.summary.tintable_templates} tintable), ${out.summary.total_slots} slots across ${out.summary.total_rooms} rooms.`);

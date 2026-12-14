import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { ROOM_NAME_MAP, bedroomIdOf, syncBedroomNames } from '@/utils/event-format';
import { useWorldStore } from '@/stores/world';
import type { ResidentState, WorldSpace, WsEnvelope } from '@/api/types';

const DEFAULTS = [
  { resident_id: 'claude-a', name: '克劳德A' },
  { resident_id: 'claude-b', name: '克劳德B' },
  { resident_id: 'gemini-c', name: '双子C' },
  { resident_id: 'deepseek-d', name: '深寻D' },
];

describe('bedroom names follow the residents’ current names', () => {
  afterEach(() => syncBedroomNames(DEFAULTS)); // ROOM_NAME_MAP is global: put it back

  it('maps resident ids to bedroom ids and renames only known bedrooms', () => {
    expect(bedroomIdOf('deepseek-d')).toBe('bedroom_deepseek_d');
    syncBedroomNames([{ resident_id: 'claude-a', name: '知橘' }, { resident_id: 'ghost', name: '幽灵' }, { resident_id: 'claude-b', name: '  ' }]);
    expect(ROOM_NAME_MAP.bedroom_claude_a).toBe('知橘的卧室');
    expect(ROOM_NAME_MAP.bedroom_claude_b).toBe('克劳德B的卧室');
    expect((ROOM_NAME_MAP as Record<string, string>).bedroom_ghost).toBeUndefined();
    expect(ROOM_NAME_MAP.kitchen).toBe('厨房');
  });

  it('the world store keeps them in sync when residents are renamed', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.residents = [{ resident_id: 'claude-a', name: '知橘' } as ResidentState];
    await nextTick();
    expect(ROOM_NAME_MAP.bedroom_claude_a).toBe('知橘的卧室');
    store.residents = [{ resident_id: 'claude-a', name: '小橘' } as ResidentState];
    await nextTick();
    expect(ROOM_NAME_MAP.bedroom_claude_a).toBe('小橘的卧室');
  });

  it('a resident_renamed WS event renames the resident and her bedroom right away', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.residents = [{ resident_id: 'claude-b', name: '克劳德B' } as ResidentState];
    store.spaces = [{ room_id: 'bedroom_claude_b', name: '克劳德B的卧室', is_private: 1, cleanliness: 90 } as WorldSpace];
    store.handleWsEvent({ seq: 1, type: 'resident_renamed', ts: Date.now(), payload: { resident_id: 'claude-b', old_name: '克劳德B', new_name: '阿砚', reason: '' } } as unknown as WsEnvelope);
    await nextTick();
    expect(store.residents[0].name).toBe('阿砚');
    expect(store.spaces[0].name).toBe('阿砚的卧室');
    expect(ROOM_NAME_MAP.bedroom_claude_b).toBe('阿砚的卧室');
    // 缺新名字的事件不改任何东西
    store.handleWsEvent({ seq: 2, type: 'resident_renamed', ts: Date.now(), payload: { resident_id: 'claude-b', new_name: '  ' } } as unknown as WsEnvelope);
    expect(store.residents[0].name).toBe('阿砚');
  });
});

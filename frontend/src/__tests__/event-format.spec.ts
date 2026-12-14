import { describe, expect, it } from 'vitest';
import { formatRoomEvent } from '@/utils/event-format';

describe('formatRoomEvent', () => {
  it('extracts speaker name, targetId, and Beijing time for speak events', () => {
    const out = formatRoomEvent({
      id: 153,
      room_id: 'kitchen',
      actor_id: 'claude-a',
      event_type: 'speak',
      content: '行，锅底算你过关。零食袋收干净，咖啡才有你那口。',
      metadata_json: '{"targetId":"deepseek-d"}',
      created_at: 1795828538191,
    });

    expect(out.kind).toBe('speak');
    expect(out.typeLabel).toBe('对话');
    expect(out.actorName).toBe('克劳德A');
    expect(out.targetName).toBe('深寻D');
    expect(out.roomName).toBe('厨房');
    expect(out.timeText).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('prettifies raw item and device IDs in object events', () => {
    const out = formatRoomEvent({
      id: 151,
      room_id: 'living_room',
      actor_id: 'gemini-c',
      event_type: 'object',
      content: 'gemini-c 放下了 shared_qq_phone，设备空闲',
      created_at: 1795828418176,
    });

    expect(out.kind).toBe('object');
    expect(out.typeLabel).toBe('物品');
    expect(out.actorName).toBe('双子C');
    expect(out.content).toBe('双子C 放下了 共用 QQ 手机，设备空闲');
  });
});

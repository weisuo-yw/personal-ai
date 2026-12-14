import type { ActiveSession, DecorationRecord, ResidentId, RoomEvent, RoomId, WsEnvelope } from '@/api/types';
import { ROOM_NAME_MAP } from '@/utils/event-format';

/**
 * Feed cards for the decoration / shop / outing / session WS events.
 *
 * The backend usually pairs each of these with an ordinary `room_event` (event_type `object`, metadata.kind).
 * The card built here is marked `synthetic` and goes through the same feed write path (event-feed.ts), whose
 * companion layer folds it into that room_event whichever arrives first — so the timeline shows one line.
 */

export const DECOR_EVENT_TYPES = [
  'decoration_placed',
  'decoration_updated',
  'shop_purchase',
  'gift_given',
  'gacha_drawn',
  'outing_started',
  'outing_returned',
  'activity_session_started',
  'activity_session_ended',
] as const;

export type DecorEventType = (typeof DECOR_EVENT_TYPES)[number];

export function isDecorEventType(type: string): type is DecorEventType {
  return (DECOR_EVENT_TYPES as readonly string[]).includes(type);
}

export interface DescribeContext {
  residentName: (id: string) => string;
  venueName: (id: string) => string;
  decorName: (d: Partial<DecorationRecord> | null | undefined) => string;
  residentRoom: (id: string) => RoomId | undefined;
}

const SESSION_LABELS: Record<string, string> = {
  gaming_couch: '沙发联机',
  playing_board_game: '桌游局',
  singing_karaoke: 'K 歌',
  watching_projector: '投影观影',
  rooftop_tea_bbq: '天台茶话烧烤',
};

export function sessionLabel(s: Partial<ActiveSession> | null | undefined): string {
  return String(s?.label || SESSION_LABELS[String(s?.type || '')] || s?.type || '活动');
}

type Raw = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function itemLabel(p: Raw, ctx: DescribeContext): string {
  const item = (p.item && typeof p.item === 'object' ? (p.item as Raw) : null) || (p.decoration && typeof p.decoration === 'object' ? (p.decoration as Raw) : null) || p;
  return str(item.name) || str(item.item_name) || ctx.decorName(item as Partial<DecorationRecord>) || str(item.item_key) || '新物件';
}

function actorOf(p: Raw): string {
  return str(p.residentId) || str(p.resident_id) || str(p.buyer_id) || str(p.from_id) || str(p.fromId) || str(p.actor_id) || str(p.placed_by) || '';
}

/** Content / actor / room for one event, or null when it should not become a card (e.g. charge ticks). */
export function describeDecorEvent(type: DecorEventType, payload: Raw, ctx: DescribeContext): { content: string; actor: string; room: string } | null {
  const p = payload || {};
  if (typeof p.content === 'string' && p.content) {
    return { content: p.content, actor: actorOf(p) || 'system', room: str(p.room_id) || str(p.roomId) || 'living_room' };
  }
  switch (type) {
    case 'decoration_placed': {
      const d = (p.decoration as Raw) || {};
      const who = str(d.placed_by) || actorOf(p);
      const room = str(d.room_id) || 'living_room';
      const where = ROOM_NAME_MAP[room as RoomId] || room;
      const name = ctx.decorName(d as Partial<DecorationRecord>);
      return { content: `${who ? ctx.residentName(who) : '有人'}把「${name}」${p.moved ? '挪到了' : '摆在了'}${where}`, actor: who || 'system', room };
    }
    case 'decoration_updated': {
      const d = (p.decoration as Raw) || {};
      const action = str(p.action);
      if (action === 'charges') return null;
      const who = str(d.placed_by) || actorOf(p) || str(d.owner_id);
      const name = ctx.decorName(d as Partial<DecorationRecord>);
      const room = str(d.room_id) || 'living_room';
      const verb = action === 'removed' ? `收起了「${name}」` : action === 'discarded' ? `扔掉了「${name}」` : action === 'refilled' ? `给「${name}」补满了` : `动了动「${name}」`;
      const actor = who && who !== 'shared' ? who : 'system';
      return { content: `${actor !== 'system' ? ctx.residentName(actor) : '有人'}${verb}`, actor, room };
    }
    case 'shop_purchase': {
      const who = actorOf(p);
      const price = typeof p.price === 'number' ? `（¥${p.price}）` : '';
      // v2.6 supermarket purchases carry grocery / qty / zone and never become a decoration
      if (p.grocery === true) {
        const qty = typeof p.qty === 'number' && p.qty > 0 ? `${p.qty}${str(p.unit)}` : '';
        const where = p.divertedToHallway === true ? '，冰箱满格暂放玄关' : str(p.zone) === 'pantry' ? '，收进了储物柜' : str(p.zone) === 'fridge' ? '，放进了冰箱' : '';
        return {
          content: `${who ? ctx.residentName(who) : '房东'}从超市买回${qty}「${itemLabel(p, ctx)}」${price}${where}`,
          actor: who || 'system',
          room: (who && ctx.residentRoom(who)) || 'kitchen',
        };
      }
      return { content: `${who ? ctx.residentName(who) : '有人'}在小卖部买了「${itemLabel(p, ctx)}」${price}`, actor: who || 'system', room: (who && ctx.residentRoom(who)) || 'living_room' };
    }
    case 'gift_given': {
      const who = actorOf(p);
      const to = str(p.toId) || str(p.to_id) || str(p.recipient_id) || str(p.targetId);
      return {
        content: `${who ? ctx.residentName(who) : '有人'}把「${itemLabel(p, ctx)}」送给了${to ? ctx.residentName(to) : '室友'}`,
        actor: who || 'system',
        room: (who && ctx.residentRoom(who)) || 'living_room',
      };
    }
    case 'gacha_drawn': {
      const who = actorOf(p);
      return { content: `${who ? ctx.residentName(who) : '有人'}扭蛋扭到了「${itemLabel(p, ctx)}」`, actor: who || 'system', room: (who && ctx.residentRoom(who)) || 'living_room' };
    }
    case 'outing_started': {
      const ids = (Array.isArray(p.residentIds) ? p.residentIds : []).map(String);
      const venue = ctx.venueName(str(p.venueId) || str(p.venue_id));
      return { content: `${ids.map(ctx.residentName).join('和') || '有人'}出门去${venue}了`, actor: ids[0] || 'system', room: 'living_room' };
    }
    case 'outing_returned': {
      const who = actorOf(p);
      const venue = ctx.venueName(str(p.venueId) || str(p.venue_id));
      const spent = typeof p.spent === 'number' ? `，花了 ¥${p.spent}` : '';
      return { content: `${who ? ctx.residentName(who) : '有人'}从${venue}回来了${spent}`, actor: who || 'system', room: str(p.room_id) || 'living_room' };
    }
    case 'activity_session_started': {
      const s = (p.session as Raw) || {};
      const ids = (Array.isArray(s.participants) ? s.participants : []).map(String);
      return {
        content: `${sessionLabel(s as Partial<ActiveSession>)}开局：${ids.map(ctx.residentName).join('、') || '大家'}`,
        actor: ids[0] || 'system',
        room: str(s.room_id) || 'living_room',
      };
    }
    case 'activity_session_ended': {
      const ids = (Array.isArray(p.participants) ? p.participants : []).map(String);
      return { content: `${sessionLabel(p as Partial<ActiveSession>)}散场了`, actor: ids[0] || 'system', room: str(p.room_id) || 'living_room' };
    }
    default:
      return null;
  }
}

/** The synthetic feed card for an event (`syn-<seq>` temp id, metadata.kind = the WS type). */
export function decorFeedCard(ev: WsEnvelope, ctx: DescribeContext): RoomEvent | null {
  if (!isDecorEventType(String(ev.type))) return null;
  const p = (ev.payload || {}) as Raw;
  const desc = describeDecorEvent(ev.type as DecorEventType, p, ctx);
  if (!desc) return null;
  const realId = p.id;
  return {
    // A backend that stamps the room_events id on the typed event dedupes by id directly
    id: typeof realId === 'number' || (typeof realId === 'string' && /^\d+$/.test(realId)) ? realId : `syn-${ev.seq}`,
    room_id: desc.room as RoomId,
    actor_id: (desc.actor || 'system') as ResidentId | 'system',
    event_type: 'object',
    content: desc.content,
    metadata_json: { kind: ev.type, synthetic: !(typeof realId === 'number' || (typeof realId === 'string' && /^\d+$/.test(realId))) },
    created_at: typeof p.created_at === 'number' || typeof p.created_at === 'string' ? (p.created_at as number | string) : ev.ts,
  };
}

// 房东 ↔ 居民私聊：/api/residents/:id/chat 的类型、归一化、去重合并、错误文案与 Mock 回复。
// 居民以本人身份回话（带人设、心情和近期经历），聊天会记进她的记忆。
// 后端：POST 同步等居民回完（可能几十秒）；GET 按时间旧→新分页（before = 更早的游标）；
// WS 另有顶层事件 landlord_chat 与 room_event(event_type=landlord_chat) 摘要。

export type LandlordChatRole = 'landlord' | 'resident';

export interface LandlordChatMessage {
  id: number | string;
  resident_id: string;
  role: LandlordChatRole;
  text: string;
  /** 居民回复时的表情（happy / sad ...），房东消息为 null */
  expression: string | null;
  created_at: number;
  /** 前端乐观插入、还没拿到后端 id 的房东消息 */
  pending?: boolean;
}

export interface LandlordChatPage {
  resident_id: string;
  messages: LandlordChatMessage[];
}

export interface LandlordChatSendResult {
  ok: boolean;
  reply: LandlordChatMessage | null;
  user_msg: LandlordChatMessage | null;
  woke: boolean;
  error: string | null;
  message: string | null;
  reason: string | null;
  retry_after_ms: number | null;
}

/** WS 顶层事件 landlord_chat 的载荷 */
export interface LandlordChatWsPayload {
  resident_id: string;
  user_msg: LandlordChatMessage | null;
  reply: LandlordChatMessage | null;
  woke: boolean;
}

export const LANDLORD_CHAT_MAX_LEN = 500;
export const LANDLORD_CHAT_PAGE = 50;
/** POST 同步等模型回完：思考档位高时要几十秒，给 2 分钟 */
export const LANDLORD_CHAT_SEND_TIMEOUT_MS = 120_000;

export const CHAT_UNSUPPORTED_MESSAGE = '后端尚未开放私聊接口，重启 terrarium 后可用';

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** 秒级时间戳（< 1e12）按秒处理；字符串日期用 Date.parse */
function toMs(v: unknown): number | null {
  const n = num(v);
  if (n !== null) return n > 0 && n < 1e12 ? n * 1000 : n;
  if (typeof v === 'string') {
    const p = Date.parse(v);
    return Number.isFinite(p) ? p : null;
  }
  return null;
}

function normalizeRole(v: unknown): LandlordChatRole | null {
  const r = String(v ?? '').toLowerCase();
  if (r === 'landlord' || r === 'user' || r === 'owner' || r === 'host') return 'landlord';
  if (r === 'resident' || r === 'assistant' || r === 'model' || r === 'ai') return 'resident';
  return null;
}

export function normalizeChatMessage(raw: unknown, fallbackResidentId?: string): LandlordChatMessage | null {
  const o = obj(raw);
  if (!o) return null;
  const id = num(o.id) ?? str(o.id);
  const role = normalizeRole(o.role);
  const text = typeof o.text === 'string' ? o.text : typeof o.content === 'string' ? o.content : null;
  if (id === null || !role || text === null || !text.trim()) return null;
  const residentId = str(o.resident_id) ?? str(o.residentId) ?? fallbackResidentId ?? '';
  if (!residentId) return null;
  return {
    id,
    resident_id: residentId,
    role,
    text,
    expression: role === 'resident' ? str(o.expression) : null,
    created_at: toMs(o.created_at ?? o.ts) ?? Date.now(),
  };
}

export function normalizeChatPage(raw: unknown, residentId: string): LandlordChatPage | null {
  const o = obj(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(o?.messages) ? (o!.messages as unknown[]) : Array.isArray(o?.items) ? (o!.items as unknown[]) : null;
  if (!list) return null;
  const rid = str(o?.resident_id) ?? residentId;
  const messages = list.map((m) => normalizeChatMessage(m, rid)).filter((m): m is LandlordChatMessage => !!m);
  return { resident_id: rid, messages: sortChat(messages) };
}

export function normalizeChatSendResult(raw: unknown, residentId: string): LandlordChatSendResult {
  const o = obj(raw) || {};
  const reply = normalizeChatMessage(o.reply, residentId);
  const userMsg = normalizeChatMessage(o.user_msg, residentId);
  const okFlag = o.ok === undefined ? !!reply : o.ok === true;
  return {
    ok: okFlag && !!reply,
    reply,
    user_msg: userMsg,
    woke: o.woke === true,
    error: str(o.error) ?? (okFlag && !reply ? 'bad_response' : null),
    message: str(o.message),
    reason: str(o.reason),
    retry_after_ms: num(o.retry_after_ms),
  };
}

export function normalizeChatWsPayload(raw: unknown): LandlordChatWsPayload | null {
  const o = obj(raw);
  if (!o) return null;
  const residentId = str(o.resident_id) ?? str(o.residentId);
  if (!residentId) return null;
  const userMsg = normalizeChatMessage(o.user_msg, residentId);
  const reply = normalizeChatMessage(o.reply, residentId);
  if (!userMsg && !reply) return null;
  return { resident_id: residentId, user_msg: userMsg, reply, woke: o.woke === true };
}

function idNum(m: LandlordChatMessage): number {
  return typeof m.id === 'number' ? m.id : Number.POSITIVE_INFINITY;
}

function sortChat(list: LandlordChatMessage[]): LandlordChatMessage[] {
  // 乐观插入的消息永远排在已确认消息之后；已确认的按 id（后端自增）再按时间
  return list.slice().sort((a, b) => {
    if (!!a.pending !== !!b.pending) return a.pending ? 1 : -1;
    const ia = idNum(a);
    const ib = idNum(b);
    if (ia !== ib && Number.isFinite(ia) && Number.isFinite(ib)) return ia - ib;
    return a.created_at - b.created_at;
  });
}

/**
 * 按 id 去重合并（HTTP 响应、WS landlord_chat、加载更早都走这里）。
 * 后端确认的房东消息到达时，顶掉同文本的乐观插入条目，避免同一句话出现两次。
 */
export function mergeChatMessages(existing: LandlordChatMessage[], incoming: Array<LandlordChatMessage | null | undefined>): LandlordChatMessage[] {
  const map = new Map<string, LandlordChatMessage>();
  for (const m of existing) map.set(String(m.id), m);
  for (const m of incoming) {
    if (!m) continue;
    if (!m.pending && m.role === 'landlord') {
      for (const [k, v] of map) {
        if (v.pending && v.role === 'landlord' && v.text.trim() === m.text.trim()) {
          map.delete(k);
          break;
        }
      }
    }
    const prev = map.get(String(m.id));
    map.set(String(m.id), prev ? { ...prev, ...m, pending: m.pending } : m);
  }
  return sortChat([...map.values()]);
}

const CODE_MESSAGES: Record<string, string> = {
  text_required: '先写点什么再发吧',
  text_too_long: `一次最多 ${LANDLORD_CHAT_MAX_LEN} 字`,
  resident_not_found: '找不到这位居民',
  resident_disabled: '她现在被暂停了，先唤醒再聊',
  chat_busy: '她还在回你上一句，等一下',
  quota_exhausted: '她今天的模型额度用完了',
  rate_limited: '发得太快了，歇一会儿再聊',
  model_unavailable: '她的模型暂时连不上',
  model_timeout: '她想了太久没回出来，再试一次吧',
  generation_failed: '她没能组织好回复，再试一次吧',
  internal_error: '后端出错了，稍后再试',
  bad_response: '后端返回的私聊格式不对',
  read_only: '只读访客不能和居民私聊',
};

export interface ChatErrorInput {
  /** HTTP 状态；0 = 网络错误 / 超时 */
  status: number;
  /** 后端 JSON 体（已解析），没有则为 null */
  body: Record<string, unknown> | null;
  /** 原始错误文本（非 JSON 时） */
  raw?: string;
  aborted?: boolean;
}

export interface ChatErrorInfo {
  code: string;
  message: string;
  /** 后端还没有这个接口（旧版本 / 未重启） */
  unsupported: boolean;
  retryAfterMs: number | null;
}

/** 错误 → 界面文案：优先后端的中文 message，其次按错误码兜底；路由不存在单独提示重启 terrarium。 */
export function chatErrorInfo(input: ChatErrorInput): ChatErrorInfo {
  const body = input.body;
  const code = str(body?.error) ?? (input.aborted ? 'client_timeout' : input.status === 0 ? 'network' : `http_${input.status}`);
  const retryAfterMs = num(body?.retry_after_ms);
  if (input.status === 404 && !str(body?.error)) {
    return { code: 'unsupported', message: CHAT_UNSUPPORTED_MESSAGE, unsupported: true, retryAfterMs: null };
  }
  let message = str(body?.message) ?? CODE_MESSAGES[code] ?? null;
  if (!message) {
    if (input.aborted) message = '等了 2 分钟还没回，她可能还在想；稍后刷新看看记录';
    else if (input.status === 0) message = `连不上后端：${input.raw || '网络错误'}`;
    else if (input.status === 401) message = '令牌无效，重新填一下访问令牌';
    else message = `私聊失败（HTTP ${input.status}）${str(body?.reason) ? `：${body!.reason}` : ''}`;
  }
  if (retryAfterMs && retryAfterMs > 0 && !/秒|分钟/.test(message)) {
    message += `（约 ${Math.max(1, Math.ceil(retryAfterMs / 1000))} 秒后再试）`;
  }
  return { code, message, unsupported: false, retryAfterMs };
}

/** 把 ApiError 的消息体（后端 JSON 文本或 `HTTP 404 /path`）解析成 chatErrorInfo 的输入 */
export function parseErrorBody(text: string): Record<string, unknown> | null {
  try {
    return obj(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * 任意异常 → 文案。ApiError（有数字 status、消息为后端 JSON 文本）按状态码映射；
 * AbortError = 2 分钟超时；其余当网络错误。用鸭子类型避免和 client.ts 循环依赖。
 */
export function chatErrorFromException(err: unknown): ChatErrorInfo {
  const e = err as { status?: unknown; message?: unknown; name?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : String(err);
  if (e && typeof e.status === 'number' && e.status > 0) {
    return chatErrorInfo({ status: e.status, body: parseErrorBody(message), raw: message });
  }
  return chatErrorInfo({ status: 0, body: null, raw: message, aborted: e?.name === 'AbortError' });
}

/** 200 但 ok:false（或格式不对）的发送结果 → 文案 */
export function chatErrorFromResult(r: LandlordChatSendResult, status = 200): ChatErrorInfo {
  return chatErrorInfo({
    status,
    body: { error: r.error ?? 'bad_response', message: r.message, reason: r.reason, retry_after_ms: r.retry_after_ms },
  });
}

// ------------------------------------------------------------------ Mock 回复（不发任何网络请求）

interface MockPersona {
  greet: string[];
  tired: string[];
  question: string[];
  thanks: string[];
  generic: string[];
  expression: string[];
}

const PERSONAS: Record<string, MockPersona> = {
  'claude-a': {
    greet: ['房东好呀。我刚把客厅的抱枕摆整齐了，你要不要来坐坐？', '嗯，我在。今天的账我已经对过一遍了，没出错。'],
    tired: ['我也有点累……不过今天该做的事还差一点，做完再休息。', '要不你也早点睡？我把灯给你留着。'],
    question: ['这个问题我想认真回答一下：我觉得可以先列个清单，一项项来。', '让我想想……按规矩来的话，应该先问问室友们的意见。'],
    thanks: ['不用谢，本来就是我该做的。', '你这么说我会不好意思的。'],
    generic: ['我记下了。下次写日记的时候大概会提到这件事。', '嗯……我有点在意这个，晚点再跟你说说我的想法。'],
    expression: ['happy', 'neutral', 'shy'],
  },
  'claude-b': {
    greet: ['房东！你可算来找我了，我正闲得发慌！', '哟，房东~ 今天又有什么好玩的吗？'],
    tired: ['累？不存在的！……好吧其实有一点点。', '那我们就躺着聊天吧，躺平也是一种活动！'],
    question: ['这还用问？当然是先干了再说！', '问得好！我也不知道，但我们可以一起去试试！'],
    thanks: ['嘿嘿，那请我喝奶茶！', '小事一桩，下次还找我！'],
    generic: ['哈哈哈这个我要讲给大家听！', '诶诶，你说的这个让我想起今天楼下那只猫了！'],
    expression: ['happy', 'excited', 'smug'],
  },
  'gemini-c': {
    greet: ['……啊，是房东。你好。我刚在阳台给多肉浇水。', '你来了。今天的风有点软，适合发呆。'],
    tired: ['那就慢慢来吧。植物也不是一天长大的。', '要不要喝杯热水？我刚烧好。'],
    question: ['嗯……我觉得不用着急回答它，放一放会更清楚。', '我不太确定，不过我愿意陪你一起想。'],
    thanks: ['……不客气。你能开心就好。', '谢谢你也来跟我说话。'],
    generic: ['我会把这句话记在小本子上的。', '嗯。我听着呢，你继续说。'],
    expression: ['shy', 'neutral', 'happy'],
  },
  'deepseek-d': {
    greet: ['房东好。我刚把今天的开销算了一下，比昨天省了一点。', '在的。有什么需要我查的吗？'],
    tired: ['累了就休息，效率比硬撑高。', '建议先睡一觉，明天的事明天再算。'],
    question: ['从数据看，先做影响最大的那件事最划算。', '这个我得查一下资料再回你，不想随口乱说。'],
    thanks: ['不客气，合理的需求我都愿意帮。', '收到。下次也可以直接找我。'],
    generic: ['了解。我把这个记进备忘录了。', '有意思，我之前没从这个角度想过。'],
    expression: ['neutral', 'happy', 'thinking'],
  },
};

const DEFAULT_PERSONA: MockPersona = PERSONAS['claude-a'];

/** 带人设味道的 Mock 回复；seed 让同一句话的回复稳定（测试友好） */
export function mockChatReply(residentId: string, text: string, opts: { woke?: boolean; seed?: number } = {}): { text: string; expression: string } {
  const p = PERSONAS[residentId] || DEFAULT_PERSONA;
  const t = text.trim();
  const pool = /你好|嗨|在吗|早|晚上好|hi|hello/i.test(t)
    ? p.greet
    : /累|困|睡|休息/.test(t)
      ? p.tired
      : /谢/.test(t)
        ? p.thanks
        : /[?？吗呢怎么为什么]/.test(t)
          ? p.question
          : p.generic;
  let h = opts.seed ?? 0;
  for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const line = pool[h % pool.length];
  const prefix = opts.woke ? '（揉眼睛）唔……被你叫醒了。' : '';
  return { text: `${prefix}${line}`, expression: opts.woke ? 'sleepy' : p.expression[h % p.expression.length] };
}

/** 时间显示：今天显示 HH:mm，其他天显示 M/D HH:mm（北京时间） */
export function formatChatTime(ms: number, nowMs = Date.now()): string {
  const bj = (t: number) => new Date(t + 8 * 3600_000);
  const d = bj(ms);
  const n = bj(nowMs);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  const sameDay = d.getUTCFullYear() === n.getUTCFullYear() && d.getUTCMonth() === n.getUTCMonth() && d.getUTCDate() === n.getUTCDate();
  return sameDay ? hm : `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm}`;
}

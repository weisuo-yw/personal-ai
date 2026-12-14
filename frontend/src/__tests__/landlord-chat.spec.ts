import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  CHAT_UNSUPPORTED_MESSAGE,
  chatErrorFromException,
  chatErrorInfo,
  mergeChatMessages,
  mockChatReply,
  normalizeChatMessage,
  normalizeChatPage,
  normalizeChatSendResult,
  normalizeChatWsPayload,
  type LandlordChatMessage,
} from '@/api/landlord-chat';
import { ApiError, TerrariumApiClient } from '@/api/client';
import { formatRoomEvent } from '@/utils/event-format';
import { useWorldStore } from '@/stores/world';

// 后端契约里的成功响应
const SEND_OK = {
  ok: true,
  reply: { id: 12, resident_id: 'deepseek-d', role: 'resident', text: '在的。', expression: 'happy', created_at: 1765512000123 },
  user_msg: { id: 11, resident_id: 'deepseek-d', role: 'landlord', text: '在吗', created_at: 1765511998000 },
  woke: false,
};

const msg = (id: number | string, role: 'landlord' | 'resident', text: string, extra: Partial<LandlordChatMessage> = {}): LandlordChatMessage => ({
  id,
  resident_id: 'deepseek-d',
  role,
  text,
  expression: null,
  created_at: 1_765_500_000_000 + (typeof id === 'number' ? id : 0),
  ...extra,
});

const stubWindow = () =>
  vi.stubGlobal('window', {
    location: { search: '', origin: 'http://localhost:5173' },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('landlord chat: normalize', () => {
  it('reads the contract shapes', () => {
    const r = normalizeChatSendResult(SEND_OK, 'deepseek-d');
    expect(r.ok).toBe(true);
    expect(r.reply).toMatchObject({ id: 12, role: 'resident', text: '在的。', expression: 'happy', created_at: 1765512000123 });
    expect(r.user_msg).toMatchObject({ id: 11, role: 'landlord', expression: null });
    expect(r.woke).toBe(false);

    const page = normalizeChatPage({ ok: true, resident_id: 'deepseek-d', messages: [SEND_OK.reply, SEND_OK.user_msg] }, 'deepseek-d');
    expect(page?.messages.map((m) => m.id)).toEqual([11, 12]);
  });

  it('tolerates odd rows', () => {
    // 秒级时间戳、字符串 id、缺 resident_id、别名角色
    expect(normalizeChatMessage({ id: '7', role: 'user', content: 'hi', created_at: 1765512000 }, 'gemini-c')).toMatchObject({
      id: 7,
      resident_id: 'gemini-c',
      role: 'landlord',
      created_at: 1765512000000,
    });
    expect(normalizeChatMessage({ id: 1, role: 'resident', text: '   ' }, 'x')).toBeNull();
    expect(normalizeChatMessage({ id: 1, role: 'robot', text: 'a' }, 'x')).toBeNull();
    expect(normalizeChatMessage(null)).toBeNull();
    expect(normalizeChatPage([{ id: 3, role: 'resident', text: 'a' }, 'junk'], 'claude-a')?.messages).toHaveLength(1);
    expect(normalizeChatPage({ ok: true }, 'claude-a')).toBeNull();
    // ok:true 却没有 reply 当作失败
    expect(normalizeChatSendResult({ ok: true }, 'claude-a')).toMatchObject({ ok: false, error: 'bad_response' });
    expect(normalizeChatSendResult({ ok: false, error: 'chat_busy', message: '她还在回', retry_after_ms: '3000' }, 'a')).toMatchObject({
      ok: false,
      error: 'chat_busy',
      message: '她还在回',
      retry_after_ms: 3000,
    });
    expect(normalizeChatWsPayload({ resident_id: 'deepseek-d', user_msg: SEND_OK.user_msg, reply: SEND_OK.reply, woke: true })).toMatchObject({
      resident_id: 'deepseek-d',
      woke: true,
    });
    expect(normalizeChatWsPayload({ resident_id: 'deepseek-d' })).toBeNull();
  });
});

describe('landlord chat: dedupe merge', () => {
  it('merges by id and keeps order', () => {
    const a = mergeChatMessages([msg(1, 'landlord', 'a'), msg(2, 'resident', 'b')], [msg(2, 'resident', 'b'), msg(3, 'landlord', 'c')]);
    expect(a.map((m) => m.id)).toEqual([1, 2, 3]);
    // 加载更早：插到前面
    const b = mergeChatMessages(a, [msg(-1 + 0, 'resident', 'old')]);
    expect(b[0].text).toBe('old');
  });

  it('a confirmed landlord message replaces the optimistic one (HTTP or WS first, either way one copy)', () => {
    const pending = msg('local-1', 'landlord', '在吗', { pending: true, created_at: Date.now() });
    const base = [msg(5, 'resident', '上次的话'), pending];
    const user = normalizeChatMessage(SEND_OK.user_msg)!;
    const reply = normalizeChatMessage(SEND_OK.reply)!;
    // WS 先到
    const afterWs = mergeChatMessages(base, [user, reply]);
    expect(afterWs.map((m) => m.id)).toEqual([5, 11, 12]);
    // HTTP 后到：不重复
    const afterHttp = mergeChatMessages(afterWs, [user, reply]);
    expect(afterHttp.map((m) => m.id)).toEqual([5, 11, 12]);
    expect(afterHttp.some((m) => m.pending)).toBe(false);
  });

  it('optimistic rows stay after confirmed ones', () => {
    const list = mergeChatMessages([msg('local-x', 'landlord', '新的', { pending: true, created_at: 1 })], [msg(9, 'resident', '旧的')]);
    expect(list.map((m) => m.id)).toEqual([9, 'local-x']);
  });
});

describe('landlord chat: error copy', () => {
  it('prefers the backend Chinese message', () => {
    const e = chatErrorFromException(new ApiError(409, JSON.stringify({ ok: false, error: 'chat_busy', message: '深寻D还在回你上一句' })));
    expect(e).toMatchObject({ code: 'chat_busy', message: '深寻D还在回你上一句', unsupported: false });
  });

  it('falls back by error code and appends retry_after', () => {
    expect(chatErrorInfo({ status: 503, body: { error: 'model_unavailable' } }).message).toBe('她的模型暂时连不上');
    expect(chatErrorInfo({ status: 429, body: { error: 'rate_limited', retry_after_ms: 4200 } }).message).toBe('发得太快了，歇一会儿再聊（约 5 秒后再试）');
    expect(chatErrorInfo({ status: 504, body: { error: 'model_timeout' } }).message).toMatch(/再试/);
  });

  it('a 404 without an error field means the route is missing (backend not restarted)', () => {
    expect(chatErrorFromException(new ApiError(404, 'HTTP 404 /api/residents/claude-a/chat'))).toMatchObject({
      unsupported: true,
      message: CHAT_UNSUPPORTED_MESSAGE,
    });
    expect(chatErrorFromException(new ApiError(404, '{"ok":false,"route":"missing"}')).unsupported).toBe(true);
    // 404 resident_not_found 是真实的业务错误
    const nf = chatErrorFromException(new ApiError(404, JSON.stringify({ ok: false, error: 'resident_not_found', message: '没有这位居民' })));
    expect(nf).toMatchObject({ unsupported: false, message: '没有这位居民' });
  });

  it('timeout and network errors', () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(chatErrorFromException(abort).message).toMatch(/2 分钟/);
    expect(chatErrorFromException(new TypeError('Failed to fetch')).message).toBe('连不上后端：Failed to fetch');
    expect(chatErrorInfo({ status: 500, body: null }).message).toBe('私聊失败（HTTP 500）');
  });
});

describe('landlord chat: mock replies', () => {
  it('replies in character, stable for the same input', () => {
    const a = mockChatReply('deepseek-d', '你好', { seed: 1 });
    expect(a.text).toBe(mockChatReply('deepseek-d', '你好', { seed: 1 }).text);
    expect(a.text.length).toBeGreaterThan(4);
    expect(mockChatReply('claude-b', '谢谢你').text).not.toBe(mockChatReply('gemini-c', '谢谢你').text);
    const woke = mockChatReply('gemini-c', '在吗', { woke: true });
    expect(woke.text).toMatch(/叫醒/);
    expect(woke.expression).toBe('sleepy');
  });

  it('store in mock mode: ~1s reply, no network, WS echo deduped, wakes a sleeper', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    stubWindow();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const store = useWorldStore();
    store.configureConnection({ mode: 'mock', baseUrl: '', token: '', perfProfile: 'standard' }, { persist: false });
    const adapter = store.getMockAdapter()!;
    const snap = (adapter as unknown as { snapshot: { residents: Array<{ resident_id: string; activity: string; enabled: boolean }> } }).snapshot;
    snap.residents.find((r) => r.resident_id === 'gemini-c')!.activity = 'sleeping';

    const p = store.sendResidentChat('gemini-c', '在吗？');
    expect(store.residentChats['gemini-c'].sending).toBe(true);
    expect(store.residentChats['gemini-c'].messages).toMatchObject([{ role: 'landlord', pending: true, text: '在吗？' }]);
    // 发送中再发：拒绝
    expect((await store.sendResidentChat('gemini-c', '再来一句')).ok).toBe(false);

    await vi.advanceTimersByTimeAsync(1500);
    const r = await p;
    expect(r).toEqual({ ok: true, woke: true });
    const st = store.residentChats['gemini-c'];
    expect(st.sending).toBe(false);
    expect(st.lastWoke).toBe(true);
    expect(st.messages.map((m) => m.role)).toEqual(['landlord', 'resident']);
    expect(st.messages.some((m) => m.pending)).toBe(false);
    expect(st.messages[1].text).toMatch(/叫醒/);
    expect(fetchSpy).not.toHaveBeenCalled();
    // 事件流里有一条「私聊」摘要
    const feed = store.recentEvents.find((e) => e.event_type === 'landlord_chat');
    expect(feed).toBeTruthy();
    expect(formatRoomEvent(feed!).typeLabel).toBe('私聊');

    // 历史接口与记录一致
    await store.loadResidentChat('gemini-c');
    expect(store.residentChats['gemini-c'].messages).toHaveLength(2);
  });

  it('viewer cannot chat; a paused resident gets the backend-style refusal', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    stubWindow();
    const store = useWorldStore();
    store.configureConnection({ mode: 'mock', baseUrl: '', token: '', perfProfile: 'standard' }, { persist: false });
    const snap = (store.getMockAdapter() as unknown as { snapshot: { residents: Array<{ resident_id: string; enabled: boolean }> } }).snapshot;
    snap.residents.find((r) => r.resident_id === 'claude-a')!.enabled = false;
    const r = await store.sendResidentChat('claude-a', '你好');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/暂停/);
    expect(store.residentChats['claude-a'].messages).toHaveLength(0);

    store.isViewer = true;
    expect(await store.sendResidentChat('claude-b', '你好')).toEqual({ ok: false, message: '只读访客不能和居民私聊' });
  });
});

describe('landlord chat: live mode', () => {
  it('a missing route degrades to the "restart terrarium" notice and puts nothing in the list', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.connectionMode = 'direct';
    vi.spyOn(TerrariumApiClient.prototype, 'sendResidentChat').mockRejectedValueOnce(new ApiError(404, 'HTTP 404 /api/residents/claude-a/chat'));
    const r = await store.sendResidentChat('claude-a', '你好');
    expect(r).toEqual({ ok: false, message: CHAT_UNSUPPORTED_MESSAGE });
    expect(store.residentChats['claude-a']).toMatchObject({ unsupported: true, sending: false, messages: [] });

    vi.spyOn(TerrariumApiClient.prototype, 'getResidentChat').mockResolvedValueOnce(
      normalizeChatPage({ messages: [SEND_OK.user_msg, SEND_OK.reply] }, 'deepseek-d'),
    );
    await store.loadResidentChat('deepseek-d');
    expect(store.residentChats['deepseek-d']).toMatchObject({ loaded: true, hasMore: false });
    expect(store.residentChats['deepseek-d'].messages.map((m) => m.id)).toEqual([11, 12]);
  });

  it('a WS landlord_chat (e.g. from another tab) is appended once, before or after the HTTP reply', async () => {
    setActivePinia(createPinia());
    stubWindow();
    const store = useWorldStore();
    // mock 适配器的 emit 走的就是 store 的 WS 分发（handleWsEvent）
    store.configureConnection({ mode: 'mock', baseUrl: '', token: '', perfProfile: 'standard' }, { persist: false });
    const emit = (payload: Record<string, unknown>) =>
      (store.getMockAdapter() as unknown as { emit: (t: string, p: Record<string, unknown>) => void }).emit('landlord_chat', payload);
    store.connectionMode = 'direct';
    let resolveSend!: (v: ReturnType<typeof normalizeChatSendResult>) => void;
    vi.spyOn(TerrariumApiClient.prototype, 'sendResidentChat').mockReturnValueOnce(new Promise((res) => (resolveSend = res)));
    const p = store.sendResidentChat('deepseek-d', '在吗');
    // WS 先到
    emit({ resident_id: 'deepseek-d', user_msg: SEND_OK.user_msg, reply: SEND_OK.reply, woke: false, event_id: 99, ts: Date.now() });
    expect(store.residentChats['deepseek-d'].messages.map((m) => m.id)).toEqual([11, 12]);
    resolveSend(normalizeChatSendResult(SEND_OK, 'deepseek-d'));
    expect((await p).ok).toBe(true);
    expect(store.residentChats['deepseek-d'].messages.map((m) => m.id)).toEqual([11, 12]);
    // 重复推送
    emit({ resident_id: 'deepseek-d', user_msg: SEND_OK.user_msg, reply: SEND_OK.reply, woke: true });
    expect(store.residentChats['deepseek-d'].messages).toHaveLength(2);
    expect(store.residentChats['deepseek-d'].lastWoke).toBe(true);
  });

  it('client: GET builds the query, POST uses a long timeout', async () => {
    const client = new TerrariumApiClient('http://x', 't');
    const req = vi
      .spyOn(client as unknown as { request: (p: string, init?: RequestInit, t?: number) => Promise<unknown> }, 'request')
      .mockResolvedValue({ ok: true, messages: [] });
    await client.getResidentChat('deepseek-d', { limit: 500, before: 11 });
    expect(req).toHaveBeenCalledWith('/api/residents/deepseek-d/chat?limit=200&before=11');
    req.mockResolvedValueOnce(SEND_OK);
    const r = await client.sendResidentChat('deepseek-d', '在吗');
    expect(r.ok).toBe(true);
    expect(req).toHaveBeenLastCalledWith('/api/residents/deepseek-d/chat', { method: 'POST', body: JSON.stringify({ text: '在吗' }) }, 120_000);
  });
});

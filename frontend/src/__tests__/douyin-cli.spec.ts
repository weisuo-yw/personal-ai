import { describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { normalizeDouyinCliLogin, normalizeDouyinCliStatus, normalizeFeedsStatus } from '@/stores/music-learning';
import { useWorldStore } from '@/stores/world';

const RAW_STATUS = {
  enabled: true,
  browser_available: true,
  publish_enabled: true,
  loads_today: 0,
  daily_cap: 60,
  douyin: {},
  tieba: {},
  douyin_cli: {
    enabled: true,
    installed: true,
    logged_in: true,
    token_expires_at: '2026-12-05T07:14:10.8330672+08:00',
    reauthorization_required: false,
    last_ok_at: 1796318000000,
    last_error: null,
    capabilities: ['favorites'],
  },
};

describe('Douyin official CLI status + QR login contract', () => {
  it('normalizes the CLI block inside feeds_status, including the CLI’s 7-digit-fraction ISO expiry', () => {
    const f = normalizeFeedsStatus(RAW_STATUS)!;
    expect(f.douyin_cli).toEqual({
      enabled: true,
      installed: true,
      logged_in: true,
      token_expires_at: Date.parse('2026-12-04T23:14:10.833Z'),
      reauthorization_required: false,
      last_ok_at: 1796318000000,
      last_error: null,
      capabilities: ['favorites'],
    });
    // 旧后端没有这一块：字段不出现（面板据此隐藏）；后端明确给 null：保留 null
    const { douyin_cli: _omit, ...old } = RAW_STATUS;
    expect('douyin_cli' in normalizeFeedsStatus(old)!).toBe(false);
    expect(normalizeFeedsStatus({ ...RAW_STATUS, douyin_cli: null })!.douyin_cli).toBeNull();
  });

  it('keeps "not checked yet" distinct from "logged out" and keeps the last error', () => {
    const s = normalizeDouyinCliStatus({ enabled: true, installed: true, logged_in: null, last_error: { error: 'AUTH_REQUIRED', message: '请重新扫码', at: 1796318000000 } })!;
    expect(s.logged_in).toBeNull();
    expect(s.reauthorization_required).toBeNull();
    expect(s.last_error).toEqual({ error: 'AUTH_REQUIRED', message: '请重新扫码', at: 1796318000000 });
    expect(normalizeDouyinCliStatus('nope')).toBeNull();
  });

  it('lets only a PNG data URL and an https verification link through', () => {
    const ok = normalizeDouyinCliLogin({
      status: 'pending',
      expires_at: '2026-12-05T01:23:44.9901541+08:00',
      retry_after_seconds: 0,
      qr_data_url: 'data:image/png;base64,iVBORw0KGgo=',
      verification_url: 'https://api.amemv.com/x?user_code=1',
    });
    expect(ok).toMatchObject({ status: 'pending', retry_after_seconds: 1, qr_data_url: 'data:image/png;base64,iVBORw0KGgo=', verification_url: 'https://api.amemv.com/x?user_code=1' });
    const bad = normalizeDouyinCliLogin({
      status: 'pending',
      qr_data_url: 'data:text/html;base64,PHNjcmlwdD4=',
      verification_url: 'javascript:alert(1)',
    });
    expect(bad).toMatchObject({ qr_data_url: null, verification_url: null, retry_after_seconds: 2 });
    expect(normalizeDouyinCliLogin({ status: 'success', expires_at: 1796339650000 })).toEqual({ status: 'success', expires_at: 1796339650000 });
    expect(normalizeDouyinCliLogin({ status: 'error', error: 'AUTH_DEVICE_UNAVAILABLE', message: '设备信息采集失败' })).toEqual({
      status: 'error',
      error: 'AUTH_DEVICE_UNAVAILABLE',
      message: '设备信息采集失败',
    });
    expect(normalizeDouyinCliLogin(undefined)).toEqual({ status: 'error', error: 'bad_response', message: null });
  });

  it('the store never starts a real login in mock mode', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.connectionMode = 'mock';
    const r = await store.douyinCliLogin('begin');
    expect(r.status).toBe('error');
  });
});

import { session } from 'electron';
import type { ProxyTestResult } from '../src/types';
import { parseProxyUrl, setSessionProxyCredentials } from './proxyAuth';

export async function testProxy(proxyUrl: string): Promise<ProxyTestResult> {
  const partition = `proxy-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ses = session.fromPartition(partition);

  try {
    const trimmed = proxyUrl.trim();
    if (trimmed) {
      const parsed = parseProxyUrl(trimmed);
      setSessionProxyCredentials(ses, parsed);
      await ses.setProxy({ proxyRules: parsed.proxyRules });
    } else {
      setSessionProxyCredentials(ses, { proxyRules: '' });
      await ses.setProxy({ mode: 'system' });
    }

    const check = async (url: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const started = Date.now();
      try {
        const response = await ses.fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'MuseDesk-ProxyCheck/1.2' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { data: await response.json(), latencyMs: Date.now() - started };
      } finally {
        clearTimeout(timer);
      }
    };

    let result: { data: any; latencyMs: number };
    try {
      result = await check('https://ipwho.is/');
      if (result.data?.success === false) throw new Error('IP lookup service rejected the request');
      const data = result.data as {
        success?: boolean; ip?: string; country_code?: string; country?: string; city?: string;
      };
      const regionParts = [data.country_code || data.country, data.city].filter(Boolean);
      return { ok: true, latencyMs: result.latencyMs, ip: data.ip, region: regionParts.join(' · ') || undefined };
    } catch {
      result = await check('https://api.ipify.org?format=json');
      const data = result.data as { ip?: string };
      return { ok: true, latencyMs: result.latencyMs, ip: data.ip };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Proxy connection failed',
    };
  } finally {
    try {
      setSessionProxyCredentials(ses, { proxyRules: '' });
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {
      // Ignore temporary session cleanup errors.
    }
  }
}

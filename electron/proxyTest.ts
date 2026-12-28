import { BrowserWindow, session } from 'electron';
import type { ProxyTestResult } from '../src/types';
import { parseProxyUrl, setSessionProxyCredentials } from './proxyAuth';

export async function testProxy(proxyUrl: string): Promise<ProxyTestResult> {
  const partition = `proxy-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ses = session.fromPartition(partition);
  let testWindow: BrowserWindow | null = null;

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

    // Electron's app 'login' event is associated with WebContents requests.
    // session.fetch() does not provide a WebContents, so it cannot reliably
    // exercise the session-scoped proxy-auth handler. Use a hidden window
    // backed by the same session, just like an account's embedded view.
    testWindow = new BrowserWindow({
      show: false,
      webPreferences: { session: ses, contextIsolation: true, sandbox: true },
    });

    const check = async (url: string) => {
      const started = Date.now();
      await testWindow!.loadURL(url);
      const body = await testWindow!.webContents.executeJavaScript('document.body.innerText');
      let data: any;
      try {
        data = JSON.parse(String(body).trim());
      } catch {
        throw new Error('IP lookup returned an unexpected response');
      }
      return { data, latencyMs: Date.now() - started };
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
      if (!data.ip) throw new Error('IP lookup did not return an IP address');
      return { ok: true, latencyMs: result.latencyMs, ip: data.ip };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Proxy connection failed',
    };
  } finally {
    try {
      if (testWindow && !testWindow.isDestroyed()) testWindow.destroy();
      setSessionProxyCredentials(ses, { proxyRules: '' });
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {
      // Ignore temporary session cleanup errors.
    }
  }
}

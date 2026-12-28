import { app, type Session, type WebContents } from 'electron';

export interface ParsedProxy {
  proxyRules: string;
  username?: string;
  password?: string;
  authKey?: string;
}

const credentialsBySession = new WeakMap<Session, ParsedProxy>();
const credentialsByEndpoint = new Map<string, ParsedProxy>();
let handlerInstalled = false;

/** Parse a proxy URL and remove user-info before passing it to Chromium. */
export function parseProxyUrl(input: string): ParsedProxy {
  const value = input.trim();
  if (!value) return { proxyRules: '' };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid proxy URL. Use http://host:port or http://username:password@host:port.');
  }

  const protocol = url.protocol.toLowerCase();
  if (!['http:', 'https:', 'socks5:'].includes(protocol)) {
    throw new Error('Unsupported proxy protocol. Use HTTP, HTTPS, or SOCKS5.');
  }
  if (!url.hostname || !url.port) {
    throw new Error('Proxy URL must include a hostname and port.');
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Proxy URL must not contain a path, query, or fragment.');
  }

  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  if ((username && !password) || (!username && password)) {
    throw new Error('Provide both proxy username and password, or neither.');
  }
  if (username && protocol === 'socks5:') {
    throw new Error('Authenticated SOCKS5 is not supported by this MuseDesk integration. Use an HTTP proxy endpoint.');
  }

  const proxyRules = `${protocol}//${url.host}`;
  const authKey = `${url.hostname.toLowerCase()}:${url.port}`;
  return { proxyRules, username: username || undefined, password: password || undefined, authKey };
}

export function setSessionProxyCredentials(ses: Session, parsed: ParsedProxy): void {
  const previous = credentialsBySession.get(ses);
  if (previous?.authKey) credentialsByEndpoint.delete(previous.authKey);
  if (parsed.username && parsed.password && parsed.authKey) {
    credentialsBySession.set(ses, parsed);
    // Fallback is used by Electron requests that do not expose a WebContents.
    credentialsByEndpoint.set(parsed.authKey, parsed);
  } else {
    credentialsBySession.delete(ses);
  }
}

export function installProxyAuthHandler(): void {
  if (handlerInstalled) return;
  handlerInstalled = true;
  app.on('login', (event, webContents: WebContents | null, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    const endpoint = `${authInfo.host.toLowerCase().replace(/^\[|\]$/g, '')}:${authInfo.port}`;
    const credentials = webContents
      ? credentialsBySession.get(webContents.session)
      : credentialsByEndpoint.get(endpoint);
    if (!credentials?.username || !credentials.password) return;
    event.preventDefault();
    callback(credentials.username, credentials.password);
  });
}

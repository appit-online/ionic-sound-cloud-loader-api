import { HTTP } from '@awesome-cordova-plugins/http/ngx';
import { soundCloudUrl, clientIdRegex } from '../config/config';

/**
 * Wraps errors of the native http plugin (which rejects with plain objects like
 * `{ status, error, headers }`) into a real Error that keeps the status code.
 */
export function httpError(prefix: string, e: any): Error & { status?: number } {
  const status = typeof e?.status === 'number' ? e.status : undefined;
  const detail = e?.error ?? e?.message ?? (typeof e === 'string' ? e : JSON.stringify(e));
  const err: Error & { status?: number } = new Error(`${prefix}${status ? ` (HTTP ${status})` : ''}: ${detail}`);
  err.status = status;
  return err;
}

export const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Headers with a desktop User-Agent, whatever the caller passes: with a mobile (or no) UA soundcloud.com answers
 * 307 -> m.soundcloud.com, whose page has none of the asset bundles that carry the client_id.
 */
export function desktopHeaders(headers: { [key: string]: string } = {}): { [key: string]: string } {
  const merged = buildHeaders(headers);
  Object.keys(merged)
    .filter(key => key.toLowerCase() === 'user-agent')
    .forEach(key => delete merged[key]);

  return { ...merged, 'User-Agent': DESKTOP_USER_AGENT };
}

export async function getClientId(headers: { [key: string]: string } = {}): Promise<string> {
  const httpClient = new HTTP();
  const pageHeaders = desktopHeaders(headers);

  try {
    // SoundCloud HTML laden
    const soundCloudDom = (await httpClient.get(soundCloudUrl, {}, pageHeaders)).data as string;

    // Script-URLs extrahieren (Attribut-Reihenfolge ist egal)
    const urls: string[] = [];
    const scriptTag = /<script[^>]*\ssrc="(https:\/\/[^"]+\.js)"[^>]*>/g;
    for (const m of soundCloudDom.matchAll(scriptTag)) {
      if (/sndcdn\.com\/assets\//.test(m[1])) { urls.push(m[1]); }
    }

    // Die Client-ID steckt in einem der App-Bundles, meist im letzten -> rückwärts suchen
    for (const url of urls.reverse()) {
      const response = await httpClient.get(url, {}, pageHeaders);
      const matchResult = (response.data as string).match(clientIdRegex);
      if (matchResult !== null) {
        return matchResult[1] as string;
      }
    }

    throw new Error('client_id not found in any script bundle');
  } catch (e) {
    throw httpError("Can't get client id", e);
  }
}

export function buildHeaders (options?: any): { [key: string]: string } {
  const baseHeaders = {
    'User-Agent': DESKTOP_USER_AGENT,
    'Accept': '*/*',
    'Accept-Encoding': 'gzip, deflate, br',
  };

  // Merge mit options und zwinge alle Werte zu Strings
  const merged = { ...baseHeaders, ...options };

  Object.keys(merged).forEach(key => {
    merged[key] = String(merged[key]);
  });

  return merged;
}

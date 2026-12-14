import { Playlist, Track, User } from '../@types/model';
import { apiBaseUrl } from '../config/config';
import { HTTP } from '@awesome-cordova-plugins/http/ngx';
import { buildHeaders, desktopHeaders, httpError } from './client';

const SHORT_LINK_HOST = 'on.soundcloud.com';
// api-v2 /tracks accepts at most 50 ids per request
const TRACKS_BATCH_SIZE = 50;

export const getTrack = async (
  clientId: string,
  url: string,
  headers: { [key: string]: string } = {},
): Promise<Track> => {
  try {
    return (await getSingleItemInfo(clientId, url, headers)) as Track;
  } catch (e) {
    throw e instanceof Error ? e : httpError('Invalid track url', e);
  }
};

export const getSingleItemInfo = async (
  clientId: string,
  url: string,
  headers: { [key: string]: string } = {},
): Promise<Playlist | Track | User> => {
  const fullUrl = await expandShortUrl(url, headers);

  try {
    const httpClient = new HTTP();
    const cleanedURL = cleanSoundCloudUrl(fullUrl);
    const requestUrl = `${apiBaseUrl}/resolve?url=${encodeURIComponent(cleanedURL)}&client_id=${clientId}`;

    const response = await httpClient.get(requestUrl, {}, buildHeaders(headers));
    return JSON.parse(response.data) as Playlist | Track | User;
  } catch (e) {
    throw httpError('Invalid resolve url', e);
  }
};

/**
 * A track, or a playlist / system playlist (e.g. "discover/sets/personalized-tracks::…") whose `tracks` all have
 * their details: SoundCloud sends only the first few completely, the rest as bare ids.
 */
export const resolve = async (
  clientId: string,
  url: string,
  headers: { [key: string]: string } = {},
): Promise<Track | Playlist> => {
  const item = (await getSingleItemInfo(clientId, url, headers)) as any;
  if (item?.kind !== 'playlist' && item?.kind !== 'system-playlist') {
    return item as Track;
  }

  const tracks = await completeTracks(clientId, Array.isArray(item.tracks) ? item.tracks : [], headers);

  return { ...item, tracks } as Playlist;
};

/** Tracks without details are loaded by id (order kept); tracks SoundCloud does not return are left out. */
export async function completeTracks(
  clientId: string,
  tracks: Track[],
  headers: { [key: string]: string } = {},
): Promise<Track[]> {
  const missing = tracks.filter(t => !isComplete(t) && t?.id).map(t => t.id);
  const loaded = new Map<number, Track>();

  const httpClient = new HTTP();
  for (let i = 0; i < missing.length; i += TRACKS_BATCH_SIZE) {
    const ids = missing.slice(i, i + TRACKS_BATCH_SIZE).join(',');
    try {
      const response = await httpClient.get(
        `${apiBaseUrl}/tracks?ids=${encodeURIComponent(ids)}&client_id=${clientId}`,
        {},
        buildHeaders(headers),
      );
      const list = JSON.parse(response.data);
      for (const track of Array.isArray(list) ? list : []) {
        loaded.set(track.id, track);
      }
    } catch (e) {
      throw httpError('Invalid tracks request', e);
    }
  }

  return tracks.map(t => (isComplete(t) ? t : loaded.get(t?.id))).filter((t): t is Track => !!t && isComplete(t));
}

function isComplete(track: Track | undefined): boolean {
  return !!track?.title && !!track?.permalink_url;
}

/** on.soundcloud.com/<code> share links redirect (302) to the full URL; /resolve answers 404 for them. */
export async function expandShortUrl(url: string, headers: { [key: string]: string } = {}): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
  } catch {
    return url;
  }

  if (parsed.hostname !== SHORT_LINK_HOST) {
    return url;
  }

  try {
    const httpClient = new HTTP();
    // HEAD: only the redirect is needed, not the page; desktop UA so the target is not the mobile site
    const response: any = await httpClient.sendRequest(parsed.toString(), {
      method: 'head',
      headers: desktopHeaders(headers),
    });
    const target: string = response?.url || '';

    return target && !target.includes(SHORT_LINK_HOST) ? target : url;
  } catch (e) {
    throw httpError('Invalid short url', e);
  }
}

export function cleanSoundCloudUrl(url: string): string {
  try {
    // Schema erzwingen
    const tempUrl = url.startsWith('http') ? url : `https://${url}`;
    const parsedUrl = new URL(tempUrl);

    // Nur SoundCloud-Domains zulassen
    const validHosts = ['soundcloud.com', 'm.soundcloud.com', 'www.soundcloud.com'];
    if (!validHosts.includes(parsedUrl.hostname) || parsedUrl.pathname.length <= 1) {
      throw new Error('Invalid hostname');
    }

    // Mobile Subdomain entfernen
    const host = 'soundcloud.com';

    // Nur Pfad behalten, Query-Parameter entfernen
    const cleanPath = parsedUrl.pathname;

    return `https://${host}${cleanPath}`;
  } catch (err) {
    return url; // fallback: originale URL zurückgeben
  }
}

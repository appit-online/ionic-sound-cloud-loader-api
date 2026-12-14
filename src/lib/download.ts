import { HTTP } from '@awesome-cordova-plugins/http/ngx';
import { getTrack } from './track';
import { buildHeaders, httpError } from './client';
import { Track, Transcoding } from '../@types/model';

export interface StreamInfo {
  /** Resolved media url (mp3 for progressive, .m3u8 playlist for hls) */
  url: string;
  protocol: 'progressive' | 'hls';
  mimeType: string;
  /** File extension of the downloaded audio: mp3 | m4a | ogg */
  extension: 'mp3' | 'm4a' | 'ogg';
  /** true if SoundCloud only delivers a ~30s preview (policy SNIP, e.g. major label tracks) */
  preview: boolean;
}

export interface AudioDownload {
  data: ArrayBuffer;
  mimeType: string;
  extension: 'mp3' | 'm4a' | 'ogg';
  preview: boolean;
}

const extensionFor = (mime: string): 'mp3' | 'm4a' | 'ogg' =>
  /mp4|aac/.test(mime) ? 'm4a' : /ogg|opus/.test(mime) ? 'ogg' : 'mp3';

/** progressive first, then HLS: aac (mp4) > mp3 > opus; the `mpegurl` master playlist is skipped */
// DRM protected streams ("cbc-encrypted-hls" = FairPlay, "ctr-encrypted-hls" = Widevine/PlayReady): not playable here
const PLAIN_PROTOCOLS = ['progressive', 'hls'];

function pickTranscoding(track: Track): Transcoding | undefined {
  const list = (track.media?.transcodings ?? [])
    .filter(t => PLAIN_PROTOCOLS.includes(t.format.protocol) && !/mpegurl/i.test(t.format.mime_type));
  const rank = (t: Transcoding) =>
    (t.format.protocol === 'progressive' ? 0 : 10) +
    (/mp4/.test(t.format.mime_type) ? 0 : /mpeg/.test(t.format.mime_type) ? 1 : 2) +
    (t.quality === 'sq' ? 0 : 0.5);
  return list.sort((a, b) => rank(a) - rank(b))[0];
}

export async function getM3u8Url(clientId: string,
                                 url: string,
                                 headers: { [key: string]: string } = {},
                                 trackAuthorization?: string): Promise<string> {
  const httpClient = new HTTP();

  const _url = `${url}?client_id=${clientId}${trackAuthorization ? '&track_authorization=' + trackAuthorization : ''}`;
  try {
    const response = await httpClient.get(
      _url,
      {},
      buildHeaders(headers)
    );

    const parsed = JSON.parse(response.data) as { url: string };
    return parsed.url;
  } catch (e) {
    throw httpError('Invalid stream url', e);
  }
}

export async function getStreamInfo(clientId: string, url: string,
                                    headers: { [key: string]: string } = {}): Promise<StreamInfo> {
  const track = await getTrack(clientId, url, headers);
  const transcoding = pickTranscoding(track);

  if (!transcoding) {
    const protectedOnly = (track.media?.transcodings ?? []).some(t => /encrypted/i.test(t.format.protocol));
    throw new Error(protectedOnly
      ? 'Track is DRM protected (encrypted streams only), it cannot be played or saved'
      : 'No playable stream found (track not streamable?)');
  }

  const streamUrl = await getM3u8Url(clientId, transcoding.url, headers, track.track_authorization);
  return {
    extension: extensionFor(transcoding.format.mime_type),
    mimeType: transcoding.format.mime_type.split(';')[0],
    preview: track.policy === 'SNIP' || !!transcoding.snipped,
    protocol: transcoding.format.protocol === 'progressive' ? 'progressive' : 'hls',
    url: streamUrl,
  };
}

/**
 * Returns the direct mp3 url of a progressive stream.
 * Most full-length tracks are HLS only -> use getStreamInfo() / downloadAudio() for those.
 */
export async function download(clientId: string, url: string,
                               headers: { [key: string]: string } = {}
): Promise<string> {
  const track = await getTrack(clientId, url, headers);
  const transcoding = track.media.transcodings.find(
    (t: any) => t.format.protocol === 'progressive'
  );

  if (!transcoding) {
    throw new Error('No progressive stream available (HLS only) - use downloadAudio() or getStreamInfo()');
  }

  return await getM3u8Url(clientId, transcoding.url, headers, track.track_authorization);
}

async function getBinary(http: HTTP, url: string, headers: { [key: string]: string }): Promise<ArrayBuffer> {
  try {
    const res: any = await http.sendRequest(url, { method: 'get', responseType: 'arraybuffer', headers });
    return res.data as ArrayBuffer;
  } catch (e) {
    throw httpError('Download failed', e);
  }
}

/**
 * Downloads the complete audio into memory without any backend.
 * HLS (fMP4/mp3) streams are stitched together from init segment + segments,
 * the result is a regular .m4a / .mp3 file you can write to disk.
 */
export async function downloadAudio(
  clientId: string,
  url: string,
  headers: { [key: string]: string } = {},
  onProgress?: (done: number, total: number) => void,
  concurrency = 6,
): Promise<AudioDownload> {
  const info = await getStreamInfo(clientId, url, headers);
  const http = new HTTP();
  const reqHeaders = buildHeaders(headers);
  const base = { extension: info.extension, mimeType: info.mimeType, preview: info.preview };

  if (info.protocol === 'progressive') {
    const data = await getBinary(http, info.url, reqHeaders);
    onProgress?.(1, 1);
    return { ...base, data };
  }

  let playlist: string;
  try {
    playlist = (await http.get(info.url, {}, reqHeaders)).data as string;
  } catch (e) {
    throw httpError('Invalid playlist', e);
  }

  const abs = (u: string) => new URL(u, info.url).toString();
  const lines = playlist.split('\n').map(l => l.trim());
  const initUri = lines.find(l => l.startsWith('#EXT-X-MAP'))?.match(/URI="([^"]+)"/)?.[1];
  const parts = [...(initUri ? [abs(initUri)] : []), ...lines.filter(l => l && !l.startsWith('#')).map(abs)];
  if (!parts.length) { throw new Error('Playlist contains no segments'); }

  const chunks: ArrayBuffer[] = new Array(parts.length);
  let done = 0;
  for (let i = 0; i < parts.length; i += concurrency) {
    await Promise.all(parts.slice(i, i + concurrency).map(async (u, j) => {
      chunks[i + j] = await getBinary(http, u, reqHeaders);
      onProgress?.(++done, parts.length);
    }));
  }

  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) { out.set(new Uint8Array(c), offset); offset += c.byteLength; }
  return { ...base, data: out.buffer };
}

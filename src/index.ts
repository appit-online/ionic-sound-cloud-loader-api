import { Playlist, SearchOptions, SearchResponse, Track } from './@types/model';
import { AudioDownload, download, downloadAudio, getStreamInfo, StreamInfo } from './lib/download';
import { getClientId } from './lib/client';
import { search } from './lib/search';
import { getTrack, resolve } from './lib/track';

const CLIENT_ID_KEY = 'soundcloud_client_id';
const CLIENT_ID_EXP_KEY = 'soundcloud_client_id_exp';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const storage = (): Storage | undefined => {
  try { return typeof localStorage !== 'undefined' ? localStorage : undefined; } catch { return undefined; }
};

export class SoundCloud {
  private static clientId: string | null = null;
  private static headers: { [key: string]: string } = {};

  public static connect = async (headers: { [key: string]: string } = {}, force: boolean = false): Promise<void> => {
    SoundCloud.headers = headers;
    if (SoundCloud.clientId && !force) {
      return;
    }

    // Cache prüfen
    if (!force) {
      const cachedId = storage()?.getItem(CLIENT_ID_KEY);
      const cachedExp = storage()?.getItem(CLIENT_ID_EXP_KEY);

      if (cachedId && cachedExp && Date.now() < parseInt(cachedExp, 10)) {
        SoundCloud.clientId = cachedId;
        return;
      }
    }

    // Neue Client-ID holen
    SoundCloud.clientId = await getClientId(headers);

    // Cache speichern
    storage()?.setItem(CLIENT_ID_KEY, SoundCloud.clientId);
    storage()?.setItem(CLIENT_ID_EXP_KEY, (Date.now() + ONE_DAY_MS).toString());
  };

  public static search = async (
    searchOptions: SearchOptions,
    headers: { [key: string]: string } = {},
  ): Promise<SearchResponse> =>
    SoundCloud.withClientId(id => search(id, searchOptions, headers));

  public static getTrack = async (url: string, headers: { [key: string]: string } = {}): Promise<Track> =>
    SoundCloud.withClientId(id => getTrack(id, url, headers));

  /**
   * Any link (also on.soundcloud.com short links): a track, or a playlist / system playlist with complete `tracks`.
   * Check `kind` ('track' | 'playlist' | 'system-playlist').
   */
  public static resolve = async (url: string, headers: { [key: string]: string } = {}): Promise<Track | Playlist> =>
    SoundCloud.withClientId(id => resolve(id, url, headers));

  /** Direct mp3 url of a progressive stream (throws for HLS-only tracks, see getStreamInfo/downloadAudio). */
  public static download = async (url: string, headers: { [key: string]: string } = {}): Promise<string> =>
    SoundCloud.withClientId(id => download(id, url, headers));

  /** Best available stream (progressive or HLS) incl. file extension and preview flag. */
  public static getStreamInfo = async (url: string, headers: { [key: string]: string } = {}): Promise<StreamInfo> =>
    SoundCloud.withClientId(id => getStreamInfo(id, url, headers));

  /** Downloads the whole audio into memory (works for HLS too), no backend needed. */
  public static downloadAudio = async (
    url: string,
    headers: { [key: string]: string } = {},
    onProgress?: (done: number, total: number) => void,
  ): Promise<AudioDownload> =>
    SoundCloud.withClientId(id => downloadAudio(id, url, headers, onProgress));

  /** Runs `fn`; if the client_id was revoked (401/403) it fetches a new one and retries once. */
  private static async withClientId<T>(fn: (clientId: string) => Promise<T>): Promise<T> {
    SoundCloud.checkClientId();
    try {
      return await fn(SoundCloud.clientId as string);
    } catch (e: any) {
      if (e?.status === 401 || e?.status === 403) {
        await SoundCloud.connect(SoundCloud.headers, true);
        return await fn(SoundCloud.clientId as string);
      }
      throw e;
    }
  }

  private static checkClientId() {
    if (!SoundCloud.clientId) throw Error('client_id not set. Run .connect() before executing');
  }
}

export * from './@types/model';
export { AudioDownload, StreamInfo } from './lib/download';

// The cordova plugin is an ES module jest cannot load: a fake that answers from `routes` and records the calls.
const calls: { method: string; url: string; headers: any }[] = [];
let routes: (method: string, url: string) => any = () => ({ status: 404 });

jest.mock('@awesome-cordova-plugins/http/ngx', () => ({
  HTTP: class {
    async get(url: string, _params: any, headers: any) {
      return this.sendRequest(url, { method: 'get', headers });
    }

    async sendRequest(url: string, options: any) {
      const method = (options.method || 'get').toLowerCase();
      calls.push({ method, url, headers: options.headers });
      const res = routes(method, url);
      if (res.status >= 400) {
        throw { status: res.status, error: 'fail' };
      }
      return res;
    }
  },
}));

import { desktopHeaders, DESKTOP_USER_AGENT, getClientId } from '../src/lib/client';
import { completeTracks, expandShortUrl, resolve } from '../src/lib/track';

const track = (id: number, full = true): any =>
  full ? { id, kind: 'track', title: `t${id}`, permalink_url: `https://soundcloud.com/a/t${id}` } : { id, kind: 'track' };

beforeEach(() => {
  calls.length = 0;
});

test('desktop user agent wins over the caller one', () => {
  const headers = desktopHeaders({ 'user-agent': 'iPhone', 'X-Other': '1' });

  expect(headers['User-Agent']).toBe(DESKTOP_USER_AGENT);
  expect(headers['user-agent']).toBeUndefined();
  expect(headers['X-Other']).toBe('1');
});

test('client id: page and bundles are requested with the desktop user agent', async () => {
  routes = (_m, url) =>
    url === 'https://soundcloud.com'
      ? { status: 200, data: '<script crossorigin src="https://a-v2.sndcdn.com/assets/55-abc.js"></script>' }
      : { status: 200, data: 'x={client_id:"abcdefghijklmnopqrstuvwxyz012345"}' };

  const id = await getClientId({ 'User-Agent': 'Mozilla/5.0 (iPhone)' });

  expect(id).toBe('abcdefghijklmnopqrstuvwxyz012345');
  expect(calls.map(c => c.headers['User-Agent'])).toEqual([DESKTOP_USER_AGENT, DESKTOP_USER_AGENT]);
});

test('short link: HEAD, the redirect target is used', async () => {
  routes = () => ({ status: 200, data: '', url: 'https://soundcloud.com/discover/sets/personalized-tracks::user-1:2?ref=x' });

  const url = await expandShortUrl('https://on.soundcloud.com/abc', {});

  expect(url).toBe('https://soundcloud.com/discover/sets/personalized-tracks::user-1:2?ref=x');
  expect(calls[0].method).toBe('head');
  expect(await expandShortUrl('https://soundcloud.com/forss/flickermood')).toBe('https://soundcloud.com/forss/flickermood');
  expect(calls.length).toBe(1);
});

test('missing tracks are loaded in batches of 50, order kept, unknown ones dropped', async () => {
  const list = [track(1), ...Array.from({ length: 60 }, (_, i) => track(i + 2, false))];
  routes = (_m, url) => {
    const ids = decodeURIComponent(/ids=([^&]+)/.exec(url)![1]).split(',').map(Number);
    return { status: 200, data: JSON.stringify(ids.filter(id => id !== 5).map(id => track(id))) };
  };

  const tracks = await completeTracks('cid', list, {});

  expect(calls.length).toBe(2);
  expect(tracks.length).toBe(60);
  expect(tracks.slice(0, 4).map(t => t.id)).toEqual([1, 2, 3, 4]);
  expect(tracks.some(t => t.id === 5)).toBe(false);
});

test('resolve: system playlist gets complete tracks, a track stays as it is', async () => {
  routes = (_m, url) =>
    url.includes('/resolve')
      ? url.includes('sets')
        ? { status: 200, data: JSON.stringify({ kind: 'system-playlist', title: 'Mix', tracks: [track(1), track(2, false)] }) }
        : { status: 200, data: JSON.stringify(track(9)) }
      : { status: 200, data: JSON.stringify([track(2)]) };

  const playlist: any = await resolve('cid', 'https://soundcloud.com/discover/sets/personalized-tracks::u', {});
  const single: any = await resolve('cid', 'https://soundcloud.com/a/t9', {});

  expect(playlist.tracks.map((t: any) => t.title)).toEqual(['t1', 't2']);
  expect(single.title).toBe('t9');
});

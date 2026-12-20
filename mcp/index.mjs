const kinds = ['album', 'track', 'artist'];
const json = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
const akey = name => String(name || '').toLowerCase().normalize('NFKC')
  .replace(/^the\s+/, '').replace(/[·・,'"’”“`.\-_&()\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
const clip = value => String(value ?? '').trim().slice(0, 160);
const updated = item => item.updatedAt || item.updated || item.ratedAt || item.added || null;
const score = item => Number.isFinite(item.rating) ? item.rating : null;
const array = value => Array.isArray(value) ? value : [];
const cleanId = value => /^\d+$/.test(String(value)) ? String(value) : null;

async function authorize(request, env) {
  const key = env.MCP_KEY, auth = request.headers.get('authorization') ?? '';
  if (!key || !auth.startsWith('Bearer ')) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(key)),
    crypto.subtle.digest('SHA-256', enc.encode(auth.slice(7))),
  ]);
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(a, b);
  const ua = new Uint8Array(a), ub = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export function prepare(data) {
  const alias = data.settings?.alias ?? {}, names = data.settings?.artistName ?? {};
  const primary = key => {
    for (let i = 0; i < 6 && Object.hasOwn(alias, key) && typeof alias[key] === 'string' && alias[key] !== key; i++) key = alias[key];
    return key;
  };
  const split = new Set(array(data.settings?.doSplit));
  function credits(name) {
    const raw = String(name ?? '');
    const parts = split.has(akey(raw))
      ? raw.replace(/[()\[\]]/g, ' ').split(/\s*(?:,|&|×|✕)\s*|\s+(?:x|feat\.?|ft\.?|featuring|with)\s+/i) : [raw];
    return [...new Set(parts.map(akey).filter(Boolean).map(primary))];
  }
  const artists = new Map(), albums = new Map(), tracks = new Map();
  for (const item of array(data.artists)) {
    if (!item?.name) continue;
    const key = primary(item.key || akey(item.name));
    if (!key || !item.name) continue;
    const prev = artists.get(key);
    artists.set(key, {
      id: key, kind: 'artist', title: names[key] || prev?.title || item.name, artistKey: key, artistKeys: [key],
      rating: score(item) ?? prev?.rating ?? null,
      review: clip(item.note) || prev?.review || '',
      updatedAt: updated(item) || prev?.updatedAt || null,
      appleId: cleanId(item.appleId) || prev?.appleId || null,
    });
  }
  function record(item, kind, album) {
    const artist = item.artist || album?.artist || '';
    const artistKeys = credits(artist);
    const cover = item.cover || item.coverUrl || album?.cover;
    for (const key of artistKeys) {
      if (!artists.has(key)) artists.set(key, {id:key, kind:'artist', title:names[key] || (artistKeys.length === 1 ? artist : key),
        artistKey:key, artistKeys:[key], rating:null, cover});
      else if (!artists.get(key).cover && cover) artists.get(key).cover = cover;
    }
    return {id:item.id, kind, title:clip(item.title), artist, artistKey:artistKeys[0] || '', artistKeys, rating:score(item),
      year:item.year || album?.year, genre:item.genre || album?.genre, review:clip(item.review || item.note),
      cover, appleId:cleanId(item.appleId), updatedAt:updated(item)};
  }
  for (const item of array(data.albums)) if (item?.id && item.title) {
    const album = record(item, 'album');
    albums.set(item.id, album);
    for (const track of array(item.tracks)) if (track?.id && track.title) tracks.set(track.id, record(track, 'track', album));
  }
  for (const item of array(data.tracks)) if (item?.id && item.title) tracks.set(item.id, record(item, 'track', albums.get(item.albumId)));
  return { groups:{album:albums, track:tracks, artist:artists}, primary,
    aliases:Object.fromEntries(Object.keys(alias).map(key => [key, primary(key)])) };
}

let cache;
async function read(env, refresh) {
  if (!env.GITHUB_TOKEN) throw new Error('missing GITHUB_TOKEN');
  const repo = env.DATA_REPO || 'likelikelikeit/music-data', file = env.DATA_PATH || 'data.json';
  const branch = env.DATA_BRANCH || 'main', key = [repo,file,branch].join(':');
  if (!refresh && cache?.key === key && Date.now() - cache.at < 60_000) return cache.data;
  const url = `https://api.github.com/repos/${repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, {headers: {Authorization:'Bearer ' + env.GITHUB_TOKEN,
    Accept:'application/vnd.github.raw+json', 'User-Agent':'music-library-hub'}, redirect:'manual'});
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
  const data = prepare(await response.json());
  cache = {key, at:Date.now(), data};
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), q = url.searchParams;
    if (url.pathname === '/health') return json({ok:true});
    if (!(await authorize(request, env))) return json({error:'unauthorized'}, 401);
    if (request.method !== 'GET') return json({error:'method_not_allowed'}, 405);
    const detail = /^\/api\/records\/(album|track|artist)$/.exec(url.pathname);
    if (!detail && !['/api/records', '/api/apple'].includes(url.pathname)) return json({error:'not_found'}, 404);
    try {
      const {groups, primary, aliases} = await read(env, q.get('refresh') === '1');
      if (detail) {
        const id = q.get('id') || '', kind = detail[1];
        const item = groups[kind].get(kind === 'artist' ? primary(akey(id)) : id);
        // Preserve the requested alias in a valid deep link. Its sheet resolves the alias.
        return item ? json({item:{...item, id}}) : json({code:'item_not_found'}, 404);
      }
      const kind = q.get('kind'), selected = kinds.includes(kind) ? [kind] : kinds;
      const records = selected.flatMap(key => [...groups[key].values()]);
      const rawArtist = q.get('artist');
      const hasArtist = rawArtist !== null && rawArtist.trim() !== '';
      const artist = primary(akey(rawArtist));
      if (url.pathname === '/api/apple') {
        if (!kinds.includes(kind) || !cleanId(q.get('appleId'))) return json({item:null});
        const exact = records.filter(item => item.appleId === q.get('appleId'));
        if (exact.length === 1) return json({item:exact[0]});
        const title = akey(q.get('title'));
        const matches = records.filter(item => title && artist && akey(item.title) === title
          && (item.artistKeys ?? [item.artistKey]).includes(artist));
        return json({item:matches.length === 1 ? matches[0] : null});
      }
      if (hasArtist && !artist) return json({artistKey:'', aliases, items:[]});
      const query = String(q.get('q') ?? '').normalize('NFKC').toLowerCase().trim();
      const limit = Math.max(1, Math.min(80, Number(q.get('limit')) || 40));
      const matching = records.filter(item => (!artist || (item.artistKeys ?? [item.artistKey]).includes(artist))
        && (!query || [item.title, item.artist, item.genre].some(value => String(value ?? '').normalize('NFKC').toLowerCase().includes(query))));
      if (artist) {
        matching.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
        const items = selected.flatMap(type => matching.filter(item => item.kind === type).slice(0, 8));
        return json({artistKey:artist, aliases, items:items.slice(0, limit)});
      }
      return json({items:matching.slice(0, limit)});
    } catch (error) { console.error('음악 데이터 조회 실패:', error instanceof Error ? error.message : 'unknown'); return json({error:'data_unavailable'}, 502); }
  },
};

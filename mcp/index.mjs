import { akey, artistKeyLookup, artistNames, CRED_RE, siteCredits } from '../artist-names.mjs';

const kinds = ['album', 'track', 'artist'];
const json = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
const clip = value => String(value ?? '').trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/, '');
const updated = item => item.updatedAt || item.updated || item.ratedAt || item.added || null;
const score = item => Number.isFinite(item.rating) ? item.rating : null;
const array = value => Array.isArray(value) ? value : [];
const cleanId = value => /^\d+$/.test(String(value)) ? String(value) : null;

/* 애플 뮤직 한국어 페이지의 국문 제목. 공개 페이지의 제목과 사진 주소만 돌려주므로 키 없이 사이트 주소로만 제한한다. */
const SITE = 'https://likelikelikeit.github.io';
const duration = value => {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value ?? '');
  return m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 0;
};
const lastId = url => /\/(\d+)(?:\?|$)/.exec(String(url ?? ''))?.[1] ?? null;
export function koTitles(html) {
  const at = html.indexOf('schema:music-album');
  if (at < 0) return null;
  const from = html.indexOf('>', at) + 1, to = html.indexOf('</script>', from);
  if (!from || to < 0) return null;
  const album = JSON.parse(html.slice(from, to));
  return {
    title: clip(album.name),
    artists: [album.byArtist ?? []].flat().map(x => ({id:lastId(x.url), name:clip(x.name)})),
    tracks: array(album.tracks).map(x => ({id:lastId(x.url), title:clip(x.name), ms:duration(x.duration)})),
  };
}
/* 애플 뮤직 아티스트 페이지의 대표 사진. 사진이 없는 아티스트의 페이지에는 앨범 커버가 걸려 있으므로 쓰지 않는다. */
const unescape = text => text.replace(/&(amp|quot|lt|gt|#0*39|#x0*27);/gi, (_, x) => ({amp:'&', quot:'"', lt:'<', gt:'>'})[x.toLowerCase()] ?? "'");
export function artistPage(html) {
  const meta = key => unescape(new RegExp(`<meta property="og:${key}" content="([^"]*)"`).exec(html)?.[1] ?? '');
  const title = meta('title');
  if (!title) return null;
  const photo = /^(https:\/\/is\d-ssl\.mzstatic\.com\/image\/thumb\/(?:AMCArtistImages|Features)[\w./%-]+)\/[^/]+$/.exec(meta('image'))?.[1] ?? null;
  return {name:clip(title.replace(/^Apple Music에서 만나는 /, '').replace(/ on Apple Music$/, '')), photo};
}
async function applePage(request, url, kind, read) {
  const headers = {'Access-Control-Allow-Origin':SITE, Vary:'Origin', 'Cache-Control':'no-store'};
  const reply = (data, status = 200) => Response.json(data, {status, headers});
  if (request.headers.get('origin') !== SITE) return reply({error:'forbidden'}, 403);
  if (request.method !== 'GET') return reply({error:'method_not_allowed'}, 405);
  const id = cleanId(url.searchParams.get('id'));
  if (!id || id.length > 15) return reply({error:'bad_id'}, 400);
  try {
    // 번호가 한국 스토어에 없으면 미국 스토어의 한국어 페이지를 본다.
    for (const store of ['kr', 'us']) {
      const page = await fetch(`https://music.apple.com/${store}/${kind}/${id}?l=ko`, {signal:AbortSignal.timeout(12000), headers:{'User-Agent':'Mozilla/5.0', 'Accept-Language':'ko-KR'},
        cf:{cacheEverything:true, cacheTtlByStatus:{'200-299':86400, '400-599':0}}});
      if (page.status === 404) continue;
      if (!page.ok) return reply({error:'apple_unavailable'}, 502);
      const data = read(await page.text());
      if (data) return reply(data);
    }
    return reply({error:`${kind}_not_found`}, 404);
  } catch (error) {
    console.error('애플 뮤직 페이지 조회 실패:', error instanceof Error ? error.message : 'unknown');
    return reply({error:'apple_unavailable'}, 502);
  }
}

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
  const settings = data.settings ?? {};
  const alias = settings.alias ?? {}, names = settings.artistName ?? {};
  const primary = key => {
    for (let i = 0; i < 6 && Object.hasOwn(alias, key) && typeof alias[key] === 'string' && alias[key] !== key; i++) key = alias[key];
    return key;
  };
  const split = new Set(array(settings.doSplit));
  const display = artistNames(settings, primary);
  const aliases = Object.fromEntries(Object.keys(alias).map(key => [key, primary(key)]));
  const groupedKeys = new Set(Object.values(aliases));
  function credits(name) {
    const raw = String(name ?? '');
    const parts = split.has(akey(raw))
      ? raw.replace(/[()\[\]]/g, ' ').split(CRED_RE) : [raw];
    return [...new Set(parts.map(akey).filter(Boolean).map(primary))];
  }
  const artists = new Map(), albums = new Map(), tracks = new Map();
  for (const item of array(data.artists)) {
    if (!item?.name) continue;
    const key = primary(item.key || akey(item.name));
    if (!key || !item.name) continue;
    if (display.hasNames || groupedKeys.has(key)) display.add(key, item.name);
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
    const artistName = display.show(artist);
    const artistKeys = credits(artist);
    const cover = item.cover || item.coverUrl || album?.cover;
    for (const key of artistKeys) {
      if (!artists.has(key)) artists.set(key, {id:key, kind:'artist', title:names[key] || (artistKeys.length === 1 ? artist : key),
        artistKey:key, artistKeys:[key], rating:null, cover});
      else if (!artists.get(key).cover && cover) artists.get(key).cover = cover;
    }
    return {id:item.id, kind, title:clip(item.title), ...(item.titleKo ? {titleKo:clip(item.titleKo)} : {}), artist, artistKey:artistKeys[0] || '', artistKeys, rating:score(item),
      ...(artistName !== artist ? {artistName} : {}),
      year:item.year || album?.year, genre:item.genre || album?.genre, review:clip(item.review || item.note),
      cover, appleId:cleanId(item.appleId), updatedAt:updated(item),
      // 곡에는 애플 번호가 거의 없다. 앨범 번호와 순서로 허브가 곡을 찾는다.
      ...(kind === 'track' && album?.appleId ? {albumAppleId:album.appleId, disc:item.disc || 1, no:item.no ?? null} : {})};
  }
  for (const item of array(data.albums)) if (item?.id && item.title) {
    const album = record(item, 'album');
    albums.set(item.id, album);
    for (const track of array(item.tracks)) if (track?.id && track.title) tracks.set(track.id, record(track, 'track', album));
  }
  for (const item of array(data.tracks)) if (item?.id && item.title) tracks.set(item.id, record(item, 'track', albums.get(item.albumId)));
  // 사이트 artistList는 앨범, 곡 순서로 보고 대표 키의 마지막 저장 표기를 쓴다.
  const rawNames = new Map();
  for (const group of [albums, tracks]) for (const item of group.values()) {
    for (const name of siteCredits(item.artist, split)) {
      const raw = akey(name), key = primary(raw);
      if (!raw) continue;
      if (display.hasNames || groupedKeys.has(key)) display.add(key, name);
      if (raw === key || !rawNames.has(key)) rawNames.set(key, name);
    }
  }
  if (display.hasNames) for (const [key, item] of artists) {
    const artistName = display.byKey(key, rawNames.get(key) || item.title);
    if (artistName !== item.title) item.artistName = artistName;
    display.add(key, artistName);
  }
  return { groups:{album:albums, track:tracks, artist:artists}, primary, spellings:display.spellings,
    findArtistKey:artistKeyLookup(artists, primary, display.spellings), aliases };
}

let cache;
async function read(env, refresh) {
  if (!env.GITHUB_TOKEN) throw new Error('missing GITHUB_TOKEN');
  const repo = env.DATA_REPO || 'likelikelikeit/music-data', file = env.DATA_PATH || 'data.json';
  const branch = env.DATA_BRANCH || 'main', key = [repo,file,branch].join(':');
  if (!refresh && cache?.key === key && Date.now() - cache.at < 60_000) return cache.data;
  const url = `https://api.github.com/repos/${repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, {signal:AbortSignal.timeout(15000), headers: {Authorization:'Bearer ' + env.GITHUB_TOKEN,
    Accept:'application/vnd.github.raw+json', 'User-Agent':'music-library-hub'}, redirect:'manual'});
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
  const raw = await response.json();
  if (!Array.isArray(raw?.albums) || !Array.isArray(raw.tracks)) throw new Error("음악 기록을 읽지 못했어요");
  const data = prepare(raw);
  cache = {key, at:Date.now(), data};
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), q = url.searchParams;
    if (url.pathname === '/health') return json({ok:true});
    if (url.pathname === '/ko') return applePage(request, url, 'album', koTitles);
    if (url.pathname === '/artist') return applePage(request, url, 'artist', artistPage);
    if (!(await authorize(request, env))) return json({error:'unauthorized'}, 401);
    if (request.method !== 'GET') return json({error:'method_not_allowed'}, 405);
    const detail = /^\/api\/records\/(album|track|artist)$/.exec(url.pathname);
    if (!detail && !['/api/records', '/api/apple'].includes(url.pathname)) return json({error:'not_found'}, 404);
    try {
      const {groups, primary, aliases, spellings, findArtistKey} = await read(env, q.get('refresh') === '1');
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
      if (url.pathname === '/api/apple') {
        if (!kinds.includes(kind) || !cleanId(q.get('appleId'))) return json({item:null});
        const exact = records.filter(item => item.appleId === q.get('appleId'));
        if (exact.length === 1) return json({item:exact[0]});
        const title = akey(q.get('title'));
        const artist = primary(akey(rawArtist));
        const matches = records.filter(item => title && artist && (akey(item.title) === title || akey(item.titleKo) === title)
          && (item.artistKeys ?? [item.artistKey]).includes(artist));
        return json({item:matches.length === 1 ? matches[0] : null});
      }
      const artist = findArtistKey(rawArtist);
      if (hasArtist && !artist) return json({artistKey:'', aliases, items:[]});
      const query = String(q.get('q') ?? '').normalize('NFKC').toLowerCase().trim();
      const limit = Math.max(1, Math.min(80, Number(q.get('limit')) || 40));
      const matching = records.filter(item => (!artist || (item.artistKeys ?? [item.artistKey]).includes(artist))
        && (!query || [item.title, item.titleKo, item.artist, item.genre, item.artistName,
          ...spellings(primary(akey(item.artist))),
          ...item.artistKeys.flatMap(key => [...spellings(key)])].some(value => String(value ?? '').normalize('NFKC').toLowerCase().includes(query))));
      if (artist) {
        matching.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
        const items = selected.flatMap(type => matching.filter(item => item.kind === type).slice(0, 8));
        return json({artistKey:artist, aliases, items:items.slice(0, limit)});
      }
      // 찾는 말이 없으면 최근에 평가한 것부터 준다. 허브가 앞부분만 받아 최근 기록으로 보여 준다.
      if (!query) {
        const at = item => new Date(item.updatedAt ?? 0).getTime() || 0;
        matching.sort((a, b) => (b.rating !== null) - (a.rating !== null) || at(b) - at(a));
      }
      return json({items:matching.slice(0, limit)});
    } catch (error) { console.error('음악 데이터 조회 실패:', error instanceof Error ? error.message : 'unknown'); return json({error:'data_unavailable'}, 502); }
  },
};

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {call} from '../mcp-library/index.mjs';
import worker, {prepare, koTitles} from './index.mjs';

test('허브 음악 API의 인증, 기존 데이터, 별칭 및 Apple Music 역조회', async t => {
  const data = {
    settings:{alias:{seoyun:'서윤'}},
    albums:[{id:'a_one',title:'첫 앨범',artist:'서윤',appleId:31,cover:'https://test.example/a.png'}],
    tracks:[
      {id:'t_one',title:'첫 곡',albumId:'a_one',artist:'SEOYUN',appleId:32,rating:0,hubRefs:[{path:'테스트.md'}]},
      {id:'t_two',title:'다른 곡',albumId:'a_one',rating:8.5},
    ],
  };
  t.mock.method(globalThis,'fetch',async (url, init) => {
    assert.equal(init.headers.Authorization,'Bearer example-test');
    assert.match(url,/music-data/);
    assert.equal(init.redirect,'manual');
    return Response.json(data);
  });
  const env = {MCP_KEY:'example-key',GITHUB_TOKEN:'example-test'};
  const request = (path, authorized = true) => worker.fetch(new Request('https://music.example'+path,
    {headers:authorized ? {authorization:'Bearer example-key'} : {origin:'https://likelikelikeit.github.io'}}), env);
  const denied = await request('/api/records',false);
  assert.equal(denied.status,401);
  assert.equal(denied.headers.get('access-control-allow-origin'),null);
  const track = (await (await request('/api/records/track?id=t_one')).json()).item;
  assert.equal(track.rating,0);
  assert.equal(track.artistKey,'서윤');
  assert.equal(track.hubRefs,undefined);
  assert.equal(track.cover,data.albums[0].cover);
  assert.equal((await (await request('/api/records/artist?id=seoyun')).json()).item.title,'서윤');
  const missing = await request('/api/records/album?id=gone');
  assert.equal(missing.status,404);
  assert.equal((await missing.json()).code,'item_not_found');
  const apple = await (await request('/api/apple?kind=track&appleId=32')).json();
  assert.equal(apple.item.id,'t_one');
  const legacy = await (await request('/api/apple?'+new URLSearchParams({kind:'track',appleId:'33',title:'다른 곡',artist:'SEOYUN'}))).json();
  assert.equal(legacy.item.id,'t_two');
  const result = await (await request('/api/records?artist=seoyun')).json();
  assert.equal(result.artistKey,'서윤');
  assert.equal(result.items.filter(x => x.kind === 'track').length,2);
});

test('아티스트 상세 조회 대소문자/구두점 정규화, /api/apple?kind=artist 폴백, 구두점 전용 artist 쿼리', async t => {
  const data = {
    settings:{alias:{seoyun:'서윤', 'hanroro':'한로로'}},
    artists:[
      {key:'서윤', name:'서윤', rating:9.2, note:'최고의 보컬', appleId:700, updatedAt:2000},
      {key:'seoyun', name:'SEOYUN', rating:null, note:'', appleId:null},
    ],
    albums:[
      {id:'a1', title:'이상비행', artist:'"Hanroro"', coverUrl:'https://test.example/h.png'},
    ],
    tracks:[],
  };
  t.mock.method(globalThis,'fetch',async () => Response.json(data));
  const env = {MCP_KEY:'secret-key', GITHUB_TOKEN:'gh-tok', DATA_REPO:'test/repo-2'};
  const req = path => worker.fetch(new Request('https://music.example'+path,
    {headers:{authorization:'Bearer secret-key'}}), env);

  // 대문자·따옴표·구두점이 섞인 아티스트 id 조회
  const artRes = await req('/api/records/artist?' + new URLSearchParams({id:'"SEOYUN"'}));
  assert.equal(artRes.status, 200);
  const art = (await artRes.json()).item;
  assert.equal(art.title, '서윤');
  assert.equal(art.rating, 9.2);
  assert.equal(art.review, '최고의 보컬');
  assert.equal(art.appleId, '700');
  assert.equal(art.updatedAt, 2000);

  // /api/apple?kind=artist 폴백 매칭
  const appleArtist = await (await req('/api/apple?' + new URLSearchParams({
    kind:'artist', appleId:'99999', title:'서윤', artist:'SEOYUN',
  }))).json();
  assert.equal(appleArtist.item?.id, '서윤');

  // 구두점 전용 artist 파라미터는 전체 레코드를 반환하지 않고 빈 배열을 반환
  const punct = await (await req('/api/records?' + new URLSearchParams({artist:'---...'}))).json();
  assert.equal(punct.artistKey, '');
  assert.deepEqual(punct.items, []);

  // coverUrl 폴백으로 아티스트 커버가 채워지고 큰따옴표가 akey에서 제거됨
  const han = await (await req('/api/records/artist?' + new URLSearchParams({id:'"HANRORO"'}))).json();
  assert.equal(han.item.cover, 'https://test.example/h.png');
});

test('prepare() 아티스트 병합 시 기존 non-null 필드 보존', () => {
  const {groups} = prepare({
    settings:{alias:{'hanroro':'한로로'}},
    artists:[
      {key:'한로로', name:'한로로', rating:8.8, note:'좋은 아티스트', appleId:'101', updatedAt:1000},
      {key:'hanroro', name:'HANRORO', rating:null, note:''},
    ],
    albums:[],
    tracks:[],
  });
  const artist = groups.artist.get('한로로');
  assert.equal(artist.rating, 8.8);
  assert.equal(artist.review, '좋은 아티스트');
  assert.equal(artist.appleId, '101');
  assert.equal(artist.updatedAt, 1000);
  assert.deepEqual(artist.artistKeys, ['한로로']);
});

test('GITHUB_TOKEN 누락 시 502 반환 및 타이밍 안전 인증 검증', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('fetch should not be called');
  });
  const req = (header, env) => worker.fetch(new Request('https://music.example/api/records',
    {headers: header ? {authorization: header} : {}}), env);

  // 길이 다른 토큰, 잘못된 접두사, 빈 MCP_KEY 거부
  assert.equal((await req('Bearer short', {MCP_KEY:'very-long-secret-key', GITHUB_TOKEN:'tok'})).status, 401);
  assert.equal((await req('Basic dXNlcjpwYXNz', {MCP_KEY:'key', GITHUB_TOKEN:'tok'})).status, 401);
  assert.equal((await req('Bearer key', {MCP_KEY:'', GITHUB_TOKEN:'tok'})).status, 401);
  assert.equal((await req(null, {MCP_KEY:'key', GITHUB_TOKEN:'tok'})).status, 401);

  // GITHUB_TOKEN 누락 시 fetch 호출 없이 502 반환
  const noTok = await req('Bearer valid-key', {MCP_KEY:'valid-key'});
  assert.equal(noTok.status, 502);
  assert.equal((await noTok.json()).error, 'data_unavailable');
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('국문 제목 조회: 사이트에서만, 앨범 번호로만, 제목만 반환', async t => {
  const ld = {name:'이상비행 - EP', byArtist:[{name:'한로로', url:'https://music.apple.com/kr/artist/x/99'}],
    tracks:[{name:'자처', url:'https://music.apple.com/kr/song/x/12', duration:'PT3M5S', audio:{contentUrl:'secret'}}]};
  let status = 200, body = '<script id=schema:music-album type="application/ld+json">' + JSON.stringify(ld) + '</script>';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return new Response(body, {status}); });
  t.mock.method(console, 'error', () => {});
  const ask = (path, origin = 'https://likelikelikeit.github.io', method = 'GET') =>
    worker.fetch(new Request('https://music.example' + path, {method, headers:origin ? {origin} : {}}), {});
  const ok = await ask('/ko?id=31');
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://likelikelikeit.github.io');
  assert.deepEqual(await ok.json(), {title:'이상비행 - EP', artists:[{id:'99', name:'한로로'}], tracks:[{id:'12', title:'자처', ms:185000}]});
  assert.deepEqual(calls, ['https://music.apple.com/kr/album/31?l=ko']);
  assert.equal((await ask('/ko?id=31', 'https://evil.example')).status, 403);
  assert.equal((await ask('/ko?id=31', null)).status, 403);
  assert.equal((await ask('/ko?id=31/../../x')).status, 400);
  assert.equal((await ask('/ko?id=31', undefined, 'POST')).status, 405);
  assert.equal(calls.length, 1);
  body = '<html></html>'; assert.equal((await ask('/ko?id=32')).status, 404);
  status = 404; assert.equal((await (await ask('/ko?id=33')).json()).error, 'album_not_found');
  status = 503; assert.equal((await ask('/ko?id=34')).status, 502);
  status = 200; body = '<script id=schema:music-album>{bad</script>'; assert.equal((await ask('/ko?id=35')).status, 502);
  assert.equal(koTitles(''), null);
});

test('아티스트 사진 조회: 진짜 아티스트 사진만 반환', async t => {
  const page = (title, image) => `<meta property="og:title" content="${title}"><meta property="og:image" content="${image}">`;
  const base = 'https://is1-ssl.mzstatic.com/image/thumb/';
  let body = page('Apple Music에서 만나는 AC&amp;DC', base + 'AMCArtistImages221/v4/5f/ami_cropped.png/1200x630cw.png');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return new Response(body); });
  const ask = (path, origin = 'https://likelikelikeit.github.io') => worker.fetch(new Request('https://music.example' + path, {headers:{origin}}), {});
  assert.deepEqual(await (await ask('/artist?id=9')).json(), {name:'AC&DC', photo:base + 'AMCArtistImages221/v4/5f/ami_cropped.png'});
  assert.deepEqual(calls, ['https://music.apple.com/kr/artist/9?l=ko']);
  assert.equal((await ask('/artist?id=9', 'https://evil.example')).status, 403);
  body = page('Apple Music에서 만나는 가수', base + 'Music211/v4/aa/cover.jpg/1200x630cw.png');
  assert.deepEqual(await (await ask('/artist?id=9')).json(), {name:'가수', photo:null});
  body = page('가수', 'https://evil.example/AMCArtistImages221/x.png/1.png');
  assert.equal((await (await ask('/artist?id=9')).json()).photo, null);
  body = '<html></html>'; assert.equal((await (await ask('/artist?id=9')).json()).error, 'artist_not_found');
});

test('국문 제목 조회: 한국 스토어에 없으면 미국 스토어', async t => {
  const calls = [];
  let kr = 404;
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return url.includes('/kr/') ? new Response('', {status:kr})
      : new Response('<script id=schema:music-album>{"name":"IVE SWITCH - EP","tracks":[{"name":"해야"}]}</script>');
  });
  const ask = () => worker.fetch(new Request('https://music.example/ko?id=7', {headers:{origin:'https://likelikelikeit.github.io'}}), {});
  assert.equal((await (await ask()).json()).tracks[0].title, '해야');
  assert.deepEqual(calls, ['kr', 'us'].map(s => `https://music.apple.com/${s}/album/7?l=ko`));
  kr = 503;
  assert.equal((await ask()).status, 502);
  assert.equal(calls.length, 3);
});

test('국문 제목으로도 검색하고 역조회한다', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({albums:[], tracks:[
    {id:'t1', title:'Even if you leave,', titleKo:'자처', artist:'한로로'}, {id:'t2', title:'ELEVEN', artist:'IVE'}]}));
  const env = {MCP_KEY:'k', GITHUB_TOKEN:'g', DATA_REPO:'test/ko'};
  const get = async path => (await worker.fetch(new Request('https://music.example' + path, {headers:{authorization:'Bearer k'}}), env)).json();
  const found = (await get('/api/records?kind=track&q=' + encodeURIComponent('자처'))).items;
  assert.deepEqual(found.map(x => [x.id, x.title, x.titleKo]), [['t1', 'Even if you leave,', '자처']]);
  assert.equal((await get('/api/apple?' + new URLSearchParams({kind:'track', appleId:'5', title:'자처', artist:'한로로'}))).item.id, 't1');
  assert.equal('titleKo' in (await get('/api/records/track?id=t2')).item, false);
});

test('찾는 말이 없으면 최근에 평가한 것부터 준다', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({albums:[], tracks:[
    {id:'old', title:'가', artist:'A', rating:9, ratedAt:1000}, {id:'none', title:'나', artist:'A', rating:null, added:9000},
    {id:'new', title:'다', artist:'A', rating:5, ratedAt:5000}]}));
  const env = {MCP_KEY:'k', GITHUB_TOKEN:'g', DATA_REPO:'test/recent'};
  const ids = async q => (await (await worker.fetch(new Request('https://music.example/api/records?kind=track' + q, {headers:{authorization:'Bearer k'}}), env)).json()).items.map(x => x.id);
  assert.deepEqual(await ids(''), ['new', 'old', 'none']);
  assert.deepEqual(await ids('&limit=1'), ['new']);
});

test('곡에는 앨범의 애플 번호와 순서를 함께 준다', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({albums:[{id:'a', title:'앨범', artist:'서윤', appleId:'31'}],
    tracks:[{id:'one', albumId:'a', title:'가', no:3, disc:2, rating:7}, {id:'alone', title:'나', rating:6}]}));
  const env = {MCP_KEY:'k', GITHUB_TOKEN:'g', DATA_REPO:'test/album-number'};
  const get = async id => (await (await worker.fetch(new Request('https://music.example/api/records/track?id=' + id, {headers:{authorization:'Bearer k'}}), env)).json()).item;
  const one = await get('one');
  assert.deepEqual([one.albumAppleId, one.disc, one.no], ['31', 2, 3]);
  assert.equal('albumAppleId' in await get('alone'), false);
});

test('사이트 이름 함수와 두 읽기 서버의 표시를 비교한다', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const declarations = [
    'function akey', 'const koOn', 'const CRED_RE', 'function splitName', 'function creditsOf',
    'const pickKey', 'const nameOfKey', 'const CRED_SEP', 'function showName', 'const nameR',
    'const aliasMap', 'const nameMap', 'function primaryKey', 'function artistList',
  ].map(prefix => {
    const start = html.indexOf('\n' + prefix + (prefix.startsWith('function') ? '(' : ' ='));
    assert.notEqual(start, -1, prefix);
    const end = prefix.startsWith('function') ? html.indexOf('\n}', start) + 2 : html.indexOf('\n', start + 1);
    return html.slice(start, end);
  }).join('\n');
  const cases = [
    ['국문', 'Glass Finch', {titleLang:'ko', artistKo:{'glass finch':'유리새'}, artistEn:{'glass finch':'Finch Glass'}}],
    ['영문', 'Glass Finch', {titleLang:'en', artistKo:{'glass finch':'유리새'}, artistEn:{'glass finch':'Finch Glass'}}],
    ['직접 선택', 'Glass Finch', {titleLang:'ko', artistPick:{'ko:glass finch':'유리날개'}, artistKo:{'glass finch':'유리새'}, artistName:{'glass finch':'수정새'}}],
    ['묶음', 'Glass Finch', {alias:{'glass finch':'crystal bird'}, artistName:{'crystal bird':'수정새'}}],
    ['빈 국문 이름', 'Glass Finch', {titleLang:'ko', artistKo:{'glass finch':''}, artistEn:{'glass finch':'Finch Glass'}, artistName:{'glass finch':'수정새'}}],
    ['빈 국문 이름의 저장 표기', 'Glass Finch', {titleLang:'ko', artistKo:{'glass finch':''}, artistEn:{'glass finch':'Finch Glass'}}],
    ['협업', 'A, B & C', {titleLang:'ko', artistKo:{a:'가', b:'나', c:'다'}}],
    ['분리한 협업', 'A, B & C', {titleLang:'ko', doSplit:['a b c'], artistKo:{a:'가', b:'나'}}],
    ['협업 전체 이름 우선', 'A, B & C', {titleLang:'ko', doSplit:['a b c'], artistPick:{'ko:a b c':'가나다단'}, artistKo:{a:'가'}}],
  ];
  for (const [label, artist, settings] of cases) {
    const data = {
      settings:{artistKo:{}, artistEn:{}, artistPick:{}, ...settings},
      albums:[{id:'a1', title:'Thimble Sky', artist, rating:7}],
      tracks:[{id:'t1', albumId:'a1', title:'Velvet Path', titleKo:'벨벳길', artist, rating:8}],
      artists:[],
    };
    const site = runInNewContext(declarations + `
      const album = id => db.albums.find(a => a.id === id);
      const isNum = Number.isFinite;
      const mean = a => a.reduce((sum, n) => sum + n, 0) / a.length;
      const r1 = n => Math.round(n * 10) / 10;
      ({album:nameR(db.albums[0]), track:nameR(db.tracks[0]), artists:artistList()})
    `, {db:structuredClone(data)});
    const {groups} = prepare(data);
    const env = {MUSIC_FILE:'fixture.json', MUSIC_FILE_DATA:JSON.stringify(data)};
    for (const [kind, id] of [['album', 'a1'], ['track', 't1']]) {
      const item = groups[kind].get(id);
      assert.equal(item.artistName ?? item.artist, site[kind], label);
      assert.equal(Object.hasOwn(item, 'artistName'), item.artist !== site[kind], label);
      assert.equal(item.artist, artist, label);
      assert.equal(item.title, data[kind + 's'][0].title, label);
      const [first] = (await call('get', {type:kind, id}, env)).split('\n');
      assert.equal(first, kind === 'track' ? `Velvet Path — ${site.track} · 국문 벨벳길`
        : `Thimble Sky — ${site.album}`, label);
    }
    for (const {key, name} of site.artists) {
      const item = groups.artist.get(key);
      assert.equal(item.artistName ?? item.title, name, label);
      assert.equal(Object.hasOwn(item, 'artistName'), item.title !== name, label);
      const detail = await call('get', {type:'artist', id:key}, env);
      assert.equal(detail.split('\n')[0].split(' (표기:')[0], name, label);
      assert.ok(detail.endsWith(`[artist:${key}]`), label);
    }
  }
});

test('허브는 모든 아티스트 표기로 검색하고 매칭 필드를 유지한다', async t => {
  const key = 'glass finch';
  const data = {
    settings:{
      titleLang:'ko', alias:{'crystal bird':key},
      artistKo:{[key]:'유리새'}, artistEn:{[key]:'Finch Glass'}, artistName:{[key]:'수정새'},
      artistPick:{[`ko:${key}`]:'유리날개', [`en:${key}`]:'Glass Wings'},
    },
    albums:[{id:'a1', title:'Thimble Sky', artist:'Glass Finch'}],
    tracks:[{id:'t1', albumId:'a1', title:'Velvet Path', artist:'Crystal Bird'}],
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json(data));
  const env = {MCP_KEY:'k', GITHUB_TOKEN:'g', DATA_REPO:'test/artist-names'};
  const get = async (path, params) => {
    const response = await worker.fetch(new Request('https://music.example' + path + '?' + new URLSearchParams(params),
      {headers:{authorization:'Bearer k'}}), env);
    assert.equal(response.status, 200);
    return response.json();
  };
  for (const name of ['Glass Finch', 'Crystal Bird', '유리새', 'Finch Glass', '수정새', '유리날개', 'Glass Wings']) {
    const searched = await get('/api/records', {q:name});
    const filtered = await get('/api/records', {artist:name});
    assert.equal(filtered.artistKey, key, name);
    for (const {items} of [searched, filtered]) {
      assert.deepEqual(items.map(item => item.id), ['a1', 't1', key], name);
      assert.ok(items.every(item => item.artistName === '유리날개'), name);
    }
  }
  const {item:track} = await get('/api/records/track', {id:'t1'});
  assert.deepEqual([track.artist, track.artistKey, track.artistKeys, track.title],
    ['Crystal Bird', key, [key], 'Velvet Path']);
  const {item:artist} = await get('/api/records/artist', {id:'crystal bird'});
  assert.deepEqual([artist.id, artist.title, artist.artistName], ['crystal bird', '수정새', '유리날개']);
  assert.equal((await get('/api/apple', {kind:'track', appleId:'999', title:'Velvet Path', artist:'Crystal Bird'})).item.id, 't1');
});

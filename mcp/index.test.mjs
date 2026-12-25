import test from 'node:test';
import assert from 'node:assert/strict';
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

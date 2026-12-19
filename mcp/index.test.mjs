import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {prepare} from './index.mjs';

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

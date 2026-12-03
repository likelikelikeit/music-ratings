import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.mjs';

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

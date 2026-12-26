import test from "node:test";
import assert from "node:assert/strict";
import worker, { call, SseSession } from "./index.mjs";

const fakeEnv = (data) => ({ MUSIC_FILE: "fixture.json", MUSIC_FILE_DATA: JSON.stringify(data) });
const seed = {
  albums: [
    { id: "a", title: "Cloud Orchard - EP", titleKo: "구름 과수원", artist: "Glass Finch", year: "2026", date: "2026-02-01", rating: 8.7, ratedAt: 3, flags: ["hidden"], titleTrackId: "t" },
    { id: "b", title: "Wool Observatory", artist: "유리새", year: "2026", rating: null, flags: ["hidden"] },
    { id: "c", title: "Copper Kite", artist: "Glass Finch", year: "2026", date: "2026-09-01", rating: 4.1, flags: ["over"] },
    { id: "d", title: "Fern Lantern", artist: "유리새", year: "2026", date: "2026-04-01", rating: null, flags: ["unknown"] }
  ],
  tracks: [
    { id: "t", albumId: "a", no: 1, title: "Paper Comet", titleKo: "종이 혜성", artist: "Glass Finch & Felt Moth", rating: 9, ratedAt: 2, flags: ["unknown", "hidden"] },
    { id: "u", albumId: "a", no: 2, title: "Thread Moon", rating: null, flags: ["hidden"] },
    { id: "v", albumId: "a", no: 3, title: "Tin Pebble", rating: 4, flags: ["over"] },
    { id: "w", albumId: "a", no: 4, title: "Amber Moss", rating: 8, flags: ["unknown"] },
    { id: "x", albumId: "c", no: 1, title: "Late Seed", rating: 1 },
    { id: "z", title: "Free Cloud", artist: "Glass Finch", rating: 2 },
    ...[6, 7, 8, null, null, null].map((rating, i) => ({ id: `b${i}`, albumId: "b", no: i + 1, title: `Bud ${i}`, rating })),
    ...[6, 7, 8, null, null, null, null].map((rating, i) => ({ id: `d${i}`, albumId: "d", no: i + 1, title: `Frond ${i}`, rating }))
  ],
  settings: { alias: { "유리새": "glass finch" }, doSplit: ["glass finch felt moth"] }
};

const album = (id, snap) => ({ type: "album", id, snap });
const track = (id) => ({ type: "track", id });
const artist = (id) => ({ type: "artist", id });
const honorsData = {
  ...seed,
  settings: { ...seed.settings, hall: [{ id: "b", note: "별을 세는 지붕" }, { id: "deleted", note: "숨길 소개" }, { id: "a", note: "구름을 담은 정원" }] },
  awards: [
    { year: "2025", phase: "H2", cats: [{ name: "옛 수상", winner: album("retired", { title: "Retired Balloon", rating: 9.8 }) }] },
    { year: "2026", phase: "full", cats: [{ name: "연간 앨범", nominees: [album("a")] }] },
    { year: "2026", phase: "H1", cats: [
      { name: "올해의 앨범", winner: album("a", { title: "Old Orchard", rating: 9.3 }), nominees: [album("a", { title: "Old Orchard", rating: 9.3 }), album("b"), album("d"), album("deleted")], note: "봄의 기록" },
      { name: "올해의 곡", nominees: [track("t")] },
      { name: "올해의 아티스트", nominees: [artist("유리새")] },
      { name: "빈 부문", nominees: [album("deleted")] }
    ] },
    { year: "2026", phase: "H2", cats: [{ name: "가을 아티스트", winner: artist("유리새") }] },
    { year: "2024", phase: "full", cats: [{ name: "빈 시상" }] }
  ]
};

test("honors preserves hall order and snapshot titles, applies site scoring and filters empty periods", async () => {
  const env = fakeEnv(honorsData);
  const all = await call("honors", {}, env);
  assert.match(all, /–  Wool Observatory — 유리새 · 별을 세는 지붕  \[album:b\]\n8\.7  Cloud Orchard — Glass Finch · 구름을 담은 정원/);
  assert.match(all, /수상작: 9\.3  Old Orchard — [^\n]+  \[album:a\]/);
  assert.match(all, /수상작: 9\.8  Retired Balloon(?: — [^\n]+)?  \[album:retired\]/);
  assert.match(all, /2026 연간\n\n연간 앨범\n수상작 미정\n후보:\n  8\.7  Cloud Orchard — Glass Finch  \[album:a\]/);
  assert.match(all, /올해의 곡\n수상작 미정\n후보:\n  9\.0  Paper Comet/);
  assert.match(all, /7\.0  Wool Observatory/);
  assert.match(all, /–  Fern Lantern/);
  assert.match(all, /2026 상반기[\s\S]*올해의 아티스트\n수상작 미정\n후보:\n  7\.0  Glass Finch/);
  assert.match(all, /2026 하반기\n\n가을 아티스트\n수상작: 5\.5  Glass Finch/);
  assert.match(all, /메모: 봄의 기록/);
  assert.match(all, /2026 연간[\s\S]*2026 하반기[\s\S]*2026 상반기[\s\S]*2025 하반기/);
  assert.doesNotMatch(all, /2024|빈 부문|deleted|숨길 소개/);
  assert.doesNotMatch(await call("honors", { type: "hall", year: "2025" }, env), /■ 시상/);
  const awards = await call("honors", { type: "awards", year: "2025" }, env);
  assert.match(awards, /2025 하반기/);
  assert.doesNotMatch(awards, /명예의 전당|2026/);
  assert.match(await call("honors", { type: "awards", year: "1900" }, env), /시상 기록이 없습니다/);
  assert.match(await call("honors", {}, fakeEnv({})), /명예의 전당이 비어 있습니다[\s\S]*시상 기록이 없습니다/);
});

test("get reports only matching honors and resolves artist aliases", async () => {
  const env = fakeEnv(honorsData);
  const albumDetail = await call("get", { type: "album", id: "a" }, env);
  assert.match(albumDetail, /명예의 전당: 구름을 담은 정원\n시상: 2026 연간 연간 앨범 후보\n시상: 2026 상반기 올해의 앨범 수상/);
  assert.doesNotMatch(albumDetail, /올해의 곡|아티스트 수상/);
  const song = await call("get", { type: "track", id: "t" }, env);
  assert.match(song, /시상: 2026 상반기 올해의 곡 후보/);
  assert.doesNotMatch(song, /명예의 전당|올해의 앨범/);
  for (const id of ["glass finch", "유리새"]) {
    const detail = await call("get", { type: "artist", id }, env);
    assert.match(detail, /시상: 2026 하반기 가을 아티스트 수상\n시상: 2026 상반기 올해의 아티스트 후보/);
    assert.doesNotMatch(detail, /명예의 전당|올해의 곡/);
  }
});

test("rating flags appear by the record ID and can filter top, including unrated items last", async () => {
  const env = fakeEnv(seed);
  const marker = / · 국문 종이 혜성 · 과소평가  \[track:t\]/;
  assert.match(await call("search", { query: "종이 혜성" }, env), marker);
  assert.match(await call("recent", {}, env), marker);
  assert.match(await call("unrated", {}, env), / · 과소평가  \[track:u\]/);
  assert.match(await call("get", { type: "track", id: "t" }, env), / · 점수 [\d.–]+ · 과소평가\n/);
  assert.match(await call("get", { type: "album", id: "a" }, env), /앨범 점수 [\d.–]+ · 과소평가\n/);
  assert.match(await call("get", { type: "album", id: "a" }, env), marker);
  const clearEnv = fakeEnv({
    ...seed,
    tracks: seed.tracks.map(({ flags, ...item }) => item),
    albums: seed.albums.map(({ flags, ...item }) => item)
  });
  const unmarked = { query: "Amber Moss" };
  assert.equal(await call("search", unmarked, env), await call("search", unmarked, clearEnv));
  for (const ascending of [true, false]) {
    assert.deepEqual((await call("top", { flag: "hidden", ascending }, env)).match(/\[track:[^\]]+\]/g), ["[track:t]", "[track:u]"]);
    assert.deepEqual((await call("top", { entity: "album", flag: "hidden", ascending }, env)).match(/\[album:[^\]]+\]/g), ["[album:a]", "[album:b]"]);
  }
  const over = await call("top", { flag: "over" }, env);
  assert.match(over, / · 과대평가  \[track:v\]/);
  assert.doesNotMatch(over, /track:[tuw]/);
  assert.equal(await call("top", { entity: "artist", flag: "over" }, env), await call("top", { entity: "artist" }, env));
});

test("GitHub reads a 1.5 MB raw response, caches for one minute and reports HTTP errors", async (t) => {
  const body = JSON.stringify({ ...seed, padding: "x".repeat(1_500_000) });
  let requests = 0, cached;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.Accept, "application/vnd.github.raw+json");
    requests++;
    return requests === 1 ? new Response(body) : Response.json({ message: "fixture missing" }, { status: 404 });
  });
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    match: async () => cached?.clone(),
    put: async (_key, response) => {
      assert.equal(response.headers.get("Cache-Control"), "public, max-age=60");
      cached = response;
    }
  } } });
  t.after(() => {
    if (originalCaches) Object.defineProperty(globalThis, "caches", originalCaches);
    else delete globalThis.caches;
  });
  const env = { MUSIC_REPO: "fixture/catalog", MUSIC_TOKEN: "fake-token" };
  const args = { query: "Paper Comet" };
  const pending = [];
  assert.match(await call("search", args, env, { waitUntil: (promise) => pending.push(promise) }), /Paper Comet/);
  await Promise.all(pending);
  assert.match(await call("search", args, env), /Paper Comet/);
  assert.equal(requests, 1);
  await assert.rejects(call("refresh", {}, env), { message: "GitHub API 404: fixture missing" });
  assert.equal(requests, 2);
});

const rpc = (method, params) => ({ jsonrpc: "2.0", id: 1, method, params });
test("tools/list advertises read-only honors and unauthorized requests get 401", async () => {
  const env = { MCP_KEY: "fake-key", MCP_PATH: "fake-path" };
  const list = (url, key) => worker.fetch(new Request(`https://worker.invalid${url}`, {
    method: "POST", headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify(rpc("tools/list"))
  }), env);
  assert.equal((await list("/mcp", "wrong")).status, 401);
  assert.equal((await list("/m/wrong/mcp", "wrong")).status, 401);
  assert.equal((await list("/m/fake-path/mcp", "wrong")).status, 200);
  const { result } = await (await list("/mcp", "fake-key")).json();
  assert.ok(result.tools.every((tool) => tool.annotations.readOnlyHint && !tool.annotations.destructiveHint));
  assert.deepEqual(result.tools.find((tool) => tool.name === "honors").inputSchema.properties.type.enum, ["all", "hall", "awards"]);
  assert.deepEqual(result.tools.find((tool) => tool.name === "top").inputSchema.properties.flag.enum, ["hidden", "over"]);
});

test("legacy SSE emits an endpoint and delivers RPC replies through the session", async () => {
  const env = { ...fakeEnv(seed), MCP_PATH: "fake-path" };
  const sessions = new Map();
  env.SSE_SESSIONS = {
    idFromName: (name) => name,
    get: (id) => {
      if (!sessions.has(id)) sessions.set(id, new SseSession({}, env));
      return { fetch: (url, options) => sessions.get(id).fetch(new Request(url, options)) };
    }
  };
  const response = await worker.fetch(new Request("https://worker.invalid/m/fake-path/sse"), env);
  assert.match(response.headers.get("Content-Type"), /text\/event-stream/);
  const reader = response.body.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  const endpoint = /^event: endpoint\ndata: (\/m\/fake-path\/messages\?sessionId=\S+)\n\n$/.exec(await read())?.[1];
  assert.ok(endpoint);
  const post = worker.fetch(new Request(`https://worker.invalid${endpoint}`, {
    method: "POST", body: JSON.stringify(rpc("tools/call", { name: "honors" }))
  }), env);
  assert.match(await read(), /^event: message\ndata: .*명예의 전당이 비어 있습니다/);
  assert.equal((await post).status, 202);
  await reader.cancel();
});

test("아티스트 표기로 검색하고 모든 도구에서 사이트 표시 이름을 쓴다", async () => {
  const env = fakeEnv({ ...seed, settings: {
    ...seed.settings, titleLang: "ko",
    artistKo: { "glass finch": "유리핀치" }, artistEn: { "glass finch": "Finch Glass" },
    artistName: { "glass finch": "수정새" },
    artistPick: { "ko:glass finch": "유리날개", "en:glass finch": "Glass Wings" }
  } });
  const query = "Glass Finch";
  const result = await call("search", { query }, env);
  const detail = await call("get", { type: "artist", id: query }, env);
  const top = await call("top", { artist: query }, env);
  const unrated = await call("unrated", { artist: query }, env);
  for (const name of ["유리새", "유리핀치", "Finch Glass", "수정새", "유리날개", "Glass Wings"]) {
    assert.equal(await call("search", { query: name }, env), result, name);
    assert.equal(await call("get", { type: "artist", id: name }, env), detail, name);
    assert.equal(await call("top", { artist: name }, env), top, name);
    assert.equal(await call("unrated", { artist: name }, env), unrated, name);
  }
  const trackLine = /Paper Comet \[타이틀\] — 유리날개 & Felt Moth · Cloud Orchard \(2026\) · 국문 종이 혜성 · 과소평가  \[track:t\]/;
  assert.match(result, trackLine);
  assert.match(top, trackLine);
  assert.match(await call("recent", {}, env), trackLine);
  assert.match(unrated, /Thread Moon — 유리날개 · Cloud Orchard/);
  assert.match(detail, /^유리날개 \(표기: Glass Finch \/ 유리새\)\n/);
  for (const [tool, args] of [["search", { query }], ["top", { entity: "artist" }], ["stats", { dimension: "artist" }]]) {
    assert.match(await call(tool, args, env), /유리날개[^\n]+\(표기: Glass Finch \/ 유리새\)  \[artist:glass finch\]/);
  }
});

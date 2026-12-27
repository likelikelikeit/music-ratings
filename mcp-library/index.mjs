import { akey, artistKeyLookup, artistNames, CRED_RE, siteCredits } from "../artist-names.mjs";

const RUBRIC = `평가 기준
- 객관적 평가에 주관적 평가가 혼합된 형태이다. 평점에는 곡의 질과 완성도에 대한 판단과 취향에 맞는 정도가 함께 반영된다. 음악이 뛰어나다고 평가(객관)하는 동시에 내 취향에는 다소 맞지 않는 편이라고 여길(주관) 수 있다.
- 개인적인 팬심은 배제했으나, 일부 영향을 미칠 수 있다.
- 과소평가 / 과대평가는 나의 평가와 대중의 평가와 어긋나는 경우에 표시한다.
  - 과소평가(flag: hidden): 높게 평가하지만 대중은 낮게 평가
  - 과대평가(flag: over): 대중에 비해 뚜렷이 낮게 평가

음악 평점
9.0+ 손꼽히는 곡
8.5–8.9 압도적으로 좋음
8.0–8.4 매우 매우 좋음
7.5–7.9 매우 좋음
7.0–7.4 좋음+
6.5–6.9 좋음
6.0–6.4 좋은 편
5.5–5.9 괜찮음~좋은 편
5.0–5.4 보통~괜찮음
4.5–4.9 애매함
4.0–4.4 다소 아쉬운 편
3.5–3.9 아쉬운 편
3.5 미만 별로인 편`;
const TTL_SECONDS = 60;
const configOf = (env) => ({
  repo: env.MUSIC_REPO || "",
  token: env.MUSIC_TOKEN || "",
  path: env.MUSIC_PATH || "data.json",
  branch: env.MUSIC_BRANCH || "main",
  file: env.MUSIC_FILE || ""
});
const cacheKeyFor = (cfg) => new Request("https://music-mcp-cache.invalid/data?" + new URLSearchParams({
  repo: cfg.repo,
  path: cfg.path,
  branch: cfg.branch
}));
async function loadDB(force, env, ctx) {
  const cfg = configOf(env);
  let raw, records;
  if (cfg.file && env.MUSIC_FILE_DATA) {
    raw = env.MUSIC_FILE_DATA;
  } else if (cfg.file) {
    const fs = await import("node:fs/promises");
    raw = await fs.readFile(cfg.file, "utf8");
  } else {
    if (!cfg.repo || !cfg.token) throw new Error("MUSIC_REPO 와 MUSIC_TOKEN 을 설정해 주세요.");
    const edgeCache = globalThis.caches && globalThis.caches.default;
    const cacheKey = cacheKeyFor(cfg);
    if (!force && edgeCache) {
      const hit = await edgeCache.match(cacheKey);
      if (hit) raw = await hit.text();
    }
    if (raw == null) {
      const url = `https://api.github.com/repos/${cfg.repo}/contents/${encodeURI(cfg.path)}?ref=${encodeURIComponent(cfg.branch)}&_=${Date.now()}`;
      const r = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + cfg.token,
          Accept: "application/vnd.github.raw+json",
          "User-Agent": "music-library-mcp"
        },
        cache: "no-store"
      });
      const body = await r.text();
      if (!r.ok) {
        let detail = body;
        try {
          detail = JSON.parse(body).message || body;
        } catch (_) {
        }
        throw new Error(`GitHub API ${r.status}: ${detail}`);
      }
      raw = body;
      records = parseRecords(raw);
      if (edgeCache) {
        const saved = new Response(raw, {
          headers: { "Cache-Control": `public, max-age=${TTL_SECONDS}`, "Content-Type": "application/json; charset=utf-8" }
        });
        const write = edgeCache.put(cacheKey, saved);
        if (!force && ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(write);
        else await write;
      }
    }
  }
  // 로컬 파일 모드에서는 일부 필드만 있는 기록도 읽을 수 있다.
  return index(cfg.file ? JSON.parse(raw) : records ?? parseRecords(raw));
}
function parseRecords(raw) {
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.albums) || !Array.isArray(data.tracks)) throw new Error("음악 기록을 읽지 못했어요");
  return data;
}
const isNum = (v) => typeof v === "number" && !isNaN(v);
const fmt = (n) => isNum(n) ? n.toFixed(1) : "–";
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const sd = (a) => {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
};
const TIDY_TAIL = /\s*[-–—]\s*(EP|Single)\s*$/i;
function index(data) {
  const S = data.settings || {};
  const alias = S.alias || {};
  const doSplit = new Set(Array.isArray(S.doSplit) ? S.doSplit : []);
  const tidy = S.tidy !== false;
  const primaryKey = (k) => {
    let g = 0;
    while (alias[k] && alias[k] !== k && g++ < 6) k = alias[k];
    return k;
  };
  const names = artistNames(S, primaryKey);
  const creditsOf = (name, unique = false) => {
    if (unique) return siteCredits(name, doSplit);
    const raw = String(name || "").trim();
    if (!raw) return [];
    if (!doSplit.has(akey(raw))) return [raw];
    const parts = raw.replace(/[()\[\]]/g, " ").split(CRED_RE).map((x) => x.trim()).filter(Boolean);
    return parts.length > 1 ? parts : [raw];
  };
  const dispT = (t) => tidy ? String(t || "").replace(TIDY_TAIL, "").trim() || t : t;
  const albums = (data.albums || []).map((a) => Object.assign({}, a, { disp: dispT(a.title), titleKo: a.titleKo ? dispT(a.titleKo) : "", artistShown: names.show(a.artist) || a.artist }));
  const byId = new Map(albums.map((a) => [a.id, a]));
  const tracks = (data.tracks || []).map((t) => {
    const alb = t.albumId ? byId.get(t.albumId) : null;
    const artist = t.artist || (alb ? alb.artist : "");
    return Object.assign({}, t, {
      albumTitle: alb ? alb.disp : t.album || "싱글",
      albumYear: alb ? alb.year || "" : "",
      albumDate: alb ? alb.date || "" : "",
      genre: alb ? alb.genre || "" : "",
      artist,
      artistShown: names.show(artist) || artist,
      isTitle: !!(alb && alb.titleTrackId === t.id)
    });
  });
  const amap = new Map();
  const touch = (name) => {
    const raw = akey(name);
    if (!raw) return null;
    const k = primaryKey(raw);
    if (!amap.has(k)) amap.set(k, { key: k, names: new Set(), albums: [], tracks: [] });
    const e = amap.get(k);
    e.names.add(name);
    if (raw === k) e.raw = name;
    return e;
  };
  for (const a of albums) for (const n of creditsOf(a.artist)) {
    const e = touch(n);
    if (e) e.albums.push(a);
  }
  for (const t of tracks) for (const n of creditsOf(t.artist)) {
    const e = touch(n);
    if (e) e.tracks.push(t);
  }
  const artists = [...amap.values()].map((e) => {
    const ar = e.albums.map((a) => a.rating).filter(isNum);
    const tr = e.tracks.map((t) => t.rating).filter(isNum);
    const saved = (data.artists || []).find((x) => x.key === e.key);
    const all = [...e.names];
    const raw = all.find((n) => akey(n) === e.key) || all[0] || e.key;
    const name = names.hasNames ? names.byKey(e.key, e.raw || raw) : raw;
    return {
      key: e.key,
      name,
      spellingTail: names.hasNames && all.some((n) => n !== name) ? ` (표기: ${all.join(" / ")})` : "",
      names: all,
      albums: e.albums,
      tracks: e.tracks,
      albAvg: ar.length ? mean(ar) : null,
      trkAvg: tr.length ? mean(tr) : null,
      nRatedTracks: tr.length,
      nRatedAlbums: ar.length,
      own: saved ? saved.rating : null,
      note: saved ? saved.note : ""
    };
  });
  const artistByKey = new Map(artists.map((a) => [a.key, a]));
  const artistOf = (name) => artistByKey.get(primaryKey(akey(name))) || null;
  for (const a of artists) for (const n of [a.name, ...a.names]) names.add(a.key, n);
  const lookup = artistKeyLookup(artistByKey, primaryKey, names.spellings);
  const findArtist = (name) => artistByKey.get(lookup(name));
  const creditSpellings = (item) => [...new Set([item.artist, ...creditsOf(item.artist)])]
    .flatMap((n) => [...names.spellings(primaryKey(akey(n)))]);
  for (const a of albums) {
    const cred = creditsOf(a.artist).map((n) => artistOf(n)).filter(Boolean);
    a._hay = [a.title, a.titleKo, a.disp, a.artist, ...cred.flatMap((c) => [c.name, ...c.names]), a.genre, a.year, a.date].join(" ").normalize().toLowerCase();
    a._artistSpellings = [a.artistShown, ...creditSpellings(a)];
  }
  for (const t of tracks) {
    const cred = creditsOf(t.artist).map((n) => artistOf(n)).filter(Boolean);
    t._hay = [t.title, t.titleKo, t.artist, t.albumTitle, (byId.get(t.albumId) || {}).titleKo, ...cred.flatMap((c) => [c.name, ...c.names])].join(" ").normalize().toLowerCase();
    t._artistSpellings = [t.artistShown, ...creditSpellings(t)];
  }
  return { raw: data, albums, tracks, artists, byId, artistOf, findArtist, creditsOf, primaryKey, dispT, names };
}
const pad = (n, w) => String(n).padStart(w, " ");
const koTail = (x) => x.titleKo ? ` · 국문 ${x.titleKo}` : "";
const FLAGS = new Map([["hidden", "과소평가"], ["over", "과대평가"]]);
const array = (value) => Array.isArray(value) ? value : [];
const hasFlag = (item, flag) => array(item.flags).includes(flag);
const flagTail = (item) => [...FLAGS].filter(([flag]) => hasFlag(item, flag))
  .map(([, label]) => ` · ${label}`).join("");
function lineTrack(t, i) {
  const bits = [t.artistShown, t.albumTitle].filter(Boolean).join(" · ");
  const yr = t.albumYear ? ` (${t.albumYear})` : "";
  return `${i != null ? pad(i, 3) + ". " : ""}${fmt(t.rating).padStart(4)}  ${t.title}${t.isTitle ? " [타이틀]" : ""} — ${bits}${yr}${koTail(t)}${flagTail(t)}  [track:${t.id}]`;
}
function lineAlbum(a, i) {
  const when = a.date || a.year || "";
  return `${i != null ? pad(i, 3) + ". " : ""}${fmt(a.rating).padStart(4)}  ${a.disp} — ${a.artistShown}${when ? ` (${when})` : ""}${koTail(a)}${flagTail(a)}  [album:${a.id}]`;
}
function lineArtist(a, i, score, extra) {
  return `${i != null ? pad(i, 3) + ". " : ""}${fmt(score).padStart(4)}  ${a.name}  (앨범 ${a.albums.length} · 평가곡 ${a.nRatedTracks})${extra || ""}${a.spellingTail}  [artist:${a.key}]`;
}
const head = (total, offset, shown) => `전체 ${total}개 중 ${offset + 1}–${offset + shown}위
`;

// 시상 기간과 평균 점수는 사이트의 inPhase, albScore, nomNow를 따른다.
const PHASES = [
  { id: "H1", label: "상반기", from: "01", to: "06" },
  { id: "H2", label: "하반기", from: "07", to: "12" },
  { id: "full", label: "연간" }
];
const phaseOf = (id) => PHASES.find((phase) => phase.id === id) || PHASES[2];
const r1 = (n) => Math.round(n * 10) / 10;

function inPhase(album, year, phase) {
  const date = String(album?.date || (album?.year ? album.year + "-00-00" : ""));
  if (date.slice(0, 4) !== String(year)) return false;
  const month = date.slice(5, 7);
  return phase.id === "full" || !month || month === "00" || (month >= phase.from && month <= phase.to);
}

function albumScore(album, tracks) {
  if (isNum(album.rating)) return album.rating;
  const songs = tracks.filter((t) => t.albumId === album.id).sort((a, b) => a.disc - b.disc || a.no - b.no);
  const rated = songs.map((t) => t.rating).filter(isNum);
  return rated.length >= 3 && rated.length * 2 >= songs.length ? r1(mean(rated)) : null;
}

function honorNames(db) {
  const settings = db.raw.settings || {};
  const ko = settings.titleLang === "ko";
  const title = (item) => ((ko && item.titleKo) || item.title).replace(/&#(\d{2,6});/g, (_, n) => String.fromCodePoint(+n));
  return {
    artist: db.names.show,
    artistByKey: db.names.byKey,
    title,
    album: (item) => db.dispT(title(item)),
    snapshot: (snap) => (ko && snap.titleKo) || snap.title
  };
}

function nomineeLine(n, db, year, phase, names) {
  if (!n?.id) return null;
  let title, rating;
  const live = n.type === "album" ? db.byId.get(n.id) : n.type === "track" ? db.tracks.find((t) => t.id === n.id) : null;
  // 삭제된 작품은 수상 때 저장한 설명(아티스트 · 앨범)을 쓴다.
  const by = live ? names.artist(live.artist) : n.type === "artist" ? "" : String(n.snap?.sub || "");
  if (n.snap) {
    title = names.snapshot(n.snap);
    rating = n.snap.rating;
  } else if (n.type === "album") {
    const album = db.byId.get(n.id);
    if (!album) return null;
    title = names.album(album);
    rating = albumScore(album, db.tracks);
  } else if (n.type === "track") {
    const track = db.tracks.find((t) => t.id === n.id);
    if (!track) return null;
    title = names.title(track);
    rating = track.rating;
  } else if (n.type === "artist") {
    const key = db.primaryKey(n.id);
    const credits = (item) => db.creditsOf(item.artist, true).filter((name) => db.primaryKey(akey(name)) === key);
    const spellings = [...db.albums, ...db.tracks].flatMap(credits);
    if (!spellings.length) return null;
    title = names.artistByKey(key, spellings.findLast((name) => akey(name) === key) || spellings[0]);
    const scores = db.tracks.filter((t) => isNum(t.rating) && t.albumId && inPhase(db.byId.get(t.albumId), year, phase))
      .flatMap((t) => credits(t).map(() => t.rating));
    rating = scores.length ? r1(mean(scores)) : null;
  } else {
    return null;
  }
  return `${fmt(rating)}  ${title}${by ? ` — ${by}` : ""}  [${n.type}:${n.id}]`;
}

const hallEntries = (db) => array(db.raw.settings?.hall);
const awardPeriods = (db) => array(db.raw.awards).filter((period) => period?.year)
  .sort((a, b) => String(b.year).localeCompare(String(a.year)) ||
    PHASES.indexOf(phaseOf(b.phase)) - PHASES.indexOf(phaseOf(a.phase)));

function honors(db, { type = "all", year } = {}) {
  const names = honorNames(db);
  const sections = [];
  if (type !== "awards") {
    const rows = hallEntries(db).flatMap((entry) => {
      const album = db.byId.get(entry?.id);
      if (!album) return [];
      return [`${fmt(album.rating)}  ${names.album(album)} — ${names.artist(album.artist)}${entry.note ? ` · ${entry.note}` : ""}  [album:${album.id}]`];
    });
    sections.push(["■ 명예의 전당", ...(rows.length ? rows : ["명예의 전당이 비어 있습니다."])].join("\n"));
  }
  if (type !== "hall") {
    const periods = [];
    for (const period of awardPeriods(db)) {
      if (year && String(period.year) !== String(year)) continue;
      const phase = phaseOf(period.phase);
      const categories = [];
      for (const category of array(period.cats)) {
        const line = (nominee) => nomineeLine(nominee, db, period.year, phase, names);
        const winner = line(category.winner);
        const nominees = array(category.nominees).map(line).filter(Boolean);
        if (!winner && !nominees.length) continue;
        categories.push([
          category.name || "부문",
          winner ? `수상작: ${winner}` : "수상작 미정",
          ...(nominees.length ? ["후보:", ...nominees.map((row) => `  ${row}`)] : []),
          ...(category.note ? [`메모: ${category.note}`] : [])
        ].join("\n"));
      }
      if (categories.length) periods.push([`${period.year} ${phase.label}`, ...categories].join("\n\n"));
    }
    sections.push(["■ 시상", ...(periods.length ? periods : ["시상 기록이 없습니다."])].join("\n\n"));
  }
  return sections.join("\n\n");
}

function detailHonors(db, type, id) {
  const lines = [];
  if (type === "album") {
    const entry = hallEntries(db).find((item) => item?.id === id);
    if (entry) lines.push(`명예의 전당: ${entry.note || ""}`);
  }
  const matches = (n) => n?.type === type && (type === "artist" ? db.primaryKey(n.id) : n.id) === id;
  for (const period of awardPeriods(db)) {
    for (const category of array(period.cats)) {
      const status = matches(category.winner) ? "수상" : array(category.nominees).some(matches) ? "후보" : "";
      if (status) lines.push(`시상: ${period.year} ${phaseOf(period.phase).label} ${category.name || "부문"} ${status}`);
    }
  }
  return lines;
}

// 점수를 돌려주는 도구에 붙인다. 앱에 따라 서버 안내(instructions)를 모델에 주지 않기 때문이다.
const SCORE_GUIDANCE = " 평점은 완성도 판단과 개인 취향을 함께 반영한다. 7.0–7.4는 좋음+, 7.5–7.9는 매우 좋음이다. hidden은 나는 높게·대중은 낮게, over는 대중보다 내가 뚜렷이 낮게 평가한다는 표시다. 점수 해석 전 guide로 전체 기준을 확인한다.";
const TOOLS = [
  { name: "guide", description: "평점 기준과 과소·과대평가 표식의 뜻을 가져온다. 점수를 해석하기 전에 쓴다.", inputSchema: { type: "object", properties: {} } },
  {
    name: "search",
    description: "음악 기록에서 앨범·곡·아티스트를 검색한다. 한국어와 영문 표기 중 어느 쪽으로 쳐도, 같은 아티스트로 묶어 둔 다른 표기까지 함께 찾는다.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "검색어" },
        type: { type: "string", enum: ["all", "album", "track", "artist"], description: "대상 (기본 all)" },
        limit: { type: "number", description: "종류별 최대 개수 (기본 30, 최대 500)" }
      },
      required: ["query"]
    }
  },
  {
    name: "top",
    description: "점수 순위를 가져온다. offset 과 limit 으로 21-30위 같은 구간만 받을 수도, limit 을 크게 줘서 한 번에 많이 받을 수도 있다. 전체 목록을 받아 직접 정렬하지 말고 이 도구가 정렬한 결과를 그대로 쓸 것.",
    inputSchema: {
      type: "object",
      properties: {
        entity: { type: "string", enum: ["track", "album", "artist"], description: "대상 (기본 track)" },
        offset: { type: "number", description: "건너뛸 개수 (기본 0). 21위부터면 20" },
        limit: { type: "number", description: "가져올 개수 (기본 30, 최대 500). 구간만 필요하면 offset 과 함께 쓴다" },
        artist: { type: "string", description: "이 아티스트로 한정" },
        year: { type: "string", description: "발매 연도로 한정 (예: 2024)" },
        genre: { type: "string", description: "장르로 한정" },
        ascending: { type: "boolean", description: "true 면 낮은 점수부터" },
        flag: { type: "string", enum: ["hidden", "over"], description: "과소평가 또는 과대평가로 거른다. 미평가는 맨 뒤에 둔다." },
        min_rated: { type: "number", description: "artist 일 때 최소 평가곡 수 (기본 3)" },
        bayes: { type: "boolean", description: "artist 일 때 표본 보정 (기본 true)" }
      }
    }
  },
  {
    name: "get",
    description: "앨범·곡·아티스트 한 건의 상세를 가져온다. id 는 다른 도구가 돌려준 [album:...] [track:...] [artist:...] 값을 쓰거나, 이름을 그대로 넣어도 된다.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["album", "track", "artist"] },
        id: { type: "string", description: "id 또는 이름" }
      },
      required: ["type", "id"]
    }
  },
  {
    name: "stats",
    description: "라이브러리 통계. dimension 으로 개요·점수분포·연도별·장르별·아티스트별을 고른다.",
    inputSchema: {
      type: "object",
      properties: {
        dimension: { type: "string", enum: ["overview", "histogram", "year", "genre", "artist"], description: "기본 overview" },
        limit: { type: "number", description: "행 수 (기본 40, 최대 500)" }
      }
    }
  },
  {
    name: "recent",
    description: "최근에 점수를 매긴 곡·앨범을 최신순으로 가져온다.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "개수 (기본 30, 최대 500)" },
        entity: { type: "string", enum: ["all", "track", "album"], description: "기본 all" }
      }
    }
  },
  {
    name: "unrated",
    description: "아직 점수를 매기지 않은 곡을 가져온다. 무엇을 평가할지 고를 때 쓴다.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "개수 (기본 30, 최대 500)" },
        artist: { type: "string", description: "이 아티스트로 한정" },
        random: { type: "boolean", description: "true 면 무작위 (기본 false: 추가한 순)" }
      }
    }
  },
  {
    name: "honors",
    description: "명예의 전당(직접 고른 앨범과 한 줄 소개)과 시상(연도별 부문의 수상작과 후보)을 가져온다. 전당은 점수 순위가 아니다. 수상이 정해진 부문의 점수는 그때 점수라 지금과 다를 수 있다.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["all", "hall", "awards"], description: "기본 all" },
        year: { type: "string", description: "시상 연도" }
      }
    }
  },
  {
    name: "refresh",
    description: "저장소에서 데이터를 다시 읽는다. 앱에서 방금 평가한 내용이 안 보일 때 쓴다.",
    inputSchema: { type: "object", properties: {} }
  }
].map((tool) => Object.assign(tool, {
  description: tool.description + (["search", "top", "get", "stats", "recent"].includes(tool.name) ? SCORE_GUIDANCE : ""),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }
}));
function includesSpelling(values, q) {
  for (const name of values) if (String(name || "").normalize().toLowerCase().includes(q)) return true;
  return false;
}
const clampN = (v, d, max) => Math.max(1, Math.min(max, Number(v) || d));
async function call(name, args, env, ctx) {
  args = args || {};
  if (name === "guide") return RUBRIC;
  const db = await loadDB(name === "refresh", env, ctx);
  if (name === "honors") return honors(db, args);
  if (name === "refresh") {
    return `데이터를 다시 읽었습니다 — 앨범 ${db.albums.length}장 · 곡 ${db.tracks.length}곡 · 아티스트 ${db.artists.length}명`;
  }
  if (name === "search") {
    const q = String(args.query || "").normalize().toLowerCase().trim();
    if (!q) return "검색어가 비었습니다.";
    const type = args.type || "all";
    const lim = clampN(args.limit, 30, 500);
    const out = [];
    if (type === "all" || type === "artist") {
      const hit = db.artists.filter((a) => [a.name, ...a.names, a.key].join(" ").normalize().toLowerCase().includes(q) || includesSpelling(db.names.spellings(a.key), q)).slice(0, lim);
      if (hit.length) out.push("■ 아티스트\n" + hit.map((a, i) => lineArtist(a, null, a.own != null ? a.own : a.trkAvg)).join("\n"));
    }
    if (type === "all" || type === "album") {
      const hit = db.albums.filter((a) => a._hay.includes(q) || includesSpelling(a._artistSpellings, q)).sort((a, b) => (isNum(b.rating) ? b.rating : -1) - (isNum(a.rating) ? a.rating : -1)).slice(0, lim);
      if (hit.length) out.push("■ 앨범\n" + hit.map((a) => lineAlbum(a)).join("\n"));
    }
    if (type === "all" || type === "track") {
      const hit = db.tracks.filter((t) => t._hay.includes(q) || includesSpelling(t._artistSpellings, q)).sort((a, b) => (isNum(b.rating) ? b.rating : -1) - (isNum(a.rating) ? a.rating : -1)).slice(0, lim);
      if (hit.length) out.push("■ 곡\n" + hit.map((t) => lineTrack(t)).join("\n"));
    }
    return out.length ? out.join("\n\n") : `"${args.query}" 에 해당하는 기록이 없습니다.`;
  }
  if (name === "top") {
    const entity = args.entity || "track";
    const offset = Math.max(0, Number(args.offset) || 0);
    const lim = clampN(args.limit, 30, 500);
    const asc = !!args.ascending;
    const wantArtist = args.artist ? db.findArtist(args.artist) : null;
    if (args.artist && !wantArtist) return `"${args.artist}" 아티스트를 찾지 못했습니다.`;
    if (entity === "artist") {
      const minR = Number(args.min_rated) >= 0 ? Number(args.min_rated) : 3;
      const bayes = args.bayes !== false;
      const all = db.tracks.map((t) => t.rating).filter(isNum);
      const prior = all.length ? mean(all) : 7.5;
      const M = 5;
      const rows = db.artists.filter((a) => a.nRatedTracks >= minR).map((a) => {
        const v = a.tracks.map((t) => t.rating).filter(isNum);
        const m = mean(v);
        return { a, score: bayes ? (m * v.length + prior * M) / (v.length + M) : m, n: v.length, rawAvg: m };
      });
      rows.sort((x, y) => asc ? x.score - y.score : y.score - x.score);
      const page = rows.slice(offset, offset + lim);
      if (!page.length) return "해당 구간에 아티스트가 없습니다.";
      return head(rows.length, offset, page.length) + (bayes ? `표본 보정 적용 (사전값 ${fmt(prior)}, 가중 ${M}곡) · 최소 ${minR}곡
` : `단순 평균 · 최소 ${minR}곡
`) + page.map((r, i) => lineArtist(
        r.a,
        offset + i + 1,
        r.score,
        bayes ? ` 실제평균 ${fmt(r.rawAvg)}` : ""
      )).join("\n");
    }
    let rows = entity === "album" ? db.albums.slice() : db.tracks.slice();
    const flag = FLAGS.has(args.flag) ? args.flag : null;
    rows = rows.filter((x) => flag ? hasFlag(x, flag) : isNum(x.rating));
    if (wantArtist) {
      const set = new Set(entity === "album" ? wantArtist.albums.map((a) => a.id) : wantArtist.tracks.map((t) => t.id));
      rows = rows.filter((x) => set.has(x.id));
    }
    if (args.year) rows = rows.filter((x) => String(entity === "album" ? x.year : x.albumYear) === String(args.year));
    if (args.genre) rows = rows.filter((x) => String(x.genre || "").normalize().toLowerCase().includes(String(args.genre).normalize().toLowerCase()));
    rows.sort((a, b) => Number(isNum(b.rating)) - Number(isNum(a.rating)) ||
      (isNum(a.rating) ? (asc ? a.rating - b.rating : b.rating - a.rating) : 0));
    const page = rows.slice(offset, offset + lim);
    if (!page.length) return "해당 구간에 항목이 없습니다. offset 을 줄이거나 조건을 넓혀 보세요.";
    const cond = [wantArtist ? wantArtist.name : "", args.year || "", args.genre || ""].filter(Boolean).join(" · ");
    return head(rows.length, offset, page.length) + (cond ? cond + "\n" : "") + page.map((x, i) => entity === "album" ? lineAlbum(x, offset + i + 1) : lineTrack(x, offset + i + 1)).join("\n");
  }
  if (name === "get") {
    const id = String(args.id || "").replace(/^(album|track|artist):/, "");
    if (args.type === "album") {
      const exact = db.byId.get(id);
      const matches = exact || !id ? [] : db.albums.filter((x) => akey(x.title) === akey(id) || akey(x.disp) === akey(id) || x.titleKo && akey(x.titleKo) === akey(id));
      if (matches.length > 1) return "같은 제목이 여러 개예요. ID로 골라 주세요\n" + matches.slice(0, 30).map((x, i) => lineAlbum(x, i + 1)).join("\n");
      const a = exact || matches[0];
      if (!a) return "앨범을 찾지 못했습니다.";
      const ts = db.tracks.filter((t) => t.albumId === a.id).sort((x, y) => x.disc - y.disc || x.no - y.no);
      const rated = ts.map((t) => t.rating).filter(isNum);
      return [
        `${a.disp} — ${a.artistShown}${koTail(a)}`,
        `발매 ${a.date || a.year || "–"} · 장르 ${a.genre || "–"} · 앨범 점수 ${fmt(a.rating)}${flagTail(a)}`,
        ts.length ? `수록곡 ${ts.length}곡 · 평가 ${rated.length}곡 · 곡 평균 ${fmt(mean(rated))}` : "수록곡 없음",
        ...detailHonors(db, "album", a.id),
        a.review ? `
앨범 평: ${a.review}` : "",
        "",
        ...ts.map((t) => `${pad(t.no, 3)}. ${fmt(t.rating).padStart(4)}  ${t.title}${t.isTitle ? " [타이틀]" : ""}${koTail(t)}${t.review ? `  — ${t.review}` : ""}${flagTail(t)}  [track:${t.id}]`),
        `
[album:${a.id}]`
      ].filter((x) => x !== "").join("\n");
    }
    if (args.type === "track") {
      const exact = db.tracks.find((x) => x.id === id);
      const matches = exact || !id ? [] : db.tracks.filter((x) => akey(x.title) === akey(id) || x.titleKo && akey(x.titleKo) === akey(id));
      if (matches.length > 1) return "같은 제목이 여러 개예요. ID로 골라 주세요\n" + matches.slice(0, 30).map((x, i) => lineTrack(x, i + 1)).join("\n");
      const t = exact || matches[0];
      if (!t) return "곡을 찾지 못했습니다.";
      const art = db.artistOf(t.artist);
      const sib = art ? art.tracks.filter((x) => isNum(x.rating)).sort((a, b) => b.rating - a.rating) : [];
      const rank = sib.findIndex((x) => x.id === t.id);
      return [
        `${t.title}${t.isTitle ? " [타이틀]" : ""} — ${t.artistShown}${koTail(t)}`,
        `앨범 ${t.albumTitle}${t.albumYear ? ` (${t.albumYear})` : ""} · 점수 ${fmt(t.rating)}${flagTail(t)}`,
        ...detailHonors(db, "track", t.id),
        t.review ? `메모: ${t.review}` : "",
        rank >= 0 ? `${art.name} 곡 중 ${rank + 1}위 / 평가 ${sib.length}곡` : "",
        t.albumId ? `[album:${t.albumId}]` : "",
        `[track:${t.id}]`
      ].filter(Boolean).join("\n");
    }
    const a = db.findArtist(id) || db.artists.find((x) => x.key === akey(id));
    if (!a) return "아티스트를 찾지 못했습니다.";
    const rated = a.tracks.filter((t) => isNum(t.rating)).sort((x, y) => y.rating - x.rating);
    const albs = a.albums.slice().sort((x, y) => String(y.date || y.year || "").localeCompare(String(x.date || x.year || "")));
    return [
      `${a.name}${a.spellingTail || (a.names.length > 1 ? ` (표기: ${a.names.join(" / ")})` : "")}`,
      `앨범 ${a.albums.length}장 · 곡 ${a.tracks.length}곡 · 평가 ${a.nRatedTracks}곡`,
      `곡 평균 ${fmt(a.trkAvg)} · 앨범 평균 ${fmt(a.albAvg)}${a.own != null ? ` · 직접 매긴 점수 ${fmt(a.own)}` : ""}`,
      ...detailHonors(db, "artist", a.key),
      a.note ? `메모: ${a.note}` : "",
      "",
      "■ 디스코그래피",
      ...albs.map((x) => lineAlbum(x)),
      rated.length ? "\n■ 곡 순위 (상위 10)" : "",
      ...rated.slice(0, 10).map((t, i) => lineTrack(t, i + 1)),
      `
[artist:${a.key}]`
    ].filter((x) => x !== "").join("\n");
  }
  if (name === "stats") {
    const dim = args.dimension || "overview";
    const lim = clampN(args.limit, 40, 500);
    const A = db.albums.map((a) => a.rating).filter(isNum);
    const T = db.tracks.map((t) => t.rating).filter(isNum);
    if (dim === "overview") {
      return [
        `앨범 ${db.albums.length}장 (평가 ${A.length}) · 곡 ${db.tracks.length}곡 (평가 ${T.length}) · 아티스트 ${db.artists.length}명`,
        `앨범 평균 ${fmt(mean(A))} (표준편차 ${fmt(sd(A))})`,
        `곡 평균 ${fmt(mean(T))} (표준편차 ${fmt(sd(T))})`,
        `9점 이상 곡 ${T.filter((v) => v >= 9).length}개 · 8점 이상 ${T.filter((v) => v >= 8).length}개`,
        `발매 연도 범위 ${db.albums.map((a) => a.year).filter(Boolean).sort()[0] || "–"} – ${db.albums.map((a) => a.year).filter(Boolean).sort().pop() || "–"}`
      ].join("\n");
    }
    if (dim === "histogram") {
      const bins = new Array(20).fill(0);
      for (const v of T) bins[Math.min(19, Math.max(0, Math.ceil(v * 2) - 1))]++;
      const max = Math.max(...bins, 1);
      return "곡 점수 분포 (0.5점 구간)\n" + bins.map((c, i) => {
        if (!c) return null;
        const hi = (i + 1) / 2;
        return `${fmt(hi - 0.4)}–${fmt(hi)}  ${String(c).padStart(4)}  ${"█".repeat(Math.round(c / max * 28))}`;
      }).filter(Boolean).join("\n");
    }
    if (dim === "year") {
      const m = new Map();
      for (const a of db.albums) {
        if (!a.year || !isNum(a.rating)) continue;
        if (!m.has(a.year)) m.set(a.year, []);
        m.get(a.year).push(a.rating);
      }
      const rows = [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, lim);
      return "연도별 앨범 평균\n" + rows.map(([y, v]) => `${y}  ${fmt(mean(v)).padStart(4)}  (${v.length}장)`).join("\n");
    }
    if (dim === "genre") {
      const m = new Map();
      for (const a of db.albums) {
        if (!a.genre || !isNum(a.rating)) continue;
        if (!m.has(a.genre)) m.set(a.genre, []);
        m.get(a.genre).push(a.rating);
      }
      const rows = [...m.entries()].map(([g, v]) => ({ g, avg: mean(v), n: v.length })).sort((a, b) => b.avg - a.avg).slice(0, lim);
      return "장르별 앨범 평균\n" + rows.map((r) => `${fmt(r.avg).padStart(4)}  ${r.g} (${r.n}장)`).join("\n");
    }
    const rows = db.artists.filter((a) => a.nRatedTracks > 0).sort((a, b) => b.nRatedTracks - a.nRatedTracks).slice(0, lim);
    return "아티스트별 기록량\n" + rows.map((a) => `${String(a.nRatedTracks).padStart(4)}곡  평균 ${fmt(a.trkAvg)}  ${a.name}${a.spellingTail}  [artist:${a.key}]`).join("\n");
  }
  if (name === "recent") {
    const lim = clampN(args.limit, 30, 500);
    const e = args.entity || "all";
    const items = [];
    if (e !== "album") {
      for (const t of db.tracks) if (t.ratedAt && isNum(t.rating)) items.push({ at: t.ratedAt, kind: "곡", x: t });
    }
    if (e !== "track") {
      for (const a of db.albums) if (a.ratedAt && isNum(a.rating)) items.push({ at: a.ratedAt, kind: "앨범", x: a });
    }
    items.sort((a, b) => b.at - a.at);
    const page = items.slice(0, lim);
    if (!page.length) return "평가 시각이 기록된 항목이 없습니다.";
    return page.map((it) => {
      const d = new Date(new Date(it.at).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
      return `${d}  ${it.kind}  ` + (it.kind === "앨범" ? lineAlbum(it.x) : lineTrack(it.x));
    }).join("\n");
  }
  if (name === "unrated") {
    const lim = clampN(args.limit, 30, 500);
    let rows = db.tracks.filter((t) => !isNum(t.rating));
    if (args.artist) {
      const a = db.findArtist(args.artist);
      if (!a) return `"${args.artist}" 아티스트를 찾지 못했습니다.`;
      const set = new Set(a.tracks.map((t) => t.id));
      rows = rows.filter((t) => set.has(t.id));
    }
    if (args.random) rows = rows.sort(() => Math.random() - 0.5);
    const page = rows.slice(0, lim);
    if (!page.length) return "평가하지 않은 곡이 없습니다.";
    return `미평가 ${rows.length}곡 중 ${page.length}곡
` + page.map((t) => `  ${t.title} — ${t.artistShown} · ${t.albumTitle}${koTail(t)}${flagTail(t)}  [track:${t.id}]`).join("\n");
  }
  throw new Error("알 수 없는 도구: " + name);
}
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Last-Event-ID, MCP-Protocol-Version, MCP-Session-Id",
  "Access-Control-Expose-Headers": "MCP-Session-Id, WWW-Authenticate",
  "Access-Control-Max-Age": "86400"
};
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
async function handleRpc(msg, env, ctx) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(null, -32600, "올바르지 않은 JSON-RPC 요청입니다.");
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id");
  const { id, method, params } = msg;
  let result;
  if (method === "initialize") {
    result = {
      // 이 서버는 상태를 두지 않으므로 클라이언트가 제안한 버전을 그대로 쓸 수 있다.
      protocolVersion: params && params.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "music-library", version: "2.0.1" },
      instructions: RUBRIC
    };
  } else if (method.startsWith("notifications/")) {
    return null;
  } else if (method === "ping") {
    result = {};
  } else if (method === "tools/list") {
    result = { tools: TOOLS };
  } else if (method === "tools/call") {
    try {
      const text = await call(params && params.name, params && params.arguments || {}, env, ctx);
      result = { content: [{ type: "text", text: String(text) }] };
    } catch (e) {
      result = { content: [{ type: "text", text: "오류: " + e.message }], isError: true };
    }
  } else {
    return hasId ? rpcError(id, -32601, "지원하지 않는 메서드: " + method) : null;
  }
  return hasId ? rpcResult(id, result) : null;
}
async function processRpcPayload(payload, env, ctx) {
  if (!Array.isArray(payload)) return handleRpc(payload, env, ctx);
  if (!payload.length) return rpcError(null, -32600, "빈 JSON-RPC 배치는 허용되지 않습니다.");
  const replies = (await Promise.all(payload.map((msg) => handleRpc(msg, env, ctx)))).filter(Boolean);
  return replies.length ? replies : null;
}
const addCors = (response) => {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(CORS)) out.headers.set(name, value);
  return out;
};
const jsonResponse = (value, status = 200) => addCors(new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
}));
const timingSafeEqual = (left, right) => {
  left = String(left || "");
  right = String(right || "");
  let diff = left.length ^ right.length;
  const n = Math.max(left.length, right.length);
  for (let i = 0; i < n; i++) diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  return diff === 0;
};
const secretSegment = (env) => String(env.MCP_PATH || "").replace(/^\/+|\/+$/g, "");
function routeOf(request, env) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  const secret = secretSegment(env);
  const direct = ["/mcp", "/sse", "/messages"].find((end) => path === end);
  const prefixed = secret && ["/mcp", "/sse", "/messages"].find((end) => path === `/m/${encodeURIComponent(secret)}${end}`);
  const looksSecret = /^\/m\/[^/]+\/(mcp|sse|messages)$/.test(path);
  const endpoint = direct || prefixed;
  if (!endpoint && !looksSecret) return null;
  const auth = request.headers.get("Authorization") || "";
  const bearer = env.MCP_KEY && auth.startsWith("Bearer ") && timingSafeEqual(auth.slice(7), env.MCP_KEY);
  return {
    endpoint: endpoint || path.slice(path.lastIndexOf("/")),
    authorized: !!prefixed || !!bearer,
    prefix: prefixed ? `/m/${encodeURIComponent(secret)}` : ""
  };
}
const unauthorized = () => addCors(new Response("Unauthorized", {
  status: 401,
  headers: { "WWW-Authenticate": 'Bearer realm="music-library"', "Cache-Control": "no-store" }
}));
async function streamableHttp(request, env, ctx) {
  if (request.method !== "POST") return jsonResponse({ error: "POST 요청만 지원합니다." }, 405);
  let payload;
  try {
    payload = await request.json();
  } catch (_) {
    return jsonResponse(rpcError(null, -32700, "JSON 본문을 읽지 못했습니다."), 400);
  }
  const reply = await processRpcPayload(payload, env, ctx);
  if (reply == null) return addCors(new Response(null, { status: 202 }));
  return jsonResponse(reply);
}
async function startLegacySse(env, prefix) {
  if (!env.SSE_SESSIONS) return jsonResponse({ error: "SSE_SESSIONS Durable Object 바인딩이 없습니다." }, 503);
  const sessionId = crypto.randomUUID();
  const id = env.SSE_SESSIONS.idFromName(sessionId);
  const endpoint = `${prefix}/messages?sessionId=${encodeURIComponent(sessionId)}`;
  const response = await env.SSE_SESSIONS.get(id).fetch(
    `https://sse-session.internal/connect?endpoint=${encodeURIComponent(endpoint)}`
  );
  return addCors(response);
}
async function postLegacyMessage(request, env, ctx) {
  if (!env.SSE_SESSIONS) return jsonResponse({ error: "SSE_SESSIONS Durable Object 바인딩이 없습니다." }, 503);
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) return jsonResponse({ error: "sessionId가 필요합니다." }, 400);
  const id = env.SSE_SESSIONS.idFromName(sessionId);
  const body = await request.arrayBuffer();
  const response = await env.SSE_SESSIONS.get(id).fetch("https://sse-session.internal/message", {
    method: "POST",
    headers: { "Content-Type": request.headers.get("Content-Type") || "application/json" },
    body
  });
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(Promise.resolve());
  return addCors(response);
}
const worker = {
  async fetch(request, env, ctx) {
    const route = routeOf(request, env);
    if (request.method === "OPTIONS") {
      return addCors(new Response(null, { status: 204 }));
    }
    if (!route) return addCors(new Response("Not Found", { status: 404 }));
    if (!route.authorized) return unauthorized();
    if (route.endpoint === "/mcp") return streamableHttp(request, env, ctx);
    if (route.endpoint === "/sse" && request.method === "GET") return startLegacySse(env, route.prefix);
    if (route.endpoint === "/messages" && request.method === "POST") return postLegacyMessage(request, env, ctx);
    return jsonResponse({ error: "지원하지 않는 메서드입니다." }, 405);
  }
};
class SseSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.writer = null;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/connect" && request.method === "GET") {
      if (this.writer) {
        try {
          await this.writer.close();
        } catch (_) {
        }
      }
      const stream = new TransformStream();
      this.writer = stream.writable.getWriter();
      const endpoint = url.searchParams.get("endpoint") || "/messages";
      const opened = this.writer.write(new TextEncoder().encode(`event: endpoint
data: ${endpoint}

`));
      if (this.state && typeof this.state.waitUntil === "function") this.state.waitUntil(opened.catch(() => {
      }));
      return new Response(stream.readable, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive"
        }
      });
    }
    if (url.pathname === "/message" && request.method === "POST") {
      if (!this.writer) return new Response("SSE session not connected", { status: 410 });
      let payload;
      try {
        payload = await request.json();
      } catch (_) {
        return new Response("Invalid JSON", { status: 400 });
      }
      const reply = await processRpcPayload(payload, this.env, this.state);
      if (reply != null) {
        try {
          await this.writer.write(new TextEncoder().encode(`event: message
data: ${JSON.stringify(reply)}

`));
        } catch (_) {
          this.writer = null;
          return new Response("SSE session closed", { status: 410 });
        }
      }
      return new Response(null, { status: 202 });
    }
    return new Response("Not Found", { status: 404 });
  }
}
export {
  SseSession,
  TOOLS,
  call,
  worker as default,
  handleRpc
};


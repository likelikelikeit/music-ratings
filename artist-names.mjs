export const akey = (name) => String(name || "").toLowerCase().normalize("NFKC")
  .replace(/^the\s+/, "").replace(/[·・,'"’”“`\.\-_&()\[\]]/g, " ").replace(/\s+/g, " ").trim();

export const CRED_RE = /\s*(?:,|&|×|✕)\s*|\s+(?:x|feat\.?|ft\.?|featuring|with)\s+/i;
const CRED_SEP = new RegExp("(" + CRED_RE.source + ")", "i");

export function siteCredits(name, split) {
  const raw = String(name || "").trim();
  if (!raw) return [];
  if (!split.has(akey(raw))) return [raw];
  const parts = new Map();
  for (const part of raw.replace(/[()\[\]]/g, " ").split(CRED_RE)) {
    const key = akey(part);
    if (key && !parts.has(key)) parts.set(key, part.trim());
  }
  return parts.size > 1 ? [...parts.values()] : [raw];
}

export function artistNames(settings, primaryKey) {
  const { artistPick = {}, artistKo = {}, artistEn = {}, artistName = {} } = settings;
  const ko = settings.titleLang === "ko";
  const nameOfKey = (key) => artistPick?.[(ko ? "ko:" : "en:") + key] ||
    (ko ? artistKo : artistEn)?.[key] || artistName?.[key] || "";
  // index.html: showName and nameR
  const show = (name) => {
    const raw = String(name || "");
    const own = nameOfKey(primaryKey(akey(raw)));
    if (own) return own;
    const parts = raw.split(CRED_SEP);
    return parts.length < 2 ? raw :
      parts.map((part, i) => (i % 2 ? "" : nameOfKey(primaryKey(akey(part)))) || part).join("");
  };

  const spellings = new Map();
  const add = (key, value) => {
    if (!value) return;
    if (!spellings.has(key)) spellings.set(key, new Set());
    spellings.get(key).add(value);
  };
  for (const map of [artistKo, artistEn, artistName]) {
    for (const [key, value] of Object.entries(map || {})) add(primaryKey(key), value);
  }
  for (const [key, value] of Object.entries(artistPick || {})) {
    if (/^(ko|en):/.test(key)) add(primaryKey(key.slice(3)), value);
  }
  for (const key of Object.keys(settings.alias || {})) add(primaryKey(key), key);

  const hasNames = [artistPick, artistKo, artistEn, artistName].some(map => Object.keys(map || {}).length > 0);
  return { show, byKey: (key, raw) => nameOfKey(key) || show(raw), hasNames,
    add, spellings: (key) => spellings.get(key) || [] };
}

export function artistKeyLookup(artists, primaryKey, spellings) {
  const lookup = new Map();
  for (const key of artists.keys()) {
    for (const name of spellings(key)) {
      const normalized = akey(name);
      if (!normalized) continue;
      if (!lookup.has(normalized)) lookup.set(normalized, key);
      else if (lookup.get(normalized) !== key) lookup.set(normalized, null);
    }
  }
  return (name) => {
    const normalized = akey(name), key = primaryKey(normalized);
    return artists.has(key) ? key : lookup.get(normalized) || key;
  };
}

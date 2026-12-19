var FEED_URL = 'https://nyaa.si/?page=rss&u=KazuyaShuu';
var UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36';
var _feedCache = { ts: 0, items: null };
var _metaCache = {};

function ksLog(msg) {
  try { console.log('[KS] ' + msg); } catch (e) {}
}

function httpReq(url, opts) {
  opts = opts || {};
  var headers = opts.headers || {};
  if (!headers['User-Agent']) headers['User-Agent'] = UA;
  return fetch(url, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body
  }).then(function (r) {
    if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : 'ERR') + ' ' + url);
    return r.text();
  });
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
    .replace(/&amp;/g, '&');
}

function getTag(xml, tag) {
  var re = new RegExp('<' + tag + '>([\\s\\S]*?)<\\/' + tag + '>', 'i');
  var m = xml.match(re);
  return m ? decodeXml(m[1]).replace(/^\s+|\s+$/g, '') : '';
}

function normalizeTitle(s) {
  var t = String(s || '').toLowerCase();
  if (typeof t.normalize === 'function') {
    try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
  }
  return t
    .replace(/&/g, ' and ')
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^\s+|\s+$/g, '');
}

function addAlias(arr, seen, raw) {
  var n = normalizeTitle(raw);
  if (!n || seen[n]) return;
  if (/^(?:ova|oav|ona|special|movie|film|bd|web|rosub|sub|s\d+)$/i.test(n)) return;
  seen[n] = true;
  arr.push(n);
}

function parseItemTitle(rawTitle) {
  var parts = String(rawTitle || '').split('|');
  var head = parts[0] || '';
  var qm = rawTitle.match(/\b(2160p|1080p|720p|480p)\b/i);
  var quality = qm ? qm[1].toLowerCase() : '';
  var sm = head.match(/\(\s*(BDRip|Blu-?Ray|BD|WEB-?DL|WEBRip|WEB|DVD|TV)\b/i);
  var source = sm ? sm[1].toUpperCase() : '';

  head = head.replace(/\.(?:mkv|mp4|avi)$/i, '');
  head = head.replace(/^\s*\[[^\]]*\]\s*/, '');
  head = head.replace(/\[[^\]]*\]/g, ' ');
  head = head.replace(/\((?:[^)]*(?:2160p|1080p|720p|480p|BD|BDRip|Blu-?Ray|WEB|DVD|HEVC|AVC|x264|x265|FLAC|Opus|DDP|AC3|AAC|10bit)[^)]*)\)/gi, ' ');

  var year = null;
  var ym = head.match(/\((\d{4})\)/);
  if (ym) {
    var yv = parseInt(ym[1], 10);
    if (yv >= 1960 && yv <= 2030) {
      year = yv;
      head = head.replace(ym[0], ' ');
    }
  }

  var season = null;
  var sem = head.match(/\s+S0?(\d{1,2})(?=\s|$)/i);
  if (sem) {
    season = parseInt(sem[1], 10);
    head = head.replace(sem[0], ' ');
  }

  head = head.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');

  var ep = null;
  var epm = head.match(/\s+-\s+0*(\d{1,3})$/);
  if (epm) {
    ep = parseInt(epm[1], 10);
    head = head.replace(epm[0], '').replace(/^\s+|\s+$/g, '');
  }

  var aliases = [];
  var seen = {};
  addAlias(aliases, seen, head);
  var stripped = head.replace(/\s+(?:OVA|OAV|ONA|Special)$/i, '');
  if (stripped !== head) addAlias(aliases, seen, stripped);
  for (var i = 1; i < parts.length; i++) {
    addAlias(aliases, seen, parts[i]);
  }
  return { aliases: aliases, year: year, season: season, ep: ep, quality: quality, source: source };
}

function parseFeed(xml) {
  var blocks = String(xml || '').match(/<item\b[\s\S]*?<\/item>/g) || [];
  var out = [];
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    var rawTitle = getTag(b, 'title');
    var infoHash = getTag(b, 'nyaa:infoHash').toLowerCase();
    if (!rawTitle || !/^[a-f0-9]{40}$/.test(infoHash)) continue;
    var p = parseItemTitle(rawTitle);
    out.push({
      rawTitle: rawTitle,
      infoHash: infoHash,
      seeders: parseInt(getTag(b, 'nyaa:seeders'), 10) || 0,
      size: getTag(b, 'nyaa:size') || '',
      aliases: p.aliases,
      year: p.year,
      season: p.season,
      ep: p.ep,
      quality: p.quality,
      source: p.source
    });
  }
  return out;
}

function fetchFeed() {
  var now = Date.now();
  if (_feedCache.items && (now - _feedCache.ts) < 900000) {
    return Promise.resolve(_feedCache.items);
  }
  return httpReq(FEED_URL, { headers: { 'Accept': 'application/xml,text/xml' } }).then(function (xml) {
    var items = parseFeed(xml);
    _feedCache = { ts: now, items: items };
    ksLog('feed ' + items.length);
    return items;
  });
}

function getAniListTitles(alId) {
  var q = 'query($id:Int){Media(id:$id,type:ANIME){title{romaji english}synonyms seasonYear startDate{year}}}';
  return httpReq('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ query: q, variables: { id: alId } })
  }).then(function (raw) {
    var j = JSON.parse(raw);
    return (j && j.data && j.data.Media) ? j.data.Media : null;
  }).catch(function () { return null; });
}

function getMeta(tmdbId, mediaType) {
  var key = tmdbId + '|' + mediaType;
  if (_metaCache[key]) return Promise.resolve(_metaCache[key]);
  return httpReq('https://arm.haglund.dev/api/v2/themoviedb?id=' + encodeURIComponent(tmdbId), {
    headers: { 'Accept': 'application/json' }
  }).then(function (raw) {
    var arr = JSON.parse(raw);
    if (!arr || !arr.length) return null;
    var primary = [], rest = [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it || !it.anilist) continue;
      var mt = String(it.media || '').toUpperCase();
      var want = (mediaType === 'movie') ? (mt === 'MOVIE') : (mt !== 'MOVIE');
      (want ? primary : rest).push(parseInt(it.anilist, 10));
    }
    var ids = [], seenId = {};
    var comb = primary.concat(rest);
    for (var k = 0; k < comb.length && ids.length < 2; k++) {
      if (!seenId[comb[k]]) { seenId[comb[k]] = true; ids.push(comb[k]); }
    }
    if (!ids.length) return null;
    return Promise.all(ids.map(getAniListTitles)).then(function (medias) {
      var titles = [], seen = {}, year = null;
      for (var m = 0; m < medias.length; m++) {
        var md = medias[m];
        if (!md) continue;
        if (!year) year = (md.startDate && md.startDate.year) || md.seasonYear || null;
        if (md.title) {
          addAlias(titles, seen, md.title.english);
          addAlias(titles, seen, md.title.romaji);
        }
        if (md.synonyms && md.synonyms.length) {
          for (var s = 0; s < md.synonyms.length; s++) addAlias(titles, seen, md.synonyms[s]);
        }
      }
      var res = { titles: titles, year: year };
      _metaCache[key] = res;
      return res;
    });
  }).catch(function () { return null; });
}

function scoreMatch(item, meta, mediaType, seasonNum, episodeNum) {
  if (!meta || !meta.titles || !meta.titles.length) return 0;
  if (mediaType === 'tv' && item.season !== null && seasonNum > 0 && item.season !== seasonNum) return 0;
  if (mediaType === 'tv' && item.ep !== null && item.ep !== episodeNum) return 0;
  var best = 0;
  for (var i = 0; i < meta.titles.length; i++) {
    var t = meta.titles[i];
    if (!t) continue;
    for (var j = 0; j < item.aliases.length; j++) {
      var a = item.aliases[j];
      if (!a || t !== a) continue;
      if (t.length <= 2) {
        if (!item.year || !meta.year || Math.abs(item.year - meta.year) > 1) continue;
      } else if (item.year && meta.year && Math.abs(item.year - meta.year) > 2) {
        continue;
      }
      var sc = 100;
      if (item.year && meta.year && item.year === meta.year) sc += 15;
      if (mediaType === 'tv' && item.season !== null && item.season === seasonNum) sc += 10;
      if (mediaType === 'tv' && item.ep !== null && item.ep === episodeNum) sc += 10;
      if (sc > best) best = sc;
    }
  }
  return best;
}

function qualityRank(q) {
  var m = String(q || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  try {
    var id = String(tmdbId || '').trim();
    if (!/^\d+$/.test(id)) return Promise.resolve([]);
    var type = mediaType === 'movie' ? 'movie' : 'tv';
    var sp = parseInt(seasonNum, 10), ep = parseInt(episodeNum, 10);
    var sNum = isNaN(sp) ? 1 : sp;
    var eNum = isNaN(ep) ? 1 : ep;
    ksLog('start ' + id + ' ' + type + ' S' + sNum + 'E' + eNum);
    return Promise.all([getMeta(id, type), fetchFeed()]).then(function (pair) {
      var meta = pair[0], items = pair[1] || [];
      if (!meta || !items.length) { ksLog('no meta/feed'); return []; }
      var hits = [];
      for (var i = 0; i < items.length; i++) {
        var sc = scoreMatch(items[i], meta, type, sNum, eNum);
        if (sc > 0) hits.push({ item: items[i], score: sc });
      }
      hits.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        if (b.item.seeders !== a.item.seeders) return b.item.seeders - a.item.seeders;
        return qualityRank(b.item.quality) - qualityRank(a.item.quality);
      });
      var out = [];
      for (var j = 0; j < hits.length; j++) {
        var it = hits[j].item;
        var info = (it.source ? it.source + ' • ' : '') + it.size + ' • S:' + it.seeders + ' • RoSub';
        out.push({
          name: 'KazuyaShuu • S:' + it.seeders + ' • ' + it.size,
          title: it.rawTitle + '\n' + info,
          description: info,
          quality: it.quality || '1080p',
          url: 'magnet:?xt=urn:btih:' + it.infoHash + '&dn=' + encodeURIComponent(it.rawTitle) + '&tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce',
          infoHash: it.infoHash,
          sources: ['dht:' + it.infoHash]
        });
      }
      ksLog('streams ' + out.length);
      return out;
    }).catch(function (err) {
      ksLog('err ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  } catch (e) {
    ksLog('sync ' + (e && e.message ? e.message : String(e)));
    return Promise.resolve([]);
  }
}

if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getStreams: getStreams,
    parseFeed: parseFeed,
    fetchFeed: fetchFeed,
    scoreMatch: scoreMatch,
    normalizeTitle: normalizeTitle
  };
}

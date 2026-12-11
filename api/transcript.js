// TEST ONLY: can this Vercel server fetch a YouTube transcript?
// Open /api/transcript?v=VIDEO_ID (or a full YouTube link) in a browser.
// It reports each step, so a failure says where it stopped.
// The player page does not use this yet.

const ANDROID_VERSION = '20.10.38';
const ANDROID_UA = `com.google.android.youtube/${ANDROID_VERSION} (Linux; U; Android 14) gzip`;
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function videoIdFrom(text) {
  const s = String(text || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function decode(s) {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ').trim();
}

function parseTimedText(xml) {
  const lines = [];
  // Format 1: <text start="1.2" dur="3.4">words</text>
  for (const m of xml.matchAll(/<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = decode(m[3]);
    if (text) lines.push({ start: Number(m[1]), text });
  }
  if (lines.length) return lines;
  // Format 3 (srv3): <p t="1200" d="3400">words</p>, times in milliseconds
  for (const m of xml.matchAll(/<p t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
    const text = decode(m[2]);
    if (text) lines.push({ start: Number(m[1]) / 1000, text });
  }
  return lines;
}

function pickTrack(tracks, lang) {
  const named = t => (t.name && (t.name.simpleText || (t.name.runs || []).map(r => r.text).join(''))) || '';
  const list = tracks.map(t => ({ url: t.baseUrl, lang: t.languageCode, auto: t.kind === 'asr', name: named(t) }));
  return list.find(t => t.lang === lang && !t.auto)
    || list.find(t => t.lang === lang)
    || list.find(t => t.lang && t.lang.startsWith(lang))
    || list.find(t => !t.auto)
    || list[0];
}

async function step(report, name, fn) {
  const entry = { step: name };
  report.steps.push(entry);
  try {
    const out = await fn(entry);
    entry.ok = true;
    return out;
  } catch (e) {
    entry.ok = false;
    entry.error = String(e && e.message || e);
    throw e;
  }
}

// Read a JSON object that starts at `from` in the page, honouring strings.
function jsonAt(text, from) {
  let depth = 0, inStr = false, esc = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return JSON.parse(text.slice(from, i + 1));
  }
  throw new Error('unfinished');
}

function tracksFrom(data, e) {
  const ps = (data && data.playabilityStatus) || {};
  e.playability = ps.status || 'none';
  if (ps.reason) e.reason = ps.reason;
  const list = (((data && data.captions) || {}).playerCaptionsTracklistRenderer || {}).captionTracks || [];
  e.tracks = list.map(t => `${t.languageCode}${t.kind === 'asr' ? ' (automatic)' : ''}`);
  if (!list.length) throw new Error(ps.status && ps.status !== 'OK' ? `YouTube said: ${ps.status}${ps.reason ? ' (' + ps.reason + ')' : ''}` : 'No caption list was given.');
  return list;
}

const CLIENTS = [
  { label: 'iPhone app', ua: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)',
    client: { clientName: 'IOS', clientVersion: '19.45.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.1.0.22B83' } },
  { label: 'TV embedded player', ua: BROWSER_UA,
    client: { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0' }, embed: true },
  { label: 'Web embedded player', ua: BROWSER_UA,
    client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: '1.20241201.00.00' }, embed: true },
  { label: 'Android app', ua: ANDROID_UA,
    client: { clientName: 'ANDROID', clientVersion: ANDROID_VERSION, androidSdkVersion: 34 } },
];

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const id = videoIdFrom(url.searchParams.get('v'));
  const lang = (url.searchParams.get('lang') || 'en').toLowerCase();
  const report = { test: 2, video: id, language: lang, region: process.env.VERCEL_REGION || 'unknown', steps: [] };
  const send = (code) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(report, null, 2));
  };
  if (!id) { report.result = 'No video. Add ?v= and a YouTube link or video ID.'; return send(400); }

  const download = (tracks, ua) => step(report, '   then download the transcript', async (e) => {
    const track = pickTrack(tracks, lang);
    e.chosen = `${track.lang}${track.auto ? ' (automatic)' : ''}${track.name ? ' — ' + track.name : ''}`;
    const r = await fetch(track.url.replace('&fmt=srv3', ''), { headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' } });
    e.status = r.status;
    const xml = await r.text();
    e.bytes = xml.length;
    const out = parseTimedText(xml);
    if (!out.length) throw new Error(`The download was ${xml.length ? 'not in a form this test can read' : 'empty'}.`);
    return out;
  });

  const done = (lines, how) => {
    report.result = `WORKED (${how}): ${lines.length} transcript lines.`;
    report.firstLines = lines.slice(0, 8).map(l => {
      const s = Math.floor(l.start);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}  ${l.text}`;
    });
    return send(200);
  };

  let page = null;
  try {
    page = await step(report, 'A. Open the YouTube watch page', async (e) => {
      const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' },
      });
      e.status = r.status;
      const html = await r.text();
      if (html.includes('class="g-recaptcha"')) throw new Error('YouTube asked this server to prove it is not a robot.');
      const key = (html.match(/"INNERTUBE_API_KEY":\s*"([A-Za-z0-9_-]+)"/) || [])[1] || null;
      const visitor = (html.match(/"VISITOR_DATA":\s*"([^"]+)"/) || [])[1] || null;
      e.foundKey = !!key; e.foundVisitor = !!visitor;
      return { html, key, visitor };
    });
  } catch (e) {}

  if (page) {
    try {
      const tracks = await step(report, 'B. Look for the caption list inside the watch page', async (e) => {
        const at = page.html.indexOf('ytInitialPlayerResponse = {');
        if (at < 0) throw new Error('The page did not include its player details.');
        return tracksFrom(jsonAt(page.html, page.html.indexOf('{', at)), e);
      });
      return done(await download(tracks, BROWSER_UA), 'from the watch page');
    } catch (e) {}
  }

  for (const c of CLIENTS) {
    try {
      const tracks = await step(report, `C. Ask YouTube as the ${c.label}`, async (e) => {
        const context = { client: { hl: 'en', gl: 'US', ...c.client, ...(page && page.visitor ? { visitorData: page.visitor } : {}) } };
        if (c.embed) context.thirdParty = { embedUrl: 'https://www.youtube.com/' };
        const q = page && page.key ? `?key=${page.key}&prettyPrint=false` : '?prettyPrint=false';
        const r = await fetch(`https://www.youtube.com/youtubei/v1/player${q}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': c.ua, ...(page && page.visitor ? { 'X-Goog-Visitor-Id': page.visitor } : {}) },
          body: JSON.stringify({ context, videoId: id, contentCheckOk: true, racyCheckOk: true }),
        });
        e.status = r.status;
        return tracksFrom(await r.json(), e);
      });
      return done(await download(tracks, c.ua), `as the ${c.label}`);
    } catch (e) {}
  }

  report.result = 'FAILED: every way was refused. See the steps marked "ok": false.';
  return send(502);
};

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

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const id = videoIdFrom(url.searchParams.get('v'));
  const lang = (url.searchParams.get('lang') || 'en').toLowerCase();
  const report = { video: id, language: lang, region: process.env.VERCEL_REGION || 'unknown', steps: [] };
  const send = (code) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(report, null, 2));
  };
  if (!id) { report.result = 'No video. Add ?v= and a YouTube link or video ID.'; return send(400); }

  try {
    const key = await step(report, '1. Open the YouTube watch page', async (e) => {
      const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' },
      });
      e.status = r.status;
      const html = await r.text();
      if (html.includes('class="g-recaptcha"')) throw new Error('YouTube asked this server to prove it is not a robot (this server is blocked).');
      if (html.includes('action="https://consent.youtube.com/s"')) throw new Error('YouTube showed its cookie consent page instead of the video.');
      const m = html.match(/"INNERTUBE_API_KEY":\s*"([A-Za-z0-9_-]+)"/);
      if (!m) throw new Error(`The page loaded (status ${r.status}) but did not contain what the next step needs.`);
      return m[1];
    });

    const tracks = await step(report, '2. Ask YouTube for the caption list', async (e) => {
      const r = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': ANDROID_UA },
        body: JSON.stringify({ context: { client: { clientName: 'ANDROID', clientVersion: ANDROID_VERSION } }, videoId: id }),
      });
      e.status = r.status;
      const data = await r.json();
      const ps = data.playabilityStatus || {};
      e.playability = ps.status;
      if (ps.status && ps.status !== 'OK') throw new Error(`YouTube said: ${ps.status}${ps.reason ? ' (' + ps.reason + ')' : ''}`);
      const list = (((data.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks) || [];
      e.tracks = list.map(t => `${t.languageCode}${t.kind === 'asr' ? ' (automatic)' : ''}`);
      if (!list.length) throw new Error('This video has no captions or transcript.');
      return list;
    });

    const lines = await step(report, '3. Download the transcript', async (e) => {
      const track = pickTrack(tracks, lang);
      e.chosen = `${track.lang}${track.auto ? ' (automatic)' : ''}${track.name ? ' — ' + track.name : ''}`;
      const r = await fetch(track.url.replace('&fmt=srv3', ''), { headers: { 'User-Agent': ANDROID_UA } });
      e.status = r.status;
      const xml = await r.text();
      e.bytes = xml.length;
      const out = parseTimedText(xml);
      if (!out.length) throw new Error(`The download was ${xml.length ? 'not in a form this test can read' : 'empty'}.`);
      return out;
    });

    report.result = `WORKED: ${lines.length} transcript lines.`;
    report.firstLines = lines.slice(0, 8).map(l => {
      const s = Math.floor(l.start);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}  ${l.text}`;
    });
    return send(200);
  } catch (e) {
    report.result = 'FAILED at the step marked "ok": false.';
    return send(502);
  }
};

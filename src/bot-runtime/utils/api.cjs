const axios = require('axios');
const { translate: gTranslate } = require('@vitalets/google-translate-api');
const { uploadToCatbox } = require('./catbox.cjs');

async function chatAI(question) {
  const q = String(question || '').trim();
  if (!q) throw new Error('Question is required');
  const endpoints = [
    () => axios.get('https://apis.davidcyriltech.my.id/ai/chatbot', { params: { text: q }, timeout: 20000 }),
    () => axios.get('https://api.giftedtech.co.ke/api/ai/gpt4', { params: { apikey: 'gifted', q }, timeout: 20000 }),
    () => axios.get('https://api.siputzx.my.id/api/ai/gpt3', { params: { prompt: 'You are a helpful assistant.', content: q }, timeout: 20000 }),
  ];
  for (const fn of endpoints) {
    try {
      const res = await fn();
      const d = res.data;
      const ans = d?.result || d?.response || d?.data?.msg || d?.data?.response || d?.msg || d?.message;
      if (ans && typeof ans === 'string') return { response: ans };
    } catch {}
  }
  throw new Error('AI service is temporarily unavailable');
}

async function getJoke() {
  try {
    const r = await axios.get('https://v2.jokeapi.dev/joke/Any?safe-mode', { timeout: 10000 });
    if (r.data?.type === 'single') return r.data.joke;
    if (r.data?.setup) return `${r.data.setup}\n\n${r.data.delivery || r.data.punchline || ''}`;
  } catch {}
  const r2 = await axios.get('https://official-joke-api.appspot.com/random_joke', { timeout: 10000 });
  return `${r2.data.setup}\n\n${r2.data.punchline}`;
}

async function getMeme() {
  const r = await axios.get('https://meme-api.com/gimme', { timeout: 10000 });
  return {
    title: r.data?.title || 'Meme',
    url: r.data?.url,
    subreddit: r.data?.subreddit || 'memes',
  };
}

async function getMemeImage(template, topText, bottomText) {
  const url = `https://api.memegen.link/images/${encodeURIComponent(template || 'drake')}/${encodeURIComponent(topText || '_')}/${encodeURIComponent(bottomText || '_')}.png`;
  const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
  return Buffer.from(r.data);
}

async function getCardImage(endpoint, avatarUrl, params = {}) {
  const q = new URLSearchParams({ avatar: avatarUrl || '', ...params }).toString();
  const url = `https://some-random-api.com/canvas/${endpoint}?${q}`;
  const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
  return Buffer.from(r.data);
}

async function screenshotWebsite(url) {
  const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const apiUrl = `https://image.thum.io/get/width/1280/crop/720/noanimate/${target}`;
  const r = await axios.get(apiUrl, { responseType: 'arraybuffer', timeout: 25000 });
  return Buffer.from(r.data);
}

async function translate(text, to = 'en') {
  const res = await gTranslate(String(text || ''), { to: to || 'en' });
  return { text: res.text, from: res.raw?.src || 'auto' };
}

async function uploadTempImage(buffer) {
  return uploadToCatbox(buffer, 'image.jpg');
}

const { resolveTiooYoutube } = require('./ytFallbackAxios.cjs');

async function fetchDownloadApi(base, url) {
  if (/youtube\.com|youtu\.be/i.test(String(url || ''))) {
    const yt = await resolveTiooYoutube(url);
    const wantVideo = /ytmp4|video/i.test(String(base || ''));
    const dl = wantVideo ? (yt.mp4 || yt.mp3) : (yt.mp3 || yt.mp4);
    return {
      status: true,
      title: yt.title,
      thumbnail: yt.thumbnail,
      download: dl,
      downloadUrl: dl,
      download_url: dl,
      dl,
      url: dl,
      result: { title: yt.title, thumbnail: yt.thumbnail, download: dl, download_url: dl, url: dl },
    };
  }
  const r = await axios.get(`${base}?url=${encodeURIComponent(url)}`, { timeout: 25000 });
  return r.data;
}

module.exports = {
  chatAI,
  getJoke,
  getMeme,
  getMemeImage,
  getCardImage,
  screenshotWebsite,
  translate,
  uploadTempImage,
  getEliteProTechDownloadByUrl: (u) => fetchDownloadApi('ytmp3', u),
  getYupraDownloadByUrl: (u) => fetchDownloadApi('ytmp3', u),
  getOkatsuDownloadByUrl: (u) => fetchDownloadApi('ytmp3', u),
  getIzumiDownloadByUrl: (u) => fetchDownloadApi('ytmp3', u),
  getEliteProTechVideoByUrl: (u) => fetchDownloadApi('ytmp4', u),
  getYupraVideoByUrl: (u) => fetchDownloadApi('ytmp4', u),
  getOkatsuVideoByUrl: (u) => fetchDownloadApi('ytmp4', u),
};

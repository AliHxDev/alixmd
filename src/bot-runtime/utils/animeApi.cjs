const axios = require('axios');

const NEKOS_BEST_CATS = [
  'waifu', 'neko', 'kitsune', 'husbando', 'hug', 'kiss', 'pat', 'cuddle',
  'slap', 'poke', 'wink', 'blush', 'smile', 'wave', 'happy', 'dance', 'cry',
];

async function nekosBest(category = 'waifu') {
  const cat = encodeURIComponent(category || 'waifu');
  const r = await axios.get(`https://nekos.best/api/v2/${cat}`, { timeout: 12000 });
  const item = r.data?.results?.[0];
  return item ? { url: item.url, source: 'nekos.best', artist: item.artist_name || '' } : null;
}

async function waifuPics(category = 'waifu', type = 'sfw') {
  const r = await axios.get(`https://api.waifu.pics/${type}/${encodeURIComponent(category || 'waifu')}`, { timeout: 12000 });
  return r.data?.url ? { url: r.data.url, source: 'waifu.pics' } : null;
}

async function nekosia(category = 'catgirl') {
  try {
    const r = await axios.get(`https://api.nekosia.cat/api/v1/images/${encodeURIComponent(category)}`, { timeout: 12000 });
    const url = r.data?.image?.compressed?.url || r.data?.image?.original?.url;
    if (url) return { url, source: 'nekosia.cat' };
  } catch {}
  return waifuPics('neko');
}

async function randomImage(category = 'waifu') {
  const providers = [
    () => nekosBest(category),
    () => waifuPics(category),
    () => nekosia(category),
  ];
  for (const fn of providers) {
    try {
      const res = await fn();
      if (res?.url) return res;
    } catch {}
  }
  return null;
}

async function taggedImage(tag = 'waifu') {
  return randomImage(tag);
}

async function searchImages(query = 'anime', limit = 5) {
  try {
    const r = await axios.get(`https://api.jikan.moe/v4/anime`, {
      params: { q: query, limit: Math.min(Number(limit) || 5, 10) },
      timeout: 12000,
    });
    return (r.data?.data || []).map((x) => ({
      title: x.title,
      url: x.images?.jpg?.large_image_url || x.images?.jpg?.image_url,
      score: x.score,
    }));
  } catch {
    return [];
  }
}

async function jikan(endpoint, params = {}) {
  const clean = String(endpoint || '').replace(/^\/+/, '');
  const r = await axios.get(`https://api.jikan.moe/v4/${clean}`, { params, timeout: 15000 });
  return r.data;
}

module.exports = {
  NEKOS_BEST_CATS,
  randomImage,
  searchImages,
  taggedImage,
  jikan,
  nekosBest,
  waifuPics,
  nekosia,
};

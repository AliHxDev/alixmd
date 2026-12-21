const axios = require('axios');

async function fetchEmix(e1, e2) {
  const u1 = [...String(e1 || '')].map((c) => c.codePointAt(0).toString(16)).join('-');
  const u2 = [...String(e2 || '')].map((c) => c.codePointAt(0).toString(16)).join('-');
  const dates = ['20201001', '20210218', '20220823', '20230418'];
  for (const d of dates) {
    for (const pair of [`${u1}_${u2}`, `${u2}_${u1}`]) {
      const url = `https://www.gstatic.com/android/keyboard/emojikitchen/${d}/u${pair.replace(/_/g, '/u')}.png`;
      try {
        const res = await axios.get(url, {
          responseType: 'arraybuffer',
          timeout: 8000,
          maxContentLength: 5 * 1024 * 1024,
          maxBodyLength: 5 * 1024 * 1024,
        });
        if (res.status === 200) return Buffer.from(res.data);
      } catch {}
    }
  }
  throw new Error('Could not mix those two emojis.');
}

module.exports = { fetchEmix };

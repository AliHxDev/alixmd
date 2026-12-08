const axios = require('axios');
const FormData = require('form-data');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function uploadToCatbox(buffer, filename = 'file.jpg') {
  // 1. Primary: Catbox.moe
  try {
    const form = new FormData();
    form.append('reqtype', 'fileupload');
    form.append('fileToUpload', buffer, { filename });
    const res = await axios.post('https://catbox.moe/user/api.php', form, {
      headers: { ...form.getHeaders(), 'User-Agent': BROWSER_UA },
      timeout: 15000,
    });
    const url = String(res.data || '').trim();
    if (url.startsWith('http')) return url;
  } catch {}

  // 2. Fallback: Litterbox (24h temporary Catbox host, rarely IP-blocked)
  try {
    const form = new FormData();
    form.append('reqtype', 'fileupload');
    form.append('time', '24h');
    form.append('fileToUpload', buffer, { filename });
    const res = await axios.post('https://litterbox.catbox.moe/resources/internals/api.php', form, {
      headers: { ...form.getHeaders(), 'User-Agent': BROWSER_UA },
      timeout: 15000,
    });
    const url = String(res.data || '').trim();
    if (url.startsWith('http')) return url;
  } catch {}

  // 3. Fallback: Uguu.se
  try {
    const form = new FormData();
    form.append('files[]', buffer, { filename });
    const res = await axios.post('https://uguu.se/upload', form, {
      headers: { ...form.getHeaders(), 'User-Agent': BROWSER_UA },
      timeout: 15000,
    });
    const url = res.data?.files?.[0]?.url || '';
    if (typeof url === 'string' && url.startsWith('http')) return url;
  } catch {}

  // 4. Fallback: Tmpfiles.org (convert to direct /dl/ URL)
  try {
    const form = new FormData();
    form.append('file', buffer, { filename });
    const res = await axios.post('https://tmpfiles.org/api/v1/upload', form, {
      headers: { ...form.getHeaders(), 'User-Agent': BROWSER_UA },
      timeout: 15000,
    });
    const pageUrl = String(res.data?.data?.url || '').trim();
    if (pageUrl.startsWith('http')) {
      return pageUrl.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
    }
  } catch {}

  // 5. Fallback: ImgBB (for images)
  try {
    const form = new FormData();
    form.append('key', '8db492efc937a635b90680a9a860dc85');
    form.append('image', Buffer.from(buffer).toString('base64'));
    const res = await axios.post('https://api.imgbb.com/1/upload', form, {
      headers: { ...form.getHeaders(), 'User-Agent': BROWSER_UA },
      timeout: 15000,
    });
    const url = res.data?.data?.url || '';
    if (typeof url === 'string' && url.startsWith('http')) return url;
  } catch {}

  throw new Error('All file upload hosts failed');
}

module.exports = { uploadToCatbox };


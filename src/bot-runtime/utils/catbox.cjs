const axios = require('axios');
const FormData = require('form-data');

async function uploadToCatbox(buffer, filename = 'file.jpg') {
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('fileToUpload', buffer, { filename });
  const res = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: form.getHeaders(),
    timeout: 30000,
  });
  const url = String(res.data || '').trim();
  if (url.startsWith('http')) return url;
  throw new Error('Catbox upload failed');
}

module.exports = { uploadToCatbox };

const axios = require('axios');
const config = require('../../config');
const { define } = require('../../utils/adapter');

define(
  {
    pattern: 'imdb',
    alias: ['film', 'movieinfo'],
    desc: 'Search movie details, IMDB rating, cast & poster',
    category: 'media',
    use: '.imdb <movie name>',
    react: '🎬',
    filename: __filename,
  },
  async (sock, msg, m, { from, q, reply }) => {
    try {
      if (!q) {
        return reply(`🎬 *IMDB Movie Search*\nExample: *${config.prefix}imdb Interstellar*`);
      }

      const { data } = await axios.get('https://api.popcat.xyz/imdb', {
        params: { q },
        timeout: 15000,
      });

      if (!data || data.error || !data.title) {
        return reply(`❌ Movie *${q}* not found on IMDB.`);
      }

      const caption = [
        `╭───〔 🎬 *${data.title}* 〕`,
        `│ ⭐ *Rating:* ${data.rating || 'N/A'}/10`,
        `│ 📅 *Year:* ${data.year || 'N/A'}`,
        `│ ⏱️ *Runtime:* ${data.runtime || 'N/A'}`,
        `│ 🎭 *Genre:* ${data.genres || 'N/A'}`,
        `│ 🎥 *Director:* ${data.director || 'N/A'}`,
        `│ 🌟 *Cast:* ${data.actors || 'N/A'}`,
        `╰─────────────────`,
        '',
        `📝 *Plot:* ${data.plot || 'No description available.'}`,
        '',
        `✦ _${config.botName}_`,
      ].join('\n');

      if (data.poster && /^https?:\/\//i.test(data.poster)) {
        await sock.sendMessage(from, { image: { url: data.poster }, caption }, { quoted: msg });
      } else {
        await reply(caption);
      }
    } catch {
      await reply(`❌ Could not fetch IMDB details for *${q}*.`);
    }
  }
);

define(
  {
    pattern: 'tvshow',
    alias: ['series', 'drama'],
    desc: 'Search TV shows & web series ratings, status & overview',
    category: 'media',
    use: '.tvshow <series name>',
    react: '📺',
    filename: __filename,
  },
  async (sock, msg, m, { from, q, reply }) => {
    try {
      if (!q) {
        return reply(`📺 *TV Series Search*\nExample: *${config.prefix}tvshow Breaking Bad*`);
      }

      const { data } = await axios.get('https://api.tvmaze.com/search/shows', {
        params: { q },
        timeout: 12000,
      });

      const show = Array.isArray(data) ? data[0]?.show : null;
      if (!show) {
        return reply(`❌ TV show *${q}* not found.`);
      }

      const cleanSummary = String(show.summary || 'No summary available.')
        .replace(/<[^>]+>/g, '')
        .trim()
        .slice(0, 600);

      const caption = [
        `╭───〔 📺 *${show.name}* 〕`,
        `│ ⭐ *Rating:* ${show.rating?.average || 'N/A'}/10`,
        `│ 📡 *Status:* ${show.status || 'Unknown'}`,
        `│ 📅 *Premiered:* ${show.premiered || 'N/A'}`,
        `│ 🎭 *Genres:* ${(show.genres || []).join(', ') || 'N/A'}`,
        `│ 🌐 *Language:* ${show.language || 'N/A'}`,
        `╰─────────────────`,
        '',
        `📝 ${cleanSummary}`,
        '',
        `✦ _${config.botName}_`,
      ].join('\n');

      const img = show.image?.original || show.image?.medium;
      if (img) {
        await sock.sendMessage(from, { image: { url: img }, caption }, { quoted: msg });
      } else {
        await reply(caption);
      }
    } catch {
      await reply(`❌ Could not fetch TV show info for *${q}*.`);
    }
  }
);

module.exports = require('../../utils/adapter').flush();

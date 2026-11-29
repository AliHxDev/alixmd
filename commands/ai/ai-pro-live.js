const axios = require('axios');
const config = require('../../config');
const { define } = require('../../utils/adapter');

define(
  {
    pattern: 'askai',
    alias: ['smartai', 'askgpt'],
    desc: 'Ask fast live AI anything (supports replying to messages)',
    category: 'ai',
    use: '.askai <question>',
    react: '🤖',
    filename: __filename,
  },
  async (sock, msg, m, { q, quoted, reply }) => {
    try {
      const quotedText = quoted?.text || '';
      const prompt = q || quotedText;
      if (!prompt) {
        return reply(`🤖 *${config.botName} AI*\nExample: *${config.prefix}askai Write a short poem about coding*`);
      }

      const fullPrompt = quotedText && q
        ? `Context: "${quotedText}"\n\nQuestion: ${q}`
        : prompt;

      const { data } = await axios.post(
        'https://text.pollinations.ai/openai',
        {
          model: 'openai',
          messages: [
            {
              role: 'system',
              content: `You are ${config.botName}, a smart, concise, helpful WhatsApp assistant created by ${config.OWNER_NAME}.`,
            },
            { role: 'user', content: fullPrompt },
          ],
        },
        {
          timeout: 30000,
          headers: { 'Content-Type': 'application/json' },
        }
      );

      const answer = data?.choices?.[0]?.message?.content?.trim();
      if (!answer) {
        return reply('❌ AI returned an empty response. Please try again.');
      }

      const out = [
        `╭───〔 🤖 *${config.botName} AI* 〕`,
        `╰─────────────────`,
        '',
        answer,
      ].join('\n');

      await reply(out);
    } catch {
      await reply('❌ AI service is busy right now. Please try again in a moment.');
    }
  }
);

define(
  {
    pattern: 'flux',
    alias: ['artai', 'drawai', 'genimg'],
    desc: 'Generate HD AI artwork from any text prompt',
    category: 'ai',
    use: '.flux <prompt>',
    react: '🎨',
    filename: __filename,
  },
  async (sock, msg, m, { from, q, reply }) => {
    try {
      if (!q) {
        return reply(`🎨 *HD AI Image Generator*\nExample: *${config.prefix}flux futuristic neon sports car in rain*`);
      }

      const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(q)}?width=768&height=768&nologo=true`;
      const res = await axios.get(imgUrl, { responseType: 'arraybuffer', timeout: 35000 });
      const buffer = Buffer.from(res.data);

      await sock.sendMessage(
        from,
        {
          image: buffer,
          caption: `🎨 *AI Artwork*\n📝 *Prompt:* ${q}\n\n✦ _${config.botName}_`,
        },
        { quoted: msg }
      );
    } catch {
      await reply('❌ Could not generate image right now. Please try another prompt.');
    }
  }
);

module.exports = require('../../utils/adapter').flush();

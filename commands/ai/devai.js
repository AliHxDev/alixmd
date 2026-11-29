const axios = require('axios');
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const sc = require('../../lib/sessionContext');

// memory lives in the database folder of the ACTIVE session (never shared between sessions)
const memPath = () => sc.dbFile('ai.json');

function initMemory() {
  if (!fs.existsSync(memPath())) {
    fs.writeFileSync(memPath(), JSON.stringify({ conversations: [] }, null, 2));
  }
}

function getConversationHistory() {
  initMemory();
  const data = JSON.parse(fs.readFileSync(memPath(), 'utf-8'));
  return data.conversations.slice(-20);
}

function saveExchange(userMsg, botResponse) {
  initMemory();
  const data = JSON.parse(fs.readFileSync(memPath(), 'utf-8'));
  data.conversations.push({ user: userMsg, assistant: botResponse });
  fs.writeFileSync(memPath(), JSON.stringify(data, null, 2));
}

function clearMemory() {
  initMemory();
  fs.writeFileSync(memPath(), JSON.stringify({ conversations: [] }, null, 2));
}

function buildSystemPrompt(history) {
  const corePrompt = `You are an AI developer assistant integrated inside a WhatsApp bot.
Your mission: help users build, debug, and enhance WhatsApp bot plugins.
You have memory — the conversation history below is your training data.
Use it to improve your answers, avoid past mistakes, and suggest better solutions.

IMPORTANT RULES:
- When generating a plugin, you MUST output it in EXACT format:
\`\`\`filename.js
// code here
\`\`\`
- After the code block, provide a clear explanation: features, how to install, what the plugin does.
- Append this training disclaimer at the end of every response (outside code blocks):
"This response is for training — your input helps me evolve."

CONVERSATION HISTORY (user ↔ assistant):`;

  let historyBlock = '';
  for (const exch of history) {
    historyBlock += `\nUser: ${exch.user}\nAssistant: ${exch.assistant}`;
  }
  return corePrompt + historyBlock;
}

module.exports = {
  name: 'devai',
  aliases: ['devbot'],
  category: 'ai',
  description: 'AI developer with memory — builds plugins, debugs, learns from you.',
  usage: `${config.prefix}devai <your prompt>`,
  ownerOnly: false,
  modOnly: false,
  groupOnly: false,
  privateOnly: false,
  adminOnly: false,
  botAdminNeeded: false,

  async execute(sock, msg, args, extra) {
    try {
      if (args[0] && args[0].toLowerCase() === 'clear') {
        clearMemory();
        await extra.reply('🧠 AI memory cleared. I will start fresh.');
        await extra.react('🧹');
        return;
      }

      if (!args.length) {
        await extra.reply(`🤖 *Dev AI* – Developer with memory\n\n_Usage:_ \`${this.usage}\`\n_Example:_ \`${config.prefix}devai create a ping command\`\n_Aliases:_ \`.ai\`, \`.proboy\`, \`.dev\`\n\n_Commands:_ \`${config.prefix}devai clear\` – wipe my memory\n\n*Features:*\n• Remembers past conversations\n• Learns from your corrections\n• Generates production-ready plugins\n• Saves plugins directly to bot folder\n• Includes full install/usage guide`);
        await extra.react('🧠');
        return;
      }

      const userPrompt = args.join(' ');
      await extra.react('⏳');

      const history = getConversationHistory();
      const systemPrompt = buildSystemPrompt(history);

      const apiUrl = 'https://proboy-ai.vercel.app/';
      const response = await axios.post(apiUrl, {
        prompt: userPrompt,
        systemPrompt: systemPrompt
      }, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 60000
      });

      let aiReply = response.data.response;
      if (!aiReply) throw new Error('Empty response from AI API');

      const disclaimer = '\n\n> ✨ *This response is for training* — your input helps me evolve.';
      aiReply += disclaimer;

      saveExchange(userPrompt, aiReply);

      // Commands are installed by the owner with .admin cmd install only: generated code is shown as text, never written to disk.
      await extra.reply(aiReply);
      await extra.react('🤖');
    } catch (error) {
      console.error('Dev AI error:', error);
      let errorMsg = `❌ *AI Error:* ${error.message}`;
      if (error.response) errorMsg += `\nAPI Response: ${error.response.status}`;
      await extra.reply(errorMsg);
      await extra.react('❌');
    }
  }
};
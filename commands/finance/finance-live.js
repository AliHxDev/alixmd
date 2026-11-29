const axios = require('axios');
const config = require('../../config');
const { define } = require('../../utils/adapter');

const COIN_ALIASES = {
  btc: 'bitcoin',
  eth: 'ethereum',
  bnb: 'binancecoin',
  sol: 'solana',
  xrp: 'ripple',
  doge: 'dogecoin',
  ton: 'the-open-network',
  ada: 'cardano',
  trx: 'tron',
  usdt: 'tether',
  ltc: 'litecoin',
  matic: 'matic-network',
  dot: 'polkadot',
  shib: 'shiba-inu',
};

define(
  {
    pattern: 'crypto',
    alias: ['coin', 'btcprice'],
    desc: 'Check live cryptocurrency prices in USD & PKR',
    category: 'finance',
    use: '.crypto <coin>',
    react: '💰',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      const raw = (args[0] || 'btc').toLowerCase().trim();
      const coinId = COIN_ALIASES[raw] || raw;

      const { data } = await axios.get('https://api.coingecko.com/api/v3/simple/price', {
        params: {
          ids: coinId,
          vs_currencies: 'usd,pkr',
          include_24hr_change: 'true',
        },
        timeout: 12000,
      });

      const info = data?.[coinId];
      if (!info || info.usd === undefined) {
        return reply(`❌ Coin *${raw}* not found.\nExample: *${config.prefix}crypto btc* or *${config.prefix}crypto eth*`);
      }

      const change = Number(info.usd_24h_change || 0);
      const trend = change >= 0 ? `📈 +${change.toFixed(2)}%` : `📉 ${change.toFixed(2)}%`;

      const out = [
        `╭───〔 💰 *CRYPTO LIVE* 〕`,
        `│ 🪙 *Asset:* ${coinId.toUpperCase()}`,
        `│ 💵 *USD:* $${Number(info.usd).toLocaleString('en-US', { maximumFractionDigits: 4 })}`,
        info.pkr !== undefined
          ? `│ 🇵🇰 *PKR:* Rs ${Number(info.pkr).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
          : '',
        `│ 📊 *24h:* ${trend}`,
        `╰─────────────────`,
        `✦ _${config.botName}_`,
      ].filter(Boolean).join('\n');

      await reply(out);
    } catch {
      await reply(`❌ Could not fetch live crypto price.\nExample: *${config.prefix}crypto btc*`);
    }
  }
);

define(
  {
    pattern: 'fx',
    alias: ['rate', 'exchange'],
    desc: 'Convert live foreign exchange currency rates (e.g. .fx 100 USD PKR)',
    category: 'finance',
    use: '.fx <amount> <FROM> <TO>',
    react: '💱',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      if (args.length < 2) {
        return reply(`💱 *Live Currency Converter*\nExample: *${config.prefix}fx 100 USD PKR*\nExample: *${config.prefix}fx 500 SAR PKR*`);
      }

      let amount = parseFloat(args[0]);
      let fromCur = (args[1] || 'USD').toUpperCase();
      let toCur = (args[2] || 'PKR').toUpperCase();

      if (isNaN(amount)) {
        amount = 1;
        fromCur = args[0].toUpperCase();
        toCur = (args[1] || 'PKR').toUpperCase();
      }

      const { data } = await axios.get(`https://open.er-api.com/v6/latest/${encodeURIComponent(fromCur)}`, {
        timeout: 12000,
      });

      const rate = data?.rates?.[toCur];
      if (!rate) {
        return reply(`❌ Currency code *${fromCur}* or *${toCur}* not supported.`);
      }

      const converted = amount * rate;
      const out = [
        `╭───〔 💱 *LIVE EXCHANGE* 〕`,
        `│ 💵 *Amount:* ${amount.toLocaleString('en-US')} ${fromCur}`,
        `│ 💰 *Result:* ${converted.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${toCur}`,
        `│ 📈 *Rate:* 1 ${fromCur} = ${rate.toFixed(4)} ${toCur}`,
        `╰─────────────────`,
        `✦ _${config.botName}_`,
      ].join('\n');

      await reply(out);
    } catch {
      await reply(`❌ Currency conversion failed.\nExample: *${config.prefix}fx 100 USD PKR*`);
    }
  }
);

module.exports = require('../../utils/adapter').flush();

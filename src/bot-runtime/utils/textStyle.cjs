function sc(text) {
  const map = {
    a:'ᴀ',b:'ʙ',c:'ᴄ',d:'ᴅ',e:'ᴇ',f:'ꜰ',g:'ɢ',h:'ʜ',i:'ɪ',j:'ᴊ',k:'ᴋ',l:'ʟ',m:'ᴍ',
    n:'ɴ',o:'ᴏ',p:'ᴘ',q:'ǫ',r:'ʀ',s:'ꜱ',t:'ᴛ',u:'ᴜ',v:'ᴠ',w:'ᴡ',x:'x',y:'ʏ',z:'ᴢ'
  };
  return String(text || '').replace(/[a-z]/gi, (c) => map[c.toLowerCase()] || c);
}

function box(title, lines = []) {
  return `╭━━〔 *${title}* 〕━━┈⊷\n${(lines || []).map((l) => `┃ ${l}`).join('\n')}\n╰━━━━━━━━━━━━━━┈⊷`;
}

module.exports = { sc, box };

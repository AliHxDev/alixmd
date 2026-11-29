function girlBox(title, rows = []) {
  const body = (rows || [])
    .map(([emoji, label, value]) => `│  ✿ ${emoji} ${label}: ${value ?? ''}`)
    .join('\n');
  return [
    '╭────────────────────◇',
    `│  ✿ ${title} ✿`,
    '│  ━━━━━━━━━━━━━━',
    body,
    '╰────────────────────○',
  ].join('\n');
}

function girlHelp(title, rows = []) {
  return girlBox(title, rows);
}

function girlError(msg) {
  return `❌ *Error:* ${msg || 'Something went wrong.'}`;
}

function girlSuccess(msg) {
  return `✅ ${msg || 'Success'}`;
}

module.exports = {
  girlBox,
  girlHelp,
  girlError,
  girlSuccess,
};

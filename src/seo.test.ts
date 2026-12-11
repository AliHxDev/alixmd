import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('index.html has zero-error SEO, Google Site Name AliXBot — by Ali Gillani, favicons, OG image, and valid Schema.org graph', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');

  // 1. Title length & brand/keyword presence
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  assert.ok(titleMatch && titleMatch[1], 'Missing <title>');
  const titleText = titleMatch[1].replace(/&amp;/g, '&');
  assert.ok(titleText.length >= 30 && titleText.length <= 65, `Title length out of range (${titleText.length}): ${titleText}`);
  assert.match(titleText, /AliXBot/i);
  assert.match(titleText, /Ali Gillani/i);
  assert.match(titleText, /WhatsApp MD Bot/i);

  // 2. Meta description length & keyword presence
  const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]+)"/s);
  assert.ok(descMatch && descMatch[1], 'Missing meta description');
  const descText = descMatch[1].replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  assert.ok(descText.length >= 110 && descText.length <= 165, `Description length out of range (${descText.length}): ${descText}`);
  assert.match(descText, /Ali Gillani/i);
  assert.match(descText, /Ali MD Bot/i);
  assert.match(descText, /create your own WhatsApp MD Bot/i);

  // 3. Google Site Name consistency & Search Console verification meta tag
  assert.match(html, /<meta\s+property="og:site_name"\s+content="AliXBot — by Ali Gillani"/);
  assert.match(html, /<meta\s+name="application-name"\s+content="AliXBot — by Ali Gillani"/);
  assert.match(html, /<meta\s+name="apple-mobile-web-app-title"\s+content="AliXBot — by Ali Gillani"/);
  assert.match(
    html,
    /<meta\s+name="google-site-verification"\s+content="yLiHFKvwEDyED7ss8N_cOEGgszWAiyOSJGQPTCA1-HY"\s*\/>/
  );
  const botHtml = fs.readFileSync(path.resolve('bot/index.html'), 'utf8');
  assert.match(
    botHtml,
    /<meta\s+name="google-site-verification"\s+content="yLiHFKvwEDyED7ss8N_cOEGgszWAiyOSJGQPTCA1-HY"\s*\/>/
  );

  // 4. Target SEO keywords
  for (const kw of [
    'AliXBot',
    'Ali Gillani bot',
    'Ali MD bot',
    'Ali WhatsApp bot',
    'WhatsApp MD bot for free',
    'how to create own WhatsApp bot',
    'how to create MD bot for free',
  ]) {
    assert.ok(html.toLowerCase().includes(kw.toLowerCase()), `Missing keyword in index.html: ${kw}`);
  }

  // 5. All referenced icon, manifest, and OG image files MUST exist on disk
  for (const relPath of [
    'public/favicon.ico',
    'public/site.webmanifest',
    'public/robots.txt',
    'public/sitemap.xml',
    'public/googlee24c5c34d5808843.html',
    'public/assets/favicon-48x48.png',
    'public/assets/favicon-96x96.png',
    'public/assets/favicon-192x192.png',
    'public/assets/apple-touch-icon.png',
    'public/assets/alixbot-logo.png',
    'public/assets/alixbot-og-banner.png',
    'public/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png',
  ]) {
    assert.equal(fs.existsSync(path.resolve(relPath)), true, `Required SEO/logo asset missing: ${relPath}`);
    assert.ok(fs.statSync(path.resolve(relPath)).size > 20, `Asset appears empty: ${relPath}`);
  }
  assert.equal(
    fs.readFileSync(path.resolve('public/googlee24c5c34d5808843.html'), 'utf8').trim(),
    'google-site-verification: googlee24c5c34d5808843.html'
  );

  // 6. Strict Schema.org JSON-LD parse & graph validation
  const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(ldMatch && ldMatch[1], 'Missing JSON-LD script');
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld['@context'], 'https://schema.org');
  assert.ok(Array.isArray(ld['@graph']));

  const website = ld['@graph'].find((n: any) => n['@type'] === 'WebSite');
  const org = ld['@graph'].find((n: any) => n['@type'] === 'Organization');
  const person = ld['@graph'].find((n: any) => n['@type'] === 'Person');
  const app = ld['@graph'].find((n: any) => n['@type'] === 'SoftwareApplication');
  const howto = ld['@graph'].find((n: any) => n['@type'] === 'HowTo');
  const faq = ld['@graph'].find((n: any) => n['@type'] === 'FAQPage');

  assert.ok(website, 'WebSite node required so Google Search shows site name instead of bare domain');
  assert.equal(website.name, 'AliXBot — by Ali Gillani');
  assert.equal(website.url, 'https://alixbot.site/');
  assert.ok(org && org.logo && org.logo.url === 'https://alixbot.site/assets/alixbot-logo.png');
  assert.ok(person && person.name === 'Ali Gillani');
  assert.ok(app && app.offers?.price === '0' && app.image === 'https://alixbot.site/assets/alixbot-og-banner.png');
  assert.ok(howto && Array.isArray(howto.step) && howto.step.length === 5);
  assert.ok(faq && Array.isArray(faq.mainEntity) && faq.mainEntity.length >= 4);

  // 7. Ensure vercel.json catch-all does not rewrite Google verification, robots.txt, sitemap.xml, or icons
  const vercelCfg = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  const catchAll = vercelCfg.rewrites.find((r: any) => r.destination === '/bot/index.html' && r.source.includes('google'));
  assert.ok(catchAll, 'vercel.json catch-all must exclude google verification and static SEO paths');
  const excludedPattern = new RegExp(`^${catchAll.source}$`);
  for (const staticPath of [
    '/googlee24c5c34d5808843.html',
    '/robots.txt',
    '/sitemap.xml',
    '/favicon.ico',
    '/site.webmanifest',
    '/assets/alixbot-logo.png',
  ]) {
    assert.equal(excludedPattern.test(staticPath), false, `Catch-all must NOT match ${staticPath}`);
  }
});

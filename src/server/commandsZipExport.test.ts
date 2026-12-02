import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import {
  buildSortedCommandsIndexAtoZ,
  formatCommandsAtoZMarkdown,
  buildAllCommandsAtoZZip,
} from './commandsZipExport.ts';

describe('A-to-Z All Commands ZIP Exporter', () => {
  it('merges all built-in catalog commands, core commands, and custom DB commands sorted strictly A to Z', () => {
    const items = buildSortedCommandsIndexAtoZ(
      [
        {
          name: 'zzcustomtest',
          category: 'Custom',
          description: 'Zebra custom command',
          aliases: 'zcustom',
        },
        {
          name: 'aacustomtest',
          category: 'Custom',
          description: 'Alpha custom command',
          aliases: 'acustom',
        },
      ],
      '.'
    );

    assert.ok(items.length >= 1220, `Expected >= 1220 commands, got ${items.length}`);
    const alphaItems = items.filter((i) => /^[a-z]/i.test(i.name));
    assert.equal(alphaItems[0].name, 'aacustomtest');
    assert.equal(alphaItems[alphaItems.length - 1].name, 'zzcustomtest');

    // Verify strict A-to-Z alphabetical order among alpha commands
    for (let i = 1; i < alphaItems.length; i++) {
      const cmp = alphaItems[i - 1].name.localeCompare(alphaItems[i].name, 'en', { sensitivity: 'base' });
      assert.ok(cmp <= 0, `Commands out of A-to-Z order: ${alphaItems[i - 1].name} vs ${alphaItems[i].name}`);
    }

    // Verify core commands like autodl and createlink are present
    assert.ok(items.some((c) => c.name === 'autodl'));
    assert.ok(items.some((c) => c.name === 'createlink'));
  });

  it('formats A-to-Z Markdown index with letter sections and command entries', () => {
    const items = buildSortedCommandsIndexAtoZ([], '.');
    const md = formatCommandsAtoZMarkdown(items, { botName: 'MR ALI MD', prefix: '.', totalFolderFiles: 466 });

    assert.ok(md.includes('## 🅰️ Letter A'));
    assert.ok(md.includes('`.autodl`'));
    assert.ok(md.includes('## 🅰️ Letter Y'));
    assert.ok(md.includes('## 🅰️ Letter Z'));
  });

  it('builds a valid ZIP buffer containing all A-to-Z commands, category folders, and core engines', () => {
    const result = buildAllCommandsAtoZZip({
      prefix: '.',
      customCommands: [
        {
          name: 'customping',
          category: 'Custom',
          description: 'Custom test command',
          response: 'Pong!',
          aliases: 'cping',
        },
      ],
    });

    assert.ok(Buffer.isBuffer(result.zipBuffer));
    assert.ok(result.zipBuffer.length > 50_000, 'ZIP buffer should be non-trivial in size');
    assert.ok(
      result.totalCatalogCommands >= 1200,
      `Expected >= 1200 catalog commands, got ${result.totalCatalogCommands}`
    );
    assert.ok(result.totalFolderFiles >= 400, `Expected >= 400 folder files, got ${result.totalFolderFiles}`);
    assert.equal(result.totalCustomDbCommands, 1);

    const zip = new AdmZip(result.zipBuffer);
    const entryNames = zip.getEntries().map((e) => e.entryName);

    assert.ok(entryNames.includes('ALL-COMMANDS-A-TO-Z.md'));
    assert.ok(entryNames.includes('ALL-COMMANDS-A-TO-Z.txt'));
    assert.ok(entryNames.includes('ALL-COMMANDS-A-TO-Z.json'));
    assert.ok(entryNames.some((name) => name.startsWith('commands-a-to-z/A/')));
    assert.ok(entryNames.some((name) => name.startsWith('commands-a-to-z/Z/')));
    assert.ok(entryNames.includes('commands-a-to-z/A/autodl.js'));
    assert.ok(entryNames.some((name) => name.startsWith('commands-by-category/')));
    assert.ok(entryNames.includes('custom-db-commands/customping.js'));
    assert.ok(entryNames.includes('core-engines/autoSocialDl.ts'));
  });
});

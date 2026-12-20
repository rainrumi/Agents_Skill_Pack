import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const project = process.cwd();
const plans = path.join(project, 'docs/plans');
const output = path.join(plans, 'plan-index.xlsx');
const temporary = path.join(plans, `.plan-index-${process.pid}.xlsx`);
const sheetName = '実装計画書一覧';
const approved = '承認済み';
const pending = '未承認';
const [command, changedPath, changedState] = process.argv.slice(2);
if (command !== undefined && (command !== '--set-status' || !changedPath ||
    ![approved, pending].includes(changedState) || process.argv.length !== 5)) {
  throw new Error('使用方法: build_plan_index.mjs [--set-status 計画書の相対パス 未承認|承認済み]');
}
const changedKey = changedPath ? path.relative(project, path.resolve(project, changedPath)).split(path.sep).join('/') : null;
const require = createRequire(import.meta.url);
const runtime = process.env.PLAN_INDEX_NODE_RUNTIME;
const packagePath = require.resolve('@oai/artifact-tool', runtime ? { paths: [runtime] } : undefined);
const { Workbook, SpreadsheetFile, FileBlob } = await import(pathToFileURL(packagePath).href);

const relative = (base, file) => path.relative(base, file).split(path.sep).join('/');

async function readIndex(file) {
  const workbook = await SpreadsheetFile.importXlsx(await FileBlob.load(file));
  return workbook.worksheets.getItem(sheetName);
}

async function* markdownFiles(folder) {
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(file);
    if (entry.isFile() && /\.md$/i.test(entry.name) && !/^(README|AGENTS)\.md$/i.test(entry.name)) {
      yield file;
    }
  }
}

const lockDirectory = path.join(project, '.utmp/love-cake-ticket-locks');
const lockPath = path.join(lockDirectory, '_shared.lock');
await fs.mkdir(lockDirectory, { recursive: true });
const lock = await fs.open(lockPath, 'wx');
try {
  await lock.writeFile(JSON.stringify({
    ticketId: '_shared', owner: 'plan-index', pid: process.pid, acquiredAt: new Date().toISOString(),
  }));

  const previous = new Map();
  const versions = new Map();
  try {
    await fs.access(output);
    const [headers, ...rows] = (await readIndex(output)).getUsedRange().values;
    const fileColumn = headers.indexOf('保存先');
    const statusColumn = headers.indexOf('承認状態');
    const versionColumn = headers.indexOf('版');
    if (fileColumn < 0 || statusColumn < 0) throw new Error('一覧の見出し「保存先」「承認状態」を確認してください');
    for (const row of rows) {
      const file = row[fileColumn];
      const state = row[statusColumn];
      if (!file) continue;
      if (state !== approved && state !== pending) throw new Error(`承認状態を確認: ${file}`);
      if (previous.has(file)) throw new Error(`パスが重複: ${file}`);
      previous.set(file, state);
      versions.set(file, row[versionColumn] || '1.0.0');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const records = [];
  for (const folder of [plans, path.join(project, 'docs/evidence')]) {
    if (folder !== plans && !previous.size) continue;
    if (folder !== plans && !(await fs.stat(folder).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }))) continue;
    for await (const file of markdownFiles(folder)) {
      const key = relative(project, file);
      if (folder !== plans && !previous.has(key)) continue;
      const source = await fs.readFile(file, 'utf8');
      const title = source.match(/^\uFEFF?# +([^\r\n]+)/m)?.[1].trim() || path.basename(file, '.md');
      const owner = source.split(/^## /m, 1)[0].match(/^(?:[-*] )?担当[:：][ \t]*([^\r\n]+)/m)?.[1].trim() || '';
      const version = source.split(/^## /m, 1)[0].match(/^版: (\d+\.\d+\.\d+)\s*$/m)?.[1] ?? '1.0.0';
      const state = versions.get(key) !== version ? pending :
        key === changedKey ? changedState : previous.get(key) ?? pending;
      records.push({ file, key, title, owner, state, version });
    }
  }
  if (changedKey && !records.some(({ key }) => key === changedKey)) {
    throw new Error(`一覧の対象に計画書がありません: ${changedKey}`);
  }
  records.sort((a, b) => a.key.localeCompare(b.key, 'ja', { numeric: true }));
  if (!records.length) throw new Error('収録対象の計画書がありません');

  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add(sheetName);
  const help = workbook.worksheets.add('使い方');
  sheet.showGridLines = false;
  help.showGridLines = false;
  const headers = ['計画書', '承認状態', '担当', '保存先', 'Markdownを開く', '版'];
  const last = records.length + 1;
  const formulas = records.map(({ file }) => [
    `=HYPERLINK("${relative(plans, file).replaceAll('"', '""')}","開く")`,
  ]);
  sheet.getRange('A1:F1').values = [headers];
  sheet.getRange(`A2:D${last}`).values = records.map(({ title, state, owner, key }) => [title, state, owner, key]);
  sheet.getRange(`E2:E${last}`).formulas = formulas;
  sheet.getRange(`F2:F${last}`).values = records.map(({ version }) => [version]);
  const table = sheet.tables.add(`A1:F${last}`, true, 'ImplementationPlans');
  table.showFilterButton = true;
  sheet.freezePanes.freezeRows(1);
  sheet.getRange(`A1:F${last}`).format.font.name = 'Yu Gothic';
  sheet.getRange(`A2:E${last}`).format.rowHeight = 34;
  sheet.getRange(`A2:D${last}`).format.wrapText = true;
  sheet.getRange('A1:F1').format = {
    fill: '#254C7C', font: { name: 'Yu Gothic', size: 10, bold: true, color: '#FFFFFF' }, rowHeight: 27,
  };
  [72, 16, 20, 60, 19, 14].forEach((width, i) => {
    const column = 'ABCDEF'[i];
    sheet.getRange(`${column}:${column}`).format.columnWidth = width;
  });
  const states = sheet.getRange(`B2:B${last}`);
  states.dataValidation = { rule: { type: 'list', values: [pending, approved] } };
  states.conditionalFormats.addCustom('=$B2="承認済み"', { fill: '#DCFCE7', font: { color: '#166534' } });
  states.conditionalFormats.addCustom('=$B2="未承認"', { fill: '#FFF1D6', font: { color: '#92400E' } });
  sheet.getRange(`E2:E${last}`).format.font.color = '#2563A0';

  help.getRange('A1:B5').values = [
    ['実装計画書一覧の使い方', null],
    ['探す', '承認状態のフィルターで絞り込み、「開く」で保存済みの計画書を開きます。'],
    ['承認を記録する', '対象の行の承認状態を更新します。承認の根拠と対象範囲は対象チケットに記録します。'],
    ['同期する', 'Excelを保存して閉じ、docs/plans/README.md のコマンドを実行します。'],
    ['改訂する', '承認済みの範囲・設計が変わるときは未承認に戻します。改名・移動後の行も初期値は未承認です。'],
  ];
  help.getRange('A1:A5').format.font.bold = true;
  help.getRange('A:A').format.columnWidth = 29;
  help.getRange('B:B').format.columnWidth = 90;
  help.getRange('B2:B5').format.wrapText = true;
  help.getRange('A2:B5').format.rowHeight = 33;

  workbook.recalculate();
  await (await SpreadsheetFile.exportXlsx(workbook)).save(temporary);
  const checked = await readIndex(temporary);
  const editions = checked.getRange(`F2:F${last}`).values;
  const saved = checked.getRange(`A2:D${last}`).values;
  const links = checked.getRange(`E2:E${last}`).formulas;
  if (saved.some(([title, state, owner, key], i) =>
    editions[i][0] !== records[i].version || title !== records[i].title || state !== records[i].state || (owner || '') !== records[i].owner ||
    key !== records[i].key || links[i][0]?.replace(/^=/, '') !== formulas[i][0].slice(1))) {
    throw new Error('保存後の計画書一覧が収集データと一致しません');
  }
  await fs.rename(temporary, output);

  const approvedCount = records.filter((record) => record.state === approved).length;
  console.log(`${records.length}件（承認済み ${approvedCount}、未承認 ${records.length - approvedCount}）`);
} finally {
  try {
    await fs.rm(temporary, { force: true });
    await fs.rm(`${temporary}.inspect.ndjson`, { force: true });
  } finally {
    await lock.close();
    await fs.unlink(lockPath);
  }
}

#!/usr/bin/env node
/** Markdown チケットを正本として Excel 索引を再生成する汎用 CLI。 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { Workbook, SpreadsheetFile } from '@oai/artifact-tool';

const ticketDir = path.resolve(process.argv[2] ?? 'docs/tickets');
const output = path.resolve(process.argv[3] ?? path.join(ticketDir, 'ticket-index.xlsx'));
const namePattern = /^(\d{8})-(\d{6})-([a-z0-9][a-z0-9._-]*)\.md$/i;

const entries = await fs.readdir(ticketDir, { withFileTypes: true });
const markdown = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md'));
const invalid = markdown.map((entry) => entry.name).filter((name) => name !== 'README.md' && !namePattern.test(name));
if (invalid.length) {
  console.error('標準命名外のチケットがあるため索引は更新しません:\n' + invalid.join('\n'));
  process.exitCode = 1;
} else {
  const records = [];
  for (const entry of markdown) {
    const match = entry.name.match(namePattern);
    if (!match) continue;
    const content = await fs.readFile(path.join(ticketDir, entry.name), 'utf8');
    const title = content.match(/^#\s+(.+)$/m)?.[1].trim() ?? entry.name.replace(/\.md$/, '');
    const status = content.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:現在の状態|状態|ステータス)(?:\*\*)?(?:[ \t]*[:：][ \t]*|[ \t]+)(.+)$/m)?.[1].trim() || '記載なし';
    // 移行済みのチケットに書かれた整理注記のみを根拠に分類する。
    const migrated = /整理注記/.test(content.slice(0, 700));
    records.push({
      name: entry.name,
      id: entry.name.slice(0, -3),
      title,
      status,
      date: `${match[1].slice(0, 4)}-${match[1].slice(4, 6)}-${match[1].slice(6, 8)} ${match[2].slice(0, 2)}:${match[2].slice(2, 4)}:${match[2].slice(4, 6)}`,
      dateMeaning: migrated ? '整理日時（作成日時ではない）' : '発行IDの日時（JST）',
    });
  }
  records.sort((a, b) => b.id.localeCompare(a.id));

  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add('チケット一覧');
  const help = workbook.worksheets.add('使い方');
  sheet.showGridLines = false;
  help.showGridLines = false;
  sheet.getRange('A1:H1').values = [[
    'No.', 'チケットID', '件名', '状態', 'ID日時（JST）', '日時の意味', 'Markdownを開く', 'Markdownファイル名',
  ]];
  if (records.length) {
    sheet.getRange(`A2:H${records.length + 1}`).values = records.map((r, i) => [
      i + 1, r.id, r.title, r.status, r.date, r.dateMeaning, '', r.name,
    ]);
    sheet.getRange(`G2:G${records.length + 1}`).formulas = records.map((r) => {
      const relativeLink = path.relative(path.dirname(output), path.join(ticketDir, r.name)).split(path.sep).join('/');
      return [`=HYPERLINK("${relativeLink.replaceAll('"', '""')}","開く")`];
    });
    sheet.tables.add(`A1:H${records.length + 1}`, true, 'TicketsIndex');
  }
  sheet.getRange('A1:H1').format = {
    fill: '#254C7C', font: { name: 'Arial', size: 10, bold: true, color: '#FFFFFF' },
    rowHeight: 29, verticalAlignment: 'center', horizontalAlignment: 'center',
  };
  const widths = [8, 41, 57, 42, 22, 31, 18, 70];
  'ABCDEFGH'.split('').forEach((c, i) => { sheet.getRange(`${c}:${c}`).format.columnWidth = widths[i]; });
  sheet.getRange(`A1:H${Math.max(2, records.length + 1)}`).format.verticalAlignment = 'center';
  if (records.length) sheet.getRange(`A2:H${records.length + 1}`).format.rowHeight = 23;
  sheet.freezePanes.freezeRows(1);
  sheet.freezePanes.freezeColumns(2);

  help.getRange('A1').values = [['チケット索引の使い方']];
  help.getRange('A1').format = { font: { name: 'Arial', size: 16, bold: true, color: '#254C7C' }, rowHeight: 35 };
  const instructions = [
    ['正本', 'Markdown チケット。Excel のセルだけ編集してもチケットに反映されません。'],
    ['対象件数', records.length],
    ['並び順', 'チケット ID の降順（新しい日時が上）。'],
    ['「開く」', 'チケット一覧の Markdown を開くリンク。Markdown と同じフォルダに Excel を置く場合に有効です。'],
    ['同期方法', 'Markdown の起票・更新・移動・改名・削除後、同じ作業でスキル付属の再生成スクリプトを実行してください。'],
    ['日時の意味', '「整理日時」とある行は旧ファイルの改名日時であり、元の作成日ではありません。'],
    ['状態', 'Markdown 本文に明示されていないときは「記載なし」と表示し、推測しません。'],
    ['手入力データ', '再生成すると Excel は上書きされます。独自の編集内容を保管する場合は別ファイルで管理してください。'],
  ];
  help.getRange(`A3:B${instructions.length + 2}`).values = instructions;
  help.getRange('A3:A10').format = { font: { name: 'Arial', size: 10, bold: true, color: '#254C7C' } };
  help.getRange('A:A').format.columnWidth = 22;
  help.getRange('B:B').format.columnWidth = 112;
  help.getRange('A3:B10').format.rowHeight = 28;

  workbook.recalculate();
  await fs.mkdir(path.dirname(output), { recursive: true });
  const xlsx = await SpreadsheetFile.exportXlsx(workbook);
  await xlsx.save(output);
  console.log(`生成完了: ${output}\nMarkdown 件数: ${records.length}\nExcel 索引行数: ${records.length}`);
}

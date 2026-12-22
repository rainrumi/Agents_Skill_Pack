# 実装計画書ビューアとExcel一覧

リポジトリのルートで次を実行します。既定のポートは8765です。

```shell
python AGENTS/implementation-plan-viewer/server.py
```

「コード全文」タブには、計画書の「■ 実装予定のコード」節にある全文差分を表示します。ファイル名と追加・削除行数が並ぶ見出しを操作すると、そのファイルの全文を開閉できます。

## 計画書を改訂する場合

1. 前回提示した原文を公開済みの本文または提出時の保存原文から取得します。プロジェクト、保存先、版を照合し、原稿とは別のフォルダーに同名で保管します。比較元を特定できない場合は推測で進めず確認します。
2. [版と更新印の規則](../coding/plan-review.md#計画書ごとの版管理)に従い、次の例のように改訂候補を生成します。出力はUTF-8の標準出力です。比較元と原稿への直接のリダイレクトは避けます。

```shell
python AGENTS/implementation-plan-viewer/plan_revision.py previous/Example.md draft/Example.md
```

3. 版、各処理の更新印、変更前後の全文を原稿と照合します。見出しを整理した箇所は、追加行・削除行の内容と順序が同じなら以前の印が保たれていることを確認します。
   他のコード変更と同時に見出しを分割・統合した場合や、同じ差分が複数ある場合は、変更箇所と旧版の対応を目視で照合します。
   意図しない差分があれば原稿を修正し、同じ前回提出版と再比較します。確認した候補を対象のMarkdownに保存して一覧を同期します。

## Excel一覧を使うプロジェクト

新しい計画書は `docs/plans/` にMarkdownで保存します。次のコマンドで `docs/plans/plan-index.xlsx` を作成・同期します。更新前にExcelで開いているブックを保存して閉じます。

```shell
node AGENTS/implementation-plan-viewer/build_plan_index.mjs
```

実行にはNode.jsと `@oai/artifact-tool` が必要です。Codexの同梱版では、`PLAN_INDEX_NODE_RUNTIME` に `node_modules` を含む同梱Nodeのルートを指定します。

- ExcelのF列「版」はMarkdownの版を表示します。版の記載がない既存資料は1.0.0として扱います。版を変えるときはMarkdownを更新します。
- 新規・改名・移動・版の変更は未承認で登録します。同じ保存先・同じ版の承認状態は維持します。削除後も一覧を同期します。新しい版の同期と承認は分けて実行します。
- 明示承認を受けた版はExcelで「承認済み」にします。承認範囲や設計を変えた版を再提示するときは「未承認」に戻します。CLIで更新するときは次の形式を使います。

```shell
node AGENTS/implementation-plan-viewer/build_plan_index.mjs --set-status docs/plans/Example.md 承認済み
node AGENTS/implementation-plan-viewer/build_plan_index.mjs --set-status docs/plans/Example.md 未承認
```

- Markdownには計画書の内容を書きます。承認状態はExcelの「承認状態」列で管理し、承認の根拠と対象範囲は対象チケットへ記録します。
- ビューアは `docs/plans/` にあるMarkdownと、Excelに登録済みで実在する `docs/` 内の計画書を表示します。承認状態はExcelの保存先で照合します。未同期の計画書は「不明」になり、Excelを更新してページを再読み込みすると反映されます。
- Excelが未導入のプロジェクトでは、従来の計画書検出とMarkdownの承認状態欄を使います。

## 静的サイトとして書き出す

Excelを同期してから、リポジトリのルートで次を実行します。

```shell
python -B AGENTS/implementation-plan-viewer/export_static.py 出力先/planner.zip
```

ZIPをすべて展開すると、ローカルサーバーを起動せずに `index.html` を直接開けます。Cloudflare Workersでは同じ展開先をStatic Assetsのディレクトリに指定します。Cloudflare PagesのDirect UploadではZIPを直接アップロードできます。静的サイトには書き出した時点の計画書・承認状態・計画書内の比較を含めます。更新時は再書き出しと再アップロードが必要です。公開対象にコードや内部資料を含む場合は、デプロイ先とデプロイ固有のURLを認証で保護してください。

一覧は起動時に読み込みます。計画書の本文・比較は選択時、全文検索に必要な本文は初回検索時に読み込みます。ZIPの `data/` 以下も含めてすべて展開・配信してください。
共通Workerを更新するときは、対象プロジェクトのHTMLと `data/` を同じ書き出しから配信し、他プロジェクトのパスとデータも残します。共通の `viewer.js` は旧形式の書き出しにも対応します。

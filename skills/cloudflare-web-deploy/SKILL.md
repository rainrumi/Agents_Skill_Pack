---
name: cloudflare-web-deploy
description: 任意の Web プロジェクトの配布物を Cloudflare Workers Static Assets に公開するときに使用する。既存 Worker、公開版、静的アセット、反映確認、公開URLを扱う。Godot、Unity、その他のビルド技術には依存しない。
---

# Cloudflare Workers Static Assets へ公開する

公開先の指定がなければ、プロジェクト共通のデバッグ Worker `web-testplay-site` を既定候補とする。これは特定のゲーム専用ではない。複数の成果物で使い回すため、公開前に**今回の内容で上書きする対象 Worker・アカウント・環境**を確認する。別の Worker が指定された場合は指定先を優先する。

## 1. 配布物を確定する

1. 依頼で指定された版・コミット・作業ツリーを確認し、未コミット変更を含むか記録する。
2. 利用技術に応じた手順で Web 配布物を生成する。公開するフォルダに必要な静的アセットが揃っていることを確認する。
3. ローカル HTTP で開き、対象プロジェクトの主要導線、ブラウザーの console・network、配布物の読み込みを確認する。
4. Cloudflare Workers Static Assets の公開時点の上限と配信条件を確認する。[公式アセット制限](https://developers.cloudflare.com/workers/platform/limits/#static-assets)

### Godot Web の場合にだけ使う追加手順

Godot の Web 配布物が必要なら [Godot Web export スキル](../godot-web-export/SKILL.md)を先に適用する。Web プリセットの HTML・Wasm・PCK を検証し、必要に応じて配布先に合わせて変換する。**ほかのWeb技術では、このスキルを読まない。**

## 2. 公開する

導入先で実行代理を採用している場合、承認範囲を受け取った実行代理がアップロード・デプロイ・公開側プレビューを担当する。ツールが必要な操作に対応しない場合は、検証済みの配布物、対象、実行できなかった工程を引き継ぐ。

1. 利用可能な Cloudflare ツールで Worker とアカウントを照合する。外部公開に必要な承認と操作権限を確認する。
2. 配布物を Worker の静的アセットとしてアップロードし、必要なバージョン作成とデプロイを完了する。ファイル転送だけで反映済みと判断しない。[Cloudflare 公式 Direct Upload](https://developers.cloudflare.com/workers/static-assets/direct-upload/)
3. 公開結果が不明な場合は、再送より先にデプロイ履歴を確認する。認証切れ・権限不足・アップロードセッションの期限切れは、対応する正式な経路で解消する。

## 3. 配信を確認して報告する

1. Cloudflare が返した公開URL、バージョンまたはデプロイID、反映状況を確認する。
2. 公開 URL で対象プロジェクトの主要導線を試す。アクセス制限のため実機確認できない場合は、接続応答と未検証範囲を区別する。
3. 公開した版、未コミット変更の有無、公開先、実行結果、実際に確認できた範囲を報告する。

---
name: godot-web-export
description: Godot 4.x の Web 配布物を生成・検証するときに使う。インポート、Web preset、export templates、HTML・Wasm・PCK、対象ブラウザーでの実動作を確認する。Cloudflareへのデプロイ自体は含まない。
---

# Godot Web の配布物を生成・検証

1. 利用中の Godot バージョンに対応した Web export templates と `export_presets.cfg` の Web プリセットを確認する。
2. 必要な import を完了し、`.godot/agent-logs/web-deploy-YYYY-MM-DD-hh-mm-コミットID`でフォルダを作成し、 `--headless --export-release Web <出力HTML>` でエクスポートする。フォルダ名重複時は過去の重複フォルダを削除する。
3. HTML、Wasm、PCK 等の生成物とロード経路を確認する。エクスポート対象の未コミット差分を含めた場合は記録する。
4. **原則、パックの内容確認は実施しない。** ただし、指示された場合のみ `--main-pack` と導入先のテストを用いて確認する。その場合はローカル HTTP で配布物を開き、ブラウザーの console / network を確認する。ロード成功だけで完了とせず、配布版で重要なユーザー操作を検証する。
5. サイズ、圧縮、MIME type、ホスティング先の制限は **配布環境ごと**に追加で確認する。配布先のアップロード作業はその公開手順へ引き継ぐ。

Cloudflare Workers のサイズ制限に対応するため Godot の Wasm を gzip 配信する必要がある場合だけ、同梱の `scripts/prepare_site.py` を使う。現在の Godot Web ローダーのコードと一致することをスクリプトが検証し、一致しなければ変更を強行せず停止する。別の配布先では通常不要。

Godot Web の出力形式と確認に関するスキルであり、特定の Worker や Web ホストへの公開は行わない。

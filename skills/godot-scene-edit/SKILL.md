---
name: godot-scene-edit
description: Godot プロジェクトの Scene、Node、Resource、Autoload、signal 接続、NodePath、アセットの編集・保存・再読込を行い、参照や永続設定を確認するときに使う。CLIの通常確認だけなら使わない。
---

# Godot Scene・Resource の編集

1. `project.godot` と対象シーン・リソースの実体、依存先、使用元を確認する。プロジェクトの使用バージョンで開く。
2. 固定 Node と接続の変更は Scene authoring の責務として扱う。編集可能な永続設定の不足を runtime の代替探索や自動生成で隠さない。
3. Godot エディターで保存し、開き直して NodePath、signal、継承シーン、Resource の shared/local、UID と参照先を照合する。テキストで編集した場合も Godot で実際に読み込む。
4. import の要否を確認してから変更に対応するテスト・描画・入力確認を行う。画面だけでなく通常操作の入口からも確認する。

具体的なシーン名、パス、テストケースは導入先の規約と変更対象に従う。

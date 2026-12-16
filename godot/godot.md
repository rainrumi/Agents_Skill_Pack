# Godot：標準CLIと作業入口

Godot プロジェクトを扱う場合に読む。共通作業の正本は[共通原則](../common/core.md)。エンジンの版、Main Scene、使うラッパー、テスト対象は導入先プロジェクトが指定する。

コードの調査・変更・レビューでは[コーディングの入口](../coding/coding.md)も読み、[コメントの書き方](../coding/coding.md#コメントの書き方)を適用する。

## 標準CLI

プロジェクトルートで実行する。利用するバイナリ名はインストール環境の `godot` / `godot4` に合わせる。Windows でログを取得する場合はコンソール版を選ぶ。オプションは利用中の版の `--help` で確認する。

| 操作 | コマンドの例 |
|---|---|
| 版の確認 | `godot --version` |
| エディターを開く | `godot --path . --editor` |
| リソースのインポート | `godot --path . --headless --import` |
| 個別 GDScript の構文確認 | `godot --path . --headless --script res://path/to/script.gd --check-only` |
| SceneTree テスト | `godot --path . --headless --script res://tests/example_test.gd` |
| テストシーンを起動 | `godot --path . --headless --scene res://tests/example_test.tscn` |
| Main Scene の短い起動確認 | `godot --path . --headless --quit-after 120` |
| 対象シーンの実操作 | `godot --path . --scene res://path/to/scene.tscn` |
| Web版のエクスポート | `godot --path . --headless --export-release Web path/to/index.html` |
| 配布パックのテスト | `godot --path . --headless --main-pack path/to/index.pck --script res://tests/example_test.gd` |

インポートが必要な変更では、取り込みが完了してからテスト・エクスポートに進む。同じプロジェクトのインポートやエクスポートを同時に複数走らせない。

[Godot 公式のコマンドライン説明](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html)

## 関係する場合だけ追加するスキル

| 条件 | 詳細手順の正本 |
|---|---|
| シーン・Node・Resource の編集 | [godot-scene-edit](../skills/godot-scene-edit/SKILL.md) |
| 実行停止・タイムアウト・Autoload や import の失敗 | [godot-stalled-execution](../skills/godot-stalled-execution/SKILL.md) |
| Godot Web の配布物生成 | [godot-web-export](../skills/godot-web-export/SKILL.md) |
| Godot Web＋unityroom における AudioWorklet の MIME 不一致 | [godot-unityroom-audio-fallback](../skills/godot-unityroom-audio-fallback/SKILL.md) |

テスト実行時は[共通の停止監視](../common/test-execution.md)を適用する。

条件を満たさないスキルは読まない。Godot の作業だけを理由に、Cloudflare 等の外部公開スキルを読まない。

## GDScript の書き方

行コメントには `#` を使う。Godot で C# を使う場合、この節の GDScript 用の記法は適用しない。

- クラス名は `PascalCase`、変数・関数・引数は `snake_case`、定数は `UPPER_SNAKE_CASE` とする。
- インデントは1段につきタブ1個とする。引数・変数・戻り値には型を明記し、右辺から型が明らかな場合は `:=` も使える。

移動処理の例

    @export var move_speed: float = 1.0 # 移動速度

    # 右へ移動
    func move(delta: float) -> void:
    	# 1フレームの移動量
    	var distance := move_speed * delta
    	position += Vector2.RIGHT * distance

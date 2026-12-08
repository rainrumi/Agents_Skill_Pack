# 汎用 AGENTS の目次・導入テンプレート

この README は **導入・保守用の目次**。AI が作業開始時にすべて読むファイルではない。作業中の入口はプロジェクトルートの `AGENTS.md` に一本化する。

| 用途 | 詳細の入口 |
|---|---|
| 共通の基本作業 | [共通原則](common/core.md) |
| 共通の実装依頼 | [共通実装フロー](common/implementation-flow.md) |
| 実装計画書のExcel管理・閲覧 | [計画書ビューアとExcel一覧](implementation-plan-viewer/README.md) |
| Unity | [Unity](unity/unity.md) |
| Godot | [Godot](godot/godot.md) |
| その他のコーディング | [コーディング](coding/coding.md) |
| 雑務 | [一般作業](general/general.md) |
| 条件付きの機能 | [共通スキル一覧](skills/INDEX.md) |

導入方法は [導入](guide/setup.md)、導入後の確認は [導入の確認](guide/validation.md) を参照する。

## ルート AGENTS.md の再利用テンプレート

別のプロジェクトでは、以下をルートの `AGENTS.md` にコピーし、最後の固有仕様パスだけ導入先の実ファイルに置き換える。

```markdown
# AI エージェントの作業入口

このファイルを **唯一の自動参照入口** とする。各リンクは指定した条件が成立するときだけ読む。

## 共通原則

- [共通作業原則](AGENTS/common/core.md)を読む。
- 今回の作業対象・依頼された成果物・権限を確定する。

## 対象の用途を選ぶ

| 用途 | 必要な入口 |
|---|---|
| Unity | [Unity の入口](AGENTS/unity/unity.md) |
| Godot | [Godot 標準CLIとスキル案内](AGENTS/godot/godot.md) |
| その他のコーディング | [コーディング](AGENTS/coding/coding.md) |
| 雑務・調査・文書作成 | [一般作業](AGENTS/general/general.md) |

実装・修正まで依頼されているときだけ [共通実装フロー](AGENTS/common/implementation-flow.md)を追加する。

Gitで管理するファイルを変更した場合は、[Gitでの納品](AGENTS/skills/scoped-git-delivery/SKILL.md)を参照して納品まで実行する。

| 追加作業の条件 | 読む資料 |
|---|---|
| チケットを起票・更新・引き継ぐ | [共通チケット規則](AGENTS/common/tickets.md) |
| Cloudflare Workers へ公開する | [共通 Cloudflare 公開スキル](AGENTS/skills/cloudflare-web-deploy/SKILL.md) |
| ほかの専門スキルが必要になった | [条件付き共通スキルの目次](AGENTS/skills/INDEX.md)から該当するものだけ選ぶ |

## このリポジトリでだけ適用

プロジェクトの仕様や運用に影響する場合は、[プロジェクト固有の規則](docs/project/project-rules.md)の該当節を読む。
```

技術別の未使用資料や別プロジェクトの規則を、確認目的だけで一括して読み込まない。

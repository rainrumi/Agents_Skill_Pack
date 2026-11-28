# 汎用 AGENTS の目次・導入テンプレート

この README は **導入・保守用の目次**。AI が作業開始時にすべて読むファイルではない。作業中の入口はプロジェクトルートの `AGENTS.md` に一本化する。

| 用途 | 詳細の入口 |
|---|---|
| 共通の基本作業 | [共通原則](common/core.md) |
| 共通の実装依頼 | [共通実装フロー](common/implementation-flow.md) |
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

このファイルを唯一の自動参照入口とする。リンクを無条件にたどらず、該当条件の資料だけを読む。

1. 最初に AGENTS/common/core.md を読む。
2. 用途から一つ選ぶ。
   - Unity: AGENTS/unity/unity.md
   - Godot: AGENTS/godot/godot.md
   - その他のコーディング: AGENTS/coding/coding.md
   - 雑務: AGENTS/general/general.md
3. 実装・修正の依頼だけ AGENTS/common/implementation-flow.md を追加する。
4. 必要な条件付きスキルだけ AGENTS/skills/INDEX.md から選択する。
5. プロジェクト固有の規則があるときだけ docs/project/project-rules.md の該当節を読む。
```

技術別の未使用資料や別プロジェクトの規則を、確認目的だけで一括して読み込まない。

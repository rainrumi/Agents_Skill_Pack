# 汎用ルールの導入

1. `AGENTS/` と、利用する `skills/` を相対リンクを保って導入する。版管理に含めるときは更新時期を決める。
2. AI が最初に読むルート `AGENTS.md` に、共通原則、用途別入口、条件付きの実装フロー、プロジェクト固有資料への分岐を記述する。`AGENTS/README.md` は導入テンプレートを置く人間向け資料として扱う。
3. プロジェクト固有の規約、承認、成果物の送り先、チケットの正本、技術・バージョン、検証コマンドを、**汎用ルールとは別のファイル**に記録し、ルート `AGENTS.md` から案内する。
4. 読む資料は依頼に対応する入口に限定する。判断に影響する規約の矛盾は当該箇所を示して確認する。

ルート `AGENTS.md` への記載例：

```markdown
最初に AGENTS/common/core.md を読む。
用途に応じて AGENTS/unity/unity.md、AGENTS/godot/godot.md、
AGENTS/coding/coding.md、AGENTS/general/general.md の1つを選ぶ。
実装する場合だけ AGENTS/common/implementation-flow.md を追加する。
プロジェクト固有の仕様は docs/project/project-rules.md の該当節だけを読む。
```

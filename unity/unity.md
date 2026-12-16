# Unity 作業の入口

Unity プロジェクトの調査、実装、Scene・Prefab・Asset 編集、検証に適用する。ユーザーの指示、承認、記録の扱いは[共通手順](../common/core.md)に従う。コード調査・変更・レビューでは[コーディングの入口](../coding/coding.md)も読む。

| 作業 | 追加で読む文書 | 判断すること |
|---|---|---|
| ゲームロジック、UI、入力、設定、実行状態の設計・変更 | [設計と実装](design.md) | 責務、依存の向き、状態の境界、既存契約への影響 |
| 依存登録、個体生成・破棄、購読や非同期の寿命を扱う | [依存注入と寿命](lifetime.md) | Scene と個体の分離、通常注入、取消・解放 |
| Editor の接続・診断、Scene／Prefab／Asset の編集 | [Editor と CLI](editor.md) | 対象プロジェクト、利用可能な操作、実物の配線と再読込 |
| ビルド作成、出力先、配布成果物を扱う | [ビルド](build.md) | 対象ターゲット、出力先、実際の配布物 |
| テスト、Play Mode の確認、回帰調査、検証レビュー | [変更に応じた検証](verification.md) | 必須の確認項目、対象テストと実導線、失敗時の照合、原証拠と未確認事項 |

コードと Unity アセットを両方変える場合は、設計で変更境界を決めてから Editor 操作と検証を読む。調査だけなら該当箇所を参照し、必要のない Editor 起動、パッケージ追加、ビルドは行わない。

1. 対象プロジェクトのルールと、`ProjectSettings/ProjectVersion.txt` で使用 Editor の版を確認する。パッケージの有無や版が判断に必要なときだけ manifest と lock を読む。
2. 対象機能のコード・呼び出し元・直接依存・関連テストから始める。Scene・Prefab・設定 Asset が関係する場合は実際の参照元を特定する。`Library`、パッケージキャッシュ、生成物、ログを一律に探索しない。
3. 調査の終了条件は、変更箇所、その責務と参照先、アセット編集の要否、互換性の影響、検証対象が特定できたこと。近い既存例が足りなければ、何が不足しているかを示してから探索範囲を広げる。

MVP、VContainer、R3、UniTask、Input System などは **採用プロジェクトの設計方針**。この文書だけを根拠に導入・移行しない。検証時間、ビルド出力先、開発者に見せずに Editor を起動するかなどの運用値も、採用先のルールと今回の指示を確認して決める。

## C# の書き方

[コメントの書き方](../coding/coding.md#コメントの書き方)に従い、行コメントには `//` を使う。公開APIの契約や寿命の説明には、必要に応じて `/// <summary>` を使う。

- 型・メソッド・プロパティ・新規の定数は `PascalCase`、private / protected フィールドは `_camelCase`、引数・ローカル変数は `camelCase` とする。
- インデントは半角スペース4個とし、波括弧は次の行に置く。既存の名前は書式を揃える目的だけで変更しない。

移動処理の例

    [SerializeField] private float _moveSpeed = 1.0f; // 移動速度

    // 右へ移動
    private void Move(float deltaTime)
    {
        // 1フレームの移動量
        float distance = _moveSpeed * deltaTime;
        transform.position += Vector3.right * distance;
    }

# Unity の依存注入と寿命

依存登録、個体の生成・破棄、非同期、購読の寿命を変更するときに読む。Model、View、Presenter の境界を決める場合は[設計と実装](design.md)を参照する。

## Scene、個体、依存注入

**VContainer を採用する場合**は `LifetimeScope` を構成の起点とし、登録 API より先に、誰が値・インスタンスを所有し、いつ破棄するかを決める。登録は View、設定、Model、Presenter、必要なサービスのように既存の役割別の並びを保つ。

| 対象 | 登録と寿命 |
|---|---|
| Scene 共通データ、固定 UI、設定参照、共通サービス、生成の入口、個体一覧 | 利用する Scene の Scope。仕様上の理由がなければ、別 Scene・アプリ共通・機能ごとの小さな Scope へ分散しない。 |
| 複数生成する個体の Model／View／Presenter と生成時の初期値 | 個体 Prefab の専用 Scope。利用する Scene の Scope を親にして生成し、親の共通依存は借用する。個体の終了時に自分が所有する状態と購読を解放する。 |

- Scene に生成元 Prefab・設定または生成の入口を登録し、個体 Scope をその子として接続する。生成済み個体の状態を親の共通登録へ逆にまとめてはいけない。親の一覧が個体への参照を管理することと、可変状態を別個体間で共有することは別である。既存の生成サービスが、生成ごとに決まる初期値を子の構築時に渡す方式は維持できる。
- 実物にある View は `RegisterComponent`、設定 Asset は契約型の `RegisterInstance`、寿命を管理する Model 等は `Register<T>`、Presenter の開始・更新処理は `RegisterEntryPoint<T>` と `IStartable` / `ITickable` 等を選ぶ。共有を選ぶ場合は所有 Scope を明記し、Scene の単一登録を個体の Model／Presenter に使い回さない。子の破棄で借用した親や兄弟の依存まで破棄しない。
- 依存は受取側のコンストラクタ、または MonoBehaviour の既存 `[Inject]` メソッドに型を宣言して受ける。同型の識別は必要に応じて登録側 `Keyed` と受取側 `[Key(...)]` を対にする。
- 通常注入で受け取れる依存を `WithParameter` に置いてはいけない。例外は通常注入で満たせない重大な理由があり、対象クラス・引数・代替できない理由・Scope・寿命が既存の設計承認に含まれる場合に限る。便宜や過去の使用は例外理由にせず、別の承認工程も増やさない。
- `WithParameter` 回避だけを目的に通常依存を手動 `new`、`Resolve`、lambda へ隠さない。既存の個体用 factory、Service Locator、runtime `Find*` を同列に扱わない。生成時初期値の factory は寿命を明確にして使い、Service Locator や実行時の探索を登録の代わりにしない。

## 非同期と解放

- **UniTask を採用する場合**、新しい非同期処理は既存の UniTask 経路に合わせる。公開 API は `Async` と `CancellationToken` を持たせる。呼び出しの取消と MonoBehaviour の破棄を必要に応じて連結し、状態遷移の所有者は旧 token source を cancel・dispose してから更新する。期待された取消は適切な filter で扱い、入力・Collider・移動・生成停止の一時状態を `finally` で復元する。
- 同時実行できない操作は既存の排他・通知方式に合わせる。DOTween を採用している場合は対象の tween の停止とオブジェクト破棄時の解放を組み合わせる。

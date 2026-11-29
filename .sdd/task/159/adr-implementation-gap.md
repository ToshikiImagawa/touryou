# #159 ADR と実装の差の一覧

対象 ADR: [touryou-159-runtime-ownership.md](../../adr/touryou-159-runtime-ownership.md)。調べた方法は `git grep`（runtimeOf・nodeRuntimeOf・childRuntime・allowDesktopChildren・desktopChildNotAllowed・adapterForRuntime）と該当箇所の Read。

## 結論

ADR の決定は、コードではすべて実装済み。差は、ADR の「実装の状況」が PR2b を「未実装」と書いたままだった点（文書の遅れ）だけで、これは ADR 側を直した。判断に依らない未実装のコードはない。

## 決定ごとの状況

| ADR の決定 | 状況 | 根拠 |
| :-- | :-- | :-- |
| 子の runtime は `node.created.runtime`（属性）を正とする | 実装済み | `packages/core/src/events.ts:513`（`NODE_RUNTIMES`）・`:526`（属性の説明）・`:1534`（記録時の値の検査） |
| 判定は 1 つの関数 `runtimeOf` に集める | 実装済み | `packages/core/src/runtime.ts:13`。利用側: `ui-view.ts:376,422`・`cli-watch.ts:151`・`scope-handlers.ts:296`・`compose.ts:664` |
| `node_spawn` の `runtime` 引数は入力で、検証して属性に写す | 実装済み | `packages/core/src/contract.ts:153`・`packages/daemon/src/api/validate.ts:218`（`oneOf`）・`packages/mcp/src/schemas.ts:64`・`spawn-handlers.ts:375,389`（`node.created` に記録） |
| `childRuntime` は引数がないときの既定値に格下げ | 実装済み | `spawn-handlers.ts:375`（`input.runtime ?? deps.runtime`）・`compose.ts:664`（不明の子は設定の値） |
| 不明の子は `childRuntime` に従う（PR2a） | 実装済み | `compose.ts:664` の 1 箇所 |
| bind の文面・経路を runtime で選ぶ | 実装済み | `bind-handlers.ts:36,225`・`compose.ts:2254-2255` |
| 属性は不変（付け替えは、止めて採用し直す） | 実装済み（付け替えの道具がない） | `runtime` を書くのは `node.created` だけ（`events.ts`）。付け替えのイベント・API は `git grep` で見つからない |
| 切り出しは元のノードの runtime を引き継ぐ | 実装済み | `spawn-handlers.ts:831-843` |
| `allowDesktopChildren`（既定 false）が true のときだけ `runtime: "desktop"` を許す | 実装済み | `config.ts:264,327,797,943`・`compose.ts:666`・`spawn-handlers.ts:475-481`（`desktopChildNotAllowed`） |
| `childRuntime: desktop` は暗に許可（互換） | 実装済み | `compose.ts:666` |
| 既存のゲートはそのまま要る | 実装済み | `compose.ts:2109`（取り消せない操作の確認）。試験 `compose-desktop-optin.test.ts` |

## 試験の根拠

- 許可なしの `desktopChildNotAllowed`: `packages/daemon/test/api/handlers/spawn-handlers.test.ts:298,317`・`compose-desktop-optin.test.ts:342`
- 設定の検査: `packages/daemon/test/config.test.ts:492`
- 取り消せない操作の確認: `compose-desktop-optin.test.ts:145-232`・`compose-discarded-drop.test.ts:175`

## 人の判断が要る点

- ADR の `status`（proposed）を、実装が終わったので accepted にしてよいか（`report_decision` で親に出した）。

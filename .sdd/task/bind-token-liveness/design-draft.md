---
id: "design-bind-token-liveness"
title: "紐付けのトークンの生存 設計ドラフト（実装後に削除）"
type: "design"
status: "draft"
sdd-phase: "plan"
sdd-version: "5.3.3"
created: "2026-11-29"
updated: "2026-11-29"
depends-on: ["spec-touryou", "adr-bind-token-liveness"]
ticket: ""
tags: ["touryou", "bind", "token"]
---

# 設計ドラフト: 紐付けのトークンの生存（実装後に削除）

仕様: [touryou_spec.md](../../specification/touryou_spec.md) の 6.2.1。決定: [bind-token-liveness.md](../../adr/bind-token-liveness.md)。

## 変更 1: フックで時計を延ばす

- 場所: `packages/daemon/src/compose.ts` の `decideCliHook`。`cliHookAt.set(nodeId, ...)` の直後に `credentials.touchNode(nodeId)` を呼ぶ。
- `touchNode`（`packages/daemon/src/api/credentials.ts`）は、すでに「切れたものは延ばさない」「トークンがなければ何もしない」ので、新しい条件は要らない。
- 延ばす対象は、フックが示すノードだけ。ノードの特定は、いまのフックの認証（フック用トークン・セッション ID の確かめ）に従う。偽のフックで他ノードを延ばせないことを、試験で確かめる。
- 試験: `packages/daemon/test/api/credentials-idle-clock.test.ts` の「偽の時計」の形に、「購読なし・道具の呼び出しなし・フックだけが届く子は、`bindIdle` を過ぎても切れない」「発行から `bindAbsolute` を過ぎたら切れる」「切れたあとのフックは延ばさない」を足す。

## 変更 2: 購読の切断の記録

- 場所: `packages/daemon/src/api/sse-hub.ts`。ノードの接続（`c.nodeId` あり）が閉じる 4 か所（寿命・失効・退役・`sink.destroyed`／相手側の `close`）に、理由つきの通知を足す。依存に、省略できる `onNodeClosed?: (nodeId, reason) => void` を足す。
- 結線: `compose.ts` で `note("nodeSubscriptionClosed", { nodeId, reason })`。接続の開始も `nodeSubscriptionOpened` として 1 行。トークンや本文は書かない。
- 試験: `sse-hub` の既存の試験（偽の出力先 `SseSink`）で、4 つの理由それぞれが記録されることを確かめる。

## 影響しないもの

- 購読の再接続の仕組み（mcp 側）・結び直し（#145・#255）・期限切れのあとの扱い。
- `cliWatch` の「紐付けが外れているかも」の判定（購読がない状態が `unsubscribedMinutes` 続いたら出す）。フックで時計が延びても、購読が戻らない限り、この知らせは出る。

## 未決

- 購読が止まったまま作業が続いている子のカードの文面。
- docs/plugin.md の「トークンの期限」の節・docs/config.md の `bindIdle` の説明を、実装と一緒に直す（フックも「使った」に数える）。

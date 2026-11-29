---
id: "adr-touryou-289-subagent-review"
title: "レビュー・調査をサブエージェントに任せ、review・investigate の子を廃止する 決定ログ（#289）"
type: "adr"
status: "approved"
sdd-phase: "implement"
sdd-version: "5.3.3"
created: "2026-11-29"
updated: "2026-11-29"
depends-on: []
ticket: "289"
tags: ["touryou", "289", "subagent", "role"]
category: ""
---

# レビュー・調査をサブエージェントに任せ、review・investigate の子を廃止する 決定ログ

レビューと調査を、touryou の子（review・investigate ロールのノード）ではなく、plugin のサブエージェント（`plugin/agents/`）に任せる。その運用の決まり（Elephant Goldfish Model）と、旧ロールの扱いを記録する。

## 2026-11-29 サブエージェントは Elephant Goldfish Model で使う（#289）

- **Decision**: レビュー・調査のサブエージェントは、次の 5 つの決まりで使う。
  1. 毎回新規で起動する。前回の起動の続きにしない。親の会話を fork しない。
  2. 入力は、受け入れ基準・最終計画・実装の `base..head` だけにする（investigator は、問いと調べる場所だけ）。作業の会話・過去のレビュー・差し戻しの履歴・受信箱・子の報告の履歴は渡さない。
  3. 道具は最小にする。読み取り専用の道具（`Read`・`Grep`・`Glob` と、読み取りだけの git）に限り、touryou の MCP の道具は 1 つも渡さない。
  4. 判定（`node_review` の受理・差し戻し）は、いつも親が行う。サブエージェントは、判定の材料（基準ごとの根拠の表・提案・計画との差・未確認）だけを返す。
  5. 結果を外に出すのは、メイン（親）だけにする。サブエージェントは、PR への書き込みをしない。
- **Rationale**: 作業の会話や過去の判定を引き継ぐと、先入観が入り、同じ見落としを繰り返す。毎回新規にして、基準・計画・差分だけを渡せば、その場で根拠を読み直す。道具を読み取りに絞り、判定と外への書き込みを親に残せば、サブエージェントが誤っても、状態（木・PR）を壊さない。
- **Rejected alternatives**: 前回のレビューの続きや、親の会話の fork で起動する（作業の会話・過去の判定の先入観が入り、新規の目で読む意味がなくなる）。
- **未確認**: `Bash(git diff:*)` の接頭辞による絞りが、Claude Code で効くかは確かめていない。Desktop 版の子の中で、サブエージェントが使えるかも確かめていない（`docs/plugin.md` に「未確認」と書く）。

## 2026-11-29 review・investigate の子は新しく作れなくし、保存済みの記録と表示名は残す（#289）

- **Decision**: `node_spawn` は、`role` が `review`・`investigate` のとき、`roleDeprecated` で断る（`node_split` も、同じ生成の経路を通るので断る）。断る応答の次の操作で、サブエージェント（`touryou:reviewer`・`touryou:ui-reviewer`・`touryou:ux-reviewer`・`touryou:investigator`）と、実装を任せるときの `implement` を案内する。`NodeRole` の型と `NODE_ROLES` は変えない。`DEPRECATED_NODE_ROLES`（`review`・`investigate`）を足し、新しく作る入口の検査にだけ使う。状態画面の表示名（`role.review`・`role.investigate`）も残す。`node_adopt` は変えない。
- **Rationale**: すでに保存した記録（`node.created` の `role`）を読むとき、`NODE_ROLES` で検証する。型から外すと、過去の記録を読めなくなる。断るのを daemon の処理で行えば、原因と次の操作を持つ失敗（`Failure`）として返せる。zod の列挙を絞るだけでは、一般的な検証の文言になり、案内が出ない。検査は、すでに記録した同じ依頼の再試行（冪等）を通したあとに置く。再試行が壊れないようにするため。`node_split` は同じ `create()` を通るので、旧ロールの子の切り出しからも、新しい旧ロールの子ができない。
- **Rejected alternatives**: `NodeRole`・`NODE_ROLES` から外す（保存済みの記録を読めなくなる）。zod の列挙だけで絞る（案内のない一般的な検証の失敗になる）。
- **未確認**: `node_adopt` を旧ロールで呼べるままにしてよいかは、今回の依頼の対象外として変えていない（採用は、すでにある作業ツリー・セッションを木に入れる手順）。

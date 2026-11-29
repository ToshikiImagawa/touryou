---
id: "adr-touryou-291-menubar"
title: "メニューバー表示（自前の Swift の部品）決定ログ（#291）"
type: "adr"
status: "approved"
sdd-phase: "implement"
sdd-version: "5.3.3"
created: "2026-11-29"
updated: "2026-11-29"
depends-on: []
ticket: "291"
tags: ["touryou", "291"]
category: ""
---

# メニューバー表示（自前の Swift の部品）決定ログ

#291 のメニューバー表示で決まったことを残す。未決は、決まるまでここに書かない（決まったら、新しいエントリで残す）。

## 2026-11-29 SwiftBar・xbar は使わず、`TouRyou.app` に、自前の小さな Swift の部品を入れる（#291）

- **Decision**: メニューバー表示は、SwiftBar・xbar のプラグインにせず、`TouRyou.app`（既存のランチャー・ログイン項目）の中に、Mac のビルドのときだけ入る Swift の単体の実行ファイル（`Contents/MacOS/TouRyouMenu`。ソースは `packages/menubar/TouRyouMenu.swift`）として置く。Windows は、将来、別の部品を足す。以前の SwiftBar 案は取り下げる。
- **Rationale**: SwiftBar・xbar は、利用者が別のアプリを入れ、プラグインを置く手間が要り、TouRyou の配布物（`/touryou:setup` が取得・sha256 照合・配置する）の外に依存が増える。`TouRyou.app` は、すでに署名（ad-hoc）・ログイン項目の名前を担っており、同じ入れ物に入れれば、配布と更新が 1 つの手順のまま済む。部品は `touryou supervisor status --json`（読み取りだけ）を読む AppKit の 1 ファイルで足り、依存を足さない。
- **Rejected alternatives**: SwiftBar・xbar のプラグイン（別アプリへの依存・利用者の手間）。daemon（Node）にメニューバーを持たせる（Node から `NSStatusItem` は扱えず、daemon にネイティブの依存と GUI の責務が入る）。Electron などの別の GUI の入れ物（配布物が大きくなる）。

## 2026-11-29 部品の操作は、状態画面を開く・daemon の起動し直し・メニューを閉じる、の 3 つだけにする（#291）

- **Decision**: 部品の操作は、状態画面を開く（`touryou ui --config <設定>`）・daemon の起動し直し（`touryou supervisor restart --config <設定>`。確認の文を出す）・メニューを閉じる（部品の終了）に限る。`apply`・`uninstall`・登録の追加と解除・承認は出さない。トークン・`stateDir` は扱わない（`status --json` にも出ない）。
- **Rationale**: 部品は、見張りの状態を見て、状態画面へ入る入口であればよい。永続化や削除、人の承認は、同意の確認の文が要る操作で、確認の経路（`/touryou:setup`・`/touryou:service`・状態画面）を 1 つに保つため、メニューバーからは行わない。起動し直しは、すでにある `supervisor restart`（supervisor が起こした daemon に終了を送るだけ）を呼ぶだけで、手で起こした daemon は止めない。
- **Rejected alternatives**: メニューから `apply`・`uninstall` もできるようにする（同意の経路が増え、誤操作の影響が大きい）。部品が、daemon の窓口・トークンを直接読む（秘密を別のプロセスに渡すことになる。`status --json` の読み取りだけで足りる）。

## 2026-11-29 supervisor が、起動のとき 1 回だけ、部品を子として起こす。最低の macOS は 13.5（#291）

- **Decision**: supervisor が起動したとき 1 回だけ、`TouRyouMenu` を detached・unref の子として起こす（daemon を起こす作りに合わせる）。二重に起こさないために、`$HOME/.touryou/menubar.pid` の pid が生きていれば起こさない。実行ファイルがなければ何もしない。毎周は起こさない。部品の最低の macOS は 13.5 にする（`-target arm64-apple-macosx13.5`）。
- **Rationale**: 利用者がメニューの「メニューを閉じる」で終えたものを、30 秒後に起こし直さないため（毎周起こすと、閉じる操作が意味を持たない）。supervisor の子にすれば、ログイン項目は TouRyou の 1 項目のままになる見込み（未確認）。13.5 は、同梱の Node 22 の公式の配布物が求める最低の版で、部品だけ低くしても、配布物は動かない。
- **Rejected alternatives**: 毎周、動いていなければ起こす（閉じた部品が戻る）。部品を別の plist（ログイン項目）にする（ログイン項目が増える。#288 の決定 11 に反する）。macOS 15.0（CI の runner の target）に合わせる（利用者の対象を、不要に狭める）。

## 未確認（実機でしか確かめられない）

Gatekeeper（curl で取得した配布物の ad-hoc の部品の起動）・`NSStatusItem` の表示・ログイン項目が 1 つのままか・版上げで前の版のメニューバーのプロセスが残らないか。手順は `docs/dist-manual-verification.md` の 7。CI で確かめるのは、`swiftc` が通ること・Mach-O（arm64）・署名・配布物への格納。

# 変更履歴

## 未公開

## 0.1.8（2026-12-01）

### 破壊的変更（#289・#312。移行の注意）

- **`node_spawn` が、`role` の `review`・`investigate` を断るようにした**（#289 の後半。破壊的な変更）。レビュー・調査は、plugin のサブエージェント（`touryou:reviewer`・`ui-reviewer`・`ux-reviewer`・`investigator`）に頼む。断るときの応答は、`roleDeprecated` と、頼むサブエージェントの名前・実装を任せるときの `implement` を案内する。`node_split` も同じ経路で断る。`NodeRole` の型と `NODE_ROLES`、状態画面の表示名は、保存済みの記録を読むために残す（`DEPRECATED_NODE_ROLES` を足した）。すでにある旧ロールの子と `node_adopt` は変えない。すでに記録した同じ依頼の再試行は、断らない。決めの理由（Elephant Goldfish Model: 毎回新規・fork しない・入力は基準と最終計画と実装だけ・最小権限・結果はメインが外へ出す）は `.sdd/adr/touryou-289-subagent-review.md`。Desktop 版の子の中でサブエージェントが使えるかは未確認（`docs/plugin.md`）。
- **設定ファイルは、いま居るリポジトリの中だけで探すようにした**（#312）。**リポジトリの外の祖先**（たとえば `~/src/github.com/<org>/.touryou/config.json`）**に置いた設定は、もう自動では見つからない**。そこに置いているときは、`--config`・`TOURYOU_DAEMON_CONFIG` で指す（`docs/config.md`）。これまでは、設定のない別のリポジトリでも、その祖先の設定を拾って「設定がある」と誤判定し、`/touryou:setup` が設定の作成・移行を案内しなかった。git worktree で作った作業ツリー（子の作業ツリー）からは、これまでどおり親の設定に届く。

### 利用者に見える変更

- **サブ統括の紐付けで、MCP は紐付け済み・フックは未紐付けの食い違いが起き、子が自力で戻せない問題を直した**（#344）。**原因**: (A) トークンなしのフック（`handleSessionHook`。session_id で `node.sessionBound` を引く）が、**統合ノードを無条件に「未紐付け」とした**ので、親のいるサブ統括は、紐付けが記録されていても（`bindSucceeded` あり・`sessionBindFailed` なし）、フックが「まだ紐付けが済んでいない」と拒否した。(B) トークンつきのフック（`handleHook`）の再確認が `role !== "child"` で、サブ統括（`hookPrincipal` は integrator を返す）を、常に未認証にしていた。(C) `node.hookUnbind` は、メモリの `SessionBinder` だけを外し、記録（`node.sessionId`）を外さなかったので、トークンなしの経路には効かず、常に `unbound: false` だった。(D) MCP が紐付け済みになると `child_bind` が一覧から消え、`/clear`・`--resume` で session_id が変わっても、フックの記録と合わせ直す手がなかった（`node_bindCode` はコードのファイルを書くだけで、紐付け済みの MCP は読まない）。**直し**: (A)(B) 通すのは、子と、**親を持つ**統合ノード。親のない根だけを断る（トークンの経路と同じ規則）。(C) `node.hookUnbound` が `node.sessionId` も外し、`unbound` は、メモリか記録のどちらかが外れたときに真。(D) **紐付け済みでも `child_bind` を一覧に残し**、引数なしで呼ぶと、いまのトークンを添えて、コードなしの `POST /v1/bind` を送る。daemon は、トークンが**そのノードのもの**と確かめ、cwd が作業ツリーのときだけ、記録の session_id を**いまのセッションに結び直す**（`bindSucceeded` の `route: "relink"`。Desktop のノードは対象外。他のノードが結んでいる session_id は奪えない）。フックの拒否の文も、「道具が『紐付け済み』と答えていても、`child_bind` を引数なしで呼ぶ」と案内する。記録の形・`STATE_VERSION` は変えない。**残る条件**: MCP が有効な `CLAUDE_CODE_SESSION_ID` を持たないと、紐付けは通るが `node.sessionBound` が作られない（`sessionBindFailed` も出ない）。daemon からは直せないので、その MCP の環境変数を確かめる。
- **受理して停止した子が、gitignore の対象のビルド生成物だけで dirty になり、回収できない問題を直した**（#340。#160 の残り）。設定の `regenerableIgnored` は、名前に加えて**先頭からのパスの接頭辞**（`target`・`packages/editor/src-tauri/target`・`.sdd/.cache`）も書け、**既定の名前（`node_modules`・`dist`・`.turbo`）に加えて**使う（これまでは、書くと既定を置き換えた）。既定の名前は、**入れ子**（`packages/*/node_modules` など）も、どの階層でも許す。絶対パス・`..`・空の要素・末尾の `/`・`\` は、設定の検査で断る。追跡中の変更・除外されていない未追跡のファイルは、これまでどおり dirty。回収できないとき、`node.reclaimPreview`（新しい任意の `dirtyIgnored`: ノード ID → 名前の先頭 5 件。`blockers` は変えない）と回収の拒否の文に、原因の除外ファイルの名前と、人が取れる手（設定の `regenerableIgnored` に足す／除外ファイルを消してから再確認する）を出す。`STATE_VERSION` は変えない（状態・記録の形は変わらない）。
- **親が依頼を実行する手順を、skill `touryou:run-request` と同梱の script にまとめた**（#290）。起動・停止・削除・一覧の確認（`claude --bg`・`claude stop`・`claude rm`・`claude agents --json`）の手順は、`integrator` の skill から、`plugin/skills/run-request/` に移した（`integrator` は参照だけ）。script `run-request.sh` の `check` は形だけを確かめ、`run` は、通ったときだけ 1 回実行する。通すのは daemon が作る 4 つの形だけで、`&&`・`;`・`|` でつないだもの・変数・置換・使えない旗・`stop` に付けた `--discard-unpushed` は断る。daemon の依頼の文・知らせの定型文は、コマンドの具体を持たず、skill を指す（`command` の値は変えない）。`/touryou:setup` の許可の案内は、「script だけを許す 1 行」にした。許可の書き方（`Bash(<絶対パス>:*)`・`${CLAUDE_PLUGIN_ROOT}` の展開・版ごとの書き直し）は実機で未確認。
- **メニューバー表示の部品を足した**（#291。macOS だけ）。`TouRyou.app/Contents/MacOS/TouRyouMenu`（`packages/menubar/TouRyouMenu.swift`。AppKit の `NSStatusItem`。SwiftBar・xbar は使わない）が、30 秒ごとに `touryou supervisor status --json` を読み、リポジトリごとの状態（動いている・停止・起動に失敗中など）と、入っている版（メニューを起こした版と違うときだけ注意書き）を出す。メニューバーには TouRyou のアイコン（テンプレート画像）を出す。**`TouRyou.app` のアイコンを、macOS 26 の新形式（`CFBundleIconName`・`Assets.car`。明・暗・色合いに対応）にした**（#349。旧形式の `AppIcon.icns` も残す。元データは `assets/icon/touryou.icon`）。操作は、状態画面を開く・daemon の起動し直し（確認つき）・メニューを閉じる、の 3 つだけ。`scripts/dist-build.sh` が Mac のビルドのときだけ `swiftc`（最低の macOS は 13.5）で作って署名し、`dist-check.sh`・`dist-smoke.sh` が入っていることを確かめる。supervisor が起動のとき 1 回だけ、`menubar.pid` で二重に起こさずに起こす。**実機は未確認**（Gatekeeper・ログイン項目が 1 つのままか・版上げで古いプロセスが残らないか。`docs/launchd.md`・`docs/dist-manual-verification.md` の 7）。決めの理由は `.sdd/adr/touryou-291-menubar.md`。
- **`touryou supervisor status --json` を足した**（#291 の最初の部品。メニューバー表示が読む、読み取り専用の口）。登録簿の設定ごとの `{config, repoRoot, state（running・unresponsive・absent・missing・invalid）, reason, startFailure（backoff・startFailed の回数と次に起こす時刻）}`、supervisor の読み込みの状態、入っている版（`current/lib/dist-version`。動いている版とは違うことがある）を、1 行の JSON で返す。`stateDir`・トークンは出さず、終了コードに関わらず標準出力は JSON。判定は `detectDaemon`・`readStateDir` を使い、人向けの `supervisor status` の出力・終了コードは変えない。失敗の記録は supervisor のメモリにしかないので、**supervisor が 1 周ごとに `$HOME/.touryou/supervisor-state.json`（0600）へ状態を書き出す**ようにした（理由の文・`stateDir` は書かない）。形は `docs/cli.md`、書き出しは `docs/launchd.md`。
- **plugin のサブエージェントを 4 定義にそろえた**（#289 の前半）。`ui-reviewer`（状態画面の見た目と操作）・`ux-reviewer`（利用者の流れと言葉）を `plugin/agents/` に足した（読み取り専用。画面を出す・コマンドを実行する確かめと、PR への書き込みはしない）。3 つのレビュー担当（`reviewer`・`ui-reviewer`・`ux-reviewer`）は、受け入れ基準・最終計画・実装の `base..head` だけを入力にし、毎回新規で起動する。**`reviewer` は、`report_get` を外した**（子の完了報告・受信箱を読ませない）。道具は、`Read`・`Grep`・`Glob` と、読み取りだけの git（`Bash(git diff:*)`・`Bash(git log:*)`・`Bash(git show:*)`）に限り、touryou の MCP の道具は 1 つも渡さない。`pnpm validate:plugin` は、4 定義が揃うこと・許可の外の道具・`mcp__` で始まる道具を拒む。`integrator` の skill に、サブエージェントの呼び方（毎回新規・fork しない・入力は 3 つだけ・並列は別々）と、渡さないもの（作業の会話・過去のレビュー・差し戻しの履歴・受信箱・報告の履歴）を足した。`Bash(git diff:*)` の絞りが Claude Code で効くかは未確認（`docs/plugin.md`）。
- **plugin に、読み取り専用のサブエージェント `reviewer`・`investigator` を足した**（#289。`plugin/agents/`）。reviewer は、子の完了報告を受け入れ基準ごとに根拠を確かめ、`node_review` の受理・差し戻しの材料を返す（判定は親が行う）。tools は `Read`・`Grep`・`Glob`（reviewer だけ `report_get`）に絞り、`pnpm validate:plugin` が、`tools` の書き忘れ・書く道具や `Bash`・読み取り以外の MCP の道具・名前の片方だけ・`description` に「しない」がないことを拒む。構成の決めと `node_review` との接続は `docs/plugin.md`。
- **自動承認した範囲の拡張を、人間が取り消せるようにした**（#248）。`touryou scope revoke <拡張要求の ID>`（`scope.revoke`。人間だけ）で、許可が子の範囲から外れ、子に知らされる。記録に `scope.extensionRevoked` が入るので、**取り消しを記録したあとは旧の daemon に戻せない**（状態のスナップショットの版は 18。`docs/config.md`）。
- **`autoApprove` の規則に当たる読み取り専用の範囲拡張の依頼（MCP ツール・読み取りのコマンド）を、daemon が承認するようにした**（#248）。上限・deny・ask の検査は通常と同じで、承認の記録に `via: "autoApprove"` が付く。1 つの子あたり 50 件まで（超えると人間の判定）。承認の取り消しは次の PR。
- **plugin の中継（`scripts/touryou-mcp-shim.sh`）が、待ち状態に入った理由を出すようにした**（#317）。これまでは試しの起動の標準出力・標準エラーを捨てていたので、Reconnect しても道具が 0 個のままの理由（`invalid_config`・`daemon_unreachable`・`unauthenticated`・権限検査の失敗など）が見えなかった。試しの起動の標準エラーの「失敗 [種類]」の種類だけを取り出し（英小文字と `_` だけ）、標準エラーの文と、`initialize` の応答の `instructions`（Claude Code の `/mcp` の画面に出る）に出す。失敗の本文（cause・次の操作）にはパス・トークンが入りうるので、読まず、出さない。種類を取り出せなければ `unknown`。
- **状態画面の「あなたの番」の見出し「未解決 N 件」が、受信箱の上限（200 件）で切った件数のまま出るのを直した**。人が答える項目が 0 件でも「未解決 200 件」と出ていた。表示モデルに、上限で切る前の受信箱の未解決の実数 `inboxTotal` を足し（`packages/core/src/ui-view.ts`。切らないときは `inbox` の件数と同じ）、見出しは、画面に出した件数に、切った分を足した実数にした。切ったときは「未解決 N 件（一部を表示）」（英語は「N unresolved (showing some)」）と出し、切っていないときは従来の「未解決 N 件」のまま。見出しの数は、これまでどおり「判断・答え待ち」と「受信箱の知らせ」の両方の合計。
- **plugin の版上げの案内に、marketplace の `ref` の確かめ方と直し方を足した**。`claude plugin marketplace list` の Source に `@marketplace-v<版>`（たとえば `@marketplace-v0.1.6`）が付いていると、`claude plugin update` が最新を検出できない（README の「更新」・`/touryou:setup` の「plugin が古い」の定型文・`docs/plugin.md`）。
- **`touryou migrate`・版上げのあとの接続の案内を、実際に合わせた**: 開いたままの統合セッションの node は前の接続のままで、自動ではつながらない。`/setup`・`/start`・`docs/plugin.md` の案内と、道具の `daemon_unreachable` の次の操作に、「daemon が動いているのに届かないなら、`/mcp` で Reconnect」を足した。利用者には、道具が届かないと言われたら、daemon が動いていても、まず `/mcp` で Reconnect する、と案内する。
- **範囲違反の子が `stopIncomplete` で残る見え方の説明を足した**: 範囲違反の記録は子の状態を変えない。子が停止の途中のまま残って見えるのは、別に頼んだ停止の代行依頼（`claude stop` の実行と確認）が済んでいないため。範囲違反の失敗ではない（`plugin/skills/integrator/SKILL.md`）。

### 内部の変更

- **#159（runtime の所有）の ADR を、実装に合わせた**。PR2b（`node_spawn` の `runtime` 引数と opt-in の `allowDesktopChildren`）は実装済みだったが、ADR が「未実装」のままだった。決定ごとの実装の根拠を `.sdd/task/159/adr-implementation-gap.md` に書いた（コードの変更はない）。

### 上げ方

- plugin と配布物を 0.1.8 にして、daemon を起動し直す（`/touryou:setup`。開いたままの統合セッションは `/mcp` で Reconnect）。
- **自動承認の取り消し（`scope.extensionRevoked`）を記録したあとは、旧の daemon に戻せない**（状態のスナップショットの版は 18）。
- 設定を、リポジトリの外の祖先に置いているときは、`--config`・`TOURYOU_DAEMON_CONFIG` で指す（#312）。
- `node_spawn` で `review`・`investigate` を頼んでいる運用は、plugin のサブエージェントに替える（#289）。

## 0.1.7（2026-11-26）

### 破壊的変更（#288・#300・#301。移行の注意）

- **設定・state・作業ツリー・ログの置き場が、リポジトリ単位（`<repoRoot>/.touryou/`）になった**（#288）。`config.json`・`state/`・`worktrees/`・`logs/` を、リポジトリごとの `.touryou/` に置く。**`.touryou/` は、`<repoRoot>/.gitignore` に入れる**（daemon が、起動と `--check-config` で、`stateDir`・`worktreeRoot` が ignore 済み・未追跡かを確かめる。TouRyou は `.gitignore` を書き換えない）。`/touryou:setup` の `worktreeRoot` の推奨は `<repoRoot>/.touryou/worktrees`。
- **設定ファイルの探し方が変わった**（#296・#300）。`--config` → `TOURYOU_DAEMON_CONFIG` → 実行した場所から上へ `<dir>/.touryou/config.json`、の順（共有関数 `locateConfig`。`packages/core/src/config-locate.ts`）。**見つからないとき、旧パス `$HOME/.touryou/config.json` へは黙って戻らない**（探した場所と直し方を出して止まる）。前の置き場だけにある設定は、`touryou migrate` で移す（下）。
- **常駐の項目が、supervisor の 1 つ（Label `touryou.supervisor`）になった**（#300）。supervisor が、登録簿（`$HOME/.touryou/registry.json`）の設定ごとに daemon を起こして見張る。daemon ごとの plist（`touryou.daemon`・`touryou.daemon-<8 文字>`）は、前の形になる（`touryou launchd` は残るが、新しくは作らない）。`/touryou:service` は、supervisor 向けの操作（`status`・`restart`・`stop`・`unregister`・`uninstall`・`uninstall-all`。対象は `--config`・`--all`）になった。supervisor を止める・外しても、起こした daemon は止まらない。
- **前の置き場からの移行は `touryou migrate --yes`（`/touryou:setup` が案内する。#301）**。対象は、前の既定の設定（`$HOME/.touryou/config.json`・`$HOME/.touryou/state`・常駐 `touryou.daemon`）が指す 1 つのリポジトリだけ。「コピー → 検査 → 切り替え」の順で、**元は消さない**。(1) 前の daemon を止める（止まらなければ、コピーせずに断る）。(2) `state` をコピーする（権限を保つ。リンクは断る）。(3) 新しい設定（`stateDir` だけを新しい `state` に変える。`worktreeRoot` は前の値のまま）を、daemon と同じ検査（`--check-config`）にかける。(4) 通ったら `config.json` にして、登録簿に足し、supervisor を入れて動かし、新しい daemon が応答してから、前の常駐を外す。(5) どこかで失敗したら、作ったものだけを消し、止めた前の常駐を起動し直す（元の設定・state は変わらない）。前の常駐を外すだけが失敗したときは、新しい daemon は動いているので、戻さずに、手で外す手順を出す（終了コード 1）。別名の daemon（`launchd init --config`）は移さない。
- **`touryou launchd`（`--config` を省略したときの既定）は、前の置き場のまま**。移行したあとは、`touryou supervisor` と `/touryou:service` を使う。

### 利用者に見える変更

- **supervisor だけが常駐している環境の版上げで、同意の問いも daemon の起動し直しも行われず、古い版の daemon が動き続けるのを直した**。`plugin/scripts/install-runtime.sh` が、常駐の有無を前の形の plist（`touryou.daemon`）だけで判定していたため、`touryou.supervisor.plist` だけがあると、`RESULT: upgraded`（常駐なし）で終わっていた。supervisor の plist も常駐として数え、同意（`RESULT: need-restart-consent`）のあと、登録簿の設定を新しい版の daemon で検査してから、`supervisor stop` → `current` の付け替え → 新しい版の `supervisor apply --yes` → `supervisor restart --all` の順に行う。`apply` が失敗したら、前の版の supervisor に戻す。
- **子の起動のあと、統合の Bash が子の作業ツリーに残り、統合の道具がフックに拒否されるのを直した**。親が実行する起動のコマンドを、`cd <作業ツリー> && claude --bg …` から `(cd <作業ツリー> && claude --bg …)`（全体をサブシェルで囲む形）にした。作業ツリーが親のリポジトリの中（推奨の `<repoRoot>/.touryou/worktrees`）にあると、Claude Code が `cd` を次の呼び出しへ引き継ぎ、統合のセッションが「子の作業ツリーの中で、紐付けがない」と見なされて、`parent_report`・`inbox_fetch`・Bash が拒否されていた（0.1.6 は作業ツリーがリポジトリの外で、起きなかった）。
- **常駐を supervisor 1 つにまとめた**（#300 の前半・後半。#303・#304。#288 の設計）。常駐（launchd）の項目は supervisor の 1 つ（Label `touryou.supervisor`）になり、登録簿（`$HOME/.touryou/registry.json`）に載った設定ごとに、daemon を別のプロセスで起こして見張る（30 秒ごと）。同じ設定の daemon がすでに動いていれば起こさない（先勝ち）。起こしたのに応答しないまま落ちる設定は、30 秒から倍々（上限 15 分）で間を延ばす。supervisor を止めても、起こした daemon は止まらない。操作は `touryou supervisor run|init|apply|status|stop|restart|register|unregister|uninstall`（対象は `--config <設定>` か `--all`）。plugin の `/touryou:service` も supervisor の操作に変えた（`status`・`restart`・`stop`・`unregister`・`uninstall`・`uninstall-all`）。`/touryou:setup` の版上げは、supervisor を読み込み直し、登録簿のすべての daemon を新しい版で起こし直す（同意は 1 回）。前の形（`touryou launchd`。daemon ごとの plist）は、移行（#301）までの間だけ残る。同じ設定に両方を使うと daemon が二重に起動しようとするので、使い分ける。詳しくは `docs/launchd.md`。
- **設定の置き場を、リポジトリごとの `<repoRoot>/.touryou/` にできるようにした**（#288 の PR 1・PR 2。#293・#296）。`worktreeRoot` も `repoRoot` の内側（gitignore 済みで未追跡のとき。たとえば `<repoRoot>/.touryou/worktrees`）に置ける（`stateDir` は #218 で可）。内側の `.touryou/` は、子が、自分の作業ツリー以外を読み書きできないよう守る。設定ファイルは、`--config`・環境変数 `TOURYOU_DAEMON_CONFIG`・実行した場所から上へ探す `.touryou/config.json` の順で、全入口（`touryou`・フック・`touryou ui`・`touryou-mcp --stdio`）が同じ共有関数で決める。見つからないときは、旧パス（`$HOME/.touryou/config.json`）へ黙って戻らず、探した場所と直し方を出して止まる。詳しくは `docs/config.md`。
- **子の作業ツリーを作るときに写したファイルを記録し、回収の判定が、その記録を読むようにした**（#294 の PR 1。#299）。作業ツリーを作るとき、設定の一覧から写したファイルのパスを `<gitDir>/touryou-seeded` に残す。回収の「きれいか」の判定は、いまの一覧ではなく、この記録の分を「失われるもの」に数えない。一覧をあとから変えても、すでにある子の判定は変わらない。
- **回収した子の、範囲の拡張の頼みが、承認待ちに残り続けるのを直した**（#279・#287）。子が回収可能になる（回収・削除される）とき、その子の未決の頼みを却下として閉じ、受信箱の違反の項目も解決にする。すでに残っている古い項目は、daemon の起動時の整理と回収のときに片付く。
- **状態画面の線の札の矢印を、図形で描くようにした**（#286）。矢印（↑・↓）を文字の字形で出していたため、札の左に余白が出ていた。札の左に固定の幅の図形として描き、札の文字には入れない。
- **状態画面の見本とのずれを直した**（#283）。「受信箱の知らせ」のタブは、見本どおり、答え待ちを先に・最近のやり取りを新しい順に出す一覧にした（子の受信箱の知らせそのものは、作業ごとのカードに出る）。図の線の間隔を広げ、札が重ならないようにし、列の間を最長の札に合わせて広げた。札の地は、描いたあとに文字の実際の幅で作り直す。「全体」ボタンは、押した時点の枠の大きさで計算し直す。ヘッダーを薄くし、接続前の窓は外の窓と同じ塗り・ぼかしにした。状態の言葉に印を付けた（▶ 動いている・✓ 済んだ、答え待ちは点 3 つの吹き出し、確かめ待ちは実線の箱と点線のチェックの SVG の印。札とカードの両方）。
- **状態画面の「作業ごとのようす」に、「選んだ作業」の窓を戻した**（#283）。図の箱や一覧の「詳しく」で選んだ子のカードを、「選んだ作業」のタブに 1 枚出す（見本どおり。もう 1 つのタブは「作業の一覧」）。選んでいないときは、選び方を案内する。
- **状態画面の図の線を、見本どおりの形にした**（#283）。親の右の辺に、端子の帯（太い縦の線）と、線ごとの四角い端子を並べ、そこから線が折れて子の箱へ着く（1 本の縦線に集まる形をやめた）。札は線の真ん中に置き、右の端を子の箱の手前にそろえる。段の言葉（済んだ・送った など）は札の外側に置き、札に重ならない。「全体を見る」は枠いっぱいに拡大して中央に置く。図の＋・−は、全体ボタンと同じ青い小さなアイコン。トグルの横並び・ライトの設定窓の背景・トークン入力の窓も直した
- **状態画面の見た目の戻りを直した**（#283）。「あなたの番」の窓に、見出しの「未解決 N 件」（いまやること＋受信箱の知らせの合計）と、「判断・答え待ち」「受信箱の知らせ」の 2 つのタブを戻した（受信箱の知らせの欄は、見本どおり「答え待ちと最近のやり取り」の一覧）。900px 以上の図の盤は、窓の残りの高さいっぱいに広がり、図が枠に収まるようにした（枠の高さを図に合わせて決めるのは、狭い画面だけ）。「全体を見る」は、文字をやめて青い小さなアイコンのボタンにした（名前は `aria-label`・`title`）。
- **状態画面の「やり取り」の窓の上下の場所を詰めた**（#281）。「図／一覧」と、止めた・済んだ子の表示のスイッチは、同じ高さの丸薬にそろえた。スイッチは文言をやめ、目のアイコン（隠している＝斜線つき、表示している＝斜線なし）だけにした。ホバーとフォーカスでツールチップ（「止めた・済んだ子を表示する」「…を隠す」）を出し、名前は `aria-label`、状態は `role="switch"`・`aria-checked` で伝える（日本語・英語）。窓の上にあった説明文は、図の下の小さな文にした。凡例は、折りたたみにして丸薬をやめ、詰めて並べた。
- **状態画面の指摘（#274）を直した**。左上の題を、リポジトリ名（作業ツリーのディレクトリ名。ブラウザの題にも使う）にした。狭い画面の下のタブに、アイコンを付けた。図と一覧の両方に「止めた・済んだ子を隠す／表示する」のボタンを置き、既定は隠す（保存の欄は `showFinished`。以前の `hideFinished` は読まない）。一覧は、隠した件数を出す。設定の「子の権限の規則」は、daemon が返す規則の一覧を読み取りで見せる（秘密の値は出さない）。プレビューの見本にも規則を足した。
- **状態画面の背景に、製図用紙と大工道具が漂う動く絵を入れた**（#254 の段階 5。#236）。窓の後ろに全面で出て、窓のぼかしが背景に効いて見える。明るい画面・暗い画面のどちらにも合う。「動きを止める」・OS の「視差効果を減らす」・ブラウザが WebGL を使えないとき・タブが見えていないときは、絵を描かず、ふつうの背景色のままにする。背景は操作や読み上げの邪魔をしない。
- **状態画面の読み方の文を直した**（#254 の段階 5）。関係図の縁の光は「新しい 6 つまで」と凡例に出す。流星と光が出ない場合の注意書きは、凡例の項目から分けて末尾に出す。縁の光は、流星と同じく、最後の動きが新しい子から選ぶ。下のタブの件数の読み上げを、「あなたの番」の窓の「すること N 件」と同じ言い方にそろえた。
- **状態画面の関係図に、流星・火花・縁の光を入れた**（#254 の段階 4。#236）。あなたの答え待ちの上りの線には強い流星と火花を、まだ届いていない下りの線には弱い流星を流す。答え待ち・失敗の子の箱は、縁がゆっくり光る。前にあった彗星は、この流星に置き換えた。「動きを止める」と OS の「視差効果を減らす」では、流星・火花・光のどれも出さない。凡例に、流星・縁の光・動きを止めるときの説明を足した（日本語・英語）。
- **状態画面の関係図を、確定したモックの見た目に作り直した**（#254 の段階 3。#236）。線は、送ったがまだ届いていないものを破線、届いたか分からないものを点線で出す。箱は、左の帯と縁の色で状態（動いている・答え待ち・止まっているかも・失敗）が分かり、済んだ子は薄くなる。箱にキーボードの焦点が来ると、縁が青くなる。凡例は丸薬の形にし、線の見方（届いた・送ったが、まだ届いていない・届いたか分からない）を足した（日本語・英語）。
- **紐付けが切れた子の案内の文をそろえた**（#264）。状態画面のカード（CLI・Desktop・runtime 不明・知らせの接続が途切れた子・止まっているかもの子）から内部の道具名（`node_bindCode`）を外し、「しばらくたっても」を「10 分たっても」（子の mcp の自動の結び直しの間隔の上限 10 分）にした。CLI の子のカードは、自動で直らないとき、カードの「開き方」にある `claude attach` を実行するよう案内し、紐付けが切れた・途切れた CLI の子は「開き方」の欄を開いて出す。知らせの接続が途切れた子の文は runtime（CLI・Desktop・不明）ごとに分けた。「トークンの期限が切れた（発行から時間がたった）」の知らせにも、利用者に確かめる手順と `claude attach` の案内を足した。言葉は「紐付け（が切れる）」「つなぎ直す」にそろえた（受信箱の知らせ・integrator の skill・docs も同じ）。統合の Claude が読む受信箱の知らせには、呼ぶ道具の名前を今までどおり残す。動作は変えていない。
- **状態画面を 3 つの窓（あなたの番・やり取り・作業ごとのようす）に組み直した**（#254 の段階 2。#236）。1280px 以上は 3 列、900〜1279px は左に「あなたの番」・右に図（上）と作業（下）で、画面全体はスクロールせず窓の中だけスクロールする。899px 以下は 1 列で、下のタブ（あなたの番・やり取りと作業）で切り替える。開いたときはいつも「あなたの番」から始まり、データが更新されても、選んだタブは変わらない。承認・確認・知らせが同時に出ても、それぞれの中だけスクロールし、ほかの欄はつぶれない。高さの低い横長の画面では、画面全体がスクロールする。一覧の「詳しく」は、狭い画面ではカードのあるタブへ切り替えてから移る。文は日本語と英語の両方。
- **子が指示を受け取ったことを、指示のハッシュ値（復唱）で親が確かめられるようにした**（#261）。子の MCP が、記録された本文を正規化（改行の統一・行末の空白の除去）して SHA-256 の先頭 16 桁を求め、`inbox_fetch` の受け取りの知らせ（`child.inbox` の `ackThrough`）に添える。新しい道具は足しておらず、子の AI はハッシュ値を計算しない。daemon は記録した本文から求めた値と照合し（core の純粋関数 `judgeEcho`）、食い違えば受信箱に「食い違い」を出す（自動の再送はしない）。復唱が `cliWatch.echoMinutes`（既定 5 分、1〜1440）以内に返らない指示は「復唱が返らない」として指示ごとに 1 回出し、`unreadMinutes` 以下のときは既存の「読まれていない指示」の知らせを兼ねる（重ねない）。復唱は「最後の動き」（#195）にも idle の時計（#189）にも数えない。保存データの版（`SCHEMA_VERSION`）は上げていない: 新しい記録の種類は足さず、`node.instructionDelivered` に任意項目 `echo` を足しただけで、古い記録も古い daemon も読める。古い MCP の子は復唱を添えないので、受け取った指示に「復唱が返らない」が出る。詳しくは `docs/config.md`、理由は `.sdd/adr/touryou-261-prompt-order-telegraph.md`。
- **根の範囲に収まらない範囲拡張の依頼を、承認の画面に出す前に断るようにした**（#249）。`scope_extend` は、承認しても必ず `scopeNotSubset` などで失敗する依頼（親の範囲・根の範囲に収まらず「上限にも足して承認」でも通せない、deny に当たる）を、記録せずに理由つきで返す。コマンドは、許可に近い形があれば「近い許可コマンド: bash scripts/fetch-actionlint」のように頼み直す形を添える（`scope_decide` の失敗にも同じ文）。人間が「上限にも足して承認」で通せる依頼は、今までどおり画面に出る。前方一致の規則は変えていない。
- **再生成できる ignored のファイル（Renga の actionlint のバイナリなど）を、新しい作業ツリーに置く手順を整えた**（#250）。既存の `.claude/touryou-worktree-files.json` で足りると確かめ（新しい設定・コマンドは足していない）、コピーを APFS のクローンにして（できなければ通常のコピー）、丸ごと gitignore のディレクトリの中の一覧のファイルも、回収の「きれいか」の判定から外れるようにした（`dir/` にまとまって出る形だと、一覧にあっても「きれいでない」になる場合があった）。手順は `docs/plugin.md`。
- **別の daemon につなぐ MCP を、設定ごとの名前（`touryou-<名前>`）・`--config` 固定で登録できるようにした**（#224）。`touryou launchd init --config <設定> [--name <名前>]` が、`claude mcp add touryou-<名前> -- …/touryou-mcp --stdio --config <設定>` の命令を「【MCP を登録する】」に出す（実行はしない）。既定の設定の daemon と、plugin の `node` の経路は変わらない。統合セッションの `whoami` の `daemon.repoRoot`・`daemonId` で、つながった daemon を確かめられる（子には出さない）。理由は `.sdd/adr/touryou-224-mcp-per-daemon.md`、使い方は `docs/launchd.md`。
- **状態画面の失敗の帯を、表示言語（日本語・英語）に合わせた**（#141）。daemon は失敗の種類と値（msg）も返し、英語の画面では日英の表から文を作る。CLI・skill・MCP が読む日本語の cause は変えていない。
- **状態画面のヘッダーに、どの daemon の画面かを出した**（#197）。複数の daemon を使うときに見分けられる。`touryou launchd status --json` を足した。
- **`stateDir` を `repoRoot` の内側に置けるようにした**（#218）。起動のとき（`touryou-daemon --check-config` も同じ）に、git で ignore 済みかつ未追跡と確かめられたときだけ許し、そうでなければ `invalidConfig` で直し方を出す。`worktreeRoot` は今までどおり `repoRoot` の内側に置けない。詳しくは `docs/config.md`「置き場の重なりの検査」。
- **木の深さの上限を足した**（#168 PR4）。`node_spawn`・`node_adopt` は、深さが `maxTreeDepth`（既定 3。設定で 2〜10）以上になるノードを、理由と直し方を添えて `depthExceeded` で断る。変えたら daemon を起動し直す（`docs/config.md`）。
- **`node_spawn` に `runtime` 引数（`cli`・`desktop`）を足した**（#159 PR2b）。設定 `allowDesktopChildren: true`（既定は false）の木だけ、CLI の子と Desktop の子を 1 つの木に混ぜられる。有効にした木では、取り消せない操作（`touryou purge` など）の確認に、端末つきの daemon が要る（launchd 経由では `confirmationUnavailable`）。既定の木と、`runtime` を省略した `node_spawn` の挙動は変わらない。
- **サブ統括（統合ノード）を `node_stop` すると、配下の動作中の子を先に停止の依頼に載せるようにした**（#168 PR5）。子の停止が確認されてから、サブ統括自身のセッションを止める。上限（既定 10 分）までに確認できないときは、サブ統括が `stopIncomplete` になり、子の ID と状態を理由に root の受信箱へ出す。done の子は止めない。
- **状態画面の関係図で、サブ統括の箱に配下の件数と「あなたの答え」の件数を出した**（#168 PR6）。受信箱の digest は「サブ統括の要約」と表示する。
- **サブ統括の使い方を、`integrator` の skill と `docs/plugin.md` に書いた**（#168 PR7）。立て方・サブ統括の道具・連動停止・深さの上限。サブ統括の起動の指示の文は、integrator の skill に従うよう指す文にした。
- **子が MCP ツールを頼めるようにした**（#194 PR3）。`scope_extend` の `kind: mcp`（値は `mcp__<サーバー>__<道具>` の完全な名前）で頼み、人間（または親）が承認すると、フックが明示の許可を返して使える（CLI の子だけ）。承認は「そのツールを、どんな引数でも使ってよい」と同じ意味で、状態画面の承認カードにもそう出る。サーバー全体（`mcp__<サーバー>`）と touryou 自身の道具は頼めない。上限は config.json の `permissions.allow` の MCP ツールで、`permissions.deny` に当たるものは承認も許可もされない。`permissions.ask` に当たるものは、統合ノードの判定（`scope_decide`）では承認できず、人間（状態画面）だけが承認できる。使えない MCP ツールの拒否の文に、頼み方と上限にある MCP ツールの名前（最大 20 件）が出る。**この種類のイベントを書き始めたあとは、旧の daemon（〜0.1.6）に戻せない**（スナップショットの版を 15 に上げた）。詳しくは `docs/config.md`・`docs/plugin.md`。
- **実行中に権限の規則を変えられるようにした**（#194 PR4。人間だけの操作）。`touryou config reload`（`policy.ruleChange`・`config.reload`）で、設定ファイルの `rootScope`・`permissions`・`autoApprove` だけを、daemon を起動し直さずに読み込み直す（全部通ったときだけ入れ替える。再起動が要る項目は反映せず、名前を知らせる。子の範囲は縮めない）。`touryou policy add|remove` で、実行中の allow・deny・ask の規則を足し引きする（`policy.ruleChanged` として記録し、再起動しても残る。deny がいつも最優先で、次のフックから効く）。`touryou scope decide … --also-limit` で、MCP ツールを承認しながら、上限にも足せる。スナップショットを版 16 に上げた（古い版は記録から作り直す。古い daemon に戻すことはできない）。
- **状態画面で、実行中の権限の規則を扱えるようにした**（#194 の画面）。MCP ツールの承認カードに「上限にも足して承認」を足した（deny に当たるものは承認系のボタンを無効にして理由を出し、ask に当たるものは人間だけが承認できると出す）。設定の窓に、「設定を読み込み直す」（反映できた項目・再起動が要る項目・はみ出した子を出す）と、実行中の規則の一覧（設定由来と実行中に足したものを分ける）・追加・削除を足した。文は日本語と英語の両方。
- **回収の事前確認で「回収できない」と出たときの理由と、満たす手順を書いた**（#235）。`integrator` の skill に、`unmet` の理由 10 種類ごとの意味と次の操作の表と、事実が取れないとき（`factsMissing`）の手順を足した。`docs/reclaim-loss.md` にも同じ内容を足した（コードは変えていない）。
- **統合済みの子の作業ツリーとブランチを、一括で回収できるようにした**（#234。人間だけの操作）。`touryou reclaim-merged` が、回収できる verified の子（祖先判定が通り、作業ツリーがきれいで、プロセスがないもの）を、配下から先に 1 件ずつ回収する。先に対象の一覧と digest を見せ、確認のあとに実行する（一覧と実行のあいだに対象か先端が変わったら、何も消さずに止まる）。強制は使わない。スカッシュマージされた子は、まだ対象にならない（#239 で扱う）。
- **受理済み（verified）の子も、人が破棄を判断して回収できるようにした**（#239 PR②。人間だけの操作）。`touryou reclaim <nodeId>` が、verified の子にも使える（`node.reclaimInstruct` が verified を受け、停止した子と同じ形で破棄の判断を記録する。先端の保管と照合も同じ）。作業ツリー・ブランチ・登録のどれもない verified の子（実体のないもの）は、先端なし（`noTip`）の判断で閉じられる。判断のない verified は、これまでどおり「統合済み・きれい」を要する。一括の回収（`touryou reclaim-merged`）は、配下に破棄の判断をした子がいるものを対象にせず（`discardRequired`）、強制を使わない。
- **スカッシュ・リベースでマージした子も、「統合済みの証拠」で一括回収の対象にできるようにした**（#239 PR①。人間だけの操作）。マージ済みの PR（親のブランチへマージ・フォークでない）の head が子の先端と一致する（`touryou reclaim-merged` が `gh` で探し、`--yes --expect <digest>` で実行したときに記録する）か、人が `touryou reclaim <nodeId> --merged-as <PR番号または完全な SHA>` で宣言すると、`node.mergeEvidenceRecorded` として記録される（AI・子は作れない）。先端が動くと証拠は無効になる。証拠で消すときは、先端を `refs/touryou/discarded/` に保管し、保管した先端が証拠と一致することを確かめてから、古い値の検査つきの `git update-ref -d` で消す（`--force`・`-D` は使わない）。保存データの版を 17 に上げた。
- **一括回収の一覧に、統合済みの根拠と証拠の PR 番号・先端を出すようにした**（#239 PR③）。`touryou reclaim-merged` の表に `mergedBy`（`ancestor`＝祖先判定、`evidence`＝証拠）の列を足し、証拠の行には PR 番号と先端の先頭 12 桁を出す（パス・トークンは出さない）。照合の値（digest）に証拠の先端が入るので、根拠が変わると、何も消さずに止まる。実体のない（gone）verified は一括の対象にしない。
- **子が、作業ツリーの中のファイルを `tail`・`head`・`wc`・`cat` で読めるようにした**（#194 PR5 のうち、読み取り専用の表の拡張だけ。自動承認は含まない）。フックが範囲によらず許す形に、`tail -n <数> <ファイル>`・`head -n <数> <ファイル>`・`wc -l <ファイル>`・`cat <ファイル>` を足した。許す旗は表で決め（`tail -f`・長いオプション・標準入力・`|` の直後のファイル読みは断る）、パスは `find`・`grep` と同じ検査（作業ツリーの外・リンクの脱出・禁じる場所・`.git`・`stateDir`）を通す。`autoApprove` には、まだ書けない（`docs/config.md`）。
- **手の空いた CLI の子の紐付けが外れたとき、子の MCP が自分で結び直すようにした**（#255 案 1-A）。以前は、人が `claude attach` で子を開いて `child_bind` を打たないと戻らなかった。子の MCP は、紐付け待ちのあいだ、最初の起動のとき（コードのファイルがなく、印とセッションの id があるときだけ）と、60 秒から倍々で最大 10 分の間隔の定期（429 のときは、すぐ最大の間隔の 10 分まで待つ）で、コードなしの結び直しを試す。コードのファイルが現れたら、それを一度だけ使う（検査は `child_bind` と同じ `bind-code-file.ts`）。daemon が断った内容のコードのファイル（使用済み・期限切れ・別の daemon のコードなど。`bind_daemon_mismatch` も含む）が残っていても、結び直せる状態なら、コードなしの結び直しを試す。結び直せたら、知らせの購読を張り直し、子の受信箱に固定の 1 行を 1 回だけ書いて子を起こす。daemon 側の紐付けの条件（セッション・作業ツリー・ノード ID の一致）は変えていない。
- **自動で直らないときは、統合の Claude が利用者に確かめてから、紐付けのコードを出し直すようにした**（#255 案 2-A）。受信箱の知らせ・状態画面のカード・`integrator` の skill・`docs/plugin.md` の文を、「統合の Claude が、子をつなぎ直してよいか、あなたに確かめる。承認すると、子が自動でつなぎ直す」に改めた（利用者がコマンドを打つ必要はない。質問の文に内部の道具の名前は出さない）。しばらくたっても直らないときの、利用者の次の操作（ターミナルで `claude attach` を実行して、子のセッションを開き直す）も、カード・知らせ・`integrator` の skill に書いた。新しい道具は足していない。

### 直したこと

- 子のフックが、daemon に一時的に届かないだけで止まらないようにした。印のある作業ツリーの PreToolUse に限り、窓口が分からないとき・fetch の失敗のときだけ 1 回再試行する（待ちは 0.3 秒。最悪でも hooks.json の timeout 10 秒の内側）。daemon が応答して拒んだとき（200 以外・deny）は再試行しない。届かないときは、これまでどおり拒む。拒否の文は原因（窓口・接続・時間切れ）ごとに分け、「数十秒あけて 1 回だけ再試行する」と出す。1 回の fetch の時間切れは 2 秒から 4 秒にした（印のないセッションで daemon が固まったときの待ちも、最大 4 秒になる）。
- 手で開いた CLI の子で、`child_bind` のあとに hook が 401 になるのを直した。bind（コードでも、コードなしの結び直しでも）では、フック専用のトークンを無効にしない（止めて再開・失効では今までどおり無効。#223）。
- 取り下げの知らせが、英語の画面でも英語で出る（#202）。閉じた判断の失敗文を、理由ごとの表にまとめた（#202）。
- 「止まっているかも」の案内は、番号が分かるとき、番号の形の `claude attach` だけを出す（#205）。
- launchd の複数 daemon の積み残しを直した（#197）。apply・uninstall の失敗の案内に対象（`--config`・`--others`）を含める。`--config` の stop・status は stateDir を読めなくても動く。`init --others` は一時ファイルに書いてからまとめて置き換える。
- 指示は、子が受け取った時刻だけを「最後の動き」に数える。送っただけでは「止まっているかも」の知らせを消さない（#201）。
- 止める途中の子（stopping・stopIncomplete）に「切れた」カードを出さない（#198）。
- `maxTreeDepth` の拒否の文を実態に合わせた（#168）。深さが上限以上のノードを断る。2 だと、根の直下のサブ統括までで、サブ統括の下の子は作れない。
- 切れる前の知らせの再試行で、残りの分だけ違う requestIdConflict を記録済みとして扱う（#198）。解決済みの切れる前の前置きを、受け取っていない子に見せない（#198）。
- 切れる前の知らせは、いま使って延びる先（いま + bindIdle）の先に絶対の期限があるときだけ出す（#198）。
- 実物の git を使う daemon の試験の時間切れを 30 秒に延ばした（#201）。
- 受信箱を「最後の動き」に数えない理由と、切れる前の知らせの境を `docs/plugin.md` に明記した（#198・#201・#208）。
- `config reload`・`policy add|remove`・`scope decide --also-limit` の直し（#194 PR4 のレビューの指摘）。すでに承認した依頼への再承認で「上限にも足した」と出ていたのを、足していないと分かる形にした。「上限にも足して承認」の規則を、記録する前に長さと形で検査し、断るようにした（承認の記録ごと失敗しない）。設定の読み込みの失敗の文からパスを外し、規則の本文は受信箱・応答に長く出さない。設定ファイル由来の規則を `policy remove` したときは、設定ファイルを直して `config reload` と案内する。
- 実行中の権限の規則の知らせから、規則の本文を外した（#194 の画面のレビューの指摘）。受信箱の知らせは、規則の種類（Bash・Edit・mcp・other）と足した・外したの別だけを出す（規則の本文は、人間の状態画面にだけ出る）。「上限にも足して承認」は、規則に表せて上限に足せる依頼にだけ出し、command の注意文は「同じ書き出しで始まるコマンドすべて」と、足される規則の本文を示す。規則の入力欄は、日本語の変換中の Enter で確認の窓を開かない。

### 内部の変更

- core に、サブ統括（#168）の土台を足した: `INTEGRATOR_MCP_TOOL_NAMES`・`MCP_TOOL_NAMES_BY_ROLE`・`DEFAULT_MAX_TREE_DEPTH`（3）と、`validateTree` の深さ検査（`depthExceeded`。`maxTreeDepth` を渡したときだけ）（#168 PR1）。
- 採用した子（`node_adopt`）を runtime 属性で扱い、起動の報告がなくても止まり検知・見張り・画面の開き方・安全面の対象にする（#159 PR1）。runtime の記録がない古い採用の子は不明扱い。
- 権限の規則（`Bash(...)`・`Edit(...)`・`mcp__...`）の解析・照合・判定（deny > ask > allow）を core に追加した。Scope に `allowedMcpTools`（省略可）を足した。挙動は変わらない（#194 PR1）。
- daemon の compose が、子ごとの runtime（cli／desktop）で振り分けるようになった。単一 runtime の木の挙動は変わらない。runtime の記録がない子は、設定 `childRuntime` に従う（#159 PR2a）。
- サブ統括（統合ノードの子の統合ノード）の紐付けを足した: bind コードの引き換えと再紐付けが、ノードのロールに従って統合トークンを発行する。CLI の木のみ。bind コードは直接の親か人間が発行し、根は発行できない（#168 PR2）。
- config に `permissions`（allow・deny・ask）と `autoApprove` を足した（任意）。解析できない規則・上限の外の自動承認・読み取り専用でない自動承認は、起動時に理由つきで拒否する。判定にはまだつながらない（#194 PR2）。旧の daemon は新しい項目を未知のキーとして拒否するので、戻すときは消す（`docs/config.md`）。
- サブ統括の許可とフックを足した（#168 PR3）。統合ロールに、子の操作（`report_progress`・`report_decision`・`decision_withdraw`・`report_outOfScope`・`report_done`・`scope_extend` と、子の受信箱の `child_inbox`）を足し、サブ統括が自分の親へ完了・範囲の拡張を報告できるようにした（親を持たない根は拒否）。フックの自分の MCP の道具の許可と、起動時の許可の一覧を、ノードのロールで切り替える（サブ統括は `node_spawn` などの統合の道具を使える。範囲・禁じる場所の判定は同じ）。mcp の `child_bind` は、紐付け後に `whoami` のロールで道具の一覧を切り替える。ADR は `.sdd/adr/touryou-168-*.md`。
- 設計の下書きを足した（#292・#295）。#288（リポジトリ単位の置き場と常駐の 1 項目化）は `.sdd/task/288/design-draft.md`、#294 は `.sdd/task/294/design-draft.md`。
- git の挙動の試験を足した（#298。#294 の PR 0）。ファイルの一覧を git だけで照合する案が、git の挙動として成り立つかを確かめる試験で、動作は変えていない。
- 人の判断が要る issue を、クリックで答えられる形に整える調査担当 `decision-investigator` を足した（#297。`.claude/agents/decision-investigator.md`）。
- UI・UX のレビュー係を、常駐のセッションから、サブエージェント `ui-reviewer`・`ux-reviewer` に移した（#302。`.claude/agents/`）。製品の動作は変えていない。
- ボード係の skill（`board-updator`）を、SkillEvaluator の指摘に沿って直し、評価の試験（`evals/evals.json`）を足した（#306）。製品の動作は変えていない。
- AI-SDD の `sdd-workflow` plugin を、このリポジトリの project scope で有効にした（#307。`.claude/settings.json`）。製品の動作は変えていない。
- #159 PR2b の専用の試験を足した: opt-in の木の取り消せない操作の確認ゲート（`confirmationRequired`・`confirmationUnavailable`）と、CLI・Desktop の混在の compose。discarded-drop の compose 経由と、CLI の子の bind までの hook の試験は未達。

### 注意

- 取り下げ（`decision.withdrawn`）を記録した daemon の記録は、古い版では再生に失敗する。

### 上げ方

v0.1.6 を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕。v0.1.6 の節の「上げ方」と同じ流れ）。

1. plugin を上げる（`claude plugin marketplace update touryou` → `claude plugin update touryou@touryou --scope user`）。公開の直後は、marketplace の反映（自動の PR のマージと `marketplace-v0.1.7` の tag 付け）が済むまで、`already at the latest version` と出て更新が見えないことがある。
2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.7 に入れ替わる）。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える。**前の置き場（`$HOME/.touryou/config.json`）に設定があるときは、`/touryou:setup` が、リポジトリの `.touryou/` への移行（`touryou migrate`）を案内する**。先に、`<repoRoot>/.gitignore` に `.touryou/` を足しておく。移行のあとは、常駐が supervisor の 1 つになる（ログイン項目の `TouRyou` は 1 項目のまま）。
4. 上げる前から開いている統合セッションは、`/mcp` で `plugin:touryou:node` を Reconnect し、`/touryou:start` で接続を確かめる。
5. 状態画面は、`/touryou:ui` で開き直す。
6. サブ統括（#168）を使うときは、daemon が v0.1.7 に入れ替わったあとに、統合ノードの子を作る。v0.1.6 の daemon は、統合ノードの子の紐付けを断る。

## 0.1.6（2026-11-22）

### 利用者に見える変更

- **複数の daemon を扱えるようになった**（#165。#161 の案 B の残り）。root ごとに daemon を分ける運用で、常駐・版上げ・状態画面が、設定ごとの daemon を扱える。次の 4 点。(1) 設定ごとに別の daemon を常駐できる（`touryou launchd init|apply|status|restart|stop|uninstall` に `--config <絶対パス>`、分けた daemon すべてを対象にする `--others`）。(2) 状態画面は `touryou ui --list` で一覧を出し、`touryou ui --config <設定>` で選べる（複数あるときの既定は、実行した場所が `repoRoot`・`worktreeRoot` の中にあるもの。開いた設定のパスを出力に出す）。(3) 版上げ（`/setup` の `--restart-daemon`）は、ほかのリポジトリ用に分けた daemon も止めて起動し直す。(4) **引数なしの使い方は変わらない**（単一の root の利用者は、何も変えなくてよい）。plugin の `/setup`・`/service`・`/ui`・`/start`・`/status` の文面は、複数の daemon から対象を選べる。運用手順と、できないことは `docs/launchd.md` の「複数の daemon を常駐させる」。
- **`claude attach` で子の画面を開いたあとも、CLI の子が人の手間なしに紐付け直せるようにした**（#145。案 B）: mcp がつなぎ直されてトークンが消えても、子が `child_bind` を引数なしで呼ぶと、新しい mcp がセッションの ID・作業ツリー・ノードの ID を送り、daemon が、記録にあるそのノードの値と全部合い、今も有効な紐付けのトークンを持つときだけ、トークンを出し直す（`POST /v1/bind` の `bindCode` なし。CLI の木だけ。Desktop は断る）。合わなければ、これまでの案内（親に `node_bindCode` を頼む）に落ちる。**守りが弱くなる所**: session_id は秘密でないので、同じユーザーの別のプロセスが、ノード ID・session_id・作業ツリーを知っていれば、その子のトークンを取れる（本物の子は 401 で紐付け待ちに戻り、気づける）。期限は延ばさない（使わなければ 1 時間・発行から 24 時間）。attach のあとも session_id が同じかは実機で未確認（`docs/manual-verification-checklist.md` の A4-3）。決定は `.sdd/adr/touryou.md`、仕組みと弱くなる点は `docs/plugin.md`。
- **子ごとの runtime（CLI か Desktop か）を記録し、状態画面のカードに、開き方と安全面の違いの注記を出すようにした（#159 の土台）**: `node.created` に `runtime`（`"cli"` | `"desktop"`）を記録する。値は、daemon の設定 `childRuntime` と同じ（木全体で 1 つの設定のまま）。状態画面の子のカードに、runtime の札と、折りたたみの「開き方」（CLI は `claude attach <ノード ID>`、Desktop は Claude デスクトップアプリ）と、安全面の違い（CLI は FR_014 のフックが範囲外を拒む。Desktop は FR_014 が効かず、daemon のトークンのファイルを読めうる）を出す。**動きは変えない**（runtime で配り先を分けない）。`runtime` のない古い記録もそのまま読め、そのノードには札を出さない（古い記録でも、CLI の子の印〔#136〕があるノードは CLI と出す）。`runtime` が `"cli"`・`"desktop"` 以外の `node.created` は、記録の不正として弾く。子ごとに runtime を混ぜること・あとから紐付けることは、0.1.7 に回し、#159 に残す。
- **人が、状態画面と CLI から、受信箱の済んだ項目を片付けられるようにした**（#99）: 進み具合・完了・お知らせを片付けられる（判断・違反・停止未完了・失敗は片付けられない）。片付けた項目は「要対応」の数に入らず、記録に残り、「戻す」で未解決に戻せる。状態画面は、項目ごとの「片付ける」と、子ごとのまとめて片付けるボタン、たたんだ「片付けた項目」の欄。CLI は `touryou inbox resolve <項目 ID>…`・`touryou inbox reopen <項目 ID>…`（くわしくは `docs/cli.md`）。
- **すでにある作業ツリーと、そこで動くセッションを、あとから子として採用できるようにした**（#163）: CLI の木だけで、統合の Claude が手順を進める。以下は条件・記録・互換の細目（内部の名前を含む）。統合ノードの新しい道具 `node_adopt`（操作 `node.adopt`）が、手で作った作業ツリーを調べて、木の子として登録する（CLI の木だけ）。採用の条件は、登録済みの作業ツリー・主や親の作業ツリーでない・ブランチが付いている（指定した `branch` と同じ・親と別・上流が親のブランチ）・すでに別の子の作業ツリーでない。満たさないときは、何も変えずに、原因（`cause`）と次の操作（`nextActions`）を返す。範囲は、`node_spawn` と同じく親の範囲に収まること（`scopeNotSubset`）。成功すると、`nodeId` と、セッションの人に伝える `instruction`（`/mcp` の Reconnect → `child_bind` を引数なしで → 受信箱は自分で読む）が返る。同じ `requestId` の再送は、同じ結果（`duplicate: true`）を返す。手順は、新しい skill `/touryou:adopt` と `touryou:child`・`touryou:integrator` に書いた。
  - 記録: 採用は、新しいイベント `node.adopted`（作業ツリー・ブランチ・セッション参照）と、`node.created`（範囲を含む）、`node.stateChanged` を 1 回で追記する。誰が（イベントの actor）・どの作業ツリーを・どの範囲で採用したかが残る。
  - 回収（`node_reclaim`）は、採用した作業ツリーとブランチを**消さない**。子の印と紐付けのコードを外すだけ。未コミットの変更がある作業ツリーも採用できる（結果の `dirty` が真になる）。
  - **互換性**: `node.adopted` を含むログは、この版より古い daemon では読み直せない。採用を使ったあとは、daemon を古い版へ戻さない（状態の版 `STATE_VERSION` は変えていない）。人間（CLI の `touryou`）には、`node.adopt` を足していない。統合ノードの MCP からだけ使える。
- **統合が受信箱の項目を受け取ったことを記録し、子 → 親のやり取りの「届いた」を状態画面に出すようにした**（#102）: 統合の `inbox_fetch` が、応答に載せた項目の ID を daemon に知らせ（`inbox.fetch` の `ackItemIds`。mcp が自動で返すので、統合の読み方の決まりには頼らない）、daemon が項目ごとに `inbox.acknowledged`（受け取った者・時刻つき。最初の 1 回だけを残す。daemon を起動し直しても保たれる）を記録する。子の報告・完了の報告・判断の頼み・範囲の頼みは、統合が受け取ると、状態画面で「届いた・返事を待っている」の段になり、「届いたかは分からない」の印が外れる。受け取りを返さない統合（古い plugin・古い daemon の組み合わせ）では、これまでどおり「届いたかは分からない」。件数で切った応答の、載せなかった項目は、受け取ったことにしない。人間の `touryou inbox` は、受け取りに数えない。
- **状態画面のやり取りの図の箱を、ボタンとして読み上げるようにした**: 箱に「ボタン」の役割を付けた（これまでも Tab で移り、Enter・Space で押せた）。押すと、その子のカードへ移る。
- **状態画面が、変わったことを読み上げるようにした**: スクリーンリーダーで、「あなたの答え待ちが増えた」「失敗した作業が増えた」「daemon との接続が切れた」の 3 つだけを知らせる。答え待ちと失敗は、数が増えたときに読む（減ったとき・同じときは読まない）。ほかの変化では読み上げない。日本語と英語の両方。
- **スマホの幅で、小さいボタンを押しやすくした**: スマホの幅のとき、「写す」・設定の歯車・図の拡大縮小などのボタンの高さを 44px 以上にした。設定の窓の切り替えのボタン（`.seg button`）は、幅も 44px 以上にした。
- **状態画面の関係図で、線の上を走る丸い玉を、彗星のようなグラデーションの光に変えた**（#169）: 線そのものにグラデーションをかけて走らせる（頭が最も明るく、尾が線の形に沿って薄れる。折れ線・曲線でも尾が線から外れない。出る線は、これまでの玉と同じ「送った」段の線だけ。線の破線・点線・実線は変えていない）。
- **OS の「視差効果を減らす」（「動きを減らす」）のとき、図の上を動く彗星を隠すようにした**（#157）: 線の流れは止まり、彗星も出さない。線と箱の色・文字だけで状態が読める。設定の窓の「動きを止める」でも同じ。
- **統合ノードの `whoami` に、daemon の場所と識別子を足した**（#164）: 統合セッションが、いまつながっている daemon がどれかを確かめられるようにするため、`GET /v1/whoami` と MCP の `whoami` の結果に、統合ノードにだけ `daemon: { rootCwd, repoRoot, daemonId }` が付く（`daemonId` は `docs/daemon-identity.md` の識別子）。子・人間には出さない。
- **終わった作業のカードで、受け入れた子の回収できない理由と、取れる手を見られるようにした**（#160）: 「この子への操作」に「回収できるか確かめる…」を足した（読み取りだけ）。満たしていない条件・原因のプロセスと、dirty・プロセスが動いている・プロセスを調べられない（processesUnknown）・作業ツリーの情報を確かめられないときの取れる手を出す。日本語と英語の両方。
- **状態画面の「N 分前」が、画面を描き直さなくても進むようにした**（#204）: 「最後の動き」・やり取りの図の「N 分前」を、基準の時刻から計算し直す（15 秒ごと。背面のタブから前面に戻った瞬間と、ウィンドウに戻った瞬間にも計算し直す）。これまでは、次に画面が描き直されるまで古い表示のままだった。
- **状態画面のやり取りの図で、止めた・済んだ子を隠せるようにした**（#206）: 図の上に「止めた・済んだ子を隠す」の切り替えを足した。隠した子の数は図に出る。選びは、ブラウザの設定（`touryou.ui.settings` の `hideFinished`）に残る。既定は、隠さない。
- **紐付けが外れているかもしれない CLI の子を、daemon が見つけて親に知らせるようにした**（#209）: 有効な紐付けのトークンがあるのに、知らせを受け取る接続（購読）が `cliWatch.unsubscribedMinutes`（既定 15 分）続けてない running・waiting の子を、親の受信箱に 1 回だけ出す。状態画面のカードにも、札（「紐付けの接続が途切れているかも」）と次の操作を出す。親は、子へ `node_send` で「`child_bind` を引数なしで呼んで」と送る（トークンが切れた知らせも出ているときは、先に `node_bindCode`）。購読が戻る・結び直す・トークンが切れる・子が止まると解決になる。検出は読み取りだけで、紐付けの条件・権限は変えない。**限界**: 購読のない、いま作業をしていない（手の空いた）子は、`node_send` だけでは起きないことがある（コードから読んだ結論で、実機では未確認）。そのときは、人が `claude attach` で子を開き、同じ 1 行を打つ（`docs/plugin.md`）。

### 直したこと

- **取り下げた判断が、「届かない」と数えられていた**（#207）: `tree_list` と `touryou tree`（表の `pendingDecision` 列と、「止まった子の未回答の判断」の行）で、出した子が取り下げた判断（#196）まで「N（届かない）」に数えていた。取り下げた判断は、もう要らないもので、届かなかったものではないので、数えない。破棄を決めた子の、答えが届かない判断は、これまでどおり数える。数え方は daemon（`tree.list`）で決め、CLI は、その値を出すだけ。状態画面の判断の一覧は、もともと取り下げた判断を載せないので、変えていない。
- **子の紐付けのトークンが、使われずに切れても、状態画面に出ず、切れる前の知らせもなかった**（#189）: 3 つを直した。(1) **切れそうなときの知らせ**: 使われないまま切れる少し前（既定は 10 分前。`bindIdle` が 20 分より短いときは出さない）に、1 回だけ、親の受信箱と子に知らせる。子が、この知らせを読んだあとに touryou の道具を 1 つ（`inbox_fetch` など）呼べば、期限は延びる。(2) **切れたときのカード**: 状態画面の子のカードに、「紐付けが切れた」の札と、次の操作（統合の Claude に、紐付けの出し直しを頼む。ツール名は括弧の中）を、日本語・英語で出す。子が結び直す（コードでの紐付け・つなぎ直し・再開の成功のあと）と、札も知らせも解決になる。(3) **読むだけの前置きは期限を延ばさない**: 前置きの知らせを読む呼び出しそのものでは、使わなければ切れる期限は延びない（読むだけで延びると、使われていないセッションが切れなくなるため）。購読して待つ子の接続・heartbeat と、そのほかの呼び出しは、これまでどおり延ばす。切れたときの知らせと前置きには、期限を変える設定 `tokenExpiryMinutes.bindIdle`・`bindAbsolute` を添えた（`docs/config.md`）。**この版より前の daemon は、前置きの指示（`kind: "tokenIdleSoon"`）を含むログを読み直せない**。
- **判断要求で waiting になった子が、判断が要らなくなっても、完了の報告ができず抜ける道がなかった**（#196）: 4 点。(1) waiting で `report_done` したときの失敗の文に、人の回答待ちであることと、要らなくなったときの道（判断を取り下げて作業に戻り、もう一度 `report_done` を呼ぶ。待つなら受信箱で回答を待つ）を出す。(2) 子の新しい道具 `decision_withdraw`（操作 `decision.withdraw`。自分の未回答の判断だけ。CLI の子は `touryou child report decision-withdraw`。本文は `{"decisionId":"..."}`）で、判断を取り下げて running に戻れる（ほかに未回答の判断が残っていれば waiting のまま）。取り下げた判断は閉じ（`closedReason: "withdrawn"`。新しいイベント `decision.withdrawn`）、受信箱の判断の項目は解決済みになり、親には info の知らせが 1 件届く。同じ `requestId` の再送は成功で、`resumed` は元の要求が記録した値のまま返る。(3) 取り下げた判断に人が答えても、`decisionClosed` で断る。(4) 状態画面の一覧・関係図の線では、取り下げた判断のやり取りの段を、人の回答で「済んだ」ものと分けて「取り下げた」と出す（日本語・英語）。
- **指示を送って子が動いているのに「止まっているかもしれない」の知らせが残ることがあったのを直した**（#195）: 見張りは、指示を子が受け取った時刻しか動きに数えず、画面は送った時刻も数えていたため、基準がずれていた。動きの数え方を core の 1 か所（`lastActivityMs`）にそろえ、見張りと画面が同じ値を使う。指示を送ったあとは、残っていた「止まっているかも」の知らせが片付く（新しく出ない）。ただし、daemon が自動で送る指示（起こす指示など。記録の送り主が system）は、送った時刻を動きに数えず、子が受け取った時刻だけを数える。判断の答えや範囲の頼みの判定を待っている子と、判断待ち（waiting）の子は、元から「止まっているかも」の対象外で、その決め方（待つことが決まっている子）を同じ 1 か所にまとめただけで、変えていない。
- **daemon の再起動のあと、CLI の子の紐付けが外れたまま戻らないことがあった**（#185）: 紐付けのあとで daemon が子のトークンを 401 で拒んだとき、mcp は、道具の呼び出しでも知らせの購読でも、すぐ資格情報を捨てていた。今は、捨てる前に、コードなしの結び直し（#145）を 1 回自分で試し、通れば新しいトークンで呼び直す（同時には 1 回だけ。失敗したら 60 秒は試さない。期限切れ `tokenExpired` は対象にしない）。通らなければ、道具は、これまでの「まだ紐付いていない」（`not_bound`）ではなく、`binding_lost`（「紐付けが外れた。MCP の接続は切れていないので Reconnect は要らない」）を返し、`child_bind` を引数なしで呼ぶよう案内する。判断は `.sdd/adr/touryou.md` の「401 を受けた子は、資格情報を捨てる前にコードなしで 1 回だけ結び直す」。再起動の直後に 401 になる経路は、コードを読んだ範囲では特定できていない（実機で未確認）。
- **`/touryou:service`・`/touryou:setup`・導入の script の「動いている子のセッションは止まります」が、実態と違った**（#187）: CLI の子（`claude --bg`）も Desktop の子も、daemon の子プロセスではないので、daemon の再起動・停止では止まらない。文を「止まりません（daemon が戻るまでは、子の道具が届かないことがあります）」に直した。例外は、起動の依頼の記録がない・起動の失敗を報告した子で、動作中だったもの（起動時の整合で停止済み・停止未完了になり、トークンが失効する）。`docs/plugin.md` と `touryou:child` にも書いた。
- **受理した CLI の子が、git の変更が 0 件でも、回収できなかった**（#160）: 無視された（gitignore の対象の）シンボリックリンク（`.envrc` など）だけが残る作業ツリーを、dirty と数えていた。リンクだけなら、きれいとみなし、失われるものにも数えない（リンク先は消えない）。あわせて、回収の事前確認のプロセスの調査を、置き場全体ではなく作業ツリーごとにした（ひとつの調査の失敗・時間切れで全ノードが processesUnknown になっていた）。processesUnknown で回収を断るときの次の操作に、プロセスと lsof を確かめる案内を足した。
- **紐付けが外れた CLI の子が、親に知らせる道がなかった**（#186）: コードなしのつなぎ直し（#145）が通らなかったとき（session_id が記録と違う・紐付けのトークンが切れた・止められた）、daemon が、親の受信箱に「紐付けをやり直して」（既存の `rebind`。ノードごとに 1 回。`node.bindCode` の出し直しで解ける）を出す。出すのは、作業ツリーの確認（cwd の実パスがそのノードの作業ツリー）を通ったあとだけで、応答の文・失敗の数え方・トークンの出し方・範囲とフックの判定は変えていない（守りは弱くならない。新しい道具・子の自由文は足していない）。あわせて、拒否の文（フックの `denyUnknown`・紐付けの前の `noneMessage`）が、使える MCP の名前（`mcp__plugin_touryou_node__child_bind`。`PLUGIN_NAME` から組み立てる）を出し、行き止まりだった「画面を見ている人に頼む」をやめた。覆えない子（印がない・`CLAUDE_CODE_SESSION_ID` が渡らない・daemon に届かない）は、これまでどおり紐付けの見張り（`cliWatch.unboundMinutes`）が拾う。設計は `.sdd/adr/touryou.md` の「外れた子の知らせは、child_bind の失敗を daemon が受信箱に出す形にする」。
- **子のプロセスが止まっているとき、状態画面の「止まっているかも」の `claude attach <ノード ID>` で子の画面が開けなかった**（#150）: 起動の報告に子のセッション番号（`sessionRef`）があるときは、画面の応答（`/v1/ui/state`）にだけその番号を載せ（`nodes[].sessionRef`。記録・イベント・ログには残さない）、名前の形と番号の形（`claude attach <番号>`）の両方のコマンドを出す。番号が分からないときは、「`claude agents` で番号を見て `claude attach <番号>` を打つ」と案内する。
- **子の紐付けが、どの daemon のコードかを持たず、接続先違いが「plugin が無い」と誤診された**（#167）: 3 つを直した。(1) daemon が書く `touryou-bind-code` に、2 行目として書いた daemon の公開 ID（`daemon=<daemonId>`）を足した。子の mcp は、身元を確かめた接続先の daemon の ID と突き合わせ、食い違えばコードを送らずに `bind_daemon_mismatch`（別の daemon のコード）で失敗する。1 行目がコードのままなので、古い形（コードだけ）のファイルも今までどおり読め、そのときは突き合わせずに送る。(2) daemon の bind の失敗理由を、記録（`bindFailed` の `reason`: `malformed`・`unknownCode`・`expired`・`used`・`nodeRejected`・`cwdMismatch`・`sessionConflict`・`rebindRejected`）と子への戻りで区別する。子への戻りで区別するのは、期限切れ（`bindCodeExpired`）・使用済み（`bindCodeUsed`。どちらも、そのコードを持つノードの名前で呼んだときだけ）・作業ツリー違い（`bindWorktreeMismatch`。コードと無関係）で、いずれも 401。未知のコード・別のノードのコードは、これまでどおり区別しない（コードの当たりを探られないため。コードそのものは、記録にも応答にも出さない）。mcp の失敗は `bind_code_expired`・`bind_code_used`・`bind_worktree_mismatch`。(3) 「子が紐付けていない」の知らせを、原因の候補を 3 つ（接続先違い・plugin の欠落・コードの期限切れ）出す文にした（日本語・英語）。
- **探すコマンド（ls・find など）が `commandNotAllowed` で拒否されたとき、どの判定で落ちたかが記録に残らなかった**（#179）: Bash の範囲の拒否の `scope.violation` に、任意の項目 `diagnosis` を足した。`cwdInside`（フックに渡った cwd が作業ツリーの中か。真偽だけ）、`stage`（探すコマンドの判定で落ちた段。`cwdOutside`・`protectedOverlap`・`unquotedExpansion`・`unparsable`・`separator`・`cdRejected`・`filterRejected`・`notSearchCommand`・`optionNotAllowed`・`pathOutside`・`noSearchCommand`）、`runtime`（`cli` | `desktop`）の 3 つで、パス・コマンドの語・秘密は持たない（禁じる場所の実パスは、記録にも拒否の文面にも出さない）。拒否・許可の判定と受信箱の文面は変えていない。`diagnosis` のない古い記録もそのまま読める。形の違う `diagnosis`（知らない段・余計な項目）の `scope.violation` は、記録の不正として弾く。禁じる場所の判定（`checkProtected`）が先に拒んだ操作には、この診断は付かない。
- **英語の状態画面で、カードの「最近のやり取り」の完了報告の文だけが日本語のまま出た**（#149）: daemon が書く完了報告（`report.added`）にも、受信箱の知らせと同じ文の鍵と値（`msg`・`doneReport`）を載せ、画面が選んだ言語の文にする（英語は「Done report (N pieces of evidence)」）。日本語の画面の文はこれまでと同じで、`msg` のない古い記録・子や統合が書いた報告は、書かれたままの言葉（`text`）で出す。関係図の線の札は、もともと本文を使わず、種類の言葉だけを出す。
- **plugin の MCP（`touryou-mcp --stdio`）が、環境変数 `TOURYOU_DAEMON_CONFIG` を読まなかった**（#162）: 設定の決め方を、`touryou` と同じ「`--config` の引数 → 環境変数 `TOURYOU_DAEMON_CONFIG`（空は無視）→ `$HOME/.touryou/config.json`」にした。設定が `$HOME/.touryou` の外（例 `~/.touryou-renga/config.json`）にあるときも、権限の検査の対象を設定ファイルの親ディレクトリにして、通るようにした。
- **CLI の子で、承認した場所へ Bash で書き込む形（mkdir・touch・cp・git rm・git mv）に承認が効かなかった**（#135）: 承認した `command`（例 `mkdir`）に、うしろの安全な旗とパスを足した形で、すべてのパスが実パス（リンクをたどる。まだない道は、あるいちばん深い親をたどる。#113 と同じ）で書き込める場所（承認した場所を含む）の中にあるときだけ、hook が明示の許可（`permit: "extension"`）を返す。リンクで外へ出る・外のパスを含む・旗の並びが BSD の読み方と食い違う形には、許可を付けない（承認済みの形だけの組み合わせで、パスだけが外なら、理由つきで断る）。cp・git mv の宛先が既存のディレクトリのときは、その中の `名前` も調べる。git rm・git mv は、禁じる場所や .git を含む親のパスも断る。1 語の承認（`mkdir` など）は、親（根の範囲）の `allowedCommands` にその語があるときだけ承認できる。残る穴: 調べたあとの差し替え（TOCTOU）・ハードリンク・cp が作業ツリーの外から読むこと。glob・空白を含むパス・`cp -r`・`mv`・`ln` は、この版では対象外。（承認した形そのもの（引数つき）も、同じくパスを実パスで照らす。パスを書く区切りは 1 つだけで、`&&` などでつないだ形には、この許可を付けない。作業ツリーの `.git` など守る場所の中には、どのコマンドも書けない）
- **紐付けが外れた子が、拒否されたあとに自分で原因を探して範囲違反になった**（#170）: フックの拒否文（「ツール … は、このノードでは使えない」・紐付けの前・外れたときの文）に、「自分で原因を探さず、別の手も試さない。touryou の道具が使えれば `report_progress` で親に知らせ、使えなければ人に紐付けのやり直しを頼んで待つ」を足した。`touryou:child` の手順にも同じ案内を書いた。
- **受理・回収・archive した子の、古い「停止未完了」「失敗」の知らせが受信箱に残り続けた**: 受理（`node.review` の accept）・回収可能にしたとき・archive にしたときに、その子の未解決の stopIncomplete・failure を、system の `inbox.resolved` で解決済みにする（core の `staleInboxItems` が対象を選ぶ）。daemon の起動時の整合も、すでに残っている古い知らせを、追記だけで 1 回だけ解決済みにする（記録は書き換えず、2 回目は何も足さない）。running・waiting・stopping・停止未完了の子の知らせは、解決済みにしない。あわせて、受理後の子の停止の報告で、プロセスが調べられない・すでに回収済みのときは stopIncomplete を新しく作らず info にとどめる（プロセスが残っているときは、今までどおり stopIncomplete）。セッションの削除を親が拒まれた失敗（removeRefused）は、人が判断するので解決済みにしない。
- **plugin が本体より古いとき、版の違いの知らせが「本体を上げて」と言い、`/touryou:setup` が古い版に入れ替えてしまった**（#154）: セッションの始まりの知らせが、本体と plugin のどちらが新しいかで文を変える。plugin が古いときは「先に plugin を新しくする」と案内する。`/touryou:setup` は、plugin が古いと、何も変えずに止まり、plugin を新しくする案内を出す（常駐していても同じ）。`--scope user` の付け忘れで plugin が古いままになる場合も、この案内で直せる。
- **手順書の plugin の update に `--scope user` を足した**（#153）: clone の中で `claude plugin update touryou@touryou` だけを実行すると、その clone の中だけが新しくなり、自分のアカウント全体の plugin は古いままになる。手順書（`docs/setup-verification.md` の C・`README.md`・`docs/plugin.md`）・`/touryou:setup`・script の止める文・この CHANGELOG の update の例のすべてに `--scope user` を書いた。

### 内部の変更

- **版を 0.1.6 にそろえた**: `plugin/.claude-plugin/plugin.json`・`packages/{cli,core,daemon,mcp}/package.json`・ルートの `package.json`・`README.md`。`.claude-plugin/marketplace.json` と `.claude/settings.json` は、公開のあとに自動の PR が書き換える。
- **開発の統括と、常駐の手伝いの skill を `.claude/skills` に足した**（#155）。
- **受理・回収・archive した子の古い知らせを片付ける処理（#158）の試験を足した**（#166）。
- **今回の Issue 対応で子に渡した指示と調査メモを `.sdd/task` に残した**（#180）。

### 知られている点

- **複数の daemon（#165）のレビューの残り**（#197。0.1.7 で直す）: `launchd` の案内が指す対象、`stop` の堅さ、重複した処理の整理が残っている。影響が出るのは、設定ごとに daemon を分けた人だけ（引数なしの使い方は変わらない。`docs/launchd.md`）。`stop` が堅くない場面は、どの場合か確かめていない。避け方はない（`touryou launchd status` で、止まったかを確かめられる）。
- **bind の idle 失効の見える化（#189）のレビューの残り**（#198。0.1.7 で直す）: 失効の数え方が競合する場合、知らせを出す窓の取り方、整理が残っている。切れる前の知らせは、同じ idle の期間に 1 回だけ出す作り（`bindIdle` が 20 分より短いときは出さない）。競合する場面で、知らせが出ない・遅れることがあるかは、確かめていない。避け方はない（切れても、子が `child_bind` をし直すと戻る）。
- **最後の動きの数え方（#195）のレビューの残り**（#201。0.1.7 で直す）: 3 つ。(1) 画面の「最後の動き」は、受信箱の項目を数えない（「止まっているかも」の知らせ自体が動きに見えるため。数えるべき項目があるかは未定）。見張りと画面は同じ数え方なので、食い違いは出ない。(2) 親や人が指示を送ると、子がまだ受け取っていなくても動きに数えるため、本当に止まっている子でも、指示を送ったあとは「止まっているかも」の知らせが消える。避け方はない。(3) 実物の git を使う daemon の試験が、負荷が高いと 5 秒で時間切れになることがある（利用者には影響しない。そのファイルだけを実行すると通る）。
- **判断の取り下げ（#196）のレビューの残り**（#202。0.1.7 で直す）: 3 つ。(1) 取り下げたときに親へ届く info の知らせは、日本語の固定の文で、英語の画面でも日本語のまま出る（ほかの知らせのような、言語を切り替える鍵と値〔`msg`〕を持たない）。取り下げそのものの動きは変わらない。(2) 取り下げの記録（`decision.withdrawn`）を含むログは、古い版の daemon では読み直せない。「上げ方」の 6 のとおり、使ったあとは古い版へ戻さない。(3) 取り下げの理由の表の整理が残っている。利用者への影響は確かめていない。
- **紐付けの期限の知らせ（#193）が、検証で出るところを確かめられなかった**（#208。原因は未特定）: 切れる前の知らせが、検証の場で出ることを確かめられなかった。わかったこと: 知らせの購読（`/v1/events`）をしている子は、接続と 15 秒ごとの heartbeat が「使った」に数えられ、使われない期限（`bindIdle`）が来ない。なので、購読して待つ子には、切れる前の知らせも「紐付けが切れた」の札も出ない（動きは設計どおりで、`docs/plugin.md` と `docs/config.md` に書いた）。検証のときに紐付けが外れた本当の原因は、まだ分かっていない。紐付けが外れた子は、`child_bind` を引数なしで呼び直すと戻る。外れたまま購読も切れた子は、#209 の検出が拾う。
- **紐付けが外れている疑い（#209）の限界**: 親が子を起こすのは `node_send` の経路で、購読のない、いま作業をしていない（手の空いた）子には届かないことがある（実機で未確認。人が `claude attach` で開く）。また、この知らせが出ているあいだ、動いている子の状態は「出番（turn）」になる（`needsHuman` には数えない）。
- **attach のあとも session_id が同じかは、実機で未確認**（#145）: 違えばコードなしの紐付け直しは通らず、親の受信箱に「紐付けをやり直して」が出る（#186）。確かめる手順は `docs/manual-verification-checklist.md` の A4-3。
- **daemon の再起動の直後に 401 になる経路は、コードを読んだ範囲では特定できていない**（#185）: 外れたときは `binding_lost` が出て、`child_bind` を引数なしで呼べば結び直せる。

### 上げ方

v0.1.5 を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。v0.1.4 以前から上げる人は、先に 0.1.5 の節の「上げ方」を読む（入る版は v0.1.6 になる）。

1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

   - **公開の直後は、更新が見えないことがある**（#215）: Release のあと、marketplace.json の反映（自動の PR のマージと、`marketplace-v<版>` の tag 付け）が済むまで、`update` は古い版（0.1.5）のままで「already at the latest version」と出る。v0.1.6 では、公開から反映まで約 1 時間 40 分あいた。故障ではないので、反映を待ってから、もう一度実行する。
   - **marketplace が tag に固定されているとき**（`claude plugin marketplace list` の Source に `@marketplace-v<版>` と出る。#216）: `update` は、その古い tag を取り直すだけで、新しい版に上がらない。user の設定の `extraKnownMarketplaces.touryou.source` に `"ref": "marketplace-v0.1.6"` を足し、`claude plugin marketplace add "comcreate/touryou#marketplace-v0.1.6"` をし直す。手順は [`docs/release.md`](docs/release.md) の「手で marketplace を足した人には、project の固定が効かない」。`claude plugin marketplace remove` は plugin とデータを消すので使わない。
   - **project スコープで入れた plugin は、`--scope user` の更新では上がらない**（#216）: user スコープの plugin だけが上がる。project スコープの plugin は、その project の中で、`--scope project` を付けて更新する（この `--scope` の値は、`claude plugin update --help` で確かめる。**未確認**）。

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.6 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。設定ごとに分けた daemon があれば、同じ同意で、ほかのリポジトリ用のものも起動し直される（#165）。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。上げる前から動いている CLI の子も、古い版のフックのまま動くので、作業の切れ目で起動し直す。
5. 状態画面は、`/touryou:ui`（または Mac のターミナルで `touryou ui`）で開き直す。開いていた画面は、daemon の起動し直しで切れる。
6. **古い版へ戻さない**: 採用（`node.adopted`）・判断の取り下げ（`decision.withdrawn`）・切れそうな知らせ（`kind: "tokenIdleSoon"`）を含むログは、0.1.6 より古い daemon では読み直せない。使ったあとは、daemon を古い版へ戻さない。

## 0.1.5（2026-11-19）

### 直したこと（#136）

- **CLI の子なのに「Desktop で動いています」と出て、`claude attach` のコマンドが出なかった**: 停止の代行（`stopDelegated`）は CLI の子にも付くので、Desktop の子と見分けられていなかった。表示モデルに CLI の子の印（`cli`）を足し、CLI の子にだけコマンドを出すようにした。
- **画面の `claude attach` を、ホームで打つと開けなかった**: `cd <repoRoot> && claude attach <ノード ID>` の形で出すようにした（repoRoot は画面の応答にだけ載せ、記録には残さない）。
- **子が動いたあと・終わったあとも「止まっているかも」の知らせと札が残った**: 知らせのあとに子が動いたか、子が動いていない（done・停止・回収・判断待ち）とき、daemon の見張りが知らせを解決済みにするようにした。
- **attach で子の画面を開くと紐付けが外れる**: 外れたら、統合の会話で、紐付けのコードの出し直し（`node_bindCode`）を頼む、と画面と子への知らせに書いた（利用者の決めで、いまは案内だけ。自動の紐付け直しは #145）。

### 利用者に見える変更

- **状態画面を、日本語と英語で切り替えられるようにした**（#140）: 設定の窓の「言語」で選ぶと、その場で画面・関係図・daemon が書いた知らせの文が切り替わり、このブラウザに残る（`touryou.ui.settings` の `lang`）。覚えた言語がなければ、ブラウザの言語に合わせる。子や統合が書いた文、`msg` のない古い知らせ、答えの配送の失敗の知らせは、書かれたままの言葉で出す。
- **状態画面に設定の窓を足し、「動きを止める」と明暗をそこへ移した**（#139）: 頭の帯の右の端の歯車の「設定」ボタンで開く。「アクセシビリティ」に「動きを止める」（頭の帯からは外した。OS の「視差効果を減らす」は今までどおり効く）と明暗（OS に合わせる・明るい・暗い）。キーボードと読み上げで使え、Esc・「閉じる」で閉じる。選んだものはブラウザ（localStorage）に残り、開き直しても続く（残すのは設定だけで、トークン・チケットは残さない。残せないときも、その場では効く）。「言語」で、日本語と English を選べる（#140。上の項）。
- **状態画面の子の札は、「あなたの答え待ち」を「失敗」より先に出すようにした**（#131）: 範囲の頼みを出して人の答えを待っている子が「✕ 失敗」と出ていた。断られた操作（範囲の外のコマンドなど）の知らせだけでは「失敗」にしない（子は続けて動けるため。知らせとしては残す）。関係図の箱・カード・一覧で、同じ決め方にそろえた。
- **判断・範囲の頼みの答えを待っているだけの子に、「止まっている」の知らせを出さないようにした**（#131）: Claude Code の入力待ちの合図（Notification のフック）から出す知らせにも、#115 の見張りと同じ決め方を入れた。答えが出たあとは、今までどおり出す。
- **作業ツリーもブランチも、もうない止まった子を、破棄して回収できるようにした**（#137）: これまでは、`touryou reclaim` で破棄を決めても、統合の事前確認が `discardRequired`・`factsMissing` のままで、片付ける道がなかった。いまは、作業ツリーの登録・場所・ブランチのどれもないと確かめられたときだけ、消すものがないとみなし、人が破棄を決めれば、統合ノードの回収が記録だけを archived にする。
- **daemon が作業ツリーの情報を確かめられない子には、`touryou reclaim` が破棄を指示しないようにした**（#137）: 「回収を指示した」と出るのに回収できない、ということがあった。いまは、`--yes` でも指示せず、回収できない理由と次の操作を出す（終了コード 1）。画面の「破棄して回収を指示…」も、同じときは送らせない。
- **`touryou reclaim` の照合の値を、先端がないときも、ふだんと同じ 12 桁の 16 進にした**（#137）: 先端がひとつもないと、値に「-」が混じっていた。先端の行も「なし（ブランチがない）」と出す。

### 直したこと

- **CLI の子で、承認したコマンドに引数を足すと断られた**（#130）: 範囲の拡張で `git add` を承認しても、`git add --dry-run .` のように引数を足すと、明示の許可が付かず、Claude Code の dontAsk で断られていた。`git add`・`git status`・`git ls-files` は、承認した形のうしろに、許す表の旗と作業ツリーの中のパスを足しても明示の許可を付けるようにした（`git add` の `-e`・`-p`・`-f`・`--pathspec-from-file`、外のパス・`..`・glob・展開・リダイレクトなどを含む形は除く）。ほかのコマンドは今までどおり、引数まで同じ形だけ。`scope_extend` の説明・承認の知らせ・子の skill・docs に、そのことを書いた。

### 内部の変更

- **daemon が書く受信箱の知らせを、鍵と値（`msg`）でも載せるようにした**（#140 の先の段）: 状態画面で、日本語と英語を切り替えるための土台（`packages/core/src/inbox-messages.ts`・`packages/daemon/src/ui/i18n.ts`）。配下の要約・窓口の警告・再開しなかった子の知らせは、項目を並べる `parts` で載せる。日本語の `summary` は、これまでと同じ文のまま。画面は、`msg` の鍵から選んだ言語の文を作る（切り替えは「利用者に見える変更」の #140 の項）。
- **配る前の実機の確かめを、タグの前に、フォークの rc の配布物で行う手順にした**（#147）: 0.1.4 では、実機の確かめをタグと Release のあとに行い、見つかった不具合をその版に入れられなかった。`docs/release.md` の「リリースの手順」に 0（タグの前の実機の確かめ）を足し、フォークの rc の Release の zip で、`docs/setup-verification.md` の A'（/setup）と、新しい B（daemon の常駐・状態画面・子の起動と止め・片付け）を通してから、版上げの PR とタグに進む。不具合は main で直し、新しい rc の番号で確かめ直す。2-a の v0.1.0 のときだけの条件を外し、6（タグの後）は、本番の zip の `checksums.json` と、前の版からの版上げ（C）だけにした。rc の作り直しは、追いついた `main` から検証用の枝を作り直す形にした。
- **開発の道具の node-forge を 1.4.3 に上げた**（#52）: `@anthropic-ai/mcpb` が使う node-forge を、`pnpm-workspace.yaml` の `overrides` で 1.4.2 から 1.4.3 にした（公開から 14 日たった版）。Dependabot の moderate・low の知らせ 4 件を直す。配布物（tar.gz・`.mcpb`・zip）には入らない。

### 知られている点

- **英語の画面で、やり取りの記録の「完了報告（根拠 N 件）」が日本語のまま出る**: 言語を English にしても、この文だけ切り替わらない。ほかの文は切り替わる。0.1.6 で直す（#149）。
- **子のプロセスが止まっていると、画面の attach のコマンド（名前で指す形）では開けない**: 「止まっているかも」の CLI の子で、画面が出す `claude attach <ノード ID>` を打っても開けないことがある。避け方：`claude agents` でセッションの番号を見て、`claude attach <セッションの番号>` で開く。0.1.6 で直す（#150）。
- **attach で子の画面を開いたあと、紐付けが外れることがある**: 外れたら、統合の会話で、紐付けのコードの出し直し（`node_bindCode`）を頼む（画面と子への知らせにも、そう出る）。いまは案内だけで、自動では紐付け直さない（#145）。

### 上げ方

v0.1.4 を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。v0.1.3 以前（v0.1.2 以前と、手で入れた v0.1.3）から上げる人は、この手順の代わりに、0.1.4 の節の「上げ方」を読む（入る版は v0.1.5 になる）。その 6 は、v0.1.2 から上げる人だけに要る。

1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.5 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。上げる前から動いている CLI の子も、古い版のフックのまま動くので、作業の切れ目で起動し直す（#130 の直しは、新しい版のフックで効く）。
5. 状態画面は、`/touryou:ui`（または Mac のターミナルで `touryou ui`）で開き直す。開いていた画面は、daemon の起動し直しで切れる。

## 0.1.4（2026-11-18）

**0.1.3 は Release だけを作り、marketplace には出していない**（配る前の確かめで、CLI の子で #92 が効かない・状態画面の購読が 429 を受け続ける・関係図が見本と違う、などの不具合が見つかったため）。0.1.2 から上げる人は、この節と 0.1.3 の節の両方を読む（上げ方は、この節の「上げ方」だけでよい。0.1.2 から上げる人に要る 0.1.3 の手順も、この節の「上げ方」に書き写した）。

0.1.3 の節に書いた #92（作業ツリーの中を探す読み取りだけのコマンドの許可）は、0.1.3 の形では CLI の子で効いていなかった。0.1.4 で本当に効く形にした（下の「CLI の子でも、作業ツリーの中を探すコマンド…」の項）。0.1.3 の節の書き方と今の作りが違う所は、0.1.3 の節は書き換えず、ここに書く:

- 0.1.3 の節の #92 の「これらは範囲によらず許す（…）」は、0.1.4 で、先頭の 1 つだけの `cd <作業ツリーの中> &&`・`2>/dev/null`・`2>&1`・`|` の直後の `head`・`tail`・`wc`・`sort`・`uniq`（旗だけ）も通すようにした。パスは実パスで比べ、CLI の子のフックは明示の許可を返す。
- 0.1.3 の節の #89 の「人とのやり取りは「人」の箱へ線を引き」は、0.1.4 で「人」の箱を外した（人の答えを待つやり取りは、子の箱の線で柿色に出す。列の見出しも外した）。
- 0.1.3 の節の内部の変更の「やり取りの段（`flows`。本文は載せない）」は、0.1.4 で、短い本文（`text`。上限 200 字。画面のほかの所で、いま見える・かつて見えた文だけ）を載せるようにした。

### 利用者に見える変更

- **関係図の「全体を見る」で、図の全部が枠に収まるようにし、上下に余白をとった**（利用者の決め：初めは読める大きさ）: 初めの形は読める大きさ（0.5 倍まで）にとどめ、収まらない分は図を動かして見る。「全体を見る」は、字が小さくなっても全部を収める（0.25 倍まで。いちばん下の箱と線の札が、枠の下の縁で切れていた）。下に余白をとり、上は右上のボタンの高さの分だけ空けて、右上の箱がボタンの下に隠れないようにした。
- **関係図の箱・一覧の「詳しく」で移った先のカードを、1.5 秒、藍の縁で光らせるようにした**: どのカードに移ったか分かるように。続けて押すとはじめから光り、途中で画面が描き直されても残りの時間は光る。動きを止めているときは、縁の色だけ。移った先のカードへ focus も移す。
- **状態画面の「写す」ボタンを、クリップボードのアイコンにした**: 文字の代わりに、四角が 2 つ重なった形を CSS で描く。名前（`aria-label`・`title`）は「写す」。押すと ✓ になって読み上げにも「写しました」と伝え、数秒で戻る。
- **「作業ごとのようす」のカードの残りを、見本にそろえた**: 「役割（親：題）」と「最後の動き」を 1 つの行に並べ（足りなければ折り返す）、親の題は 12 字、やり取りの相手の題は 10 字で切るようにした。棒を見本くらいの高さにした。やり取りに短い文を出す（報告・判断の問い・範囲の頼みの理由だけ。18 字までは 1 行に続け、長ければたたむ）。表示モデルのやり取りに、短い本文 `text`（上限 200 字）を足した（画面のほかの所で、いま見える文、またはかつて見えた文だけ。追加指示・判断の答えの文は載せない）。
- **関係図の右上に、拡大・縮小のボタン「＋」「−」と「全体を見る」を足した**（見本の形）: 「＋」「−」は図の真ん中を中心に拡大・縮小し、「全体を見る」は図の全部を枠に収める。キーボードでも押せる。拡大はホイールもボタンも 0.25〜2 倍で止める（これまでホイールには上限・下限がなかった）。ボタンで変えた拡大も、描き直しで残る。
- **状態画面の購読の枠が埋まったときは、裏に回っているタブを先に譲るようにした**（利用者の決め）: 裏に回ったタブは、30 秒でなく 4 秒で購読を閉じ、枠を持たない。そのため、新しいタブを開いて枠が埋まったとき外れるのは、表のタブのうちいちばん古いもの（裏のタブがなければ、今までどおりいちばん古いタブ）。前に戻ったタブは、すぐ張り直して最新を取り直す。
- **関係図の上りの線は、答え待ちの頼みを優先して出すようにした**（利用者の決め）: 判断・範囲の頼みに答えていないうちに、その子が報告しても、上りの線は柿色の頼みのまま（箱は答え待ちなのに、線が「← 報告」になっていた）。答えたあとは、いちばん新しいやり取りに戻る。一覧の上りの列も同じ決め方にし、節の説明・凡例・一覧の見出しの言葉を合わせた。`scripts/ui-preview.mjs --live` の作り物のやり取りは、動いている子と孫にだけ足すようにした。
- **状態画面の「作業ごとのようす」のカードを、見本の形にした**: 頭の札を、状態の札 1 つ（関係図の箱と同じ言葉と色）と「あなたの答え N 件」だけにした（「あなたの出番」と「動いている」の 2 つ並びをやめた）。答えのあるカードは縁を柿色にした。題・役割と親の題・最後の動きの下に、この 1 時間のやり取りの棒（5 分ずつ 12 区切り。藍はやり取り、柿は答え待ち）と、最近のやり取り 3 件（↑・↓ と相手の題・種類・時刻）を出す。受信箱の項目は「知らせ N 件（たたんでいます）」に、ID と「写す」は「この子への操作」の中にたたんだ。止まっているかもしれない CLI の子は、カードにも `claude attach` と「写す」を出す。
- **関係図で、閉じた判断（破棄を決めた子のもの）だけが残る子を「あなたの答え待ち」にしないようにした**: カードと同じく、閉じた判断は答え待ちに数えない。箱の丸い数と、柿色の上りの線も、まだ済んでいない頼みだけを数える。
- **関係図の上の列の見出し（「いちばん上の統合」「子」「孫」）を外した**（利用者の決め）: 親子は線と箱の位置で分かる。図の上の余白は、ほかの辺と同じにした。
- **関係図から「人（あなた）」の箱と、そこへの通り道を外し、見本の形にした**（利用者の決め）: 人の答えを待つやり取り（子から親への判断・範囲の頼みで、まだ済んでいないもの）は、子から親への上りの線を柿色にする。人の答え・許可・却下・切り出しは、親から子への下りの線の札（「→ 答え」など）で出す。根と人のやり取りは線を引かず、根の箱の「あなたの答え」の数だけで表す。凡例の柿色は「あなたの答え待ちのやり取り」。
- **関係図で、箱に指を置いたまま（または focus したまま）でも、描き直しのたびに図が点滅しないようにした**: 描き直しの前後で、指を置いた箱・focus した箱を覚えておき、描き直したあと、すぐに（`transition` なしで）浮かびを付け直す。その箱がなくなっていれば外す。人が変えた拡大・移動も、描き直しで枠に合わせ直さずに残す。
- **CLI が出す「再実行する」などの案内のコマンドを、本体の場所（`"$HOME/.touryou/current/bin/touryou"`）で始まる形にした**（#115）: PATH に `touryou` がないと、そのまま貼っても動かなかった（zsh が言い直しを勧めて止まる）。
- **統合の skill に、子の禁止の場所は親（根）から引き継ぐと書いた**（#115）: 子の `forbiddenLocations` を空にすると `scopeNotSubset` で断られていた。断られたときの直し方も、skill と失敗の次の操作に書いた。
- **`touryou reclaim` などの人のコマンドが、窓口と人間のトークンを設定から自分で読むようにした**（#115）: `touryou ui` と同じく、`$HOME/.touryou/config.json` の `stateDir` から読む。環境変数（`TOURYOU_DAEMON_URL`・`TOURYOU_HUMAN_TOKEN`）があれば、それを先に使う。トークンは引数・出力に出さない。
- **済んだと報告したが受理していない子を、受理せずに止めて、破棄して回収できるようにした**（#115）: 人が `touryou stop <nodeId> --yes` で止める（猶予なしの即時停止。止めると受理できなくなるので、人だけ。統合の `node_stop` は done の子を断る）。止めたあとは `touryou reclaim --yes --expect` で破棄できる（破棄は人の操作のまま）。
- **「止まっているかも」の知らせを減らした**（#115）: 判断の答え・範囲の頼みの判定を待っているだけの子には出さない。同じ子の未解決の知らせがあれば、新しく並べない。
- **受理のあとの後片付けで、セッションがもう消えていれば、消す依頼は済んだ扱いにした**（#115）: 止めた時点で一覧から消えていたときに、受信箱に「うまくいかなかった」を出さない。
- **状態画面の小さな点を直した**（#115）: 受信箱の知らせの文に出ていた長いノード ID を、子の題にした（ID はカードで見られる）。「墓標」「範囲の拡張要求（command）」などの内部の言葉を、「消した跡」「コマンドを足す頼み」などにした。一覧の「詳しく」が狭い窓で 2 行に折れないようにした（題は省略して 1 行）。人から子への線の札が、範囲の頼みの判定でも「→ 指示」になっていたのを、「許可」「却下」「切り出し」にした（判断の答えは「答え」の 1 本だけ）。見分けるため、daemon が判断の答え・範囲の頼みの判定を届ける追加指示（`node.instructed`）に種類（`kind`）を付けるようにした（daemon だけが付ける。前の版の記録は「指示」のまま）。題への置き換えは、daemon が書く種類の知らせだけ（子が書いた文は、そのまま）。
- **状態画面を何度も開き直しても、今見ているタブが「すぐ更新」のままになり、コンソールが 429 で埋まらないようにした**: 画面の購読（`/v1/events`）は daemon 全体で 4 本までで、`/touryou:ui`・`touryou ui` は開くたびに新しいタブを開くため、古いタブが枠を占め、新しいタブは 429 を受けて 2 秒ごとの確かめに落ち、再試行を続けていた。枠が埋まったら、いちばん古いタブが譲る（`event: replaced`。譲ったタブは「別のタブで開いています」と出し、自分からは張り直さず、選んだときに張り直す）。裏に回ったタブは購読を閉じ（いまの作りでは 4 秒。上の「裏に回っているタブを先に譲る」の項）、確かめを 30 秒ごとにする（見えたら張り直す）。429 が 3 回続いたら再試行をやめ、見えたとき・フォーカスで試す。張り直しの間隔の上限を 5 分にした。子・統合の購読の枠は変えていない。
- **CLI の子でも、作業ツリーの中を探すコマンド（`ls`・`find`・`grep`・`git ls-files`・`git grep`）が通るようにした**（#92）: CLI の子は dontAsk で、起動のときの許可の一覧はブリーフの範囲だけのため、フックが探すコマンドを「何も言わずに」許しても、範囲の許可のコマンドにない形は通らなかった。daemon がこれらを探すコマンドとして許したときは、フックが明示の許可を返すようにした（外のパス・禁じる場所・許さない旗は今までどおり断る）。あわせて、実機の Claude Code が送りがちな形も通るようにした: 先頭の 1 つだけの作業ツリーの中への `cd <dir> &&`（`;`・`||`・`|` でつなぐ形・2 つ目の `cd`・行き先に `..` を含む `cd`・リンクを通る行き先の字句が作業ツリーの外のものは今までどおり断る。それまでは `cd` が範囲にないとして `commandNotAllowed` で断っていた）、エラー出力を捨てるだけの `2>/dev/null`・`2>&1`、`|` の直後の `head`・`tail`・`wc`・`sort`・`uniq`（旗だけ。位置の引数は取らない）。パスは実パスで比べるようにし（まだないパスは、今ある一番深い祖先を実パスにして残りを足す）、macOS の `/var` → `/private/var` のようなリンクを通る作業ツリーへの絶対パスも通す。CLI の子の道（`POST /v1/hook`）を、本物の daemon と git の作業ツリーで通す試験を足した。

### 内部の変更

- **`scripts/ui-preview.mjs` で画面の操作を押したときの文を、平易にした**: 「notImplemented: 操作 … は未実装」でなく、「ui-preview は見るための道具なので、操作は試せません。操作は本物の daemon で試してください。」と出す（本物の daemon と画面の app.js は変えていない）。
- **手動の画面の確かめ（`scripts/ui-browser-check.mjs`）を、今の画面で通るようにした**（#108）: 画面を `#token=` でなく使い捨てのチケット（`/ui#ticket=…`）で開き、#89 の作り直しのあとの要素（`#todo .task`・`#card-<ID>`・カードの中の `.entry`・たたんだ欄）と言葉（「変わるとすぐ更新」「2 秒ごとに確かめて更新」）に合わせた。`docs/manual-verification-ui.md` の手順と期待も合わせた。
- **状態画面を手元で作り物のデータで見る `scripts/ui-preview.mjs` を足した**: 本物の API サーバーを一時の stateDir と空いたポートで立て、関係図の形をひととおり見られる種を入れて既定のブラウザで開く（`--no-open`・`--live`。常駐の daemon には触らない）。起動・資産・止めたときの片付けの試験を足した。

### 知られている点

- **CLI の子で、範囲の頼み（コマンド）を承認しても、承認した形と語までぴったり同じコマンドにしか効かない**: たとえば `git add` を承認しても、`git add --dry-run .` は Claude Code の dontAsk で断られる。子に、引数まで含めた形で頼ませれば通る。書き込める場所の承認（ファイルの編集）は効く。Bash で書き込む形（`cp`・`mkdir` など）は、コマンドの承認と同じく、形までぴったり同じでないと効かない。0.1.5 で直す（#130）。
- **「止まっているかも」の CLI の子を、画面から開いて答える流れが通らない**: 画面は CLI の子を「Desktop で動いています」と出し、`claude attach` のコマンドを出さない。避け方：統合の窓に「子の画面を開くコマンドを見せて」と頼み、統合を始めたリポジトリ（touryou の設定の repoRoot）の中でそのコマンドを打つ。attach で開くと子の紐付けが外れることがあり、そのときは統合に `node_bindCode` で紐付けのコードを出し直してもらい、そのコードで、子にもう一度つないでもらう（子の画面で `child_bind` を引数なしで呼ばせる）。子が済んだあとも「止まっているかも」の知らせが残るが、害はない。0.1.5 で直す（#136）。
- **作業ツリーのない止まった子は、破棄して回収できない**: `touryou reclaim` は「回収を指示した」と出るが、回収は通らない。子は止まっているので、害はない。0.1.5 で直す（#137）。

### 上げ方

v0.1.2 以前（または、手で入れた v0.1.3）を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。
1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.4 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。上げる前から動いている CLI の子も、古い版のフックのまま動くので、作業の切れ目で起動し直す（#92 の直しは、新しい版のフックで効く）。
5. 状態画面は、`/touryou:ui`（または Mac のターミナルで `touryou ui`）で開き直す。開いていた画面は、daemon の起動し直しで切れる。
6. **v0.1.2 から上げる人だけ**（0.1.3 の節の「上げ方」の 5・6 と同じ）: `/ui#token=…` の URL（ブックマーク・履歴）では、もう接続しない（#88）。画面は `/touryou:ui` で開く。marketplace の固定（#90）について、README のとおりに入れて使っている人は、何もしなくてよい。touryou のリポジトリの中で Claude Code を開き、前に手で `claude plugin marketplace add comcreate/touryou` をした人だけ、固定したいときは `docs/release.md` の「手で marketplace を足した人には、project の固定が効かない」（#100）に従う（しなくても、plugin は `main` に追従して動く）。

## 0.1.3（2026-11-17）

### 利用者に見える変更

- **状態画面の関係図を、見本（mock.html）の形にそろえた**（#89）: 箱に、状態の言葉と印（動いています・● あなたの答え待ち・‖ 止まっているかも・✕ 失敗・済んだ・■ 止めた）、役割の印と「何分前」、動いている点、あなたの答えの数を出す。左の縁は、進んでいる＝藍・答え待ち＝柿・止まっているかも＝くすんだ黄・失敗＝朱・終わった＝薄い灰。列の見出し（いちばん上の統合・子・孫）を出す。線は親の幹から子ごとに分かれ、上りの矢印が 1 点に重ならない。線の札に「何分前」と段の言葉を添える。図は枠の幅に合わせて描き、枠の高さを図に合わせる。止まっているかもの子のカードも、くすんだ黄にした。画面の頭の帯が、狭い窓で切れないようにした。線は新しいほど濃くし、箱を押す（Enter・Space でも）とその子のカードへ移り、箱に指を置くとその子の線だけ浮かぶ。図の下に凡例を出す。
- **状態画面を「いま何が起きていて、何をすればよいか」が分かる作りにし、やり取りの関係図を足した**（#89）: いちばん上に「いまあなたがすること」（判断の頼み・範囲を広げる頼み・daemon が止まっているかもしれないと知らせた子・停止の代行依頼）を、数と一覧で出す。止まっているかもしれない CLI の子には、`claude attach <ノード ID>` と写すボタンを出す。子ごとのカード（題・役割・状態・最後の動き・あなたの答えの数・受信箱の項目・この子への操作）にした。「要対応」の数は、人の操作が要るものだけを数える（進み具合・済んだ・知らせを数えていたため、「判断待ちはありません」と食い違っていた）。「やり取り」は、親子の木（根が左）と上り（子 → 親）・下り（親・人 → 子）の線・やり取りの段（送った・届いた・済んだ）の図と、木の一覧を「図」「一覧」で切り替えられる。人とのやり取りは「人」の箱へ線を引き、答えを待つものだけ柿色にする。図の箱は動かせない（拡大・移動はできる）。最終削除・保留・保管は、たたんだ「管理」の欄に移した。内部の言葉（SSE・seq・墓標など）を、利用者の言葉に置き換えた。動きは、変わったときだけ付け、OS の「視差効果を減らす」と画面の「動きを止める」で止まる。CSP は変えていない。
- **状態画面を `/touryou:ui`・`touryou ui` で、トークンの貼り付けなしに開けるようにした**（#88）: `touryou ui` が `human-token` を自分で読み、daemon の身元を確かめてから、使い捨てのチケット（60 秒・1 回だけ）をもらって、既定のブラウザで開く。画面はチケットを、画面のセッション（使わないと 1 時間・最長 12 時間・画面のメモリだけ。daemon を起動し直すと切れる）に交換する。`ps`・ブラウザの履歴に残るのは、使い捨てのチケットだけ。**`/ui#token=…` の受け口は外した**（貼り付けは予備に残す）。再読み込みしたら、`/touryou:ui` で開き直す。ブラウザを開けないときは、URL を出さずに、Mac のターミナルで `touryou ui` を実行するよう案内する。
- **範囲の拡張を承認したら、子の同じコマンド・書き込みがすぐ通るようにした**（#91）: CLI の子のフックが、承認を足した範囲ではなくブリーフの範囲で判定していたのを、有効な範囲で判定するようにした。起動のときの許可の一覧にない承認済みのコマンドは、承認した形そのもの（語の数まで同じ）で、任意のコードが動く形でないときだけ、フックが明示の許可を返す（dontAsk で断られない）。承認した書き込みの場所への書き込みにも、明示の許可を返す。引用符を含む許可（`git grep -E "A|B"` など）が、子の打つ同じ形に当たらなかったのも直した（許可の項目も、命令と同じく引用符を外して比べる）。子の受信箱のブリーフにも、承認済みの拡張を足した範囲を出す。
- **調べ役などの子が、作業ツリーの中を Bash の `ls`・`find`・`grep`・`git ls-files`・`git grep` で探せるようにした**（#92）: Claude Code の native 版は Glob・Grep の道具を出さず、Bash の find・grep で探させるが、子のフックが範囲の許可のコマンドにないとして止めていたため、子が何も探せなかった。これらは範囲によらず許す（作業ツリーの中だけ。オプションは許す表にあるものだけを通し、リンクをたどる旗・コマンドを動かす旗・ファイルを取る旗、引用符の外のパターン、外のパス、禁じる場所は断る）。統合と子の skill の案内も、道具が見えないときは Bash で探すと書きそろえた。
- **常駐を外すとき、TouRyou.app がなければ LaunchServices の登録の解除を飛ばしたと知らせる**（#79）: `touryou launchd uninstall` で、current の中に TouRyou.app がないのに「登録を解いた」と出ていたのを、`apply` にそろえて「飛ばした」と出すようにした。

### 内部の変更

- **状態画面の作り直しの調べ・仕様・表示モデル・関係図の束と試験**（#89）: 調べと画面の見本（#96）、要求・仕様・設計・ADR（#103）。表示モデル（`uiViewOf`）に、題（目的の先頭 80 コードポイント）・最後の動き・人の要対応の数（`needsHuman`）・作業の状態の 3 段（`band`）・受信箱の `ref`・`stall`・拡張要求の時刻・やり取りの段（`flows`。本文は載せない）を足した（#104）。関係図は `rete`・`rete-area-plugin`・`rete-readonly-plugin`（版は完全に固定）を esbuild で束ねた `/ui/graph.js` で、描画のプラグインを使わず自前で描く（#105・#106・#109）。SVG を作るのは `svgEl` の 1 か所、動く玉の `offset-path` も 1 か所に閉じ、自前のコードは今の走査に、束ねたライブラリは禁止の API の不在と束ね直しの一致の試験にかける。画面のタグの許可リストに `details`・`summary`・`code` を足した（#107）。画面の試験（Playwright。版 1.64.1 を一時の場所に入れる）を、CI の ubuntu・node 22 のジョブで流す。`docs/images` の画面写しを撮り直した。
- **手で marketplace を足した人には project の marketplace の固定が効かないことを、文書に書いた**（#100）: user の設定の項目が勝ち `main` に追従すること、固定したいときの手順（user の項目に `ref` を足し、固定した参照で `marketplace add` をし直す。版上げのたびに直す）、`marketplace remove` は plugin とそのデータを消すので使わないことを、`docs/release.md` に書き、`README.md`・`docs/plugin.md` からそこを指した。
- **project 設定の marketplace の参照を、変わらない tag `marketplace-v<版>` に固定した**（#90）: `.claude/settings.json` の `extraKnownMarketplaces` に `ref: marketplace-v0.1.2` を足した（これまでは `main` に追従していた）。`release.yml` の `marketplace-self` の PR が、`marketplace.json` と一緒に `ref` も新しい版に書き換え、マージのあとに管理者が手元から tag を付ける（`docs/release.md` の 5-a）。tag の決まり（ruleset `release-tags`）の対象に `refs/tags/marketplace-v*` を足し、管理者だけが作れ、付け直し・削除できないようにする。PR の CI で `ref` の名前が版と合うかを、`marketplace-ref.yml` で、tag の push のときは tag の中の版が tag 名と合うかを、日に 1 回は `main` の `ref` の tag があり中の版が合うかを照らす（`scripts/check-marketplace-ref.sh`）。
- **PR ごとの macOS のジョブを 1 つにまとめ、機械が割り当てられなかったときは 1 回だけ自動で走らせ直す**（#84・#85）: `dist-smoke.yml` を `ci-macos.yml` にまとめ、1 つのジョブで `scripts/check.sh` と配布物の確かめを続けて行うようにした（Mac の機械を 1 台だけ待つ）。`macos-capacity-rerun.yml` を足し、`CI (macOS)`・`Release` が「was not acquired by Runner」だけで落ちたとき、落ちたジョブを 1 回だけ走らせ直す（試験の失敗は走らせ直さない）。
- **手順書に、tag を付けるのは決まりを越えてよい管理者で、手元から push すると書く**（#80）: `docs/release.md` の 3 に、ruleset で tag を作れる人が限られていること、「Bypassed rule violations … creations being restricted」の行のあとに `* [new tag]` が出れば成功であること、クラウドのセッションからの push は 403 で断られるので管理者に頼むことを書き足した。
- **project の設定に、touryou の marketplace と plugin、frontend-design の plugin を登録した**（#87・#97）: このリポジトリの中で Claude Code を開く人（touryou を開発する人）向け。

### 上げ方

v0.1.2 以前を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。

1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.3 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。
5. 状態画面は、`/touryou:ui`（または Mac のターミナルで `touryou ui`）で開き直す。**`/ui#token=…` の URL（ブックマーク・履歴）では、もう接続しない**（#88）。開いていた画面は、daemon の起動し直しで切れるので、開き直す。
6. marketplace の固定（#90）について、README のとおりに入れて使っている人は、何もしなくてよい。touryou のリポジトリの中で Claude Code を開き、前に手で `claude plugin marketplace add comcreate/touryou` をした人だけ、固定したいときは `docs/release.md` の「手で marketplace を足した人には、project の固定が効かない」（#100）に従う（しなくても、plugin は `main` に追従して動く）。

## 0.1.2（2026-11-16）

### 利用者に見える変更

- **常駐のログイン項目を「TouRyou」の名前で出す**（#76。#73）: macOS の配布物に `TouRyou.app` を置き、同梱の node を `Contents/MacOS/TouRyou` に入れて、入れ物ごと手元の署名（ad-hoc）にした（`bin/node` はそこへのリンクで、node は 1 つ）。`touryou launchd init` の plist は `current/TouRyou.app/Contents/MacOS/TouRyou` で daemon を起こし、`AssociatedBundleIdentifiers`（`com.comcreate-info.touryou`）を付ける。`apply` は TouRyou.app を LaunchServices に登録し、`uninstall` は解く。v0.1.1 の形（`current/bin/node`）・v0.1.0 の形（`run-daemon.sh`）の生成物は、バイト単位で同じときだけ置き換える。ログイン項目は「TouRyou」の 1 項目で、「開発元を識別できない項目」と出るのは ad-hoc の署名のためで正常。Developer ID の署名は、本番の正式リリースの前に見直す（ADR）。
- **/setup などの案内の、取得の大きさとログイン項目の名前を実際に合わせる**（#75。#74）: 取得の大きさを「約 150MB」から「約 41MB」（v0.1.1 の tar.gz。展開後は約 130MB）にした。常駐を入れたときのログイン項目の名前を、実際の出方に合わせた（v0.1.2 からは「TouRyou」の 1 項目。#73）。導入の script の知らせの文・`touryou launchd init` の知らせの文・`README.md`・`docs/cli.md`・`docs/launchd.md`・`docs/release.md`・手の確かめの一覧も合わせた。

### 内部の変更

- **hono の例外の後片付け**（#51）: @hono/node-server 2.1.6 が公開から 14 日を過ぎるので、#71 で足した `pnpm-workspace.yaml` の `minimumReleaseAgeExclude` の例外を消した（入る版は変わらない）。
- **ログイン項目の sh・bash の説明を直す**: ログイン項目の `sh`・`bash` は TouRyou の項目ではなかった（入れる前からある、ほかのものの項目。v0.1.0 の常駐が出していたのは `run-daemon.sh` の 1 つ）ので、`docs/launchd.md`・`docs/cli.md`・設計書・手の確かめの文書と、`/touryou:setup` の定型文を直した。0.1.1 の節は、そのときの記録として変えていない。
- **v0.1.0・v0.1.1 の形の常駐からの引っ越しの試験**（#76。#73）: `touryou launchd init`・`apply`・`uninstall` が、v0.1.0 の形（`run-daemon.sh`）と v0.1.1 の形（`current/bin/node`）の生成物を、バイト単位で同じときだけ置き換える・外すことを試験で守る。ad-hoc の署名と Developer ID の判断を ADR に書いた。

### 上げ方

v0.1.0・v0.1.1 を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。

1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.2 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。「はい」のあと、常駐の plist が新しい形（TouRyou.app の中の node で daemon を起こす。#73）に置き換わり、ログイン項目が「Node.js Foundation」（v0.1.1）から「**TouRyou**」の 1 項目に変わる。「開発元を識別できない項目」と出るのは、手元の署名（ad-hoc）のためで正常。v0.1.0 から上げたときは `run-daemon.sh` の項目が消える（`sh`・`bash` の項目は TouRyou の項目ではない）。plist を手で直していたときは、置き換えずに止まるので、`docs/launchd.md` の「古い形からの引っ越し」に従う。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。

## 0.1.1（2026-11-16）

### 利用者に見える変更

- **/setup の許可の確認を、知らせた回数に合わせる**（#69。#63）: `/touryou:setup` の中で走らせる Bash を 3 つ（導入・設定・常駐の登録）だけにし、node の道具や `/touryou:start`・`/touryou:service` の中身を代わりに呼ばない（確かめは script の出力と Read で行い、接続の確かめは利用者に `/touryou:start` を打ってもらう）。知らせる回数を書き分けた（常駐あり 3 回・なし 2 回・版を上げるときは 1〜2 回）。設定の段でパスを言い直したときは、その段だけをやり直せる。回数の確かめは、次の実機で行う。
- **同じ版のときに、/setup が「配布物を取得します」と言い切らない**（#67。#62）: `/touryou:setup` が導入の script の前に言う定型文を「導入の script を実行します。初めて・版が変わったときは、配布物を取得します（約 150MB）。同じ版が入っているときは、取得しません」にした。実際に取得したかは script の出力が知らせる。
- **/setup の検査の一覧のファイルを ~/.touryou/work に残さない**（#66。#61）: `install-runtime.sh` が中身の検査で作る一覧（`list.txt`・`list-v.txt`、約 0.9MB）を、置き場の中の一時ディレクトリに作り、成功でも失敗でも、中断（Ctrl-C・SIGTERM）でも消す。`~/.touryou/work` に残るのは、取得した tar.gz だけ。
- **常駐の plist から、shell を通さず同梱の node で daemon を直に起こす**（#70。#64）: ログイン項目に `run-daemon.sh`・`sh`・`bash` の 3 つが「開発元を識別できない項目」として出ていた。`touryou launchd init` の plist は、`current/bin/node` で `current/lib/dist/bin.js` を直に起こし、`run-daemon.sh` を作らない（ログイン項目は `node` の 1 項目の見込み）。版は plist に書かず、配布物の版の印（`lib/dist-version`）を daemon が読む。v0.1.0 の形の生成物は、同じ `--org`・`--path-prefix` の古い `init` の生成物とバイト単位で同じときだけ置き換え（手で直していれば止まる）、`uninstall` は古い形も外す。上げたあとも `sh`・`bash` の項目が残ることがあるが、害はない（`docs/launchd.md`）。
- **常駐の登録の前に、設定を daemon と同じ検査にかける**（#70。#65）: `touryou-daemon --check-config`（起動せず、設定の読み込み・実パス・`repoRoot` が git のリポジトリかを確かめる）を足した。`launchd init`・`apply` と、`/setup` の版上げ（常駐の daemon を止める前）がこれを実行し、通らなければ何も変えずに止まる（値は伏せる）。`launchd status` は、last exit code が 0 以外なら `daemon.log` の最後の失敗の行を出す。
- **配布物から、ビルドの場所を指す壊れたシンボリックリンクを除く**（#56）: v0.1.0 の tar.gz には、pnpm deploy が残した `lib/node_modules/.pnpm/node_modules/@touryou/daemon`（CI のマシンの元のソースを指す）が入り、新しい `/touryou:setup` が「外を指すシンボリックリンクがある」で止まった。v0.1.1 の配布物から、`scripts/dist-build.sh` が展開先の外を指す・行き先のないリンクを取り除き（取り除いたものをビルドの出力に出す）、`scripts/dist-smoke.sh` が `/setup` と同じ検査（`install-runtime.sh` の関数）を tar.gz に当ててから Release に付ける。`/setup` の検査は緩めていない。
- **macOS の bash 3.2 で、日本語の表示の直前の変数で導入の script が止まるのを直す**（#47）: `plugin/scripts/` の shell script の変数を、すべて `${名前}` の形にした（UTF-8 のロケールの bash 3.2 は、`$ver）` の全角の文字を名前の一部として読む）。`pnpm validate:plugin` が、`plugin/scripts` の `$名前` と、`$名前` のすぐあとの ASCII でない文字（`scripts/*.sh` も）を拒む。試験を UTF-8 のロケールでも走らせる。
- **本体の導入を plugin の中の script にまとめた**（#12）: `/touryou:setup` の取得・照合・展開・付け替え・動作の確かめと、版が変わったときの常駐の daemon の起動し直し（「はい」のあとだけ）を、plugin の中の `scripts/install-runtime.sh` が 1 回で行う。承認の確認は約 12 回から約 3 回になった。本体と plugin の版が違うと、セッションの始まりに知らせる（知らせるだけ）。
- **plugin の一番上の bin/ をなくす**（#36）: 中継を `plugin/bin/touryou-mcp-shim.sh` から `plugin/scripts/touryou-mcp-shim.sh` に移し、claude.ai・Cowork・組織の設定からも plugin を入れられるようにした（一番上に `bin/` がある plugin は、そこから入れられない）。`pnpm validate:plugin` が、`plugin/bin/` があれば（空でも）拒む。update の直後のセッションは、`/reload-plugins` までは古い版の置き場の中継を使い続ける（古い置き場は残るので動く）。
- **退役を SSE で知らせ、mcp が張り直さずに止まる**（#32）: 子のトークンが役目の終わり（受理など）で失効したら、daemon はノードの購読に `event: retired` を 1 件送ってから閉じる（heartbeat を待たない）。子の mcp はこれを受けたら張り直さず、資格情報を空にして止まる。退役のあとの 401（`apiAuthFailed` の `retiredExpired`）が出なくなる。古い daemon・古い mcp との組み合わせは、今までどおり。
- **退役したトークンでのくり返しの認証の失敗を知らせる**（#31）: 退役した紐付けのトークンでの呼び出し（`retiredExpired`）が、1 つの窓（1 分）で閾値（既定 3。`rateLimit.alert.retiredThreshold` で 2〜100000）以上になったら、根の受信箱に `info` を 1 件出す。ほかの認証の失敗の警告とは、閾値・間隔・解決を別に見る。
- **退役したトークンでの認証の失敗を retiredExpired と記録する**（#7）: 退役（受理など）で失効させた紐付けのトークンでの認証の失敗を、`apiAuthFailed` の理由 `retiredExpired` として記録し、期限切れ（`expired`）と見分けられるようにした。子の mcp は、退役で購読を切られたあとの 401 で張り直しをやめる。
- **停止の要求の seq を、追記の結果からとる**（#27。#10）: daemon の `node.stop` が、停止の要求の `stopSeq` を、追記のあとの状態ではなく追記の結果の seq からとる（停止の追記のあとに別の記録が入っても、違う seq を返さない）。seq が取れないときは `internal` で失敗する。
- **止まった子の未回答の判断を tree に出す**（#8）: `touryou tree --json`・`touryou tree <nodeId>` に、止まった子の未回答の判断（`pendingDecisions`）が出る。
- **回答を子に届けたかを answer に出す**（#9）: `touryou answer` が、回答を子に届けたか（daemon の `decision.answer` の結果の `delivery`）を出す。
- **依存の脆弱性の修正**（#15）: 配布物に入る依存を、既知の脆弱性を直した版に上げた（zod 4.6.7〔high〕・body-parser 2.4.0〔high〕・qs 6.16.2・fast-uri 3.1.9・ip-address 10.7.5）。
- **setup で子に commit させるかを尋ねる**（#5）: `/touryou:setup` の設定の手順で、子に commit させるか（`git add`・`git commit` を根の範囲に入れるか）を尋ねるようにした。根の範囲に収まらない子の起動の失敗（`scopeNotSubset`）は、直す場所（`config.json` の `rootScope`）と、daemon の起動し直しが要ることを言う。
- **範囲違反は「フックが拒んだ」と明示**（#6）: 範囲違反の受信箱の項目は、「フックが拒んだ」ことをはっきり言う。統合の skill は、その言葉のまま人に伝える。
- **画面の使い勝手の直し**（#13）: 確認を開くと、確認の欄まで動いてフォーカスが移る。Desktop・CLI の子の停止未完了と、根に出る Desktop の子を確かめる依頼は、赤の「失敗」でなく「停止の代行依頼」として出す。受理・回収可・アーカイブのノードに「要対応」の数を出さない。打ち込ませる ID は 1 回のクリックで選べる。接続できないときに理由と確かめることを出す。入力欄に id・name を付ける。
- **受理した子のセッションの片付け**（#3）: 受理（`node_review` の accept）した CLI の子の裏のセッションは、親への依頼（`claude stop` → `claude rm`）で片付くようになった。状態は verified のまま。依頼の出し直しは `node_stop`。
- **統合の道具 `node_integrate`**（#4）: 受理した子のブランチを親のブランチへ fast-forward だけで統合する。できなければ何も変えずに理由（`notFastForward`・`targetDirty`）を返す。
- **表示名を TouRyou にする**（#40）: README の見出し・ロゴの代替テキスト・アイコンの `<title>`・marketplace の説明・デスクトップアプリの拡張機能の表示名と説明を TouRyou にした。パッケージ・コマンド・環境変数などの識別子は touryou のまま（変更はない）。
- **marketplace.json に説明を足す**（#23。#17）: `.claude-plugin/marketplace.json` に `metadata.description` を足した（marketplace の一覧に説明が出る）。`release.yml` の `marketplace-self` の書き換えが、これを保つことを試験で守る。
- **正式なアイコンとロゴ**（#19・#38）: 仮のアイコン（`assets/icon/`）を正式なものに置き換え、README の先頭にロゴを足した。

### 内部の変更

- **hono・@hono/node-server を、弱点を直した版に上げる**（#71。#51）: MCP SDK の推移的な依存の hono を 4.13.13 から 4.13.16 に、@hono/node-server を 2.1.3 から 2.1.6 に上げた（`pnpm-workspace.yaml` の overrides）。hono の 5 件（moderate 4・low 1）と @hono/node-server の 3 件（moderate。GHSA-7v5p-43qr-wch5 を含む）が直る。@hono/node-server 2.1.6 は公開から 14 日に届かないため、利用者の許可を得て、中身を確かめたうえで `minimumReleaseAgeExclude` にこの 1 版だけを足した（14 日を過ぎたら消す）。どちらも SDK の HTTP の道筋（streamableHttp）だけが使い、TouRyou の mcp（`Server` と `StdioServerTransport`）と daemon（自前の HTTP）からは届かない。tar.gz には入るが読み込まれず、.mcpb（esbuild で 1 ファイル）には入らない。
- **daemon が使っていない MCP の SDK への依存を外す**（#60。#53）: `packages/daemon/package.json` から `@modelcontextprotocol/sdk` を外し、lockfile を作り直した（削除だけ。新しい版は入れていない）。mcp・cli は、引き続き SDK を使う。`scripts/dist-build.sh` のコメントを、SDK の解決の道筋に合わせた。
- **出す前の /setup の確かめを、フォークの rc の配布物で行う**（#58。#48・#56）: v0.1.0 の配布物は #56 の壊れたリンクで `/setup` の検査に止められ、`docs/setup-verification.md` の A が通らない。新しい A' は、フォークの試しのリリース（例 `0.1.1-rc.0`）の zip をそのまま写しにし、手元の写しだけ `install-runtime.sh` の `REPO_URL` と `plugin.json` の `repository` をフォークに書き換えて（1 か所ずつを確かめる）、S10〜S13 を通す。配る script・`plugin.json` は変えていない。`docs/release.md` の 2-a・フォークの検証の例の版（`0.1.1-rc.0`）・後始末の時期を直した。`check_links` の注を実際の動き（行き先の親が中にあれば、行き先のないリンクは通す）に合わせた。
- **新しい /setup の実機の確かめの手順**（#48）: `docs/setup-verification.md` を足した。tag の前は、手元の plugin の写しに直前の Release の `checksums.json` を置いて `claude --plugin-dir` で `/touryou:setup` を通し（S10〜S13。版上げは複製した版で模造する）、tag の後は zip の `checksums.json` を確かめてから marketplace の PR をマージし、update → `/setup` → Q8 を行う。取得先は本番のまま、script には手を入れていない。`docs/release.md` の手順に 2-a と 6 を足した。
- **Dependabot で actions の版を上げ、patch・minor を自動でマージする**（#44）: `.github/dependabot.yml` で、workflow の actions の上げを週に 1 回、patch・minor は 1 本の PR に、メジャーは actions ごとの別の PR にする（公開から 14 日たった版だけ）。`dependabot-auto-merge.yml` が、github-actions の patch・minor で `.github/workflows/` の中だけを変える PR に auto-merge を付け、必須の check が通ってからマージされる。メジャーの上げは人がレビューする。マージのあとは `dependabot-main-ci.yml` が main で `ci.yml` を起こす。リポジトリの設定の「Allow auto-merge」が要る（`docs/release.md`）。
- **Dependabot による actions の上げ**（#45・#46）: `pnpm/action-setup` 6.1.0・`actions/setup-node` 7.1.0・`actions/upload-artifact` 7.0.2（#45。patch・minor の自動マージ）と、`actions/download-artifact` 8.0.2（#46。メジャー。人がレビューしてマージ）。
- **必須の check を docs だけの PR・marketplace-self の PR でも出し、コミットのメールを確かめる**（#21。#14）: `ci.yml` は `paths-ignore` を使わず、docs などだけの変更ではジョブの中で重い段を飛ばして成功で終える。`marketplace-self` が出した PR のブランチで `ci.yml` を `workflow_dispatch` で起こす。author・committer・`Co-authored-by` のメールが noreply の形でなければ失敗する（`scripts/ci-commit-emails.sh`）。
- **Desktop の子を起動時の整合でプロセスと照合しない方針**（#24。#11）: 方針を設計書に書き、試験を足した（動きは変えていない）。
- **文書の地の文の製品名を TouRyou にそろえる**（#42）: docs・README・SECURITY・.sdd・plugin の commands と skills の地の文で、製品として読まれる touryou を TouRyou にした。コマンドを指す素の touryou はバッククォートで囲んだ。バッククォートの中・コードが出す文字列（受信箱の知らせ・フックの文）・ファイル名・URL・ADR の過去の項は変えていない。
- **使わない .gitkeep を消し、actions の版をそろえる**（#18）: `packages/core/test/.gitkeep` と `plugin/agents/.gitkeep` を消した（`plugin/agents/` は任意にした）。workflow の `actions/checkout`・`actions/setup-node`・`pnpm/action-setup` を、それぞれ v7.0.1・v7.0.0・v6.0.10 にそろえた。

### 上げ方

v0.1.0 を入れている Mac で、次のとおり（細部は `docs/setup-verification.md` の C と、`/touryou:setup` の手順〔`plugin/commands/setup.md`〕）。

1. plugin を上げる。

   ```sh
   claude plugin marketplace update touryou
   claude plugin update touryou@touryou --scope user
   ```

2. 新しいセッションで `/touryou:setup` を実行する（本体が v0.1.1 に入れ替わる）。セッションの始まりに、本体と plugin の版の違いの知らせが出ることもあるが、出なくても実行する。
3. 常駐（launchd）させているときは、`/touryou:setup` が daemon の起動し直しの同意を聞くので、「はい」と答える（「いいえ」なら何も変えずに止まる）。「はい」のあと、常駐の plist が新しい形（同梱の node で直に起こす。#64）に置き換わり、ログイン項目の出方が変わる（`run-daemon.sh` が消え、`node` の項目になる見込み。`sh`・`bash` の項目は残ることがあるが、害はない）。plist を手で直していたときは、置き換えずに止まるので、`docs/launchd.md` の「古い形からの引っ越し」に従う。
4. 上げる前から開いている統合セッションは、古い版の `touryou-mcp` のまま動き続ける。`/mcp` で `plugin:touryou:node` を選んで Reconnect する（Reconnect がない画面なら、Claude Code を起動し直す）。そのあと `/touryou:start` で、接続を確かめる。

## 0.1.0（最初の公開）

最初の公開の版です（公開より前の開発の履歴は、このリポジトリには含めていません）。

- **統合セッション 1 対 作業セッション n の木**: 統合セッション（人が対話する根）から、子のセッションへの依頼・進捗・判断・完了の報告・受理と差し戻し・回収を、daemon（`touryou-daemon`）が木として記録し、受信箱で知らせる。
- **子は親が起動する**: touryou はセッションを起動せず、Anthropic の認証も扱わない。親のセッションが受信箱のコマンド（`claude --bg …`）を実行して子を起動し、子が `child_bind` で紐付き、`inbox_fetch` で知らせを読む。停止は `claude stop`、削除は `claude rm`（`docs/plugin.md`）。
- **Claude Code plugin**: skill `integrator`・`child`、コマンド `/touryou:setup`・`start`・`status`・`service`・`desktop`、フック、統合セッションの MCP（`touryou-mcp --stdio`。落ちない中継つき）。入れ方は `claude plugin marketplace add comcreate/touryou` → `/plugin install touryou@touryou` → `/touryou:setup`。
- **配布物**: macOS（Apple Silicon）用の Node 同梱の tar.gz を GitHub Release に付け、`/setup` が plugin の `checksums.json` の sha256 と照合してから入れる。Claude デスクトップアプリの拡張機能（`.mcpb`）も付ける。
- **常駐**: `touryou launchd init|apply|status|restart|stop|uninstall`。plist の Label の既定は `touryou.daemon`（`--org com.example` で `com.example.touryou.daemon`）。
- **安全**: daemon の身元の確かめ（トークンを送る前に毎回）、作業の範囲のフック、状態の置き場の権限・ACL の確かめ。試験用の `TOURYOU_CLI_ALLOW_UNVERIFIED` は開発のビルドだけで効き、配布物では効かない。
- 人間用コマンド `touryou`・HTML の画面・Desktop の子（実験的）。

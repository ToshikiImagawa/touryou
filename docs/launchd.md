# daemon を常駐させる（launchd）

macOS（arm64）で、`touryou-daemon` を、ログイン時に自動で動かす手順です。常駐させるのは **daemon だけ**です（統合セッション用の `touryou-mcp` は、plugin が stdio で起動するので、常駐は要りません）。

- **plist は、`touryou launchd init` が生成します**（起動スクリプトは作りません。plist から、同梱の node で daemon を直に起こします。#64）。読み込み・止める・外すは、`touryou launchd apply|status|restart|stop|uninstall`（`docs/cli.md`）か、plugin の `/touryou:setup`（手順 3）・`/touryou:service` で行います。
- 生成物にも plist にも、秘密は入りません（TouRyou は Anthropic の認証を扱いません。daemon が作るトークンは `state` の中だけにあります）。
- 文書では、パスを記号で書きます: `<H>` は、自分の `$HOME` の絶対パス（`printf %s "$HOME"` で得る）。
- 事実（docs の記載・コードで確認）と、推測・未確認は、分けて書きます。

## supervisor 構成（#288・#300。これが新しい形）

常駐の項目は **supervisor の 1 つだけ**（Label `touryou.supervisor`）です。supervisor が、登録簿（`<H>/.touryou/registry.json`。`{"configs": [設定の絶対パス, …]}`）の設定ごとに、daemon を別のプロセスで起こして見張ります。daemon ごとの plist は作りません（以下の「前の形」は、前の置き場から移行〔`touryou migrate`。下の「前の置き場からの移行」〕するまでの間だけ使います）。

| 項目 | 内容 |
|:--|:--|
| plist | `<H>/.touryou/launchd/touryou.supervisor.plist` に生成し、`<H>/Library/LaunchAgents/` に置く。ProgramArguments は、`TouRyou.app` の node で、同梱の `touryou` の `supervisor run`。`KeepAlive` は `SuccessfulExit` が false（異常終了のときだけ起こし直す）・`ThrottleInterval` あり |
| `AbandonProcessGroup` | **true**。daemon は detached（独立のプロセスグループ）で起こすが、念のため、launchd が supervisor を止める・外すときに、同じグループの子を殺さないようにする。supervisor を止めても、起こした daemon は止まらない |
| ログ | supervisor: `<H>/.touryou/logs/supervisor.log`。daemon ごと: `<repoRoot>/.touryou/logs/`（daemon が書く） |
| 登録 | `touryou supervisor register`（設定の検査〔`--check-config`〕を通ったものだけ。実行した場所から上へ探した設定、または `--config <絶対パス>`）。外すのは `unregister`（登録簿の 1 行だけ。daemon・設定・state には触れない） |
| 見張り | 既定は 30 秒ごと。daemon の窓口が応答すれば（未認証の `GET /v1/whoami` が 401）何もしない。**同じ設定の daemon がすでに動いていれば、起こさない（先勝ち）**。動いていなければ、`daemon.pid` に pid を記録して起こす |
| 連続失敗の抑制 | 起こしたのに、一度も応答しないまま落ちる設定は、30 秒から倍々（上限 15 分）で、次に起こすまでの間を延ばす。応答が確認できれば、元に戻る。supervisor の出力には `backoff`（理由つき）と出る |
| 状態の書き出し | 1 周ごとに、`<H>/.touryou/supervisor-state.json`（0600）へ、設定のパスと `backoff`・`startFailed` の回数・次に起こす時刻だけを書く（理由の文・`stateDir` は書かない）。失敗の記録は supervisor のメモリにしかないので、別のプロセスの `touryou supervisor status --json` は、これを読む。書けなくても見張りは止まらない |

### コマンド

| コマンド | 内容 |
|:--|:--|
| `touryou supervisor run` | 見張りの本体（launchd が起こす。端末から動かすと前面で動く）。SIGTERM・SIGINT で見張りだけを止める（daemon には触れない） |
| `touryou supervisor init` | plist を `<H>/.touryou/launchd` に生成する（`--path-prefix <ディレクトリ[:…]>` で PATH の先頭に足す。同じ内容なら何もせず、違う内容の既存は上書きしない） |
| `touryou supervisor apply --yes` | plist を LaunchAgents に置き、`launchctl bootstrap` で読み込む（同意のあとだけ） |
| `touryou supervisor status [--config <設定>｜--all]` | supervisor の読み込みの状態と、対象の設定ごとの daemon の有無（読み取りだけ） |
| `touryou supervisor status --json [--config <設定>]` | `status` と同じ実態を、1 行の JSON で返す（読み取りだけ。メニューバー表示など、別のプロセスが読む。登録ごとの `state`・`startFailure`、supervisor の読み込みの状態、入っている版。形は `docs/cli.md` の「supervisor の状態を機械可読で読む」）。既定は登録簿の全件。終了コードに関わらず、標準出力は JSON |
| `touryou supervisor stop` | supervisor を止める（起こした daemon は止まらない。plist は残るので、次のログインでまた動く） |
| `touryou supervisor restart [--config <設定>｜--all]` | supervisor が起こした daemon（`daemon.pid` の記録があるもの）に SIGTERM を送る。supervisor が、次の周で起こし直す。手で起こした daemon には送らない |
| `touryou supervisor register` / `unregister` | 登録簿に足す・外す |
| `touryou supervisor uninstall --yes` | supervisor を止め、生成した plist を消す（ログ・登録簿・各リポジトリの `.touryou` は残す。daemon は止まらない。前の形の plist が LaunchAgents に残っていなければ、`lsregister -u` も行う） |

`--config` と `--all` は、同時には指定できません。どちらも付けないときの対象は、実行した場所から上へ探した設定です（`docs/config.md` の「設定ファイルの探し方」）。

### メニューバーの部品（macOS だけ。#291）

メニューバーに、リポジトリごとの daemon の状態を出す、小さな Swift の部品です（SwiftBar・xbar は使いません。ADR: `.sdd/adr/touryou-291-menubar.md`）。

| 項目 | 内容 |
|:--|:--|
| 実体 | `TouRyou.app/Contents/MacOS/TouRyouMenu`。ソースは `packages/menubar/TouRyouMenu.swift`（AppKit の `NSStatusItem`。Dock には出ない〔`.accessory`〕）。`scripts/dist-build.sh` が、Mac のビルドのときだけ、`swiftc` で作り、先に単独で ad-hoc の署名をしてから、`TouRyou.app` を署名する |
| 最低の macOS | **13.5**（`-target arm64-apple-macosx13.5`）。同梱の Node 22 の公式の配布物が macOS 13.5 以上を求めるので、部品だけ低くしても動かない |
| 読むもの | 30 秒ごとに `$HOME/.touryou/current/bin/touryou supervisor status --json` を実行して読む。トークン・`stateDir` は扱わない（`status --json` にも出ない） |
| 出すもの | リポジトリ名（`repoRoot` の末尾。設定のパスは tooltip）・状態（動いている・停止・応答なし・起動に失敗中〔`backoff`・`startFailed`〕・設定の問題）・入っている版（このメニューを起こした版と違うときだけ「このメニューは <版> のまま動いている」と添える）。メニューバーには、文字ではなく TouRyou のアイコン（`Contents/Resources/menubar-template.png`・`@2x`。テンプレート画像）を出す。失敗中は横に「!」。アイコンが読めないときは文字「TouRyou」 |
| 操作 | **3 つだけ**: 状態画面を開く（`touryou ui --config <設定>`）・daemon の起動し直し（`touryou supervisor restart --config <設定>`。確認の文を出す）・メニューを閉じる（部品の終了）。`apply`・`uninstall` は出さない |
| 起こし方 | supervisor が、**起動のとき 1 回だけ**、detached・unref の子として起こす（daemon と同じ作り。`packages/cli/src/menubar.ts`）。`$HOME/.touryou/menubar.pid`（0600）の pid が生きていれば、起こさない（二重に起こさない）。実行ファイルがなければ（macOS でない・前の版）、何もしない。ログは `$HOME/.touryou/logs/menubar.log` |
| 閉じたあと | 毎周は起こさないので、「メニューを閉じる」で終えたものは、次に supervisor が起動する（ログイン・`supervisor apply`・`/touryou:service restart` など）まで、戻らない |

**未確認**（実機でしか確かめられない。手順は `docs/dist-manual-verification.md` の 7）: Gatekeeper（curl で取得した配布物の ad-hoc の部品が起動すること）・`NSStatusItem` の表示・ログイン項目が TouRyou の 1 つのままか・版上げで前の版のメニューバーのプロセスが残らないか。CI で確かめるのは、`swiftc` が通ること・Mach-O（arm64）・署名・配布物に入っていること。

### 既知の限界

- **版上げで、古い版の daemon が残る**: 先勝ちのため、supervisor の下で動いている daemon は、`current` を付け替えただけでは入れ替わりません。`/touryou:setup` の版上げ（`--restart-daemon`）は、supervisor を止め → `current` を付け替え → 新しい版で `supervisor apply --yes` → `supervisor restart --all` の順に、これを済ませます（同意は 1 回）。手で上げるときは、`touryou supervisor stop` → 付け替え → `supervisor apply --yes` → `supervisor restart --all` です。`restart` は、supervisor が起こした記録（`daemon.pid`）のある daemon にだけ終了を送り、supervisor が新しい版（`current` のリンク先）で起こし直します。
- **`status --json` の「入っている版」は、動いている版ではありません**: `supervisor.installedVersion` は、`<H>/.touryou/current/lib/dist-version`（いま `current` が指す配布物の版）です。版上げで `current` を付け替えても、動いている supervisor・daemon は、起こし直すまで前の版のままなので、2 つが食い違うことがあります（動いている版を返す口ではありません）。
- supervisor が落ちている間は、daemon が落ちても起こし直されません（KeepAlive が supervisor を起こし直すまで）。
- 前の形（daemon ごとの plist）と、supervisor を同じ設定に使うと、daemon が二重に起動しようとします（後から起動するものは、先勝ちで起こされず、`savedPortUnavailable`・`storeLocked` では起動しません）。移行（`touryou migrate`）は、前の daemon を止めて、前の常駐を、新しい daemon が応答してから外すので、この二重を作りません。

### 前の置き場からの移行（`touryou migrate --yes`。#301）

前の置き場（`<H>/.touryou/config.json`・`<H>/.touryou/state`・Label `touryou.daemon` の常駐）を、リポジトリの `<repoRoot>/.touryou/` と supervisor に切り替えます。`/touryou:setup` が、前の置き場の設定があるとき（`LEGACY_CONFIG: present`）に、同意のあとで実行します。設定の細部は `docs/config.md` の「前の置き場からの移行」。

| 段 | 内容 | 失敗したとき |
|:--|:--|:--|
| 0. 下調べ | 前の設定（通常のファイル・JSON）・`repoRoot` が実在する・新しい置き場に `config.json`・`state` がない・登録簿が読める（読み取りだけ） | 何も変えずに終了コード 1 |
| 1. 前の daemon を止める | `touryou.daemon` が読み込まれていれば `launchd stop`。窓口と pid が `absent` になるまで待つ（手で起こしたものは、止めずに断る） | 起動し直す（止めていれば）。終了コード 1 |
| 2. `state` のコピー | 権限を保つ。`daemon.pid`・リンク・特殊ファイルは写さない（リンクは断る）。前の `state` がなければ空で作る | 作った `state`（と、作った空の `.touryou/`）を消す |
| 3. 新しい設定を一時の名前で書く | `config.json.migrating`（0600）。`stateDir` だけを新しい `state` に置き換える | 一時の設定を消す |
| 4. 検査 | `touryou-daemon --check-config --config <一時の設定>`。通らなければ、`.gitignore` に `.touryou/` を足すよう案内する | 作ったものを消す |
| 5. 名前を変える | `config.json` にする（ここから新しい置き場が「設定済み」） | — |
| 6. 切り替え | 登録簿に足す → `supervisor apply --yes` → 新しい daemon の窓口が応答する（`daemon.pid` と `port`、未認証の `whoami` が 401）まで待つ | 登録簿の 1 行・新しい daemon（`daemon.pid` に SIGTERM）・設定・`state` を消し、前の常駐を起動し直す |
| 7. 前の常駐を外す | `launchd uninstall --yes`（新しい daemon が応答してからだけ）。そのあと TouRyou.app の LaunchServices の登録を `lsregister -f` で戻す | **戻さない**（新しいほうが動いている）。手で外す手順を出して終了コード 1 |

- **元は消しません**（前の設定・`state`）。前の `.touryou/launchd` の plist も残ります。要らなければ、動作を確かめてから自分で消します。成功すると、移行済みの印（`<H>/.touryou/legacy-migrated.json`）を書きます。印があると、`/setup` の `LEGACY_CONFIG:` は、前の設定が残っていても `absent` になります（また移行を勧めない）。
- 失敗して戻すとき、段 6 で入れた supervisor（plist と読み込み）は、そのまま残ります（登録簿の 1 行だけを外すので、daemon は起こされません）。
- 移行のあと、前の `touryou launchd` の操作ではなく、`touryou supervisor`・`/touryou:service` を使います。
- 対象は、前の設定の `repoRoot` の 1 つだけ。別名の daemon（`launchd init --config`）は、そのまま動き、移行の対象にはなりません。
- 移行のあと、このセッションの node は、新しい daemon に `/mcp` の Reconnect でつなぎ直します。

## 前の形（daemon ごとの plist。移行までの間）

以下は、前の形（`touryou launchd init|apply|…`。daemon ごとに plist を作る）の説明です。

## 0. 前提と、できないこと

| 項目 | 内容 | 区分 |
|:--|:--|:--|
| 対象 | macOS の arm64。`/setup` を実行済み（`<H>/.touryou/current`・`<H>/.touryou/config.json`・`<H>/.touryou/state` がある） | 決定 |
| ポート | daemon の窓口のポートは、`state` の `port` に保存され、再起動しても変わらない | 事実（`docs/plugin.md`） |
| 同じ `stateDir` | 2 つの daemon を、同時に動かさない（SQLite を二重に開くと、`storeLocked` で失敗する。`packages/daemon/src/sqlite-store.ts`）。保存したポートが使われているときは、別のポートに移らず、`savedPortUnavailable` で起動しない（`packages/daemon/src/port-file.ts`）。端末で動かした daemon は、常駐を始める前に止める | 事実（コードで確認） |

### 取り消せない操作の確認（常駐では使えない）

`node.purge`（最終削除）・`node.discardedDrop`（保管の削除）・`node.reclaimInstruct`（破棄して回収）は、**Desktop の子の木では**、daemon の制御端末（`/dev/tty`）に出る確認コードで、人間の確認を要求します。**launchd で動かした daemon には、制御端末がない**ので、これらは `confirmationUnavailable` で実行できません（CLI の子だけの木は、確認が要らず、影響なし）。

- 対処: **Desktop の木で、これらが必要なときは、常駐を止めて（`touryou launchd stop`）、端末から `touryou-daemon` を起動し直す**。終わったら、常駐に戻す（`touryou launchd apply --yes`）。
- **確認の迂回（ファイルでの確認など）は、設計しない**（端末の確認コードの前提を弱めるため）。
- 未確認（推測）: launchd 配下の daemon に `/dev/tty` がないこと。

## 1. 生成する（`touryou launchd init`）

移行前の人だけ。新しく始める人は打たない。

```sh
"$HOME/.touryou/current/bin/touryou" launchd init [--org <逆ドメイン>] [--path-prefix <git のある場所>]
```

- 前提: `/setup` を実行済み。`launchctl` は実行しない。既存と違う内容のファイルがあれば、黙って上書きせず、何も書かずに止まる。生成先がシンボリックリンクなら、辿らずに止まる。
- **Label**: `--org` を省略すると、組織のドメインを含まない **`touryou.daemon`**（決定）。自分のドメインにしたいときは `--org com.example` のように付けると **`com.example.touryou.daemon`** になる（小文字の英数字とハイフンのラベルを、ドットで 2 つ以上つないだ形だけ）。launchd の Label は、一意な文字列であればよく、逆ドメインは慣習（`launchd.plist(5)`）。**`--org` を付けたら、`apply`・`status`・`restart`・`stop`・`uninstall` にも同じ値を付ける**。
- 生成するもの（`<H>/.touryou` の下。`LaunchAgents` には置かない）:

| ファイル | 権限 | 中身 |
|:--|:--|:--|
| `launchd/<Label>.plist` | 0644 | 下の 2 |
| `logs/`（ディレクトリ） | 0700 | daemon のログ `daemon.log` |

- **古い形からの引っ越し**: v0.1.0 までの `init` は、`bin/run-daemon.sh`（`#!/bin/sh`）を作り、plist はそれを起こしていました。新しい `init` は、`launchd/<Label>.plist` と `bin/run-daemon.sh` が、**同じ `--org`・`--path-prefix` の古い `init` が生成したものとバイト単位で同じとき**だけ、plist を新しい形に置き換えます（`run-daemon.sh` は、`LaunchAgents` の古い形が次のログインで起こしうるので、まだ消しません）。どちらかを手で直していれば、何も書かず・消さずに止まります。`apply` は、`LaunchAgents` の plist が同じ `PATH` の古い形なら、止めて（`launchctl bootout`）から置き換えて読み込み、そのあとで `run-daemon.sh`（古い形と同じもの）を消します。`uninstall` は、古い形・新しい形のどちらも外します。
- `--path-prefix`: plist の `PATH` の先頭に足すディレクトリ（コロン区切りの絶対パス。Homebrew の `git` を使うときなど）。既定の `PATH` は `/usr/bin:/bin:/usr/sbin:/sbin`。

### 設定の検査（`init`・`apply` の前）

`init` と `apply` は、何かを書く・置く・`launchctl` を呼ぶ前に、`config.json` を **daemon と同じ検査**にかけます（`<H>/.touryou/current/bin/touryou-daemon --check-config --config <H>/.touryou/config.json`。daemon は起動せず、窓口・`state` に触れません）。

- 中身: 設定の読み込み（daemon の起動と同じ検査）と、`repoRoot`・`worktreeRoot` が実在する実パス（リンクを解決したもの）であること・`rootCwd` が `repoRoot` の配下に実在すること・`repoRoot` が git のリポジトリであること。
- `stateDir` が `repoRoot` の内側にあるときは、git で ignore 済みで、追跡されていないことも確かめます（そうでなければ `invalidConfig`。詳しくは `docs/config.md`「置き場の重なりの検査」）。
- 検査には、`HOME` と plist と同じ `PATH`（`--path-prefix` を含む）だけを渡します（常駐のときと同じ場所で `git` を探す。呼んだ側の環境は受け継がない）。
- 検査そのものを実行できない（daemon が置かれていない・`--check-config` を知らない古い版・時間切れ）ときは、設定の誤りと分けて「設定を検査できない」と出し、`/touryou:setup` での入れ直しを案内して止まります。
- 版を上げるとき（`/setup` の `--restart-daemon`）は、常駐の daemon を止める**前に**、新しい版の daemon で同じ検査をします。通らなければ、何も止めずに終わります。
- 通らなければ、**何も生成せず・plist を置かず・`launchctl` を呼ばずに**、終了コード 1 で止まります。理由（daemon の `失敗 [code]: …` と「次の操作」）と直し方を出します。**値（パス）は `<パス>` に伏せます**。
- 例: 前の日に消したフォルダを `repoRoot` が指したまま常駐にすると、daemon は起動のたびに `invalidConfig` で落ち、`KeepAlive` で起こし直され続けます。これを、常駐にする前に止めます。直したら（`config.json` の値を、今ある git のリポジトリ・フォルダの実パスにする。`/setup` のやり直しでもよい）、もう一度実行します。

## 2. plist の中身

- `ProgramArguments`: `<H>/.touryou/current/bin/node`・`<H>/.touryou/current/lib/dist/bin.js`・`--config`・`<H>/.touryou/config.json` の 4 つ（shell を通さない。#64）。`current` のリンクを通すので、版を上げても plist は変わりません。`WorkingDirectory`: `<H>/.touryou`。
- 版（`touryou-daemon --version`）は、plist に書きません。daemon が、配布物の版の印 `lib/dist-version`（`scripts/dist-build.sh` が置く）から読みます。
- `EnvironmentVariables`: `PATH` だけ（daemon は `git` を使うので、`git` のある場所を含める）。
- `RunAtLoad`: true。`KeepAlive`: `SuccessfulExit` が false（異常終了したときだけ、起動し直す）。`ThrottleInterval`: 30 秒。`Umask`: 077。
  - 設定の誤りでも、異常終了なので起こし直されます（30 秒ごと）。`KeepAlive` は変えず（ふつうの落ちたときの起こし直しを残す）、設定の誤りは、上の「設定の検査」で常駐にする前に止め、起きてしまったときは `status` の「最後の失敗」で理由を見せます。
- `StandardOutPath`・`StandardErrorPath`: `<H>/.touryou/logs/daemon.log`。

## 3. 読み込む・操作する（`touryou launchd …`）

| 操作 | コマンド | すること |
|:--|:--|:--|
| 常駐にする | `touryou launchd apply --yes` | plist を `<H>/Library/LaunchAgents` に置き、`launchctl bootstrap`、窓口の応答（未認証の whoami が 401）を約 60 秒まで待つ |
| 状態を見る | `touryou launchd status` | `launchctl print` の state・pid・last exit code と、窓口の応答。last exit code が 0 以外なら、`daemon.log`（plist の `StandardErrorPath`）の最後の失敗の行（`失敗 [code]: …`。値は `<パス>` に伏せ、200 字で切る） |
| 起動し直す | `touryou launchd restart` | `launchctl kickstart -k`（版を上げたあと） |
| 止める | `touryou launchd stop` | `launchctl bootout`（plist は残るので、次のログインでまた動く） |
| 外す | `touryou launchd uninstall --yes` | 止めてから、TouRyou が生成したと判定できる plist（古い形の `run-daemon.sh` も）だけを消す（`logs`・`state` は残す） |

- `apply`・`uninstall` は、`--yes` がないと何もしない（永続化・削除なので、利用者の同意を取ってから付ける。`/setup`・`/touryou:service` は定型文で聞く）。
- 読み込むと、システム設定の「一般」→「ログイン項目と機能拡張」→「バックグラウンドでの実行を許可」に、**TouRyou**（1 項目）が出ます（#73）。「開発元を識別できない項目」と出るのは、TouRyou に同梱した node を TouRyou の名前で手元の署名（ad-hoc）にしたためで、正常です。plist は `current/TouRyou.app/Contents/MacOS/TouRyou`（同梱の node。`bin/node` はそこへのリンク）で daemon を起こし、`AssociatedBundleIdentifiers` に `com.comcreate-info.touryou` を入れます。`touryou launchd apply` は TouRyou.app を LaunchServices に登録し（`lsregister -f`）、`uninstall` は登録を解きます（`lsregister -u`）。v0.1.1 では「Node.js Foundation」の項目でした。Apple の開発者の署名（Developer ID）は、まだ使いません（ADR）。

### ログイン項目の `sh`・`bash` について

- v0.1.0 までは、plist が `run-daemon.sh`（`#!/bin/sh`）を起こしていたので、ログイン項目に `run-daemon.sh` の 1 項目が「開発元を識別できない項目」として出ました。マルウェアではありません。新しい版へ上げると（引っ越しのあと）、この項目は消えます。
- ログイン項目に `sh`・`bash` が出ていても、それは **TouRyou の項目ではありません**（TouRyou を入れる前からある、ほかのものの項目です。11-16 の利用者の確かめ）。TouRyou のために触る必要はありません。
- `sfltool resetbtm` は、ログイン項目の記録を**ほかのアプリの分まで全部**消してしまう（再起動が要り、各アプリの許可を取り直すことになる）ので、**勧めません**。
- 手で行うときは、`init` が出す命令（`cp` と `launchctl bootstrap "gui/$(id -u)" …`・`launchctl bootout "gui/$(id -u)/<Label>"`）を、そのまま使える。

## 4. 版を上げる

別名の daemon（設定ごと。下の「複数の daemon を常駐させる」）があるときは、既定の daemon と同じ順で、すべてを止めて（`stop --others`）・起動し直します（`apply --yes --others`）。

**止める → `/setup` → 起動し直す**の順です（`/setup` の「版を上げる」が、この順で案内します）。`/setup` の `--restart-daemon` の道は、古い版の `launchd init`（生成物が同じかの確かめ。別名の daemon があれば `init --others` も）→ `stop` → `current` の付け替え → 新しい版の `launchd init`（古い形なら、新しい形に置き換える）→ 新しい版の `apply --yes` です。新しい版の `init`・`apply` が失敗したときは、新しい版の `uninstall --yes` で新しい形を外し、`current` を戻し、古い版の `init`・`apply --yes` で、古い形のまま起動し直します。

### 複数の daemon を常駐させる（root ごとに分ける。#165）

root（`repoRoot`）ごとに daemon を分けるとき、設定ファイルごとに別の daemon として常駐させられます。単一の root の利用者は、何も変えなくてよい（引数なしは、これまでどおり `<H>/.touryou/config.json`・Label `touryou.daemon`・`logs/daemon.log`）。

移行前の人だけ。新しく始める人は打たない。

```sh
"$HOME/.touryou/current/bin/touryou" launchd init  --config <設定の絶対パス>
"$HOME/.touryou/current/bin/touryou" launchd apply --yes --config <設定の絶対パス>
```

- `init`・`apply`・`status`・`restart`・`stop`・`uninstall` は、`--config <絶対パス>` を受け取ります（絶対パスでなければ終了コード 2）。名前は、既定の設定なら `daemon`、それ以外は **`daemon-<設定パスの sha256 の先頭 8 文字>`** で、同じ設定からは、いつも同じ名前になります。
- 設定ごとに別になるもの: Label（`touryou.daemon-<8 文字>`。`--org` を付ければ `<org>.touryou.daemon-<8 文字>`）・plist（`launchd/<Label>.plist`）・ログ（`logs/daemon-<8 文字>.log`）・設定の検査（その設定で `--check-config`）・窓口の応答の確認（その設定の `stateDir` の `port`）。`apply` は、その daemon の窓口が応答するまで待ちます。
- **設定のパスは実パスにそろえる**: `--config` を**明示したとき**は、シンボリックリンクでも実パスにしてから名前（sha256）・plist・窓口の確認を決めます。リンク経由でも実パスでも、同じ daemon になります。`--config` を省略した既定の設定は、`<H>/.touryou/config.json` のまま（`HOME` がリンクでも、plist の `ProgramArguments` は従来どおり）で、`--config` が既定の設定へのリンクなら、既定のパスにそろえます。別の設定が、すでに登録された設定（既定を含む）と同じ `stateDir`（実パス）を使うときは、`init` も `apply` も、何も作らず・置かずに止まります（終了コード 1）。検査の相手は、`<H>/.touryou/launchd` の plist と、`<H>/Library/LaunchAgents` の plist の両方です（元の plist が消えて、LaunchAgents にだけ残る別名の daemon も数えます）。実パスは、macOS の `realpath(3)`（`realpathSync.native`）で決めるので、大文字小文字を区別しないファイルシステムで、綴りの大文字小文字だけが違う同じ設定は、同じ実体・同じ名前（Label）になります。
- **`--others`**: 別名の plist（`[<org>.]touryou.daemon-<8 文字>.plist`）すべてを対象にします（`init`・`apply`・`status`・`restart`・`stop`・`uninstall`。対象の集合は下の 3 つ目の項目）。plist の `--config` の次の値が、設定のパスです。`--config` と同時には指定できません（終了コード 2）。plist 1 つの設定が読めない（`--config` がない・設定の `stateDir` が読めない）ときは、ほかの daemon の操作は続けて、その daemon だけ警告して飛ばしますが、**`apply`・`status`・`restart`・`stop` は、飛ばしたものがあれば、終了コード 1 で終わります**（版上げの script が成功と言いません）。`uninstall` は後始末なので、飛ばしても終了コードを変えず、飛ばしたものを標準出力に挙げます（`stateDir` が読めなくても、plist とログは外します）。
  - `--org` を付けると、その組織の Label のものだけを対象にします（付けないときは、すべての組織のもの）。
  - `init --others` は、`<H>/Library/LaunchAgents` に置いた別名の plist それぞれを、その plist の設定・組織・`PATH` のままで、現在の版の形に作り直します（ほかの引数は付けられません）。`<H>/.touryou/launchd` にあるだけの、使っていない plist は、壊れていても見ません。元の plist（`.touryou/launchd`）が消えていれば、LaunchAgents の plist から読み戻して作り直します。**先に全部を検査してから書きます**: 1 つでも作り直せなければ（生成物と違う内容の plist・設定が読めない・`stateDir` の共有など）、何も書かずに止まり（終了コード 1）、作り直せなかった設定を結果に挙げます。新旧の plist は混ざりません。
  - `apply`・`status`・`restart`・`stop` は、`<H>/Library/LaunchAgents` に置いた（`apply --config` で常駐にした）ものだけを対象にします。`init` しただけの plist を、`--others` で常駐にしません。`uninstall --others` は、置いていない plist（`init` の出力）も外します。LaunchAgents に plist が残り、元の plist（`.touryou/launchd`）が消えているときも、`stop`・`uninstall` の `--others` で止めて・外せます（LaunchAgents の plist が `init` の生成するものとバイト単位で同じときだけ外します）。対象がなければ、何もせずに成功します。`restart` は、先にすべての daemon の読み込み状態を確かめ、1 つでも読み込まれていなければ、どれも起動し直さずに失敗します。`stop`・`uninstall` は、1 つの `launchctl bootout` が失敗しても打ち切らず、残りの daemon も止めて、最後に失敗をまとめて返します（`uninstall` は、止められなかった daemon の plist を、LaunchAgents のものも元の plist〔`.touryou/launchd`〕も残し〔出力に挙げます〕、止められた daemon の plist と後始末は進めます。止められるようにしてから同じコマンドを再実行すれば、残した daemon を同じ手順で止めて外せます）。`stop` のあとの案内の `apply --yes` には、実際の `--org`・`--config <設定>`・`--others` を含めます。`apply`・`uninstall` が失敗したときの案内（`init` や `uninstall --yes` の実行を促す文）にも、対象に合わせて `--config "<設定>"`・`--others` を含めます（`init --others` は、ほかの引数を取りません）。
  - **`--config` の `stop`・`status`**: 設定の `stateDir` を読めなくても、`--others` と同じに動きます（`stop` は Label から止めて注意を残し、`status` は窓口を「応答なし」と示す）。窓口の応答を待つ `apply`・`restart` だけが、これまでどおり止まります。
  - **`status --json`**（`status` だけ）: 状態を 1 行の JSON（`{"ok":…,"count":N,"daemons":[{label,name,configPath,loaded,state,pid,lastExit,whoami}]}`）で出します。`stateDir` と秘密は出しません。`--others` の `count` が、別名の daemon の件数 N です（plugin の `uninstall-all` は、終了コード 0 のときの `count` を使います）。
  - **`init --others` の書き込み**: すべての plist を一時ファイル（`.new`）に書いてから、まとめて置き換えます。途中で失敗したときは、一時ファイルを消し、どの plist も置き換えずに終了コード 1 で止まります（新旧が混ざりません）。
  - 版上げ（`/setup` の `--restart-daemon`。`plugin/scripts/install-runtime.sh`）は、`<H>/Library/LaunchAgents` に別名の plist があるとき（`--others` の対象と同じ場所）に、既定の daemon に加えて、別名の daemon を、止める前に今の版の `init --others` で生成物を確かめ（食い違いなら、何も止めずに終わります）、`stop --others` で止めて・`current` の付け替えのあとに `init --others` で plist を作り直し・`apply --yes --others` で起動し直します（`init --others` が失敗したら、`current` を前の版に戻し、別名の daemon も、前の版の `init --others` で plist を前の版の形にしてから `apply --yes --others` で起動し直します）。止める前に、別名の設定も新しい版の `touryou-daemon --check-config` で検査し、通らなければ、何も止めずに終わります。
- 複数の daemon の窓口の応答は、並べて待ちます（待ち時間は、daemon の数に比例しません）。
- 古い形の起動スクリプト `bin/run-daemon.sh` は、既定の daemon の `apply`・`uninstall` だけが消します（別名の daemon は、既定と共有するこのファイルに触りません）。
- 設定は、daemon ごとに、`stateDir`・`repoRoot`・`worktreeRoot`・ポートを別にします（同じ `stateDir` を 2 つの daemon が使うと、`storeLocked` で失敗します。上の「同じ `stateDir`」）。
- `uninstall` で、`<H>/Library/LaunchAgents` にほかの daemon の plist が残っているときは、TouRyou.app の LaunchServices の登録（`lsregister -u`）を解きません（残った daemon のログイン項目を保つため）。残っているものは出力に挙げ、残りも `uninstall --yes --config <設定>`・`--others` で外すよう案内します。最後の 1 つを外したときに解きます。`init` しただけの plist（LaunchAgents に置いていないもの）は、数えません。
- 前の形（v0.1.0・v0.1.1）からの引っ越しは、既定の設定にだけ適用します。

**どの daemon につなぐか（環境変数の渡し方）**:

- 統合セッションの `touryou-mcp --stdio` は、`--config`・`TOURYOU_DAEMON_CONFIG`（なければ、実行した場所から上へ `<dir>/.touryou/config.json`。見つからなければ、旧パス `<H>/.touryou/config.json` へは戻らず止まる）の `stateDir` の `root-token`・`port` を読みます。なお、`touryou launchd` 自身の `--config` 省略時の既定（`<H>/.touryou/config.json`）は、変えていません（`touryou launchd` は前の置き場のためのもの。リポジトリ単位の置き場への切り替えは、`touryou migrate`〔上の「前の置き場からの移行」〕と `touryou supervisor`）。別の daemon につなぐときは、統合セッション（`claude`）を起動する端末で `export TOURYOU_DAEMON_CONFIG=<設定の絶対パス>` してから起動します。
- **設定ごとの MCP の登録（#224）**: 別の設定（`--config`）の daemon につなぐ MCP は、plugin の `node` とは別に、`claude mcp add touryou-<名前> -- "<H>/.touryou/current/bin/touryou-mcp" --stdio --config <設定の絶対パス>` で登録できます（`--config` が固定されるので、環境変数 `TOURYOU_DAEMON_CONFIG` は要りません）。`touryou launchd init --config <設定> [--name <名前>]` は、この命令を出力の「【MCP を登録する】」に出します（**実行はしません**。`claude` の設定は init の責務の外。理由は `.sdd/adr/touryou-224-mcp-per-daemon.md`）。`<名前>` は `--name`（小文字の英数字とハイフン。32 文字まで）、なければ設定の `repoRoot` のフォルダ名から作ります。既定の設定の daemon は、今までどおり plugin の `node` です。つながった daemon は、統合セッションの `whoami` の `daemon.repoRoot`・`daemon.daemonId` で確かめられます（子のセッションには出しません）。この登録は、シムを通らないので、daemon が動いていないと `/mcp` に failed と出ます（daemon を起こしてから Reconnect します）。
- `touryou ui` は、`--config <絶対パス>` ＞ `TOURYOU_DAEMON_CONFIG` ＞ 候補が 2 つ以上あるときはコマンドを実行した場所が `repoRoot` か `worktreeRoot` の中にあるもの（いちばん深い root）＞ 既定の設定、の順で選びます。候補は、既定の設定と、`<H>/Library/LaunchAgents` に置いた別名の plist の設定です（`--others` と同じ集合。`init` しただけの plist は候補にしません）。`touryou ui --list` で、設定のパスと `repoRoot` の一覧を見られます（`docs/ui.md`）。

**できないこと**:

- 1 つの統合セッションから、複数の daemon を同時に扱うこと（セッションは、1 つの daemon につながる）。
- 設定を、TouRyou が自動で作ること（設定ファイルは、利用者が作る。`docs/config.md`）。
- 別名の設定（`--config`）の daemon を、別の `--org`（Label）で 2 つ並べること（同じ `stateDir` を使う別の daemon として、`init`・`apply` が止まります。名前は設定のパスから決まる）。例外は既定の設定（`<H>/.touryou/config.json`）だけで、別の `--org` の plist を並べて作れますが（`stateDirSharedWith` が、既定の設定どうしの同じ `stateDir` は止めない）、同じ `stateDir` を 2 つの daemon が同時に使うと `storeLocked` で失敗するので、同時に動かさないでください。
- 設定のパスを変えると、別の daemon になる（古い名前の plist は、`uninstall --others` で外す）。
- 常駐の daemon には制御端末がないので、Desktop の木の取り消せない操作は、daemon ごとに、上の「取り消せない操作の確認」のとおり。

## 5. ログの整理

daemon は、JSON の行を標準エラー（→ `<H>/.touryou/logs/daemon.log`）に出します。**launchd は、ログを回しません**ので、増え続けます。目安として、月に 1 回、サイズを見て（`ls -lh "<H>/.touryou/logs"`）、大きければ、止めてから、古いログを、自分で退避・削除します。トークンの値は、daemon の記録・失敗の文面に出さない設計ですが、共有するときは、中身を確かめてからにします。

## 6. 起動に失敗したとき

| 症状 | 原因の見立て | 直し方 |
|:--|:--|:--|
| `last exit code` が 0 以外。ログに `library load disallowed by system policy` が、約 1 分後に出て、再起動を繰り返す | 配布物に quarantine が付いている（ブラウザなどで取得した） | `/setup` の「起動に失敗したとき」のとおり、取り直す |
| ログに `storeLocked`、または `savedPortUnavailable` | 端末で動かした daemon が残っている（同じ `stateDir`・同じポート）。または、別のものがそのポートを使っている | 端末の daemon を止める。それでもだめなら、ログの案内のとおり |
| `status` の最後の失敗が `invalidConfig`（`repoRoot` などが実パスでない・ない・git のリポジトリでない） | `config.json` が、消した・動かしたフォルダを指している | `touryou launchd stop` → `config.json` を直す（または `/setup` のやり直し）→ `apply --yes`（設定の検査が通ってから読み込む） |
| 30 秒ごとに再起動を繰り返す | 起動の失敗が続いている（`ThrottleInterval`） | ログの最初のエラーを読む。直るまで、`touryou launchd stop` で止める |
| `git` が見つからない | plist の `PATH` に、`git` の場所がない | `uninstall --yes` → `init --path-prefix …` → `apply --yes` |
| 子の作成・回収が、git の失敗で止まる（ログに「git（Xcode Command Line Tools）が使えません」、または Xcode のライセンスの文面） | Command Line Tools がない（仮の git）、または Xcode のライセンスに未同意 | `xcode-select --install`、またはライセンスへの同意（`sudo xcodebuild -license`）。直したら、daemon を起動し直す |
| 確認コードが出ない（`confirmationUnavailable`） | 常駐（端末なし）では、Desktop の木の、取り消せない操作は実行できない | 上の「取り消せない操作の確認」のとおり |

## 7. 未確認の一覧

- launchd 配下の daemon に `/dev/tty` がないこと（`confirmationUnavailable` になること）
- `launchctl bootstrap`・`kickstart -k`・`bootout` の挙動の細部（macOS の版による）
- 仮の git・Xcode のライセンス未同意のときの、daemon のログの文面
- `gui/<uid>` が、ssh・ログアウト中の Mac では使えないこと（推測）

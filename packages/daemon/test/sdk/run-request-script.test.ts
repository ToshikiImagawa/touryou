import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateScope, type Scope } from "@touryou/core";
import { describe, expect, it } from "vitest";
import { buildLaunchCommand } from "../../src/sdk/launch-command.js";

/**
 * #290: plugin の `run-request.sh`（親が依頼のコマンドを実行する前の形の検査）の試験。
 * daemon が作る依頼の文（`buildLaunchCommand` と、停止・削除・一覧の文）は通し、`&&` や変数でつないだ文は断る。
 * 断る形の一部は、daemon の範囲の検査（`evaluateScope`。子の Bash の判定）にも同じ入力を通し、断るという期待が一致することを確かめる。
 */

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../plugin/skills/run-request/run-request.sh",
);

const check = (command: string): { ok: boolean; stderr: string } => {
  const r = spawnSync("bash", [SCRIPT, "check", command], { encoding: "utf8" });
  return { ok: r.status === 0, stderr: r.stderr };
};

const PERMS = {
  allow: ["mcp__node__whoami", "Bash(pnpm test:*)", "Edit(./src/**)"],
  deny: ["Edit(./.git/**)"],
};
const launch = (over: Partial<Parameters<typeof buildLaunchCommand>[0]> = {}): string =>
  buildLaunchCommand({
    worktree: "/w/trees/a",
    name: "node-1",
    permissions: PERMS,
    ...over,
  });

/** daemon の子の判定に、3 つの依頼のコマンドだけを許した範囲（`&&` や変数の入った文が、そこでも通らないことの確かめ）。 */
const DAEMON_SCOPE: Scope = {
  writableLocations: [],
  forbiddenLocations: [],
  allowedCommands: ["claude agents --json", "claude stop", "claude rm"],
};
const daemonAllows = (command: string): boolean =>
  evaluateScope(DAEMON_SCOPE, "/w", { kind: "command", command }).allowed;

describe("run-request.sh: 通す形（daemon が作る依頼の文）", () => {
  it.each([
    ["起動（子）", launch()],
    [
      "起動（モデル・深さ・plugin の場所つき）",
      launch({ model: "opus", effort: "high", pluginDir: "/p/plugin" }),
    ],
    ["起動（サブ統括）", launch({ role: "integrator" })],
    ["起動（フォーク）", launch({ forkSessionRef: "sess-1" })],
    ["起動（作業ツリーに空白・引用符がある）", launch({ worktree: "/w/it's a tree" })],
    ["一覧", "claude agents --json"],
    ["停止", "claude stop sess-a"],
    ["削除", "claude rm sess-a"],
    [
      "削除（--discard-unpushed。人間が破棄を決めたときに daemon が作る形）",
      "claude rm sess-a --discard-unpushed",
    ],
  ])("%s", (_name, command) => {
    expect(check(command).ok).toBe(true);
  });
});

describe("run-request.sh: 断る形", () => {
  const SAME_AS_DAEMON = [
    ["停止に別のコマンドを && でつなぐ", "claude stop sess-a && rm -rf /w"],
    ["削除に別のコマンドを ; でつなぐ", "claude rm sess-a; rm -rf /w"],
    ["一覧をパイプでつなぐ", "claude agents --json | sh"],
    ["変数（停止）", "claude stop $SESSION"],
    ["変数（削除）", "claude rm ${SESSION}"],
    ["コマンド置換", "claude stop $(whoami)"],
    ["バッククォート", "claude stop `whoami`"],
  ] as const;

  it.each(SAME_AS_DAEMON)("%s（daemon の範囲の検査も通さない）", (_name, command) => {
    expect(check(command).ok).toBe(false);
    expect(daemonAllows(command)).toBe(false);
  });

  it.each([
    ["起動に別のコマンドを && でつなぐ", `${launch()} && rm -rf /w`],
    ["起動の中の cd の前に別のコマンド", `rm -rf /w && ${launch()}`],
    ["起動の指示に ; を引用符の外で入れる", launch().replace("--name", "; rm -rf /w --name")],
    [
      "起動の作業ツリーが変数",
      "(cd $HOME && claude --bg 'x' --name a --permission-mode dontAsk --settings '{}')",
    ],
    [
      "起動の名前が変数",
      "(cd /w && claude --bg 'x' --name $N --permission-mode dontAsk --settings '{}')",
    ],
    [
      "起動に許可を飛ばす旗",
      launch().replace(" --permission-mode", " --dangerously-skip-permissions --permission-mode"),
    ],
    ["起動の permission-mode が dontAsk 以外", launch().replace("dontAsk", "bypassPermissions")],
    ["起動に別の --settings を重ねる", launch().replace(")", " --settings '{}')")],
    ["起動の旗がない（permission-mode）", "(cd /w && claude --bg 'x' --name a --settings '{}')"],
    ["停止に --discard-unpushed", "claude stop sess-a --discard-unpushed"],
    ["削除の --discard-unpushed が id の前", "claude rm --discard-unpushed sess-a"],
    ["削除に別の旗", "claude rm sess-a --force"],
    ["id が旗の形", "claude stop --all"],
    ["一覧に別の旗", "claude agents --json --all"],
    ["改行", "claude stop sess-a\nrm -rf /w"],
    ["依頼の形でない", "rm -rf /w"],
    ["claude の別の部分コマンド", "claude attach sess-a"],
  ])("%s", (_name, command) => {
    expect(check(command).ok).toBe(false);
  });

  it("断ったときは、実行せず、理由を標準エラーに出す", () => {
    const r = check("claude stop sess-a && rm -rf /w");
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("断りました");
  });

  it("引数が 2 つでない・モードが違うと、使い方を出して終わる（終了コード 2）", () => {
    expect(spawnSync("bash", [SCRIPT, "check"], { encoding: "utf8" }).status).toBe(2);
    expect(
      spawnSync("bash", [SCRIPT, "nothing", "claude agents --json"], { encoding: "utf8" }).status,
    ).toBe(2);
  });
});

describe("run-request.sh run: 通った文だけを実行する", () => {
  it("断った文は実行しない（印のファイルを作らない）", () => {
    const marker = `/tmp/run-request-marker-${process.pid}`;
    const r = spawnSync("bash", [SCRIPT, "run", `claude stop a && touch ${marker}`], {
      encoding: "utf8",
    });
    expect(r.status).toBe(1);
    expect(spawnSync("test", ["-e", marker]).status).not.toBe(0);
  });
});

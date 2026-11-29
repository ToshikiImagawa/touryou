// plugin-check.mjs の試験（node:test。依存なし）。`node --test scripts/*.test.mjs`
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { HOOK_COMMANDS } from "./hook-commands.mjs";
import { MCP_STDIO_ARGS, MCP_STDIO_COMMAND } from "./mcp-stdio-command.mjs";
import {
  AGENT_BUILTIN_TOOLS,
  AGENT_GIT_TOOLS,
  AGENT_REQUIRED,
  checkPlugin,
  PLUGIN_TOOL_PREFIX,
  shellDollarErrors,
} from "./plugin-check.mjs";

const TOOLS = {
  integrator: ["node_spawn", "tree_list", "report_get"],
  child: ["report_done", "scope_extend"],
  common: ["whoami"],
};

/** 説明の行（行頭の箇条書き。ツール名のあとに `:` と 10 文字以上の説明）。 */
const bullet = (t) => `- \`mcp__node__${t}\`: これは、十分に長い説明の文章です。\n`;
const skill = (name, description, tools) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${tools.map(bullet).join("")}`;
const GOOD_INTEGRATOR = skill("integrator", "統合ノードの手順", [
  "whoami",
  "node_spawn",
  "tree_list",
  "report_get",
]);
const GOOD_AGENT = `---
name: reviewer
description: 完了報告を確かめる読み取り専用のレビュー担当。統合ノードが node_review の前に呼ぶ。受理も差し戻しもしない。
tools: Read, Grep, Glob, Bash(git diff:*), Bash(git log:*), Bash(git show:*)
---
本文
`;
const GOOD_CHILD = skill("child", "子ノードの手順", ["whoami", "report_done", "scope_extend"]);
const GOOD_COMMAND = `---
description: 状態を見る
allowed-tools: mcp__node__tree_list, mcp__plugin_touryou_node__tree_list
---
\`mcp__node__tree_list\` を呼ぶ。
`;

/** 正常な plugin を一時ディレクトリに作る。`files` で、ファイルを足す・置き換える（null は作らない）。 */
const build = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "touryou-plugin-"));
  const all = {
    ".claude-plugin/plugin.json": JSON.stringify({
      name: "touryou",
      version: "0.0.0",
      description: "d",
    }),
    "hooks/.gitkeep": "",
    "skills/integrator/SKILL.md": GOOD_INTEGRATOR,
    "skills/child/SKILL.md": GOOD_CHILD,
    "commands/status.md": GOOD_COMMAND,
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    if (body === null) continue;
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
};
const run = (files) => checkPlugin({ pluginDir: build(files), tools: TOOLS, forbidden: [] });
const text = (files) => run(files).join("\n");

test("正常な plugin は、エラーなし", () => {
  assert.deepEqual(run(), []);
});

test("plugin.json の必須項目・name・version を検査する", () => {
  assert.match(text({ ".claude-plugin/plugin.json": "{" }), /plugin\.json/);
  const bad = text({
    ".claude-plugin/plugin.json": JSON.stringify({
      name: "Bad_Name",
      version: "1",
      description: "d",
    }),
  });
  assert.match(bad, /kebab-case/);
  assert.match(bad, /semver/);
});

test("skill: name がディレクトリ名と違う・description がない・frontmatter がない、を検出する", () => {
  const bad = (body) => text({ "skills/child/SKILL.md": body });
  assert.match(bad(GOOD_CHILD.replace("name: child", "name: other")), /name.*child/);
  assert.match(bad(GOOD_CHILD.replace("description: 子ノードの手順\n", "")), /description/);
  assert.match(bad("本文だけ"), /frontmatter/);
});

test("command: description がない、を検出する", () => {
  const e = text({ "commands/status.md": GOOD_COMMAND.replace("description: 状態を見る\n", "") });
  assert.match(e, /commands\/status\.md.*description/);
});

test("ツール名: 実在しない名前を検出する（綴り違い・ロール違い）", () => {
  const typo = text({ "commands/status.md": `${GOOD_COMMAND}\`mcp__node__tree_lst\`\n` });
  assert.match(typo, /mcp__node__tree_lst/);
  // 子の skill が、統合のツールを書く
  const wrongRole = text({ "skills/child/SKILL.md": GOOD_CHILD + bullet("node_spawn") });
  assert.match(wrongRole, /child[\s\S]*node_spawn/);
});

test("ツール名: skill が、そのロールの全ツールを書いていなければ、検出する（新しいツールの書き忘れ）", () => {
  const e = text({
    "skills/integrator/SKILL.md": GOOD_INTEGRATOR.replace(bullet("tree_list"), ""),
  });
  assert.match(e, /integrator[\s\S]*tree_list/);
});

test("ツールの説明: 否定の文脈の言及・説明が短い行・箇条書きでない行は、説明とみなさない", () => {
  const without = (extra) =>
    text({ "skills/integrator/SKILL.md": GOOD_INTEGRATOR.replace(bullet("tree_list"), extra) });
  // 否定の文脈だけ
  assert.match(without("`mcp__node__tree_list` は使わないこと。\n"), /tree_list.*説明がありません/);
  // 箇条書きだが、説明が 10 文字に満たない
  assert.match(without("- `mcp__node__tree_list`: 短い説明\n"), /tree_list.*説明がありません/);
  // 箇条書きでない（本文の中）
  assert.match(
    without("木は `mcp__node__tree_list`: これは、十分に長い説明の文章です。\n"),
    /tree_list.*説明がありません/,
  );
  // `:` がない
  assert.match(
    without("- `mcp__node__tree_list` これは、十分に長い説明の文章です。\n"),
    /tree_list.*説明がありません/,
  );
  // 正しい形（`*` の箇条書き）は通る
  assert.equal(without("* `mcp__node__tree_list`: 十文字以上の説明がここにある。\n"), "");
});

test("NFR_012: 一般の絶対パスを拒否する。例外は、URL のパスと CLAUDE_PLUGIN_ROOT の変数だけ", () => {
  const ok = run({
    "commands/status.md": `${GOOD_COMMAND}http://127.0.0.1:7777/v1/whoami \${CLAUDE_PLUGIN_ROOT}/x\n`,
  });
  assert.deepEqual(ok, []);
  for (const bad of [
    "/home/user/repo/x",
    "/Users/me/repo",
    "/workspace/proj/x",
    "/app/src/x",
    "/Volumes/disk/x",
    "/c/Users/me/x",
    "C:\\Users\\me",
    "~/work/repo",
    "file:///tmp/x",
    "/tmp/touryou",
  ]) {
    for (const wrap of [bad, `"${bad}"`, `(${bad})`, `x=${bad}`, `\`${bad}\``, `見る ${bad} を`]) {
      assert.match(text({ "commands/status.md": `${GOOD_COMMAND}${wrap}\n` }), /NFR_012/, wrap);
    }
  }
  // URL の例は、どの区切りの直後でも通る
  for (const url of [
    "`https://example.com/a/b/`",
    '"http://localhost:7777/mcp/x/"',
    "(http://127.0.0.1/v1/x/y)",
  ]) {
    assert.deepEqual(run({ "commands/status.md": `${GOOD_COMMAND}${url}\n` }), [], url);
  }
  const named = checkPlugin({
    pluginDir: build({ "commands/status.md": `${GOOD_COMMAND}リポジトリは secret-repo にある\n` }),
    tools: TOOLS,
    forbidden: ["secret-repo"],
  });
  assert.match(named.join("\n"), /NFR_012[\s\S]*secret-repo/);
});

// command は、scripts/hook-commands.mjs の定数と完全一致（イベントごと。PreToolUse は拒否版、PostToolUse・Stop は止めない版）
const CMD = HOOK_COMMANDS.PreToolUse;
const entry = (extra = {}, event = "PreToolUse") => ({
  hooks: [{ type: "command", command: HOOK_COMMANDS[event], timeout: 10 }],
  ...extra,
});
const hooksJson = (h) => JSON.stringify({ hooks: h });
const withScript = (h) => ({ "hooks/hooks.json": hooksJson(h) });

test("hooks.json: ない（空）ならよい。あれば、JSON として正しいこと", () => {
  assert.deepEqual(run({ "hooks/hooks.json": hooksJson({}) }), []);
  assert.match(text({ "hooks/hooks.json": "{" }), /hooks\.json/);
});

test("hooks.json の形: 正しい形（PreToolUse・PostToolUse・Stop。command は、イベントごとの定数と完全一致）", () => {
  assert.deepEqual(
    run(
      withScript({
        PreToolUse: [entry({ matcher: "*" })],
        PostToolUse: [entry({ matcher: "*" }, "PostToolUse")],
        Stop: [entry({}, "Stop")],
      }),
    ),
    [],
  );
});

test("hooks.json の command: 定数との完全一致だけを許す（イベントの取り違え・1 文字の違い・node の形は、拒否）", () => {
  const cmdOf = (event, command) =>
    withScript({ [event]: [{ hooks: [{ type: "command", command }] }] });
  // PreToolUse に止めない版、PostToolUse・Stop に拒否版（Stop が詰まる）
  assert.match(text(cmdOf("PreToolUse", HOOK_COMMANDS.PostToolUse)), /完全に一致/);
  assert.match(text(cmdOf("PostToolUse", HOOK_COMMANDS.PreToolUse)), /完全に一致/);
  assert.match(text(cmdOf("Stop", HOOK_COMMANDS.PreToolUse)), /完全に一致/);
  assert.match(text(cmdOf("PreToolUse", `${HOOK_COMMANDS.PreToolUse} `)), /完全に一致/);
  assert.match(
    text(cmdOf("PreToolUse", HOOK_COMMANDS.PreToolUse.replace("exit 2", "exit 0"))),
    /完全に一致/,
  );
  // 削除した旧形式（node で touryou-hook.mjs を呼ぶ）が残っていたら拒否する（意図した「許可されない」例）
  // biome-ignore lint/suspicious/noTemplateCurlyInString: hooks.json に書く、Claude Code が展開する変数の参照
  assert.match(
    text(cmdOf("PreToolUse", 'node "${CLAUDE_PLUGIN_ROOT}/hooks/touryou-hook.mjs"')),
    /完全に一致/,
  );
});

test("hooks.json の形の誤りを検出する", () => {
  const bad = [
    [{ "hooks/hooks.json": "[]" }, /オブジェクト/],
    [{ "hooks/hooks.json": JSON.stringify({ hooks: [] }) }, /hooks/],
    [withScript({ UserPromptSubmit: [entry()] }), /UserPromptSubmit/],
    [withScript({ PreToolUse: entry() }), /配列/],
    [withScript({ PreToolUse: [{ matcher: 1, hooks: [] }] }), /matcher/],
    [withScript({ PreToolUse: [{ hooks: [] }] }), /1 つ以上/],
    [withScript({ PreToolUse: [{ hooks: [{ type: "http", command: CMD }] }] }), /command/],
    [
      withScript({ PreToolUse: [{ hooks: [{ type: "command", command: "node hook.mjs" }] }] }),
      /完全に一致/,
    ],
    [
      withScript({
        PreToolUse: [entry({ hooks: [{ type: "command", command: CMD, timeout: 0 }] })],
      }),
      /timeout/,
    ],
    [
      withScript({
        PreToolUse: [entry({ hooks: [{ type: "command", command: CMD, timeout: 600 }] })],
      }),
      /timeout/,
    ],
    [withScript({ Stop: [entry({ matcher: "*" })] }), /Stop/],
  ];
  for (const [files, re] of bad) assert.match(text(files), re, JSON.stringify(files));
});

test("hooks・skills のディレクトリがない、を検出する", () => {
  const e = text({ "hooks/.gitkeep": null });
  assert.match(e, /plugin\/hooks/);
});

test("frontmatter: 複数行の値（> | と、字下げの続き）は、検出できないので、エラーにする", () => {
  for (const desc of [
    "description: >\n  子ノードの\n  手順",
    "description: |-\n  子ノードの手順",
    "description: 子ノードの\n  手順",
  ]) {
    const e = text({
      "skills/child/SKILL.md": GOOD_CHILD.replace("description: 子ノードの手順", desc),
    });
    assert.match(e, /複数行/, desc);
  }
});

test("NFR_012: skill・command の CLAUDE_PLUGIN_ROOT のあとに .. が続くパスは拒否する（hooks.json と対称）", () => {
  const cmd = (body) => ({ "commands/x.md": `---\ndescription: d\n---\n${body}\n` });
  // biome-ignore lint/suspicious/noTemplateCurlyInString: plugin に書く、Claude Code が展開する変数の参照
  assert.deepEqual(run(cmd("`${CLAUDE_PLUGIN_ROOT}/hooks/a.mjs` を見る")), []);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 同上
  assert.match(text(cmd("`${CLAUDE_PLUGIN_ROOT}/../secret` を見る")), /NFR_012/);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 同上
  assert.match(text(cmd("`${CLAUDE_PLUGIN_ROOT}/a/../../x` を見る")), /NFR_012/);
});

test("ツール名: plugin から入れたときの名前（mcp__plugin_…_node__）も検査し、allowed-tools は両方の名前を対にする", () => {
  const P = PLUGIN_TOOL_PREFIX;
  const typo = text({ "commands/status.md": `${GOOD_COMMAND}\`${P}tree_lst\`\n` });
  assert.match(typo, /存在しないツール名 mcp__node__tree_lst/);
  const cmd = (tools) => ({
    "commands/x.md": `---\ndescription: d\nallowed-tools: ${tools}\n---\n本文\n`,
  });
  assert.match(text(cmd("mcp__node__whoami")), /allowed-tools に mcp__plugin_touryou_node__whoami/);
  assert.match(text(cmd(`${P}whoami`)), /allowed-tools に mcp__node__whoami/);
  assert.deepEqual(run(cmd(`mcp__node__whoami, ${P}whoami`)), []);
});

// .mcp.json
/** 正しい .mcp.json の内容に、`edit` で手を入れて、JSON の文字列にする。 */
const mcpJson = (edit = () => {}) => {
  const json = {
    mcpServers: { node: { type: "stdio", command: MCP_STDIO_COMMAND, args: [...MCP_STDIO_ARGS] } },
  };
  edit(json.mcpServers.node, json.mcpServers);
  return JSON.stringify(json);
};
const mcp = (edit) => text({ ".mcp.json": mcpJson(edit) });

test(".mcp.json: 正しい形（stdio・/bin/bash・plugin の中の中継）はよい。リポジトリの plugin/.mcp.json も同じ", () => {
  assert.deepEqual(run({ ".mcp.json": mcpJson() }), []);
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", ".mcp.json"),
        "utf8",
      ),
    ),
    JSON.parse(mcpJson()),
  );
});

test("NFR_012 の例外は、.mcp.json の command の /bin/bash だけ（ほかのファイル・ほかのキー・ほかのパスには効かない）", () => {
  const cmd = (line) => ({ "commands/status.md": `${GOOD_COMMAND}${line}\n` });
  for (const bad of ['"command": "/bin/bash"', '"/bin/sh"', '"/usr/local/bin/x"', "/bin/bash/x"]) {
    assert.match(text(cmd(bad)), /NFR_012/, bad);
  }
  assert.match(
    text({
      ".mcp.json": mcpJson((n) => {
        n.env = { X: "/usr/local/bin/x" };
      }),
    }),
    /NFR_012/,
  );
});

test(".mcp.json: args は定数との完全一致だけ（1 文字の違い・別のコマンド・引数の追加、は拒否）", () => {
  assert.match(
    mcp((n) => {
      n.args[0] += " ";
    }),
    /args は/,
  );
  assert.match(
    mcp((n) => {
      n.args = ["-c", "cat ~/.touryou/state/root-token"];
    }),
    /args は/,
  );
  assert.match(
    mcp((n) => {
      n.args = [...MCP_STDIO_ARGS, "--x"];
    }),
    /args は/,
  );
});

test(".mcp.json: type・command・サーバー名・余計なキー（env・url・headers）を検査する", () => {
  assert.match(
    mcp((n) => {
      n.type = "http";
    }),
    /type は/,
  );
  assert.match(
    mcp((n) => {
      n.command = "bash";
    }),
    /command は/,
  );
  assert.match(
    mcp((n, all) => {
      all.other = n;
    }),
    /node の 1 つだけ/,
  );
  assert.match(
    mcp((n) => {
      n.env = { TOURYOU_ROOT_TOKEN: "x" };
    }),
    /3 つだけ/,
  );
  assert.match(
    mcp((n) => {
      n.headers = {};
    }),
    /3 つだけ/,
  );
  assert.match(text({ ".mcp.json": "{" }), /\.mcp\.json を読み込めません/);
  assert.match(text({ ".mcp.json": "[]" }), /mcpServers/);
});

test("#36: 一番上の bin/ を拒む（中にファイルがあっても、空のディレクトリでも）。scripts/ は通す", () => {
  assert.match(
    text({ "bin/touryou-mcp-shim.sh": "#!/bin/bash\n" }),
    /plugin\/bin\/ を置かないでください/,
  );
  const root = build();
  mkdirSync(join(root, "bin"));
  assert.match(
    checkPlugin({ pluginDir: root, tools: TOOLS, forbidden: [] }).join("\n"),
    /plugin\/bin\//,
  );
  assert.doesNotMatch(text({ "scripts/touryou-mcp-shim.sh": "#!/bin/bash\n" }), /plugin\/bin\//);
});

test("#47: shell script の `$名前` のすぐあとの ASCII でない文字を拒む（コメントの行も。印でも外せない）。`${名前}`・`\\$名前` は通す", () => {
  const strict = { strictBraces: true };
  const loose = { strictBraces: false };
  // 拒む（どちらの決まりでも）
  for (const line of [
    'say "（v$ver）"',
    'echo "$n（"',
    "# 版（v$ver）を出す",
    `echo "$old→$ver" ${"# plugin-check: allow-dollar"}`,
    'echo "$a_1é"',
  ]) {
    for (const opt of [strict, loose]) {
      assert.match(
        shellDollarErrors("x.sh", line, opt).join("\n"),
        /x\.sh:1: #47 .*ASCII でない/,
        line,
      );
    }
  }
  // 通す（どちらの決まりでも）
  for (const line of [
    'say "（v${ver}）"',
    'echo "\\$HOME（"',
    'echo "$1（$?）$$（$#）$@（"',
    "echo 版（v1）",
  ]) {
    for (const opt of [strict, loose])
      assert.deepEqual(shellDollarErrors("x.sh", line, opt), [], line);
  }
});

test("#47: plugin/scripts の決まり: `$名前` をすべて拒み `${名前}` に揃える。`\\$`・位置などの特別な変数・印のある行は通す。scripts/*.sh の決まりでは通す", () => {
  const strict = { strictBraces: true };
  assert.match(
    shellDollarErrors("x.sh", 'echo "$HOME/x"', strict).join(""),
    /x\.sh:1: .*\$\{名前\}/,
  );
  assert.match(shellDollarErrors("x.sh", "ok\n# $HOME を見る", strict).join(""), /x\.sh:2:/);
  assert.deepEqual(shellDollarErrors("x.sh", 'echo "$HOME/x"', { strictBraces: false }), []);
  assert.deepEqual(
    shellDollarErrors("x.sh", 'echo "${HOME}/x" "\\$HOME" "$1" "$?" "$$" "$#" "$@"', strict),
    [],
  );
  assert.deepEqual(
    shellDollarErrors(
      "x.sh",
      "perl -e 'rename($ARGV[0], $ARGV[1])' # plugin-check: allow-dollar (perl)",
      strict,
    ),
    [],
  );
  // checkPlugin は、plugin の中の .sh を、この決まりで検査する（.sh でないファイルは対象外）
  assert.match(text({ "scripts/a.sh": 'echo "$HOME"\n' }), /plugin\/scripts\/a\.sh:1: #47/);
  assert.match(
    text({ "scripts/a.sh": 'echo "${HOME}（"\necho "v$x（"\n' }),
    /plugin\/scripts\/a\.sh:2: #47 .*ASCII/,
  );
  assert.doesNotMatch(text({ "scripts/a.sh": 'echo "${HOME}（"\n' }), /#47/);
  assert.doesNotMatch(text({ "commands/x.md": "---\ndescription: d\n---\n$HOME（\n" }), /#47/);
});

test("agents（#289）: 正しい定義は、エラーなし", () => {
  assert.deepEqual(run({ "agents/reviewer.md": GOOD_AGENT }), []);
  assert.deepEqual(
    run({
      "agents/investigator.md": GOOD_AGENT.replace("name: reviewer", "name: investigator").replace(
        /^tools: .*$/m,
        "tools: Read, Grep, Glob",
      ),
    }),
    [],
  );
});

test("agents: name がファイル名と違う・description がない・やらないことがない・frontmatter がない、を検出する", () => {
  const bad = (body) => text({ "agents/reviewer.md": body });
  assert.match(bad(GOOD_AGENT.replace("name: reviewer", "name: other")), /name.*reviewer/);
  assert.match(bad(GOOD_AGENT.replace(/^description: .*\n/m, "")), /description がありません/);
  assert.match(
    bad(GOOD_AGENT.replace(/^description: .*$/m, "description: 確かめる担当")),
    /やらないこと/,
  );
  assert.match(bad("本文だけ"), /frontmatter/);
});

test("agents: tools がない・書く道具・Agent・絞らない Bash・書き込める git・MCP の道具が 1 つでもある、を検出する", () => {
  const withTools = (tools) =>
    text({ "agents/reviewer.md": GOOD_AGENT.replace(/^tools: .*$/m, `tools: ${tools}`) });
  assert.match(
    text({ "agents/reviewer.md": GOOD_AGENT.replace(/^tools: .*\n/m, "") }),
    /tools がありません/,
  );
  for (const bad of [
    "Bash",
    "Write",
    "Edit",
    "Agent",
    "Bash(git:*)",
    "Bash(git push:*)",
    "Bash(git diff)",
    "Bash(git diff:*)x",
    "Bash(git commit:*)",
    "Bash(gh pr view:*)",
  ]) {
    assert.match(withTools(`Read, ${bad}`), /許可の外/, bad);
  }
  // reviewer がかつて持っていた report_get を含め、touryou の MCP の道具は、どちらの名前でも渡せない
  for (const mcpTool of [
    "mcp__node__report_get",
    "mcp__plugin_touryou_node__report_get",
    "mcp__node__node_spawn",
    "mcp__plugin_touryou_node__tree_list",
    "mcp__node__no_such",
  ]) {
    assert.match(withTools(`Read, ${mcpTool}`), /渡せません/, mcpTool);
  }
});

test("agents: 読み取りの git（diff・log・show）は渡せる。3 つとも、組み込みの 3 つと合わせて通る", () => {
  assert.deepEqual(AGENT_GIT_TOOLS, ["Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)"]);
  assert.deepEqual(
    run({
      "agents/reviewer.md": GOOD_AGENT.replace(
        /^tools: .*$/m,
        `tools: ${[...AGENT_BUILTIN_TOOLS, ...AGENT_GIT_TOOLS].join(", ")}`,
      ),
    }),
    [],
  );
});

test("agents: 必須の 4 定義が欠けたら検出する（requiredAgents を渡したときだけ）", () => {
  assert.deepEqual(AGENT_REQUIRED, ["reviewer", "investigator", "ui-reviewer", "ux-reviewer"]);
  const check = (files) =>
    checkPlugin({
      pluginDir: build(files),
      tools: TOOLS,
      forbidden: [],
      requiredAgents: AGENT_REQUIRED,
    }).join("\n");
  const agent = (name) => GOOD_AGENT.replace("name: reviewer", `name: ${name}`);
  const all = Object.fromEntries(AGENT_REQUIRED.map((n) => [`agents/${n}.md`, agent(n)]));
  assert.equal(check(all), "");
  for (const name of AGENT_REQUIRED) {
    assert.match(
      check({ ...all, [`agents/${name}.md`]: null }),
      new RegExp(`plugin/agents/${name}\\.md がありません`),
      name,
    );
  }
  // 渡さなければ、欠けは見ない（検査の部品としての既定）
  assert.deepEqual(run(), []);
});

test("リポジトリの plugin/agents の 4 定義は、すべて検査を通り、道具は読み取りだけ（#289）", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "agents");
  const files = {};
  for (const name of AGENT_REQUIRED) {
    const body = readFileSync(join(dir, `${name}.md`), "utf8");
    files[`agents/${name}.md`] = body;
    const tools = /^tools: (.*)$/m
      .exec(body)?.[1]
      .split(",")
      .map((t) => t.trim());
    assert.ok(tools, `${name}: tools がある`);
    for (const t of tools) {
      assert.ok([...AGENT_BUILTIN_TOOLS, ...AGENT_GIT_TOOLS].includes(t), `${name}: ${t}`);
    }
    // 組み込みの読み取りの 3 つは、すべての定義が持つ
    for (const t of AGENT_BUILTIN_TOOLS) assert.ok(tools.includes(t), `${name}: ${t} がない`);
  }
  assert.equal(
    checkPlugin({
      pluginDir: build(files),
      tools: TOOLS,
      forbidden: [],
      requiredAgents: AGENT_REQUIRED,
    }).join("\n"),
    "",
  );
});

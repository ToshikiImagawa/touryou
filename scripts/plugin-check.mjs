// plugin/ の検証（`validate-plugin.mjs` から使う。試験は plugin-check.test.mjs）。依存なし。
// - plugin.json の構文と必須項目・name・version
// - hooks・skills のディレクトリ、skills・commands の frontmatter、hooks/hooks.json（あれば JSON として正しく、形が正しいこと）
// - skill・command に書いた MCP のツール名（mcp__node__*）が実在すること。skill は、そのロールの全ツールを書いていること
// - NFR_012: plugin に、リポジトリ・利用者の場所（絶対パス）を埋め込まないこと
// - #47: shell script の `$名前` の書き方（macOS の bash 3.2 の UTF-8 ロケールで、名前のすぐあとの全角の文字が名前に混ざる）
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { HOOK_COMMANDS } from "./hook-commands.mjs";
import { MCP_STDIO_ARGS, MCP_STDIO_COMMAND } from "./mcp-stdio-command.mjs";

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * 先頭の frontmatter（`---` で囲んだ、1 行の `key: value`）を読む。なければ undefined。
 * 複数行の値（`>`・`|`、字下げの続きの行）は、読めないので、`multiline` に key を入れる（呼び出し側が、エラーにする）。
 */
const frontmatter = (text) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (m === null) return undefined;
  const out = {};
  const multiline = [];
  let last = "";
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (kv !== null) {
      last = kv[1];
      const value = kv[2].trim();
      if (/^[>|][+-]?\d*$/.test(value)) multiline.push(last);
      out[last] = value;
    } else if (/^\s+\S/.test(line)) {
      multiline.push(last);
    }
  }
  return { values: out, multiline: [...new Set(multiline)] };
};
/** 説明の行: 行頭の箇条書きで、ツール名のあとに `:` と 10 文字以上の説明が続く。 */
const DESCRIBED_RE = /^\s*[-*]\s+`?mcp__node__([A-Za-z_]*[A-Za-z])`?\s*:\s*(\S.*)$/;
const describedTools = (text) => {
  const out = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = DESCRIBED_RE.exec(line);
    if (m !== null && Array.from(m[2].trim()).length >= 10) out.add(m[1]);
  }
  return out;
};

const walk = (dir) => {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
};

/**
 * plugin の `.mcp.json` から足した MCP のツールは、Claude Code が `mcp__plugin_<plugin 名>_<サーバー名>__<ツール>` の名前で出す
 * （`scripts/plugin-mcp-name-check.mjs` で確かめられる）。daemon が起動する子・手で足した MCP は `mcp__node__<ツール>`。両方を検査する。
 */
export const PLUGIN_TOOL_PREFIX = "mcp__plugin_touryou_node__";
const TOOL_RE = /mcp__(?:node|plugin_touryou_node)__([A-Za-z_]*[A-Za-z])/g;
/**
 * NFR_012: 一般の絶対パス（行頭・空白・引用符・`(`・`=` の直後の `/<英数字>/…`）・ホームのパス・Windows のパス・file URL を拒否する。
 * 例外は、URL のパス（`://host` の後）と `${CLAUDE_PLUGIN_ROOT}`（とそれに続く plugin の中のパス。`..` を含むものは除く）だけ（.mcp.json の command の `"/bin/bash"` は、その行だけを、別に完全一致で検査する）（先に取り除いてから、検査する）。
 */
const URL_RE = /\b(?!file:)[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'`)\]>]*/g;
const PATH_RES = [
  /(?:^|[\s"'`(=])\/[A-Za-z0-9_.-]+\//,
  /(?:^|[\s"'`(=])~\//,
  /\b[A-Za-z]:\\/,
  /file:\/\//,
];
const pathViolation = (line) => {
  // `${CLAUDE_PLUGIN_ROOT}` のあとに `..` が続くもの（plugin の外へ出るパス）は、例外にしない（hooks.json の command と対称）。
  if (/\$\{CLAUDE_PLUGIN_ROOT\}[^\s"'`]*(?:^|\/)\.\.(?:\/|[\s"'`]|$)/.test(line)) return true;
  const rest = line.replaceAll(URL_RE, " ").replaceAll(/\$\{CLAUDE_PLUGIN_ROOT\}[^\s"'`]*/g, " ");
  return PATH_RES.some((re) => re.test(rest));
};

/**
 * #47: shell script の変数の展開の検査（行ごと。コメントの行も検査する。`\$` で文字として出すものは除く）。
 * - 必ず拒む: `$名前` のすぐあとに ASCII でない文字（macOS の bash 3.2 は UTF-8 のロケールで、0x80〜0xFF を名前の文字として読む）。
 *   `# plugin-check: allow-dollar` の印でも外せない。
 * - `strictBraces`（plugin/scripts）: `$名前` をすべて拒み、`${名前}` に揃える（`$1`・`$?`・`$$`・`$#`・`$@` は対象外）。
 *   perl・awk など、shell でない言語の `$` を書く行だけは、行末の `# plugin-check: allow-dollar` で外す。
 */
export const DOLLAR_NON_ASCII_RE = /(?<!\\)\$[A-Za-z_][A-Za-z0-9_]*(?=\P{ASCII})/u;
export const DOLLAR_BARE_RE = /(?<!\\)\$[A-Za-z_]/;
export const ALLOW_DOLLAR = "# plugin-check: allow-dollar";
export const shellDollarErrors = (at, text, { strictBraces }) => {
  const errors = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (DOLLAR_NON_ASCII_RE.test(line)) {
      errors.push(
        `${at}:${i + 1}: #47 \`$名前\` のすぐあとに ASCII でない文字があります（macOS の bash 3.2 で名前に混ざる）。\`\${名前}\` と書きます`,
      );
    } else if (strictBraces && !line.includes(ALLOW_DOLLAR) && DOLLAR_BARE_RE.test(line)) {
      errors.push(
        `${at}:${i + 1}: #47 plugin/scripts では、変数は \`\${名前}\` の形で書きます（shell でない言語の \`$\` は、行末に「${ALLOW_DOLLAR}」）`,
      );
    }
  });
  return errors;
};

const HOOK_EVENTS = new Set(["PreToolUse", "PostToolUse", "Stop", "Notification", "SessionStart"]);
const isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x);

/** hooks.json の形。イベントは PreToolUse・PostToolUse・Stop・Notification・SessionStart だけ。command は、`scripts/hook-commands.mjs` の定数と**完全一致**（イベントごと）。 */
const checkHooks = (json, pluginDir) => {
  const errors = [];
  const at = "plugin/hooks/hooks.json";
  if (!isObj(json)) return [`${at}: 全体がオブジェクトではありません`];
  if (!isObj(json.hooks)) return [`${at}: hooks（オブジェクト）がありません`];
  for (const [event, entries] of Object.entries(json.hooks)) {
    if (!HOOK_EVENTS.has(event)) {
      errors.push(
        `${at}: 未知のイベント ${event}（PreToolUse・PostToolUse・Stop・Notification・SessionStart だけ）`,
      );
      continue;
    }
    if (!Array.isArray(entries)) {
      errors.push(`${at}: ${event} が配列ではありません`);
      continue;
    }
    for (const [i, e] of entries.entries()) {
      const where = `${at}: ${event}[${i}]`;
      if (!isObj(e)) {
        errors.push(`${where} がオブジェクトではありません`);
        continue;
      }
      if (event === "Stop" && e.matcher !== undefined) {
        errors.push(`${where}: Stop には matcher を書きません`);
      } else if (e.matcher !== undefined && (typeof e.matcher !== "string" || e.matcher === "")) {
        errors.push(`${where}: matcher は空でない文字列です`);
      }
      if (!Array.isArray(e.hooks) || e.hooks.length === 0) {
        errors.push(`${where}: hooks（1 つ以上）がありません`);
        continue;
      }
      for (const [j, h] of e.hooks.entries()) {
        const w = `${where}.hooks[${j}]`;
        if (!isObj(h) || h.type !== "command" || typeof h.command !== "string") {
          errors.push(`${w}: type は "command"、command は文字列です`);
          continue;
        }
        if (h.command !== HOOK_COMMANDS[event]) {
          errors.push(
            `${w}: command は、scripts/hook-commands.mjs の ${event} の定数と完全に一致させます（PreToolUse は拒否版、PostToolUse・Stop は止めない版）`,
          );
        }
        if (
          h.timeout !== undefined &&
          !(Number.isInteger(h.timeout) && h.timeout >= 1 && h.timeout <= 60)
        ) {
          errors.push(`${w}: timeout は 1〜60 の整数（秒）です`);
        }
      }
    }
  }
  return errors;
};

/**
 * `.mcp.json` の形。サーバーは `node` の 1 つだけ（ツール名 `mcp__plugin_…_node__` が前提）。stdio 型で、
 * command は `/bin/bash`（絶対パス）、args は `[<plugin の中の中継>]`（scripts/mcp-stdio-command.mjs の定数）と**完全一致**。中継のファイルがあること。ほかのキー（env・url・headers など）は認めない。
 */
const checkMcp = (json) => {
  const at = "plugin/.mcp.json";
  if (!isObj(json) || !isObj(json.mcpServers))
    return [`${at}: mcpServers（オブジェクト）がありません`];
  const errors = [];
  const names = Object.keys(json.mcpServers);
  if (names.length !== 1 || names[0] !== "node") {
    errors.push(`${at}: サーバーは node の 1 つだけです（ツール名 mcp__…_node__ が前提）`);
  }
  const s = json.mcpServers.node;
  if (!isObj(s)) return [...errors, `${at}: node がオブジェクトではありません`];
  const keys = Object.keys(s).sort().join(",");
  if (keys !== "args,command,type") {
    errors.push(`${at}: node のキーは type・command・args の 3 つだけです（今: ${keys}）`);
  }
  if (s.type !== "stdio") errors.push(`${at}: type は "stdio" です`);
  if (s.command !== MCP_STDIO_COMMAND)
    errors.push(`${at}: command は "${MCP_STDIO_COMMAND}"（絶対パス。PATH に依らない）です`);
  if (
    !Array.isArray(s.args) ||
    s.args.length !== MCP_STDIO_ARGS.length ||
    s.args.some((a, i) => a !== MCP_STDIO_ARGS[i])
  ) {
    errors.push(`${at}: args は ${JSON.stringify(MCP_STDIO_ARGS)} と完全に一致させます`);
  }
  return errors;
};

/**
 * plugin/agents/*.md（サブエージェントの定義。#289）の検査。最小権限のため、tools（1 行）は必須で、
 * 組み込みは読み取りの `Read`・`Grep`・`Glob` だけ。MCP の道具は、読み取りの `AGENT_MCP_TOOLS` だけで、
 * `mcp__node__X` と `mcp__plugin_touryou_node__X` を対にして書く（commands の allowed-tools と同じ）。
 * description には、呼ぶ場面と、やらないこと（「しない」）を書く。
 */
export const AGENT_BUILTIN_TOOLS = ["Read", "Grep", "Glob"];
export const AGENT_MCP_TOOLS = ["report_get", "decision_get", "tree_list"];
const checkAgent = (file, at, knownTools) => {
  const errors = [];
  const parsed = frontmatter(readFileSync(file, "utf8"));
  if (parsed === undefined) return [`${at}: frontmatter（---）がありません`];
  for (const key of parsed.multiline) {
    errors.push(
      `${at}: frontmatter の ${key} は複数行の値です（検出できないので、1 行で書いてください）`,
    );
  }
  const fm = parsed.values;
  const base = file.split(/[\\/]/).pop().replace(/\.md$/, "");
  if (fm.name !== base) errors.push(`${at}: name はファイル名（${base}）と同じにしてください`);
  if (!fm.description) errors.push(`${at}: description がありません`);
  else if (!fm.description.includes("しない")) {
    errors.push(`${at}: description に、やらないこと（「…しない」）を書いてください`);
  }
  if (!fm.tools) {
    errors.push(`${at}: tools がありません（書かないと、すべての道具が使える。最小限を書く）`);
    return errors;
  }
  const list = fm.tools.split(",").map((t) => t.trim());
  const set = new Set(list);
  for (const t of list) {
    const m = /^mcp__node__(.+)$/.exec(t);
    const pm = t.startsWith(PLUGIN_TOOL_PREFIX) ? t.slice(PLUGIN_TOOL_PREFIX.length) : undefined;
    const mcpName = m?.[1] ?? pm;
    if (mcpName !== undefined) {
      if (!knownTools.has(mcpName)) errors.push(`${at}: 存在しないツール ${t}`);
      else if (!AGENT_MCP_TOOLS.includes(mcpName)) {
        errors.push(
          `${at}: ${t} は、サブエージェントに渡せません（読み取りの ${AGENT_MCP_TOOLS.join("・")} だけ）`,
        );
      }
      if (m !== null && !set.has(`${PLUGIN_TOOL_PREFIX}${m[1]}`)) {
        errors.push(
          `${at}: tools に ${PLUGIN_TOOL_PREFIX}${m[1]} がありません（plugin から入れたときの名前）`,
        );
      }
      if (pm !== undefined && !set.has(`mcp__node__${pm}`)) {
        errors.push(`${at}: tools に mcp__node__${pm} がありません`);
      }
    } else if (!AGENT_BUILTIN_TOOLS.includes(t)) {
      errors.push(
        `${at}: tools の ${t} は、許可の外です（${AGENT_BUILTIN_TOOLS.join("・")} だけ。書く道具・Bash は渡さない）`,
      );
    }
  }
  return errors;
};

export function checkPlugin({ pluginDir, tools, forbidden = [] }) {
  const errors = [];
  const rel = (p) => `plugin/${relative(pluginDir, p).split("\\").join("/")}`;

  // plugin.json
  const manifest = join(pluginDir, ".claude-plugin", "plugin.json");
  let json;
  try {
    json = JSON.parse(readFileSync(manifest, "utf8"));
  } catch (e) {
    errors.push(`plugin.json を読み込めません（JSON 構文を確認してください）: ${e.message}`);
  }
  if (json !== undefined) {
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      errors.push("plugin.json のトップレベルは JSON オブジェクトにしてください");
    } else {
      const missing = ["name", "version", "description"].filter(
        (k) => typeof json[k] !== "string" || json[k].trim() === "",
      );
      if (missing.length > 0) {
        errors.push(`plugin.json に必須項目がありません、または空です: ${missing.join(", ")}`);
      }
      if (typeof json.name === "string" && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(json.name)) {
        errors.push(`name は kebab-case にしてください: ${json.name}`);
      }
      if (
        typeof json.version === "string" &&
        !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(
          json.version,
        )
      ) {
        errors.push(`version は semver にしてください: ${json.version}`);
      }
    }
  }

  for (const dir of ["hooks", "skills"]) {
    if (!isDir(join(pluginDir, dir))) errors.push(`plugin/${dir}/ ディレクトリがありません`);
  }

  // 一番上の bin/ は置かない（空のディレクトリも）。claude.ai・Cowork・組織の設定は、bin/ のある plugin を入れない（#36）
  if (existsSync(join(pluginDir, "bin"))) {
    errors.push(
      "plugin/bin/ を置かないでください（claude.ai・Cowork が入れられなくなる。中継などは plugin/scripts/ に置く）",
    );
  }

  // hooks/hooks.json（なければ空。あれば、JSON として正しいこと）
  const hooksFile = join(pluginDir, "hooks", "hooks.json");
  if (existsSync(hooksFile)) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(hooksFile, "utf8"));
    } catch (e) {
      errors.push(`plugin/hooks/hooks.json を読み込めません: ${e.message}`);
    }
    if (parsed !== undefined) errors.push(...checkHooks(parsed, pluginDir));
  }

  // .mcp.json（なければ、検査しない。あれば、JSON として正しく、決まった形・値であること）
  const mcpFile = join(pluginDir, ".mcp.json");
  if (existsSync(mcpFile)) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(mcpFile, "utf8"));
    } catch (e) {
      errors.push(`plugin/.mcp.json を読み込めません: ${e.message}`);
    }
    if (parsed !== undefined) errors.push(...checkMcp(parsed));
  }

  const known = new Set([...tools.integrator, ...tools.child, ...tools.common]);
  const roleTools = {
    integrator: new Set([...tools.integrator, ...tools.common]),
    child: new Set([...tools.child, ...tools.common]),
  };

  // skills
  const skillsDir = join(pluginDir, "skills");
  if (isDir(skillsDir)) {
    for (const e of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const file = join(skillsDir, e.name, "SKILL.md");
      if (!existsSync(file)) {
        errors.push(`${rel(join(skillsDir, e.name))}/ に SKILL.md がありません`);
        continue;
      }
      const text = readFileSync(file, "utf8");
      const parsed = frontmatter(text);
      if (parsed === undefined) {
        errors.push(`${rel(file)}: frontmatter（---）がありません`);
        continue;
      }
      const fm = parsed.values;
      for (const key of parsed.multiline) {
        errors.push(
          `${rel(file)}: frontmatter の ${key} は複数行の値です（検出できないので、1 行で書いてください）`,
        );
      }
      if (fm.name !== e.name) {
        errors.push(`${rel(file)}: name はディレクトリ名（${e.name}）と同じにしてください`);
      }
      if (!fm.description) errors.push(`${rel(file)}: description がありません`);
      // ロール別の skill: そのロールのツールだけを、すべて書く
      const allowed = roleTools[e.name];
      if (allowed !== undefined) {
        const used = new Set([...text.matchAll(TOOL_RE)].map((m) => m[1]));
        for (const t of used) {
          if (known.has(t) && !allowed.has(t)) {
            errors.push(`${rel(file)}: ${e.name} のロールに公開されていないツール mcp__node__${t}`);
          }
        }
        const described = describedTools(text);
        const roleOnly = [
          ...(e.name === "child" ? tools.child : tools.integrator),
          ...tools.common,
        ];
        for (const t of roleOnly) {
          if (!described.has(t)) {
            errors.push(
              `${rel(file)}: ツール mcp__node__${t} の説明がありません（行頭の箇条書きで「- \`mcp__node__名前\`: 説明（10 文字以上）」の形）`,
            );
          }
        }
      }
    }
  }

  // commands
  const commandsDir = join(pluginDir, "commands");
  if (isDir(commandsDir)) {
    for (const file of walk(commandsDir).filter((f) => f.endsWith(".md"))) {
      const parsed = frontmatter(readFileSync(file, "utf8"));
      if (parsed === undefined || !parsed.values.description) {
        errors.push(`${rel(file)}: frontmatter の description がありません`);
      }
      for (const key of parsed?.multiline ?? []) {
        errors.push(
          `${rel(file)}: frontmatter の ${key} は複数行の値です（検出できないので、1 行で書いてください）`,
        );
      }
      // allowed-tools: どちらの名前で入れても動くよう、mcp__node__X と plugin の名前を対にして書く
      const allowedTools = (parsed?.values["allowed-tools"] ?? "").split(",").map((t) => t.trim());
      const set = new Set(allowedTools);
      for (const t of allowedTools) {
        const m = /^mcp__node__(.+)$/.exec(t);
        const pm = t.startsWith(PLUGIN_TOOL_PREFIX)
          ? t.slice(PLUGIN_TOOL_PREFIX.length)
          : undefined;
        if (m !== null && !set.has(`${PLUGIN_TOOL_PREFIX}${m[1]}`)) {
          errors.push(
            `${rel(file)}: allowed-tools に ${PLUGIN_TOOL_PREFIX}${m[1]} がありません（plugin から入れたときの名前）`,
          );
        }
        if (pm !== undefined && !set.has(`mcp__node__${pm}`)) {
          errors.push(`${rel(file)}: allowed-tools に mcp__node__${pm} がありません`);
        }
      }
    }
  }

  // agents（#289）: 最小権限。tools は必須で、読み取りの道具だけ
  const agentsDir = join(pluginDir, "agents");
  if (isDir(agentsDir)) {
    for (const file of walk(agentsDir).filter((f) => f.endsWith(".md"))) {
      errors.push(...checkAgent(file, rel(file), known));
    }
  }

  // すべてのファイル: ツール名の実在、NFR_012
  const files = isDir(pluginDir) ? walk(pluginDir).filter((f) => !f.endsWith(".gitkeep")) : [];
  for (const file of files) {
    let text = readFileSync(file, "utf8");
    // .mcp.json の command の "/bin/bash"（OS のシェル。リポジトリ・利用者の場所ではない）だけは、NFR_012 の例外にする。
    // 形は checkMcp が完全一致で検査するので、ここでは、その 1 か所だけを外す（ほかのファイル・ほかのキーには効かない）。
    if (rel(file) === "plugin/.mcp.json")
      text = text.replace(/"command":\s*"\/bin\/bash"/, '"command": ""');
    for (const m of text.matchAll(TOOL_RE)) {
      if (!known.has(m[1])) errors.push(`${rel(file)}: 存在しないツール名 mcp__node__${m[1]}`);
    }
    if (file.endsWith(".sh"))
      errors.push(...shellDollarErrors(rel(file), text, { strictBraces: true }));
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (pathViolation(line)) {
        errors.push(
          `${rel(file)}:${i + 1}: NFR_012 絶対パス・ホームのパスを埋め込まないでください（環境変数か引数で受けます）`,
        );
      }
      for (const word of forbidden) {
        if (word !== "" && line.includes(word)) {
          errors.push(
            `${rel(file)}:${i + 1}: NFR_012 リポジトリ・利用者の場所（${word}）を埋め込まないでください`,
          );
        }
      }
    });
  }
  return [...new Set(errors)];
}

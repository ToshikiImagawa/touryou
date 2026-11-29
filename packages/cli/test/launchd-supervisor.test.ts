import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  reportLine,
  runSupervisorCommand,
  SUPERVISOR_LABEL,
  SUPERVISOR_STATE_FILE,
  type SupervisorCommandDeps,
  snapshotOf,
  superviseForever,
  supervisorPlistText,
  supervisorProgramArguments,
} from "../src/launchd-supervisor.js";
import { readRegistry, registryPath } from "../src/registry.js";

const tmp = (): string => realpathSync(mkdtempSync(join(tmpdir(), "supv-")));

function setup() {
  const home = tmp();
  mkdirSync(join(home, ".touryou", "current"), { recursive: true });
  const repo = join(home, "repo");
  mkdirSync(join(repo, ".touryou"), { recursive: true });
  const config = join(repo, ".touryou", "config.json");
  writeFileSync(config, JSON.stringify({ stateDir: join(repo, ".touryou", "state") }));
  const calls: string[][] = [];
  const deps: SupervisorCommandDeps = {
    env: { HOME: home },
    cwd: () => repo,
    exists: (p) => p === config,
    run: (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: cmd === "launchctl" && args[0] === "print" ? 1 : 0, stdout: "", stderr: "" };
    },
    checkConfig: () => ({ status: 0, stdout: "", stderr: "" }),
    uid: () => 501,
  };
  return { home, repo, config, calls, deps };
}

describe("supervisor の plist", () => {
  const text = supervisorPlistText({
    programArguments: supervisorProgramArguments("/Users/u/.touryou"),
    workingDirectory: "/Users/u/.touryou",
    log: "/Users/u/.touryou/logs/supervisor.log",
    path: "/usr/bin:/bin",
  });
  it("Label・AbandonProcessGroup・supervisor run の引数を持つ", () => {
    expect(text).toContain(`<string>${SUPERVISOR_LABEL}</string>`);
    expect(text).toContain("<key>AbandonProcessGroup</key><true/>");
    expect(text).toContain("<string>supervisor</string>");
    expect(text).toContain("<string>run</string>");
    expect(text).toContain("/Users/u/.touryou/current/TouRyou.app/Contents/MacOS/TouRyou");
  });
});

describe("supervisor register / unregister", () => {
  it("検査を通った設定を登録簿に足し、外すのは登録だけ", async () => {
    const s = setup();
    const r = await runSupervisorCommand(["register"], s.deps);
    expect(r.exitCode).toBe(0);
    const reg = readRegistry(registryPath(s.home));
    expect(reg.kind === "ok" && reg.configs).toEqual([s.config]);
    const u = await runSupervisorCommand(["unregister", "--config", s.config], s.deps);
    expect(u.exitCode).toBe(0);
    const after = readRegistry(registryPath(s.home));
    expect(after.kind === "ok" && after.configs).toEqual([]);
  });
  it("設定の検査に落ちたら、登録しない", async () => {
    const s = setup();
    const r = await runSupervisorCommand(["register"], {
      ...s.deps,
      checkConfig: () => ({ status: 1, stdout: "", stderr: "bad" }),
    });
    expect(r.exitCode).toBe(1);
    expect(readRegistry(registryPath(s.home)).kind).not.toBe("broken");
  });
  it("--all と --config は同時に使えない", async () => {
    const s = setup();
    const r = await runSupervisorCommand(["unregister", "--all", "--config", s.config], s.deps);
    expect(r.exitCode).toBe(2);
  });
});

describe("supervisor apply / uninstall", () => {
  it("--yes がなければ何もしない", async () => {
    const s = setup();
    expect((await runSupervisorCommand(["apply"], s.deps)).exitCode).toBe(2);
    expect((await runSupervisorCommand(["uninstall"], s.deps)).exitCode).toBe(2);
    expect(s.calls).toEqual([]);
  });
  it("apply --yes は plist を置いて bootstrap する", async () => {
    const s = setup();
    const r = await runSupervisorCommand(["apply", "--yes"], s.deps);
    expect(r.exitCode).toBe(0);
    const dest = join(s.home, "Library", "LaunchAgents", `${SUPERVISOR_LABEL}.plist`);
    expect(readFileSync(dest, "utf8")).toContain("AbandonProcessGroup");
    expect(
      s.calls.some((c) => c[0] === "launchctl" && c[1] === "bootstrap" && c[2] === "gui/501"),
    ).toBe(true);
  });
  it("uninstall --yes は、生成した plist を消す", async () => {
    const s = setup();
    await runSupervisorCommand(["apply", "--yes"], s.deps);
    const r = await runSupervisorCommand(["uninstall", "--yes"], s.deps);
    expect(r.exitCode).toBe(0);
    expect(() =>
      readFileSync(join(s.home, "Library", "LaunchAgents", `${SUPERVISOR_LABEL}.plist`)),
    ).toThrow();
  });
});

describe("supervisor restart / status", () => {
  it("daemon が動いていなければ、何も送らない", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const killed: number[] = [];
    const r = await runSupervisorCommand(["restart"], {
      ...s.deps,
      kill: (pid) => killed.push(pid),
    });
    expect(r.exitCode).toBe(0);
    expect(killed).toEqual([]);
  });
  it("status は、登録した設定の daemon の有無を出す", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const r = await runSupervisorCommand(["status"], s.deps);
    expect(r.stdout).toContain(s.config);
    expect(r.stdout).toContain("daemon が動いていない");
  });
});

describe("supervisor status --json（#291。メニューバーなどが読む。読み取りだけ）", () => {
  const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
  const printRunning = (cmd: string, args: readonly string[]) => ({
    status: 0,
    stdout: cmd === "launchctl" && args[0] === "print" ? "  state = running\n  pid = 4242\n" : "",
    stderr: "",
  });
  const stateDirOf = (s: ReturnType<typeof setup>) => join(s.repo, ".touryou", "state");
  const parse = (stdout: string) => {
    expect(stdout.endsWith("\n")).toBe(true);
    expect(stdout.trimEnd().split("\n")).toHaveLength(1); // 1 行
    // biome-ignore lint/suspicious/noExplicitAny: 試験で、出力の JSON の入れ子を型なしでたどる
    return JSON.parse(stdout) as Record<string, any>;
  };
  const writeState = (home: string, body: unknown) =>
    writeFileSync(join(home, ".touryou", "supervisor-state.json"), JSON.stringify(body));

  it("常駐していなくても、登録ごとの状態・supervisor の読み込み状態・版を 1 行で返す", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    mkdirSync(join(s.home, ".touryou", "current", "lib"), { recursive: true });
    writeFileSync(join(s.home, ".touryou", "current", "lib", "dist-version"), "1.2.3\n");
    const r = await runSupervisorCommand(["status", "--json"], s.deps);
    expect(r.exitCode).toBe(1); // 人向けの status と同じ（読み込まれていない）
    const j = parse(r.stdout);
    expect(j).toMatchObject({
      ok: false,
      error: null,
      count: 1,
      registry: { ok: true },
      supervisor: {
        label: SUPERVISOR_LABEL,
        loaded: false,
        state: null,
        pid: null,
        installedVersion: "1.2.3",
        snapshot: null,
      },
    });
    expect(j.entries).toEqual([
      {
        config: s.config,
        repoRoot: s.repo,
        state: "absent",
        reason: "daemon が動いていない（supervisor が、次の周で起こす）",
        startFailure: null,
      },
    ]);
    // stateDir（と、トークンらしいもの）は出さない
    expect(r.stdout).not.toContain(stateDirOf(s));
    expect(r.stdout).not.toMatch(/token/i);
  });

  it("supervisor が running なら、終了コード 0 で、pid を数で返す。版の印がなければ null", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const r = await runSupervisorCommand(["status", "--json"], { ...s.deps, run: printRunning });
    expect(r.exitCode).toBe(0);
    const j = parse(r.stdout);
    expect(j).toMatchObject({
      ok: true,
      supervisor: { loaded: true, state: "running", pid: 4242, installedVersion: null },
    });
  });

  it("state: running・unresponsive・absent・missing・invalid を、実態から返す", async () => {
    const s = setup();
    const sd = stateDirOf(s);
    mkdirSync(sd, { recursive: true });
    // 2 件目: 設定ファイルが消えた（登録だけが残る）／3 件目: stateDir のない設定
    const gone = join(s.home, "gone", ".touryou", "config.json");
    const bad = join(s.home, "bad", ".touryou", "config.json");
    mkdirSync(join(s.home, "bad", ".touryou"), { recursive: true });
    writeFileSync(bad, JSON.stringify({ nothing: true }));
    writeFileSync(registryPath(s.home), JSON.stringify({ configs: [s.config, gone, bad] }));
    const deps: SupervisorCommandDeps = {
      ...s.deps,
      exists: (p) => p === s.config || p === bad,
    };
    const states = async (d: SupervisorCommandDeps) =>
      parse((await runSupervisorCommand(["status", "--json"], d)).stdout).entries.map(
        (e: { state: string }) => e.state,
      );
    // port なし・pid なし → absent
    expect(await states(deps)).toEqual(["absent", "missing", "invalid"]);
    // 窓口が 401 → running
    writeFileSync(join(sd, "port"), "4321\n");
    expect(await states({ ...deps, probe: async () => 401 })).toEqual([
      "running",
      "missing",
      "invalid",
    ]);
    // 窓口は答えないが pid が生きている → unresponsive
    writeFileSync(join(sd, "daemon.pid"), "777\n");
    const un = await runSupervisorCommand(["status", "--json"], {
      ...deps,
      probe: async () => undefined,
      isPidAlive: () => true,
    });
    const entries = parse(un.stdout).entries;
    expect(entries.map((e: { state: string }) => e.state)).toEqual([
      "unresponsive",
      "missing",
      "invalid",
    ]);
    // 理由は固定の文（stateDir・pid のファイルのパス・例外文を含まない）
    expect(un.stdout).not.toContain(sd);
    expect(entries[2].reason).toBe("設定を読めない、または stateDir が絶対パスでない");
  });

  it("backoff・startFailed の記録は、supervisor が書いた状態から、動いていない設定にだけ載せる", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const next = NOW + 60_000;
    const depsAt = { ...s.deps, run: printRunning, now: () => NOW };
    for (const kind of ["backoff", "startFailed"] as const) {
      writeState(s.home, {
        updatedAt: NOW - 10_000,
        intervalMs: 30_000,
        entries: [{ config: s.config, state: kind, failCount: 3, nextAt: next }],
      });
      const j = parse((await runSupervisorCommand(["status", "--json"], depsAt)).stdout);
      expect(j.supervisor.snapshot).toEqual({
        updatedAt: new Date(NOW - 10_000).toISOString(),
        stale: false,
      });
      expect(j.entries[0].state).toBe("absent");
      expect(j.entries[0].startFailure).toEqual({
        kind,
        failCount: 3,
        nextStartAt: new Date(next).toISOString(),
      });
    }
  });

  it("状態が古い（間隔の 2 倍を超えた）・supervisor が読み込まれていないときは、startFailure を出さず stale にする", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    writeState(s.home, {
      updatedAt: NOW - 61_000,
      intervalMs: 30_000,
      entries: [{ config: s.config, state: "backoff", failCount: 1, nextAt: NOW + 1000 }],
    });
    const old = parse(
      (
        await runSupervisorCommand(["status", "--json"], {
          ...s.deps,
          run: printRunning,
          now: () => NOW,
        })
      ).stdout,
    );
    expect(old.supervisor.snapshot.stale).toBe(true);
    expect(old.entries[0].startFailure).toBeNull();
    writeState(s.home, {
      updatedAt: NOW,
      intervalMs: 30_000,
      entries: [{ config: s.config, state: "backoff", failCount: 1, nextAt: NOW + 1000 }],
    });
    const unloaded = parse(
      (await runSupervisorCommand(["status", "--json"], { ...s.deps, now: () => NOW })).stdout,
    );
    expect(unloaded.supervisor.snapshot.stale).toBe(true);
    expect(unloaded.entries[0].startFailure).toBeNull();
  });

  it("daemon が動いているなら、古い失敗の記録があっても startFailure は null", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    mkdirSync(stateDirOf(s), { recursive: true });
    writeFileSync(join(stateDirOf(s), "port"), "4321\n");
    writeState(s.home, {
      updatedAt: NOW,
      intervalMs: 30_000,
      entries: [{ config: s.config, state: "backoff", failCount: 2, nextAt: NOW + 1000 }],
    });
    const j = parse(
      (
        await runSupervisorCommand(["status", "--json"], {
          ...s.deps,
          run: printRunning,
          now: () => NOW,
          probe: async () => 401,
        })
      ).stdout,
    );
    expect(j.entries[0]).toMatchObject({ state: "running", startFailure: null });
  });

  it("壊れた状態のファイルは、ないものとして扱う", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    writeFileSync(join(s.home, ".touryou", "supervisor-state.json"), "{ not json");
    const j = parse((await runSupervisorCommand(["status", "--json"], s.deps)).stdout);
    expect(j.supervisor.snapshot).toBeNull();
    expect(j.entries[0].startFailure).toBeNull();
  });

  it("--config で 1 件に絞る。登録されていなければ 0 件", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const one = parse(
      (await runSupervisorCommand(["status", "--json", "--config", s.config], s.deps)).stdout,
    );
    expect(one.count).toBe(1);
    const none = parse(
      (
        await runSupervisorCommand(
          ["status", "--json", "--config", join(s.home, "other", ".touryou", "config.json")],
          s.deps,
        )
      ).stdout,
    );
    expect(none.count).toBe(0);
  });

  it("登録簿が壊れていても、JSON を返す（終了コード 1）", async () => {
    const s = setup();
    writeFileSync(registryPath(s.home), "{ broken");
    const r = await runSupervisorCommand(["status", "--json"], s.deps);
    expect(r.exitCode).toBe(1);
    const j = parse(r.stdout);
    expect(j).toMatchObject({ ok: false, count: 0, entries: [], registry: { ok: false } });
    expect(typeof j.registry.reason).toBe("string");
    expect(typeof j.registry.fix).toBe("string");
    expect(r.stderr).toBe("");
  });

  it("HOME が不正・引数が不正でも、JSON を返す（終了コード 2・stderr は空）", async () => {
    const s = setup();
    for (const [argv, deps] of [
      [["status", "--json"], { ...s.deps, env: { HOME: "relative" } }],
      [["status", "--json"], { ...s.deps, uid: () => -1 }],
      [["status", "--json", "--bogus"], s.deps],
      [["status", "--json", "--config"], s.deps],
      [["status", "--json", "--all", "--config", s.config], s.deps],
      [["status", "--json", "--config", "relative/config.json"], s.deps],
    ] as const) {
      const r = await runSupervisorCommand(argv, deps);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toBe("");
      const j = parse(r.stdout);
      expect(j).toMatchObject({ ok: false, count: 0, entries: [], supervisor: null });
      expect(typeof j.error).toBe("string");
    }
  });

  it("--json を付けない status の出力と終了コードは、変わらない", async () => {
    const s = setup();
    await runSupervisorCommand(["register"], s.deps);
    const r = await runSupervisorCommand(["status"], s.deps);
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toBe(
      `${SUPERVISOR_LABEL}: 読み込まれていない（常駐にしていない）。常駐にするなら /touryou:setup\n${s.config}: daemon が動いていない（supervisor が、次の周で起こす）\n`,
    );
  });
});

describe("supervisor が書く状態（snapshotOf・superviseForever）", () => {
  it("backoff・startFailed は回数と時刻だけを書き、理由の文は書かない", () => {
    const snap = snapshotOf(
      {
        kind: "ok",
        entries: [
          {
            config: "/a/config.json",
            state: "backoff",
            reason: "r1 /secret/state",
            failCount: 2,
            nextAt: 9,
          },
          {
            config: "/b/config.json",
            state: "startFailed",
            reason: "r2 /secret/state",
            failCount: 1,
            nextAt: 8,
          },
          { config: "/c/config.json", state: "running", reason: "r3 /secret/state" },
        ],
      },
      100,
      30_000,
    );
    expect(snap).toEqual({
      updatedAt: 100,
      intervalMs: 30_000,
      entries: [
        { config: "/a/config.json", state: "backoff", failCount: 2, nextAt: 9 },
        { config: "/b/config.json", state: "startFailed", failCount: 1, nextAt: 8 },
        { config: "/c/config.json", state: "running" },
      ],
    });
    expect(JSON.stringify(snap)).not.toContain("secret");
    expect(snapshotOf({ kind: "broken", reason: "r", fix: "f" }, 1, 2).entries).toEqual([]);
  });

  it("superviseForever は、1 周ごとに状態のファイルを書く", async () => {
    const home = tmp();
    mkdirSync(join(home, ".touryou"), { recursive: true });
    const ac = new AbortController();
    const done = superviseForever({
      home,
      nodeExe: "/nonexistent/node",
      signal: ac.signal,
      write: () => {},
      intervalMs: 5000,
    });
    const file = join(home, ".touryou", SUPERVISOR_STATE_FILE);
    for (let i = 0; i < 100; i += 1) {
      try {
        readFileSync(file);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 20));
      }
    }
    ac.abort();
    await done;
    const j = JSON.parse(readFileSync(file, "utf8"));
    expect(j).toMatchObject({ intervalMs: 5000, entries: [] });
    expect(typeof j.updatedAt).toBe("number");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe("reportLine", () => {
  it("登録簿が壊れていれば、理由を出す", () => {
    expect(reportLine({ kind: "broken", reason: "r", fix: "f" } as never)).toContain(
      "登録簿が使えない",
    );
  });
});

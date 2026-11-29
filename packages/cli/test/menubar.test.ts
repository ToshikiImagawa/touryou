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
import { superviseForever } from "../src/launchd-supervisor.js";
import { ensureMenubar, MENUBAR_PID_FILE, menubarExecutable } from "../src/menubar.js";

const tmp = (): string => realpathSync(mkdtempSync(join(tmpdir(), "menubar-")));

describe("ensureMenubar（メニューバーの部品を、二重に起こさずに起こす。#291）", () => {
  it("部品の実行ファイルがなければ、何もしない（macOS でない・古い版）", () => {
    const base = tmp();
    let spawned = 0;
    const r = ensureMenubar(base, {
      spawnMenubar: () => {
        spawned += 1;
        return 1;
      },
    });
    expect(r).toEqual({ state: "missing" });
    expect(spawned).toBe(0);
  });

  it("実行ファイルがあり、pid の記録がなければ、起こして pid を 0600 で書く", () => {
    const base = tmp();
    const calls: string[][] = [];
    const r = ensureMenubar(base, {
      exists: () => true,
      spawnMenubar: (exe, log) => {
        calls.push([exe, log]);
        return 4321;
      },
    });
    expect(r).toEqual({ state: "started", pid: 4321 });
    expect(calls).toEqual([[menubarExecutable(base), join(base, "logs", "menubar.log")]]);
    const file = join(base, MENUBAR_PID_FILE);
    expect(readFileSync(file, "utf8")).toBe("4321\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("記録の pid が生きていれば、起こさない（二重に起こさない）", () => {
    const base = tmp();
    writeFileSync(join(base, MENUBAR_PID_FILE), "777\n");
    let spawned = 0;
    const r = ensureMenubar(base, {
      exists: () => true,
      isPidAlive: (pid) => pid === 777,
      spawnMenubar: () => {
        spawned += 1;
        return 1;
      },
    });
    expect(r).toEqual({ state: "running", pid: 777 });
    expect(spawned).toBe(0);
  });

  it("記録の pid が死んでいれば、起こし直して pid を書き換える", () => {
    const base = tmp();
    writeFileSync(join(base, MENUBAR_PID_FILE), "777\n");
    const r = ensureMenubar(base, {
      exists: () => true,
      isPidAlive: () => false,
      spawnMenubar: () => 888,
    });
    expect(r).toEqual({ state: "started", pid: 888 });
    expect(readFileSync(join(base, MENUBAR_PID_FILE), "utf8")).toBe("888\n");
  });

  it("壊れた pid の記録は、無いものとして扱う", () => {
    const base = tmp();
    writeFileSync(join(base, MENUBAR_PID_FILE), "abc\n");
    const r = ensureMenubar(base, {
      exists: () => true,
      isPidAlive: () => true,
      spawnMenubar: () => 5,
    });
    expect(r).toEqual({ state: "started", pid: 5 });
  });

  it("起こせなくても例外を投げず、pid を書かない", () => {
    const base = tmp();
    const r = ensureMenubar(base, {
      exists: () => true,
      spawnMenubar: () => {
        throw new Error("boom");
      },
    });
    expect(r.state).toBe("failed");
    expect(() => readFileSync(join(base, MENUBAR_PID_FILE))).toThrow();
  });
});

describe("superviseForever とメニューバーの部品", () => {
  it("起動のとき 1 回だけ起こし、起こしたことを書き出す（毎周は起こさない）", async () => {
    const home = tmp();
    mkdirSync(join(home, ".touryou"), { recursive: true });
    const ac = new AbortController();
    const lines: string[] = [];
    let calls = 0;
    const done = superviseForever({
      home,
      nodeExe: "/nonexistent/node",
      signal: ac.signal,
      write: (l) => lines.push(l),
      intervalMs: 20,
      menubar: () => {
        calls += 1;
        return { state: "started", pid: 99 };
      },
    });
    await new Promise((r) => setTimeout(r, 150)); // 周は何度も回るが、部品を起こすのは 1 回だけ
    ac.abort();
    await done;
    expect(calls).toBe(1);
    expect(lines.some((l) => l.includes("メニューバーの部品を起こした（pid 99）"))).toBe(true);
  });
});

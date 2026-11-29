/**
 * メニューバーの部品（`TouRyou.app/Contents/MacOS/TouRyouMenu`。macOS 専用。#291。`packages/menubar/TouRyouMenu.swift`）を起こす。
 *
 * - supervisor が、起動のとき 1 回だけ起こす（毎周は起こさない。利用者がメニューの「閉じる」で止めたものを、30 秒後に起こし直さないため）。
 *   supervisor の子（detached・unref）にするので、ログイン項目は TouRyou の 1 項目のまま、の見込み（未確認）。
 * - 二重に起こさない: `<base>/menubar.pid` の pid が生きていれば、起こさない。部品の実行ファイルがなければ（配布物が macOS でない・古い版）、何もしない。
 * - 部品は、`touryou supervisor status --json` を読むだけで、状態・秘密を持たない。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appBundlePath } from "./launchd.js";
import { defaultIsPidAlive } from "./supervisor.js";

export const MENUBAR_PID_FILE = "menubar.pid";

/** 部品の実行ファイル（配布物の `current` のリンクを通す）。 */
export const menubarExecutable = (base: string): string =>
  join(appBundlePath(base), "Contents", "MacOS", "TouRyouMenu");

export type MenubarResult =
  | { readonly state: "started"; readonly pid: number }
  | { readonly state: "running"; readonly pid: number }
  | { readonly state: "missing" }
  | { readonly state: "failed"; readonly reason: string };

export interface MenubarDeps {
  readonly exists?: (path: string) => boolean;
  readonly isPidAlive?: (pid: number) => boolean;
  /** 実行ファイルを別プロセスで起こし、pid を返す。 */
  readonly spawnMenubar?: (exe: string, logFile: string) => number;
}

function readPid(path: string): number | undefined {
  try {
    const n = Number(readFileSync(path, "utf8").trim());
    return Number.isInteger(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

/** detached・親から切り離し（unref）で起こす。supervisor が落ちても、部品は止まらない。 */
export function defaultSpawnMenubar(exe: string, logFile: string): number {
  mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
  const fd = openSync(logFile, "a", 0o600);
  let child: ChildProcess;
  try {
    child = spawn(exe, [], { detached: true, stdio: ["ignore", fd, fd] });
  } finally {
    closeSync(fd);
  }
  child.on("error", () => {}); // 実行できない等の非同期の失敗で、supervisor が落ちないように（pid がなければ下で throw する）
  child.unref();
  if (child.pid === undefined) throw new Error("プロセスを起こせなかった");
  return child.pid;
}

/** 部品が動いていなければ起こす（動いていれば何もしない）。失敗しても例外を投げない（見張りを止めない）。 */
export function ensureMenubar(base: string, deps: MenubarDeps = {}): MenubarResult {
  const exe = menubarExecutable(base);
  if (!(deps.exists ?? existsSync)(exe)) return { state: "missing" };
  const pidFile = join(base, MENUBAR_PID_FILE);
  const recorded = readPid(pidFile);
  if (recorded !== undefined && (deps.isPidAlive ?? defaultIsPidAlive)(recorded)) {
    return { state: "running", pid: recorded };
  }
  try {
    const pid = (deps.spawnMenubar ?? defaultSpawnMenubar)(exe, join(base, "logs", "menubar.log"));
    mkdirSync(base, { recursive: true, mode: 0o700 });
    writeFileSync(pidFile, `${pid}\n`, { mode: 0o600 });
    return { state: "started", pid };
  } catch (e) {
    return {
      state: "failed",
      reason: `メニューバーの部品を起こせない（${String(e instanceof Error ? e.message : e)}）`,
    };
  }
}

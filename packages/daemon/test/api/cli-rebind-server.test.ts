import { type EventBody, foldEvents, type OrchEvent, type OrchState, ok } from "@touryou/core";
import { afterEach, describe, expect, it } from "vitest";
import { createBindCodes } from "../../src/api/bind.js";
import { createCredentialStore } from "../../src/api/credentials.js";
import { createBindWorktreeCheck } from "../../src/api/handlers/cli-bind-check.js";
import { createHookTokens } from "../../src/api/hook.js";
import { type ApiLogEvent, type ApiServer, createApiServer } from "../../src/api/server.js";

// attach で mcp が入れ替わった CLI の子の、コードなしのつなぎ直し（#145）。
let n = 0;
const ev = (body: EventBody): OrchEvent =>
  ({
    seq: ++n,
    at: "2026-11-11T00:00:00Z",
    requestId: `r${n}`,
    actor: { system: true },
    ...body,
  }) as OrchEvent;
const state = (): OrchState => {
  const r = foldEvents([
    ev({
      type: "node.created",
      payload: { nodeId: "root", role: "integrator", parentId: null, dependsOn: [] },
    }),
    ev({ type: "node.stateChanged", payload: { nodeId: "root", event: { type: "start" } } }),
    ev({
      type: "node.created",
      payload: { nodeId: "a", role: "implement", parentId: "root", dependsOn: [] },
    }),
    ev({ type: "node.stateChanged", payload: { nodeId: "a", event: { type: "start" } } }),
  ]);
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
};

const TREES: Record<string, string> = { a: "/w/trees/a" };
let server: ApiServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** `recorded`: 記録にある node → session_id（コードでの紐付けで作られる）。`cli: false` は Desktop の木（rebindOk なし）。 */
const rig = async (opts: { cli?: boolean } = {}) => {
  const cli = opts.cli ?? true;
  let now = 1_000_000;
  const credentials = createCredentialStore({
    humanToken: "human-token-human-token-human-token-1234",
    clock: () => new Date(now).toISOString(),
    nowMs: () => now,
    monoMs: () => now,
  });
  const bind = createBindCodes({ clock: () => now });
  const recorded = new Map<string, string>();
  const relinked: { nodeId: string; sessionId: string }[] = [];
  const logs: ApiLogEvent[] = [];
  let invalid = 0;
  let bound = 0;
  server = createApiServer({
    credentials,
    bind,
    ...(cli
      ? {
          bindWorktreeOk: createBindWorktreeCheck({
            cwdOf: async (id) => TREES[id],
            realpath: (p) => p,
            gitIsFile: (t) => t.startsWith("/w/trees/"),
          }),
          rebindOk: (nodeId: string, sessionId: string) => recorded.get(nodeId) === sessionId,
          // Desktop のノードは、compose.ts の sessionRelinkOk が断る。ここでは CLI の子だけなので、常に許す
          sessionRelinkOk: () => true,
          onSessionRelinked: (nodeId: string, info: { sessionId: string }) => {
            relinked.push({ nodeId, sessionId: info.sessionId });
            recorded.set(nodeId, info.sessionId);
          },
        }
      : {}),
    onBindSucceeded: (nodeId, info) => {
      bound++;
      if (info.sessionId !== undefined) recorded.set(nodeId, info.sessionId);
    },
    onBindInvalid: () => {
      invalid++;
    },
    logger: (e) => logs.push(e),
    getState: state,
    handlers: { "report.progress": () => ok({ accepted: true }) },
  });
  const { url } = await server.listen(0);
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      json: (await res.json()) as {
        ok: boolean;
        value?: { token?: string };
        error?: { cause?: string };
      },
    };
  };
  /** コードでの紐付け（`sessionId` に undefined を渡すと、session_id なし）。 */
  const first = async (...sid: [sessionId?: string]) =>
    post("/v1/bind", {
      nodeId: "a",
      bindCode: bind.issue("a"),
      cwd: "/w/trees/a",
      ...(sid.length === 1 && sid[0] === undefined ? {} : { sessionId: sid[0] ?? "s-1" }),
    });
  const rebind = (body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    post("/v1/bind", { nodeId: "a", cwd: "/w/trees/a", sessionId: "s-1", ...body }, headers);
  const report = (token: string) =>
    post(
      "/v1/request",
      { requestId: `p${++n}`, operation: "report.progress", params: { text: "x" } },
      { authorization: `Bearer ${token}` },
    );
  return {
    credentials,
    first,
    rebind,
    report,
    post,
    logs,
    relinked,
    recorded,
    invalid: () => invalid,
    bound: () => bound,
    advance: (ms: number) => (now += ms),
  };
};

describe("手で開いた CLI の子: bind のあとも、フック専用のトークンは有効（#223）", () => {
  // compose.ts の onNodeTokenChanged と同じ規則（bind の発行では失効させない。それ以外の変更では失効させる）
  const hookRig = async () => {
    const hooks = createHookTokens();
    const credentials = createCredentialStore({
      humanToken: "human-token-human-token-human-token-1234",
      onNodeTokenChanged: (nodeId, kind) => {
        if (kind !== "bind") hooks.revoke(nodeId);
      },
    });
    const bind = createBindCodes();
    server = createApiServer({
      credentials,
      bind,
      bindWorktreeOk: createBindWorktreeCheck({
        cwdOf: async (id) => TREES[id],
        realpath: (p) => p,
        gitIsFile: (t) => t.startsWith("/w/trees/"),
      }),
      rebindOk: () => true,
      getState: state,
      handlers: {},
    });
    const { url } = await server.listen(0);
    const post = (body: unknown) =>
      fetch(`${url}/v1/bind`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    return { hooks, credentials, bind, post };
  };

  it("コードでの紐付け・つなぎ直しのあとも、フック専用のトークンは通る。ノードのトークンの発行し直し・失効では無効になる", async () => {
    const r = await hookRig();
    const hookToken = r.hooks.issue("a");
    const body = { nodeId: "a", cwd: "/w/trees/a", sessionId: "s-1" };
    expect((await r.post({ ...body, bindCode: r.bind.issue("a") })).status).toBe(200);
    expect(r.hooks.authenticate(hookToken)).toBe("a");
    expect((await r.post(body)).status).toBe(200);
    expect(r.hooks.authenticate(hookToken)).toBe("a");
    // 止めて再開（sdk の発行し直し）・失効では、今までどおり無効になる
    r.credentials.issueNodeToken("a", "child");
    expect(r.hooks.authenticate(hookToken)).toBeUndefined();
    const second = r.hooks.issue("a");
    r.credentials.revokeNode("a");
    expect(r.hooks.authenticate(second)).toBeUndefined();
  });
});

describe("つなぎ直し（POST /v1/bind。コードなし）", () => {
  it("コードで紐付けたあと、同じ session_id・作業ツリー・ノードなら、トークンを出し直し、報告できる。古いトークンは無効", async () => {
    const r = await rig();
    const old = (await r.first()).json.value?.token as string;
    const res = await r.rebind();
    expect(res.status).toBe(200);
    const token = res.json.value?.token as string;
    expect(token).not.toBe(old);
    expect((await r.report(token)).status).toBe(200);
    expect((await r.report(old)).status).toBe(401);
    expect(r.logs).toContainEqual(
      expect.objectContaining({ event: "bindSucceeded", route: "rebind" }),
    );
  });

  it("つなぎ直したあとも、もう一度つなぎ直せる（記録の session_id は変わらない）", async () => {
    const r = await rig();
    await r.first();
    expect((await r.rebind()).status).toBe(200);
    expect((await r.rebind()).status).toBe(200);
  });

  it("session_id が違う・作業ツリーが違う・cwd なし・session_id なしは断る（文はコードが無効なときと同じ）", async () => {
    const r = await rig();
    await r.first();
    const other = await r.rebind({ sessionId: "s-other" });
    expect(other.status).toBe(401);
    expect(other.json.error?.cause).toBe("bind コードが無効");
    // 作業ツリーの確認の文は、コードでの紐付けと同じ（既存）
    expect((await r.rebind({ cwd: "/home/x/repo" })).status).toBe(401);
    expect((await r.rebind({ cwd: undefined })).status).toBe(400);
    expect((await r.rebind({ sessionId: undefined })).status).toBe(400);
    // 失敗のあとも、正しい値ならつなぎ直せる
    expect((await r.rebind()).status).toBe(200);
  });

  it("コードでの紐付けの記録がない子（session_id を送らずに紐付けた）は、つなぎ直せない", async () => {
    const r = await rig();
    expect((await r.first(undefined)).status).toBe(200);
    expect((await r.rebind()).status).toBe(401);
  });

  it("紐付けのトークンがないとき（期限切れ・失効）は、つなぎ直せない。人がコードを出し直す", async () => {
    const r = await rig();
    await r.first();
    // bindIdleMs（既定 1 時間）を過ぎて、トークンが切れる
    r.advance(2 * 3_600_000);
    r.credentials.sweepExpired?.();
    expect((await r.rebind()).status).toBe(401);
    // 失効させた場合も同じ
    const r2 = await rig();
    await r2.first();
    r2.credentials.revokeNode("a");
    expect((await r2.rebind()).status).toBe(401);
  });

  it("期限が切れて、まだ掃除されていない紐付けのトークンでは、つなぎ直せない", async () => {
    const r = await rig();
    await r.first();
    r.advance(2 * 3_600_000); // sweepExpired は呼ばない
    expect((await r.rebind()).status).toBe(401);
  });

  it("つなぎ直しは、発行の時刻を引き継ぐ。24 時間の上限は延びない", async () => {
    const r = await rig();
    await r.first();
    // 1 時間未満の間隔でつなぎ直し続ける（アイドルでは切れない）
    let last = "";
    for (let i = 0; i < 30; i++) {
      r.advance(3_000_000);
      const res = await r.rebind();
      if (res.status !== 200) break;
      last = res.json.value?.token ?? "";
    }
    // 発行から 24 時間（bindAbsoluteMs）を過ぎたら、つなぎ直せない
    expect((await r.rebind()).status).toBe(401);
    expect(last).not.toBe("");
  });

  it("つなぎ直しは、紐付けの記録（onBindSucceeded）を作らない", async () => {
    const r = await rig();
    await r.first();
    expect(r.bound()).toBe(1);
    expect((await r.rebind()).status).toBe(200);
    expect(r.bound()).toBe(1);
  });

  it("木にないノードは断る", async () => {
    const r = await rig();
    await r.first();
    expect((await r.rebind({ nodeId: "zzz" })).status).toBe(401);
  });

  it("失敗は、失敗の数に数え、作業ツリーの確認を通っていれば、受信箱への「紐付けをやり直して」（onBindInvalid）を出す（#186）", async () => {
    const r = await rig();
    await r.first();
    const res = await r.rebind({ sessionId: "s-other" });
    // 応答の文・状態は、これまでと同じ
    expect(res.status).toBe(401);
    expect(res.json.error?.cause).toBe("bind コードが無効");
    expect(r.logs).toContainEqual(
      expect.objectContaining({ event: "bindFailed", reason: "rebindRejected" }),
    );
    expect(r.invalid()).toBe(1);
  });

  it("作業ツリーの確認を通らない（cwd が別の場所）つなぎ直しの失敗では、受信箱に出さない", async () => {
    const r = await rig();
    await r.first();
    expect((await r.rebind({ cwd: "/home/x/repo" })).status).toBe(401);
    expect(r.invalid()).toBe(0);
  });

  it("トークンがなくてつなぎ直せないときも、受信箱に出す（#186）", async () => {
    const r = await rig();
    await r.first();
    r.credentials.revokeNode("a");
    expect((await r.rebind()).status).toBe(401);
    expect(r.invalid()).toBe(1);
  });

  it("いまのトークンを添えれば、session_id が記録と違っても、いまのセッションに結び直せる（#344。/clear・--resume のあと）", async () => {
    const r = await rig();
    const old = (await r.first()).json.value?.token as string;
    // トークンなしでは、これまでどおり断る（session_id が違う）
    expect((await r.rebind({ sessionId: "s-new" })).status).toBe(401);
    expect(r.relinked).toEqual([]);
    const res = await r.rebind({ sessionId: "s-new" }, { authorization: `Bearer ${old}` });
    expect(res.status).toBe(200);
    const token = res.json.value?.token as string;
    expect(token).not.toBe(old);
    expect((await r.report(token)).status).toBe(200);
    expect((await r.report(old)).status).toBe(401);
    // 記録が、いまのセッションの session_id に替わった（フックが引けるようになる）
    expect(r.relinked).toEqual([{ nodeId: "a", sessionId: "s-new" }]);
    expect(r.recorded.get("a")).toBe("s-new");
    expect(r.logs).toContainEqual(
      expect.objectContaining({ event: "bindSucceeded", route: "relink" }),
    );
    // 記録と同じ session_id なら、これまでどおりのつなぎ直し（記録を書き直さない）
    expect((await r.rebind({ sessionId: "s-new" })).status).toBe(200);
    expect(r.relinked).toHaveLength(1);
  });

  it("結び直しは、いまのトークンが合うときだけ。違うトークン・別のノードのトークン・人間のトークンは断る（#344）", async () => {
    const r = await rig();
    await r.first();
    const wrong = await r.rebind(
      { sessionId: "s-new" },
      { authorization: `Bearer ${"z".repeat(43)}` },
    );
    expect(wrong.status).toBe(401);
    const otherNode = r.credentials.issueNodeToken("root", "integrator");
    const other = await r.rebind({ sessionId: "s-new" }, { authorization: `Bearer ${otherNode}` });
    expect(other.status).toBe(401);
    const human = await r.rebind(
      { sessionId: "s-new" },
      { authorization: "Bearer human-token-human-token-human-token-1234" },
    );
    expect(human.status).toBe(401);
    expect(r.relinked).toEqual([]);
    expect(r.recorded.get("a")).toBe("s-1");
  });

  it("結び直しでも、cwd が作業ツリーでなければ断る（#344）", async () => {
    const r = await rig();
    const old = (await r.first()).json.value?.token as string;
    const res = await r.rebind(
      { sessionId: "s-new", cwd: "/home/x/repo" },
      { authorization: `Bearer ${old}` },
    );
    expect(res.status).toBe(401);
    expect(r.relinked).toEqual([]);
  });

  it("Desktop の木（rebindOk なし）は、コードなしの bind を必ず断る", async () => {
    const r = await rig({ cli: false });
    await r.post("/v1/bind", { nodeId: "a", bindCode: "0".repeat(26), sessionId: "s-1" });
    const res = await r.rebind();
    expect(res.status).toBe(400);
    expect(res.json.value).toBeUndefined();
  });
});

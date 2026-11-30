/**
 * 回収の操作の実体: 事前確認（`node.reclaimPreview`）と実行（`node.reclaim`）。権限と部分木の判定は、認可（`authorize`）で
 * 済んでいる前提（ハンドラでも、対象が呼び出し元の自分を含まない子孫であることを確かめる）。
 * PRD: FR_026, FR_027, FR_028 / spec 5.8
 *
 * - 判定は core の `assessReclaim`（条件 1〜6）。事実（統合済みか・きれいか・作業ツリーのパス）とプロセスの調査、作業ツリーの
 *   削除は、注入した `ReclaimPorts` が担う（git・lsof の実体は daemon の組み立てで渡す）。
 * - 対象の配下（統合ノードのとき）は、配下から先（後順）に判定・回収する。判定は、実行の前に全体を検査し、1 つでも回収できなければ
 *   何もしない。実行時にも、事前確認とは独立に再判定する（その間に状況が変わりうる）。
 * - 実行は、ノードごとに「回収可能にする → 作業ツリーを消す → アーカイブする」の順。削除に失敗したら、そこで止めて失敗を返す
 *   （記録は回収可能のまま。作業ツリーが残るのに、アーカイブしない）。再試行は、アーカイブ済みを飛ばして続きから完了する（冪等）。
 * - 破棄の判断（停止したノードの回収）は、`node.discardDecided`（`node.reclaimInstruct`。人間）の記録から導く（`discardedNodeIds`）。
 *   判断がない停止したノードは、
 *   `discardRequired`（人間の判断が要る）として拒否する。
 */

import { createHash } from "node:crypto";
import {
  type Actor,
  assessReclaim,
  type Blocker,
  discardedNodeIds,
  type Failure,
  failure,
  failureMsg,
  formatProcesses,
  isCommitSha,
  isStrictDescendant,
  LIMITS,
  type NodeLoss,
  type NodeRecord,
  type OperationMap,
  type OrchState,
  type ProcessInfo,
  type ReclaimAssessment,
  type ReclaimNode,
  type ReclaimNodeFacts,
  type Result,
  sanitizeText,
  type UnmetReason,
} from "@touryou/core";
import { IGNORED_NAMES_MAX, type LossFacts } from "../../git-ports.js";
import type { ProcessProbe } from "../../sdk/lsof-probe.js";
import type { HandlerRequest } from "../server.js";
import { appendAtomically, deriveId, fail, type LogPort, notice } from "./context.js";
import { resolveStaleInbox } from "./stale-inbox.js";

type R<Op extends keyof OperationMap> = Result<OperationMap[Op]["result"], Failure>;

/** 作業ツリーの事実（`discarded` は、`node.discardDecided` の記録から導く）。 */
export type WorktreeFacts = Omit<ReclaimNodeFacts, "discarded"> & {
  /** ブランチの先端（最終コミットの SHA）。ブランチがなければ省略する（回収は止めない）。 */
  readonly headCommit?: string;
  /** 先端の取得に失敗した（ブランチがないのとは別。不明）。 */
  readonly headUnknown?: true;
  /**
   * 作業ツリーもブランチも、もうない（消すものがない）。判定に使うのは、人が破棄を決めた停止ノード（と、そこから回収可能にした
   * ノード）だけ。それ以外のノードでは、事実がないもの（`factsMissing`）として扱う（Issue #137）。
   */
  readonly gone?: true;
  /** `merged` の根拠。祖先判定か、統合済みの証拠（PR の head・人の宣言）か。 */
  readonly mergedBy?: "ancestor" | "evidence";
  /** きれいでない原因のうち、gitignore の対象の名前（先頭から数件）。 */
  readonly dirtyIgnored?: readonly string[];
  /** 子のブランチ名（一括の回収の候補に出す。CLI が gh で PR を探す手がかり）。 */
  readonly branch?: string;
  /** 親のブランチ（上流）の名前（CLI が、PR の base ブランチと突き合わせる）。 */
  readonly base?: string;
};

/**
 * 回収の実体（git・lsof）への口。実装が守る契約:
 * - `removeWorktree` は、既定では `git worktree remove` を `--force` なしで行い、ブランチは `git branch -d`（統合済みだけ）で消す
 *   （`-D` は使わない）。未保存の変更・未統合の成果があれば、強制せずに失敗を返す（失うものがある場合は拒否する）。
 *   `force: true` のときだけ、`--force` と `-D` で消す（成果を捨てる）。`force` を渡してよいのは、記録上、人間が破棄を判断した
 *   停止ノードだけで、その判断はハンドラが行う（ポートは、渡された `force` を実行するだけ）。`expectedPath` の照合と、登録されていない
 *   場所を消さないことは、`force` でも変わらない。
 * - `removeWorktree` は `expectedPath`（判定に使った作業ツリーの実パス）と、実際に削除するパスが同じかを照合し、
 *   違えば何も消さずに失敗する（判定と削除の対象のずれを防ぐ）。
 * - すべての口は、取得に失敗したら例外か `undefined`・`null`・`Failure` で返してよい（ハンドラが安全側＝回収不可に倒す）。
 */
export interface ReclaimPorts {
  /** ノードの作業ツリーの事実。調べられない・作業ツリーがなければ `undefined`（回収不可）。 */
  factsFor(
    nodeId: string,
    opts?: { mergeEvidenceTip?: string },
  ): Promise<WorktreeFacts | undefined>;
  /** 作業ツリー配下のプロセスの調査。取得できなければ `null`（回収不可）。 */
  readonly probe: ProcessProbe;
  /** 作業ツリーを消す。失敗は `Failure` で返す（例外は、ハンドラが `Failure` に変える）。 */
  removeWorktree(
    nodeId: string,
    opts: {
      expectedPath: string;
      force?: boolean;
      onTip?: (tip: string, ref?: string) => void;
      /** 統合済みの証拠の先端。`force` とは別の経路（先端を保管して `-D`）。 */
      mergeEvidenceTip?: string;
    },
  ): Promise<Result<undefined, Failure>>;
  /** 強制の回収で失われるもの。なければ、事前確認に `loss` を出さない。 */
  lossFor?(nodeId: string): Promise<LossFacts | undefined>;
  /** 子のブランチを、親のブランチへ fast-forward で統合する（`node.integrate`）。省略すると `notSupported`。 */
  integrate?(
    nodeId: string,
  ): Promise<Result<{ alreadyIntegrated: boolean; target: string; tip: string }, Failure>>;
  /** daemon の作業ツリー置き場（作業ツリーのパスがこの配下であることを検査する）。 */
  readonly worktreeRoot: string;
  /** 強制で消す直前の、ブランチの先端（捨てる成果の最後のコミット）の記録先。 */
  readonly onForced?: (nodeId: string, tip: string, ref?: string) => void;
}

export interface ReclaimHandlerDeps {
  readonly log: LogPort;
  readonly clock: () => string;
  readonly ports: ReclaimPorts;
  /** 応答に出さない生の原因（ポートの失敗・例外）の記録先。 */
  readonly onFailure?: (nodeId: string, cause: string) => void;
}

const REASON_TEXT: Record<UnmetReason, string> = {
  stateNotEligible: "回収できる状態でない",
  discardRequired: "停止したノードで、成果を破棄する判断がない",
  factsMissing: "作業ツリーの情報を確認できない（作業ツリーがない・場所が不正）",
  notMerged: "成果がまだ親のブランチに統合されていない",
  dirty: "作業ツリーに未保存の変更がある",
  dependentsIncomplete: "このノードに依存する別のノードが、まだ完了していない",
  openDecision: "未回答の判断がある",
  descendantsNotReclaimable: "配下に、まだ回収できていないノードがある",
  processesRunning: "作業ツリーでプロセスが動いている",
  processesUnknown: "作業ツリーのプロセスを調べられない",
};

const blockerText = (b: Blocker): string =>
  b.kind === "process" ? formatProcesses([b]) : `ノード ${b.nodeId}`;

interface Unmet {
  readonly nodeId: string;
  readonly unmet: readonly UnmetReason[];
  readonly blockers: readonly Blocker[];
  /** `dirty` の原因のうち、gitignore の対象の名前（先頭から数件。人が設定の `regenerableIgnored` に足すか、消すかの手がかり）。 */
  readonly ignored?: readonly string[];
}

/** 原因の gitignore の対象を、`Unmet` に載せる形にする（なければ何も載せない）。 */
const ignoredOf = (f: WorktreeFacts | undefined): { ignored?: readonly string[] } =>
  f?.clean === false && f.dirtyIgnored !== undefined && f.dirtyIgnored.length > 0
    ? { ignored: f.dirtyIgnored.map((x) => sanitizeText(x, LIMITS.lossSubjectLength)) }
    : {};

/** 対象と配下を、配下から先（後順。兄弟は作成順）に並べる。 */
function postOrder(nodes: readonly NodeRecord[], targetId: string): NodeRecord[] {
  const out: NodeRecord[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const n of nodes) if (n.parentId === id) walk(n.id);
    const self = nodes.find((n) => n.id === id);
    if (self !== undefined) out.push(self);
  };
  walk(targetId);
  return out;
}

const describeUnmet = (list: readonly Unmet[]): string =>
  list
    .map((u) => {
      const reasons = u.unmet.map((r) => REASON_TEXT[r]).join("、");
      const who = u.blockers
        .filter((b) => !(b.kind === "node" && b.nodeId === u.nodeId))
        .map(blockerText)
        .join("、");
      const ignored =
        u.ignored === undefined || u.ignored.length === 0
          ? ""
          : `（原因の gitignore の対象: ${u.ignored.join("、")}${u.ignored.length >= IGNORED_NAMES_MAX ? " など" : ""}）`;
      return `ノード ${u.nodeId}: ${reasons}${who === "" ? "" : `（${who}）`}${ignored}`;
    })
    .join("／");

export function createReclaimHandlers(deps: ReclaimHandlerDeps) {
  const { log, ports } = deps;
  let reclaiming = false;

  const outsideSubtree = (caller: string, nodeId: string) =>
    isStrictDescendant(log.state().nodes, caller, nodeId)
      ? undefined
      : fail(
          "forbidden",
          "対象のノードが、自分の部分木の規則（自分を含まない子孫）を満たさない",
          "親（統合ノード）に依頼する",
        );

  const openDecisionNodes = (state: OrchState): string[] =>
    state.decisions.filter((d) => d.status === "open").map((d) => d.nodeId);

  const safely = async <T>(nodeId: string, f: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      deps.onFailure?.(nodeId, String(e));
      return fallback;
    }
  };

  /** 先端の状態: 先端あり／ブランチなし（照合は「なし」どうし）／取得失敗（不明。「なし」と取り違えない）。 */
  type Tip = { kind: "tip"; sha: string } | { kind: "none" } | { kind: "unknown" };

  const tipOfFacts = (f: WorktreeFacts | undefined): Tip => {
    if (f === undefined) return { kind: "none" };
    if (f.headUnknown === true) return { kind: "unknown" };
    if (f.headCommit === undefined) return { kind: "none" };
    return isCommitSha(f.headCommit) ? { kind: "tip", sha: f.headCommit } : { kind: "unknown" };
  };

  /** 記録している統合済みの証拠の先端（なければ空のオプション）。 */
  const evidenceOpts = (
    nodeId: string,
    assume?: ReadonlyMap<string, string>,
  ): { mergeEvidenceTip?: string } => {
    // `assume`: 一覧の表示だけで、記録したものとして扱う証拠（何も記録しない）。記録がある子は、記録を使う。
    const tip =
      log.state().nodes.find((n) => n.id === nodeId)?.mergeEvidence?.tip ?? assume?.get(nodeId);
    return tip === undefined ? {} : { mergeEvidenceTip: tip };
  };

  /** 一覧に出す証拠の見え方: PR の番号（記録にあるときだけ）と、証拠の先端の先頭 12 桁。パス・トークンは含めない。 */
  const evidenceView = (
    nodeId: string,
    assume?: ReadonlyMap<string, string>,
  ): { evidencePrNumber?: number; evidenceTip?: string } => {
    const rec = log.state().nodes.find((n) => n.id === nodeId)?.mergeEvidence;
    const tip = rec?.tip ?? assume?.get(nodeId);
    return {
      ...(rec?.prNumber === undefined ? {} : { evidencePrNumber: rec.prNumber }),
      ...(tip === undefined ? {} : { evidenceTip: tip.slice(0, 12) }),
    };
  };

  /** いまの先端。`withEvidence: false` は、証拠の記録の前に、証拠を使わずに取る。 */
  const currentTip = async (
    nodeId: string,
    withEvidence = true,
    assume?: ReadonlyMap<string, string>,
  ): Promise<Tip> => {
    try {
      return tipOfFacts(
        await ports.factsFor(nodeId, withEvidence ? evidenceOpts(nodeId, assume) : {}),
      );
    } catch (e) {
      deps.onFailure?.(nodeId, String(e));
      return { kind: "unknown" };
    }
  };

  /** 記録した判断（`discarded`）と、いまの先端の照合。記録に先端の情報がない（この機能の前の記録）なら、照合しない。 */
  const checkRecorded = (
    d: NonNullable<NodeRecord["discarded"]>,
    tip: Tip,
  ): "ok" | "mismatch" | "unknown" => {
    if (d.expectTip === undefined && d.noTip !== true) return "ok";
    if (tip.kind === "unknown") return "unknown";
    if (d.expectTip !== undefined)
      return tip.kind === "tip" && tip.sha === d.expectTip ? "ok" : "mismatch";
    return tip.kind === "none" ? "ok" : "mismatch";
  };

  /** 強制の対象になりうるノード（停止した、人が破棄を判断した受理済み〔verified〕、または、そこから回収可能にした）。 */
  const forceCandidate = (n: NodeRecord | undefined): n is NodeRecord =>
    n !== undefined &&
    (n.state === "stopped" || n.state === "verified" || n.state === "reclaimable");

  /**
   * 先端の不一致。原因・次の操作・監査のログに出すのは、ノード ID だけ（SHA は出さない）。
   * 何が違ったのかは、再確認（`touryou reclaim`）で人間が見る。
   */
  // `reclaimed` を渡すと、「回収済み」の付いた版（途中まで回収したあとの失敗）になる。
  const tipUnknown = (
    ids: readonly string[],
    when: "whenBeforeReclaim" | "whenJustBeforeReclaim" | "whenBeforeRecordDecision",
    reclaimed?: readonly string[],
  ): { ok: false; error: Failure } => ({
    ok: false,
    error: failureMsg(
      "tipUnknown",
      reclaimed === undefined ? "tipUnknown" : "tipUnknownDone",
      {
        whenKey: when,
        idsList: ids.join(","),
        ...(reclaimed === undefined ? {} : { doneList: reclaimed.join(",") }),
      },
      "git の状態を確認して、もう一度 touryou reclaim で確かめ直す",
    ),
  });

  const tipMismatch = (
    ids: readonly string[],
    when: "whenBeforeReclaim" | "whenJustBeforeReclaim" | "whenBeforeRecordDecision",
    reclaimed?: readonly string[],
  ): { ok: false; error: Failure } => ({
    ok: false,
    error: failureMsg(
      "tipMismatch",
      reclaimed === undefined ? "tipMismatch" : "tipMismatchDone",
      {
        whenKey: when,
        idsList: ids.join(","),
        ...(reclaimed === undefined ? {} : { doneList: reclaimed.join(",") }),
      },
      "もう一度 touryou reclaim で、失われるものを確かめ直す",
      "変わった成果を確かめてから、改めて破棄を指示する",
    ),
  });

  /** 1 ノードの判定。事実とプロセスは、注入されたもの（なければ取り直す）。取得の失敗は回収不可（安全側）。 */
  async function assessNode(
    nodes: readonly ReclaimNode[],
    open: readonly string[],
    nodeId: string,
    discarded: ReadonlySet<string>,
    assume?: ReadonlyMap<string, string>,
  ): Promise<{ result: Result<ReclaimAssessment, Failure>; facts?: WorktreeFacts }> {
    const raw = await safely(
      nodeId,
      () => ports.factsFor(nodeId, evidenceOpts(nodeId, assume)),
      undefined,
    );
    // 消すものがない（gone）事実は、人が破棄を決めた停止ノード・受理済み（verified）ノードと、まだ判断のない停止ノード
    // （判断が要ると示すため）にだけ使う。破棄の判断がない verified は、これまでどおり事実がないもの（factsMissing）。
    const self = nodes.find((n) => n.id === nodeId);
    const goneUsable =
      self !== undefined &&
      (self.state === "stopped" ||
        ((self.state === "verified" || self.state === "reclaimable") && discarded.has(nodeId)));
    const found = raw?.gone === true && !goneUsable ? undefined : raw;
    let processes: readonly ProcessInfo[] | null = null;
    // プロセスの調査は、そのノードの作業ツリーだけに絞る（置き場全体を `lsof +D` で走査すると、時間切れで全ノードが不明になる）。
    if (found !== undefined) {
      processes = await safely(nodeId, () => ports.probe(found.worktreePath), null);
    }
    const result = assessReclaim(
      {
        nodes,
        facts:
          found === undefined ? {} : { [nodeId]: { ...found, discarded: discarded.has(nodeId) } },
        openDecisionNodeIds: open,
        processes,
        worktreeRoot: ports.worktreeRoot,
      },
      nodeId,
    );
    return found === undefined ? { result } : { result, facts: found };
  }

  /**
   * 対象と配下を、配下から順に判定する。先に判定した回収可能なノードは、後のノード（親）の判定では回収可能とみなす。
   * アーカイブ済みは判定せず、回収済みとして数える。プロセスの調査は、ノードごとに、そのノードの作業ツリーだけで行う。
   */
  async function assess(
    state: OrchState,
    targetId: string,
  ): Promise<{ plan: NodeRecord[]; unmet: Unmet[] }> {
    const plan = postOrder(state.nodes, targetId);
    const virtual = new Map<string, ReclaimNode>(state.nodes.map((n) => [n.id, n]));
    const open = openDecisionNodes(state);
    const discarded = new Set(discardedNodeIds(state));
    const unmet: Unmet[] = [];
    for (const n of plan) {
      if (n.state === "archived") continue;
      const { result: r, facts } = await assessNode([...virtual.values()], open, n.id, discarded);
      if (!r.ok) {
        unmet.push({ nodeId: n.id, unmet: ["stateNotEligible"], blockers: [] });
        continue;
      }
      if (r.value.reclaimable) {
        virtual.set(n.id, { ...n, state: "reclaimable" });
      } else if (!r.value.unmet.every((u) => u === "descendantsNotReclaimable")) {
        // 配下だけが原因のノードは、原因の配下が自分で名指しされるので、重ねて挙げない。
        unmet.push({
          nodeId: n.id,
          unmet: r.value.unmet,
          blockers: r.value.blockers,
          ...ignoredOf(facts),
        });
      }
    }
    return { plan, unmet };
  }

  /** 対象と配下の、作業ツリーを持ち、ブランチの先端を取れたノードの先端（nodeId → SHA）。 */
  async function tipsOf(plan: readonly NodeRecord[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const n of plan) {
      if (n.state === "archived") continue;
      const tip = await currentTip(n.id);
      if (tip.kind === "tip") out[n.id] = tip.sha;
    }
    return out;
  }

  /**
   * 強制の回収で失われるもの。`lossFor` がなければ `undefined`（情報なし）。取得に失敗したノードは `unknown` として残す（事前確認は止めない）。
   * 件名はコミットメッセージ由来の信頼できない入力なので、空白を詰めて 1 行にし、制御文字を除き、長さを切る。
   */
  async function lossOf(plan: readonly NodeRecord[]): Promise<NodeLoss[] | undefined> {
    const lossFor = ports.lossFor;
    if (lossFor === undefined) return undefined;
    const out: NodeLoss[] = [];
    for (const n of plan) {
      if (n.state === "archived") continue;
      // 調べられなかった（失敗・例外）ノードは、飛ばさずに「不明」として残す（「失われるものなし」と誤らせない）。
      let facts: LossFacts | undefined;
      try {
        facts = await lossFor(n.id);
      } catch (e) {
        deps.onFailure?.(n.id, String(e));
        out.push({
          nodeId: n.id,
          untrustedSubjects: [],
          uncommitted: false,
          untracked: 0,
          unknown: true,
        });
        continue;
      }
      if (facts === undefined) continue; // 作業ツリーもブランチもない（失われるものがない）
      const lost =
        facts.workingTreeUnknown === true ||
        facts.aheadCommits === undefined ||
        facts.aheadCommits > 0 ||
        facts.uncommitted ||
        facts.untracked > 0;
      if (!lost) continue;
      out.push({
        nodeId: n.id,
        ...(facts.aheadCommits === undefined ? {} : { aheadCommits: facts.aheadCommits }),
        untrustedSubjects: facts.subjects
          .slice(0, LIMITS.lossSubjects)
          .map((s) => sanitizeText(s.replace(/\s+/g, " ").trim(), LIMITS.lossSubjectLength)),
        uncommitted: facts.uncommitted,
        untracked: facts.untracked,
        ...(facts.workingTreeUnknown === true ? { workingTreeUnknown: true as const } : {}),
      });
    }
    return out;
  }

  const notReclaimable = (list: readonly Unmet[]) => {
    const needsHuman = list.some((u) => u.unmet.includes("discardRequired"));
    const openDecision = list.some((u) => u.unmet.includes("openDecision"));
    const actions: string[] = [];
    if (needsHuman) actions.push("成果を破棄してよいか、人間に確認する");
    // 未回答の判断があるときは、答える手段を案内する（人間は Web 画面の判断待ちで答える。`touryou answer` でも答えられる）。
    if (openDecision) {
      actions.push(
        "人が daemon の Web 画面の「判断待ち」で、その判断に答える（または `touryou answer <decisionId>` で答える）",
      );
    }
    // lsof の失敗・時間切れ。作業ツリーが動作中かを確かめられないので、回収は止めている（人が原因を取り除いて、もう一度確認する）。
    if (list.some((u) => u.unmet.includes("processesUnknown"))) {
      actions.push(
        "作業ツリーでプロセスが動いていないか、lsof が使えるか（時間切れでないか）を確かめてから、もう一度確認する",
      );
    }
    // 原因が gitignore の対象（ビルドの生成物など）のとき: 設定に足すか、消すか（追跡している変更・除外されていない未追跡のファイルは、この手では直らない）。
    if (list.some((u) => u.ignored !== undefined && u.ignored.length > 0)) {
      actions.push(
        "再生成できる除外ファイルなら、設定（config.json）の regenerableIgnored に名前（先頭からのパス）を足して daemon を再起動する。または、その除外ファイルを消してから、もう一度確認する",
      );
    }
    actions.push("条件を満たしてから、もう一度確認する");
    return fail(
      "notReclaimable",
      `回収できない: ${describeUnmet(list)}`,
      ...(actions as [string, ...string[]]),
    );
  };

  /** 回収可能・archive にしたノードに残る、古い停止未完了・失敗の項目を解決にする（失敗しても回収は進める。起動時の整合が拾う）。 */
  const settle = (nodeId: string, key: string): void => {
    const r = resolveStaleInbox(log, deps.clock, key, nodeId);
    if (!r.ok) deps.onFailure?.(nodeId, `古い項目を解決にできない: ${r.cause}`);
  };

  const unsupported =
    (what: string, ...next: [string, ...string[]]) =>
    () =>
      fail("notSupported", what, ...next);

  return {
    // 人間の破棄の判断の記録（core の `node.discardDecided`）ができるまで、受け付けない。
    // 破棄の判断（人間）。停止したノードの成果を捨ててよいという判断を記録する。回収は、別に実行する。
    "node.reclaimInstruct": async (
      req: HandlerRequest<"node.reclaimInstruct">,
    ): Promise<Result<{ accepted: true }, Failure>> => {
      const { nodeId } = req.params;
      const expectTips: Readonly<Record<string, string>> = req.params.expectTips ?? {};
      const node = log.state().nodes.find((n) => n.id === nodeId);
      if (node === undefined) return fail("notFound", "ノードが見つからない", "ID を確認する");
      // 判断の更新（先端が動いて tipMismatch になったあとの、指示し直し）は、回収可能にした（reclaimable）ノードにも許す。
      if (node.discarded !== undefined && !forceCandidate(node)) {
        return { ok: true, value: { accepted: true } }; // 記録済み（冪等）
      }
      if (node.state !== "stopped" && node.state !== "verified" && node.discarded === undefined) {
        return fail(
          "notStopped",
          `ノード ${nodeId} は ${node.state} で、破棄を判断できない（停止済み〔stopped〕か、受理済み〔verified〕のノードだけ）`,
          node.state === "done"
            ? `済んだと報告した（done）子は、受理しないなら、人が先に止める: "$HOME/.touryou/current/bin/touryou" stop ${nodeId} --yes（停止を確かめたあとに、もう一度これを実行する）`
            : "先に node.stop で止めて、停止を確認してから判断する",
          "統合済みで検証済みのノードは、破棄でなく、通常の回収（node.reclaim）を使う",
        );
      }
      // 表示した先端（expectTips）のキーは、対象と配下だけ。値は、コミットの識別子の形。
      const subtree = postOrder(log.state().nodes, nodeId);
      const inSubtree = new Set(subtree.map((n) => n.id));
      for (const [k, v] of Object.entries(expectTips)) {
        if (!inSubtree.has(k) || !isCommitSha(v)) {
          return fail(
            "invalidRequest",
            "expectTips は、対象と配下のノード ID から、先端（小文字の 16 進で 40 桁か 64 桁）への対応だけ",
            "node.reclaimPreview の tips を、そのまま渡す",
          );
        }
      }
      // 先端の照合（冪等の分岐より前に行う）。対象は、表示した先端と今の先端が（どちらもなしを含めて）一致すること。配下は、
      // 表示したもののうち強制になりうるノード（停止したノード）だけ（画面の内容が、全体として古くないことの確認）。
      const mismatched: string[] = [];
      const unknown: string[] = [];
      for (const n of subtree) {
        if (n.state === "archived") continue;
        const expected = expectTips[n.id];
        if (n.id !== nodeId && (expected === undefined || !forceCandidate(n))) continue;
        const tip = await currentTip(n.id);
        if (tip.kind === "unknown") unknown.push(n.id);
        else if ((tip.kind === "tip" ? tip.sha : undefined) !== expected) mismatched.push(n.id);
      }
      if (unknown.length > 0) return tipUnknown(unknown, "whenBeforeRecordDecision");
      if (mismatched.length > 0) return tipMismatch(mismatched, "whenBeforeRecordDecision");
      // 常に、先端（expectTip）か、先端がなかったこと（noTip）のどちらかを記録する（照合を、記録のないものに倒さない）。
      const expectTip = expectTips[nodeId];
      const same =
        node.discarded !== undefined &&
        node.discarded.expectTip === expectTip &&
        (node.discarded.noTip === true) === (expectTip === undefined);
      if (same) return { ok: true, value: { accepted: true } };
      const r = appendAtomically(log, deps.clock, req.requestId, { human: true }, [
        {
          type: "node.discardDecided",
          payload: {
            nodeId,
            ...(expectTip === undefined ? { noTip: true as const } : { expectTip }),
          },
        },
      ]);
      return r.ok ? { ok: true, value: { accepted: true } } : r;
    },
    // 最終削除は、アーカイブ日（`archivedAt`）とログの最終削除の経路の設計後に実装する。
    "node.purgePreview": unsupported(
      "最終削除は、アーカイブ日の記録とログの削除経路の設計が済むまで、まだ使えない",
      "アーカイブしたまま保持する",
    ),
    "node.purge": unsupported(
      "最終削除は、アーカイブ日の記録とログの削除経路の設計が済むまで、まだ使えない",
      "アーカイブしたまま保持する",
    ),
    "node.reclaimPreview": async (
      req: HandlerRequest<"node.reclaimPreview">,
    ): Promise<R<"node.reclaimPreview">> => {
      const { nodeId } = req.params;
      if (req.role === "human") {
        // 人間（`touryou reclaim` が、破棄を指示する前に、失われるものを確かめる）: 部分木の制限はない（読み取りだけ）。
        if (!log.state().nodes.some((n) => n.id === nodeId)) {
          return fail("notFound", "ノードが見つからない", "ID を確認する");
        }
      } else {
        const outside = outsideSubtree(req.caller?.nodeId ?? "", nodeId);
        if (outside) return outside;
      }
      const { plan, unmet } = await assess(log.state(), nodeId);
      // 満たしていない条件の和と、原因（対象の配下のノードは、そのノードの条件も原因として挙げる）。
      const reasons = [...new Set(unmet.flatMap((u) => u.unmet))];
      if (
        unmet.some((u) => u.nodeId !== nodeId) &&
        !reasons.includes("descendantsNotReclaimable")
      ) {
        reasons.push("descendantsNotReclaimable"); // 配下に回収できないノードがある（対象の条件 5）
      }
      const dirtyIgnored = Object.fromEntries(
        unmet.filter((u) => u.ignored !== undefined).map((u) => [u.nodeId, u.ignored]),
      ) as Record<string, readonly string[]>;
      const blockers = unmet.flatMap((u) => [
        ...u.blockers,
        ...(u.nodeId === nodeId
          ? []
          : u.unmet.map((reason) => ({ kind: "node" as const, reason, nodeId: u.nodeId }))),
      ]);
      // 強制の回収で失われるもの。対象と配下のうち、作業ツリーがあって、失われるものがあるノードだけ。
      // 人間のロールにだけ返す（統合ノードの呼び出しでは、git の負荷を避けるため、計算もしない）。
      const loss = req.role === "human" ? await lossOf(plan) : undefined;
      // 破棄を指示するときに照合する、ブランチの先端（人間にだけ。取れたノードだけ）。
      const tips = req.role === "human" ? await tipsOf(plan) : undefined;
      return {
        ok: true,
        value: {
          reclaimable: unmet.length === 0,
          unmet: reasons,
          blockers,
          ...(Object.keys(dirtyIgnored).length === 0 ? {} : { dirtyIgnored }),
          ...(loss === undefined ? {} : { loss }),
          ...(tips === undefined || Object.keys(tips).length === 0 ? {} : { tips }),
        },
      };
    },

    /**
     * 統合（Issue #4）。受理した直接の子（verified）のブランチを、親のブランチへ fast-forward だけで進める。できなければ何も変えずに
     * 失敗を返し、人間に判断を求める（既定で merge・rebase はしない）。統合したら、受信箱に info を残す（記録。NFR_011）。
     */
    "node.integrate": async (
      req: HandlerRequest<"node.integrate">,
    ): Promise<R<"node.integrate">> => {
      const { nodeId } = req.params;
      const caller = req.caller?.nodeId ?? "";
      const node = log.state().nodes.find((n) => n.id === nodeId);
      if (node === undefined) return fail("notFound", "ノードが見つからない", "ID を確認する");
      if (node.parentId !== caller) {
        return fail(
          "forbidden",
          "統合は、そのノードの親（統合ノード）だけができる",
          "親の統合ノードに依頼する",
        );
      }
      if (node.state !== "verified") {
        return fail(
          "notVerified",
          `ノード ${nodeId} は ${node.state} で、受理（verified）されていない`,
          "完了の報告を確かめて、node_review で受理してから統合する",
        );
      }
      if (ports.integrate === undefined) {
        return fail("notSupported", "この daemon には統合の手段がない", "人間が手で統合する");
      }
      let r: Result<{ alreadyIntegrated: boolean; target: string; tip: string }, Failure>;
      try {
        r = await ports.integrate(nodeId);
      } catch (e) {
        deps.onFailure?.(nodeId, `integrate: ${String(e)}`);
        return fail("gitFailed", "統合の処理が例外で止まった", "git の状態を確認する");
      }
      if (!r.ok) return r;
      if (!r.value.alreadyIntegrated) {
        const appended = appendAtomically(log, deps.clock, req.requestId, { nodeId: caller }, [
          {
            type: "inbox.added",
            payload: {
              id: deriveId("inbox", caller, req.requestId, "integrated"),
              kind: "info",
              nodeId,
              ...notice("integrated", {
                node: nodeId,
                target: r.value.target,
                tip: r.value.tip.slice(0, 12),
              }),
            },
          },
        ]);
        if (!appended.ok) return appended;
      }
      return { ok: true, value: r.value };
    },

    "node.reclaim": async (
      req: HandlerRequest<"node.reclaim">,
    ): Promise<Result<{ reclaimed: readonly string[] }, Failure>> => {
      const { nodeId } = req.params;
      const caller = req.caller?.nodeId ?? "";
      const outside = outsideSubtree(caller, nodeId);
      if (outside) return outside;
      // 回収は daemon 全体で直列にする（判定と削除の間に、別の回収が割り込まないように）。
      if (reclaiming) {
        return fail("busy", "別の回収を実行中", "少し待って、もう一度回収する");
      }
      reclaiming = true;
      try {
        return await execute(req.requestId, { nodeId: caller }, nodeId);
      } finally {
        reclaiming = false;
      }
    },

    // 統合済みの証拠の記録（人間だけ。#239）。AI は証拠を作れない。証拠の先端が、いまのブランチの先端と違えば記録しない。
    "node.mergeEvidence": async (
      req: HandlerRequest<"node.mergeEvidence">,
    ): Promise<R<"node.mergeEvidence">> => {
      if (req.role !== "human") {
        return fail(
          "forbidden",
          "統合済みの証拠の記録は、人間だけができる",
          "人間に、touryou reclaim <nodeId> --merged-as <PR番号またはSHA> を実行してもらう",
        );
      }
      const { nodeId, evidenceKind, tip, prNumber } = req.params;
      const node = log.state().nodes.find((n) => n.id === nodeId);
      if (node === undefined) return fail("notFound", "ノードが見つからない", "ID を確認する");
      const current = await currentTip(nodeId, false);
      if (current.kind === "unknown") return tipUnknown([nodeId], "whenBeforeRecordDecision");
      if (current.kind !== "tip" || current.sha !== tip) {
        return tipMismatch([nodeId], "whenBeforeRecordDecision");
      }
      const appended = appendAtomically(log, deps.clock, req.requestId, { human: true }, [
        {
          type: "node.mergeEvidenceRecorded",
          payload: {
            nodeId,
            evidenceKind,
            tip,
            ...(prNumber === undefined ? {} : { prNumber }),
          },
        },
      ]);
      if (!appended.ok) {
        if (appended.error.code === "alreadyRecorded") {
          return { ok: true, value: { recorded: true, duplicate: true } };
        }
        return appended;
      }
      return { ok: true, value: { recorded: true, duplicate: appended.value.duplicate } };
    },

    // 一括の回収の事前確認（人間だけ。#234）。何も変えない。
    "node.reclaimBatchPreview": async (
      req: HandlerRequest<"node.reclaimBatchPreview">,
    ): Promise<R<"node.reclaimBatchPreview">> => {
      if (req.role !== "human") return batchHumanOnly();
      const assume = new Map((req.params.assumeEvidence ?? []).map((e) => [e.nodeId, e.tip]));
      const { candidates, digest } = await batchCandidates(assume);
      return { ok: true, value: { candidates, digest } };
    },

    // 一括の回収の実行（人間だけ。#234）。照合の値が違えば何も消さない。強制は使わない（通常の回収だけ）。
    "node.reclaimBatch": async (
      req: HandlerRequest<"node.reclaimBatch">,
    ): Promise<R<"node.reclaimBatch">> => {
      if (req.role !== "human") return batchHumanOnly();
      if (reclaiming) {
        return fail("busy", "別の回収を実行中", "少し待って、もう一度回収する");
      }
      reclaiming = true;
      try {
        const { candidates, digest } = await batchCandidates();
        if (req.params.expectDigest !== digest) {
          return fail(
            "digestMismatch",
            "表示した一覧のあとで、回収できる子または先端が変わっている（照合の値が違う）。何も回収していない",
            "もう一度 touryou reclaim-merged で、一覧を確かめ直す",
          );
        }
        const reclaimed: string[] = [];
        const failed: { nodeId: string; code: string; cause: string }[] = [];
        for (const c of candidates) {
          if (!c.eligible) continue;
          // 1 件ずつ、通常の回収（強制なし）。`execute` が、削除の直前に再判定する（未コミット・未統合に変わっていれば、飛ばす）。
          const r = await execute(`${req.requestId}/${c.nodeId}`, { human: true }, c.nodeId, true);
          if (r.ok) reclaimed.push(...r.value.reclaimed.filter((id) => !reclaimed.includes(id)));
          else failed.push({ nodeId: c.nodeId, code: r.error.code, cause: r.error.cause });
        }
        return { ok: true, value: { reclaimed, failed } };
      } finally {
        reclaiming = false;
      }
    },
  };

  function batchHumanOnly() {
    return fail(
      "forbidden",
      "統合済みの子の一括の回収は、人間だけができる",
      "人間に、touryou reclaim-merged を実行してもらう",
    );
  }

  /**
   * 一括の回収の候補: 受理済み（verified）の子を、配下から先の順に判定する。回収できる子は、あとの判定（親の統合ノード）では回収可能とみなす。
   * 照合の値は、回収できる子の ID と先端（取れなければ、回収できないものとして対象外にする）を畳んだもの。
   */
  async function batchCandidates(assume?: ReadonlyMap<string, string>): Promise<{
    candidates: {
      nodeId: string;
      eligible: boolean;
      unmet: readonly UnmetReason[];
      blockers: readonly Blocker[];
      mergedBy?: "ancestor" | "evidence";
      evidencePrNumber?: number;
      evidenceTip?: string;
      branch?: string;
      base?: string;
    }[];
    digest: string;
  }> {
    const state = log.state();
    const virtual = new Map<string, ReclaimNode>(state.nodes.map((n) => [n.id, n]));
    const open = openDecisionNodes(state);
    const discarded = new Set(discardedNodeIds(state));
    const order: NodeRecord[] = [];
    for (const n of state.nodes) {
      if (n.parentId === null || !state.nodes.some((p) => p.id === n.parentId)) {
        order.push(...postOrder(state.nodes, n.id));
      }
    }
    const candidates: {
      nodeId: string;
      eligible: boolean;
      unmet: readonly UnmetReason[];
      blockers: readonly Blocker[];
      mergedBy?: "ancestor" | "evidence";
      evidencePrNumber?: number;
      evidenceTip?: string;
      branch?: string;
      base?: string;
    }[] = [];
    const lines: string[] = [];
    for (const n of order) {
      if (n.state !== "verified") continue;
      // 自分か配下に、人が破棄を判断した（discarded 記録つきの）ノードがあれば、一括の対象にしない。一括は強制を使わず、
      // 破棄の判断は、一覧・照合の値に出ない。1 件ずつ、touryou reclaim で確かめて回収する。
      const hasDiscarded = postOrder(state.nodes, n.id).some(
        (x) => x.state !== "archived" && x.discarded !== undefined,
      );
      if (hasDiscarded) {
        candidates.push({
          nodeId: n.id,
          eligible: false,
          unmet: ["discardRequired"],
          blockers: [],
        });
        continue;
      }
      const { result: r, facts } = await assessNode(
        [...virtual.values()],
        open,
        n.id,
        discarded,
        assume,
      );
      const mergedBy = facts?.mergedBy;
      if (!r.ok) {
        candidates.push({
          nodeId: n.id,
          eligible: false,
          unmet: ["stateNotEligible"],
          blockers: [],
        });
        continue;
      }
      let { unmet } = r.value;
      let eligible = r.value.reclaimable;
      if (eligible) {
        const tip = await currentTip(n.id, true, assume);
        if (tip.kind === "unknown") {
          eligible = false;
          unmet = ["factsMissing"];
        } else {
          // 証拠による統合済みは、照合の値にも印を入れる（根拠が変われば、一覧の確認をやり直させる）。
          lines.push(
            `${n.id}:${tip.kind === "tip" ? tip.sha : "none"}${mergedBy === "evidence" ? `:evidence:${evidenceView(n.id, assume).evidenceTip ?? ""}` : ""}`,
          );
        }
      }
      if (eligible) virtual.set(n.id, { ...n, state: "reclaimable" });
      candidates.push({
        nodeId: n.id,
        eligible,
        unmet,
        blockers: r.value.blockers,
        ...(mergedBy === undefined ? {} : { mergedBy }),
        ...(mergedBy === "evidence" ? evidenceView(n.id, assume) : {}),
        ...(facts?.branch === undefined ? {} : { branch: facts.branch }),
        ...(facts?.base === undefined ? {} : { base: facts.base }),
      });
    }
    const digest = createHash("sha256")
      .update(lines.sort().join("\n"), "utf8")
      .digest("hex")
      .slice(0, 12);
    return { candidates, digest };
  }

  async function execute(
    requestId: string,
    actor: Actor,
    nodeId: string,
    noForce?: true,
  ): Promise<Result<{ reclaimed: readonly string[] }, Failure>> {
    const { plan, unmet } = await assess(log.state(), nodeId);
    if (unmet.length > 0) return notReclaimable(unmet);

    // 強制になるノードの先端を、最初の削除の前に、まとめて照合する（判断のときに確かめた先端と違えば、何も消さない）。
    {
      const now = log.state();
      const moved: string[] = [];
      const unknown: string[] = [];
      for (const n of plan) {
        const rec = now.nodes.find((x) => x.id === n.id);
        if (!forceCandidate(rec) || rec.discarded === undefined) continue;
        const verdict = checkRecorded(rec.discarded, await currentTip(n.id));
        if (verdict === "mismatch") moved.push(n.id);
        else if (verdict === "unknown") unknown.push(n.id);
      }
      if (unknown.length > 0) return tipUnknown(unknown, "whenBeforeReclaim");
      if (moved.length > 0) return tipMismatch(moved, "whenBeforeReclaim");
    }

    const reclaimed: string[] = [];
    const done = () => (reclaimed.length === 0 ? "なし" : reclaimed.join("、"));
    for (const n of plan) {
      const current = log.state().nodes.find((x) => x.id === n.id);
      if (current?.state !== "archived") {
        // 各ノードの記録の直前に、そのノードだけ、事実とプロセスを取り直して判定する（判定から時間が経っている）。
        const state = log.state();
        const again = await assessNode(
          state.nodes,
          openDecisionNodes(state),
          n.id,
          new Set(discardedNodeIds(state)),
        );
        if (!again.result.ok || !again.result.value.reclaimable || again.facts === undefined) {
          const list: Unmet[] = again.result.ok
            ? [
                {
                  nodeId: n.id,
                  unmet: again.result.value.unmet,
                  blockers: again.result.value.blockers,
                  ...ignoredOf(again.facts),
                },
              ]
            : [{ nodeId: n.id, unmet: ["stateNotEligible"], blockers: [] }];
          const f = notReclaimable(list);
          return {
            ok: false,
            error: failure(
              f.error.code,
              `${f.error.cause}（回収済み: ${done()}）`,
              ...(f.error.nextActions as [string, ...string[]]),
            ),
          };
        }
        // 強制の直前にも、もう一度照合する（事実を取り直した、いまの先端。何かを変える前に）。
        {
          const rec = log.state().nodes.find((x) => x.id === n.id);
          if (forceCandidate(rec) && rec.discarded !== undefined) {
            const verdict = checkRecorded(rec.discarded, tipOfFacts(again.facts));
            if (verdict !== "ok") {
              return verdict === "unknown"
                ? tipUnknown([n.id], "whenJustBeforeReclaim", reclaimed)
                : tipMismatch([n.id], "whenJustBeforeReclaim", reclaimed);
            }
          }
        }
        if (current?.state !== "reclaimable") {
          const marked = appendAtomically(log, deps.clock, `${requestId}/${n.id}/mark`, actor, [
            {
              type: "node.stateChanged",
              payload: {
                nodeId: n.id,
                event: {
                  type: "markReclaimable",
                  discarded: discardedNodeIds(log.state()).includes(n.id),
                },
              },
            },
          ]);
          if (!marked.ok) return { ok: false, error: marked.error };
          settle(n.id, `${requestId}/${n.id}/mark-stale`);
        }
        // 作業ツリーを消す前に、最終コミットを記録する（墓標の `lastCommit` の情報源。FR_031）。記録できなくても、回収は進める。
        const head = again.facts.headCommit;
        let recorded = current?.lastCommit;
        if (head === undefined) {
          deps.onFailure?.(n.id, "最終コミットを取得できなかった（記録せずに回収を進める）");
        } else if (current?.lastCommit !== head) {
          const rec = appendAtomically(log, deps.clock, `${requestId}/${n.id}/lastCommit`, actor, [
            { type: "node.lastCommit", payload: { nodeId: n.id, commit: head } },
          ]);
          if (rec.ok) recorded = head;
          else {
            deps.onFailure?.(
              n.id,
              `最終コミットを記録できなかった（回収を進める）: ${rec.error.code}: ${rec.error.cause}`,
            );
          }
        }
        // 強制のときは、`-D` の直前に、ポートが先端を渡す。判定から削除までの間に先端が動いていたら（手でコミットが足されたなど）、
        // 実際に消えるブランチの先端で、記録を上書きする。
        const onTip = (tip: string, ref?: string): void => {
          ports.onForced?.(n.id, tip, ref);
          if (!isCommitSha(tip) || tip === recorded) return;
          const upd = appendAtomically(
            log,
            deps.clock,
            `${requestId}/${n.id}/lastCommit/${tip}`,
            actor,
            [{ type: "node.lastCommit", payload: { nodeId: n.id, commit: tip } }],
          );
          if (upd.ok) recorded = tip;
          else {
            deps.onFailure?.(
              n.id,
              `強制の直前の最終コミットを記録できなかった（回収を進める）: ${upd.error.code}: ${upd.error.cause}`,
            );
          }
        };
        let removed: Result<undefined, Failure>;
        try {
          // 強制（作業ツリーの `--force`・ブランチの `-D`）は、記録上、人間が破棄を判断した（`discarded`）、停止した
          // （stopped・そこから回収可能にした）ノードだけ（仕様 5.8）。判断は、ここで行う。ポートは渡された `force` を実行するだけ。
          const record = log.state().nodes.find((x) => x.id === n.id);
          // 一括の回収（noForce）は、記録があっても強制しない（一覧・照合の値に出ない配下を、強制で消さないため）。
          const force =
            noForce !== true && forceCandidate(record) && record.discarded !== undefined;
          // 統合済みの証拠で統合済みとなったノードは、`force` とは別の経路（先端を保管して `-D`）で消す。
          // ポートが、実行の直前に先端を証拠と照合する。
          const evidenceTip =
            !force && again.facts.mergedBy === "evidence"
              ? evidenceOpts(n.id).mergeEvidenceTip
              : undefined;
          removed = await ports.removeWorktree(n.id, {
            expectedPath: again.facts.worktreePath,
            ...(force ? { force: true, onTip } : {}),
            ...(evidenceTip === undefined ? {} : { mergeEvidenceTip: evidenceTip, onTip }),
          });
        } catch (e) {
          removed = { ok: false, error: failure("removeFailed", String(e), "原因を取り除く") };
        }
        if (!removed.ok) {
          deps.onFailure?.(n.id, `${removed.error.code}: ${removed.error.cause}`);
          return fail(
            "removeFailed",
            `ノード ${n.id} の作業ツリーを消せなかった（回収済み: ${done()}）。記録は回収可能のまま`,
            "作業ツリーの状態を確認して、もう一度回収する",
          );
        }
        const archived = appendAtomically(log, deps.clock, `${requestId}/${n.id}/archive`, actor, [
          { type: "node.stateChanged", payload: { nodeId: n.id, event: { type: "archive" } } },
        ]);
        if (!archived.ok) return { ok: false, error: archived.error };
        settle(n.id, `${requestId}/${n.id}/archive-stale`);
      }
      reclaimed.push(n.id);
    }
    return { ok: true, value: { reclaimed } };
  }
}

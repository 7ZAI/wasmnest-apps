/**
 * 编排域展示工具：状态色调映射、相对时间、工作流图 / 执行流水线纯布局。
 *
 * 布局是纯函数，组件不持有业务状态、不引入图形库；颜色只用语义 token class。
 */

export type Tone = "neutral" | "info" | "success" | "warn" | "danger";

const STATUS_TONE: Record<string, Tone> = {
  draft: "neutral",
  planning: "info",
  "awaiting-approval": "warn",
  running: "info",
  pausing: "warn",
  paused: "warn",
  cancelling: "warn",
  cancelled: "neutral",
  completed: "success",
  failed: "danger",
  "budget-exhausted": "danger",
  pending: "neutral",
  ready: "info",
  dispatching: "info",
  "awaiting-input": "warn",
  verifying: "info",
  succeeded: "success",
  skipped: "neutral",
  blocked: "warn",
};

export function statusTone(status: string): Tone {
  return STATUS_TONE[status] ?? "neutral";
}

export function eventTone(kind: string): Tone {
  if (kind === "created" || kind === "cancelled" || kind === "node_cancelled") return "neutral";
  if (kind.includes("failed") || kind === "budget_exhausted") return "danger";
  if (kind.includes("succeeded") || kind === "completed") return "success";
  if (
    kind.includes("awaiting") ||
    kind.includes("blocked") ||
    kind.includes("paus") ||
    kind === "plan_invalid"
  ) {
    return "warn";
  }
  return "info";
}

export function toneTag(tone: Tone): string {
  switch (tone) {
    case "info":
      return "border border-info/40 bg-info-light text-info-ink";
    case "success":
      return "border border-success/40 bg-success-light text-success-ink";
    case "warn":
      return "border border-warning/40 bg-warning-light text-warning-ink";
    case "danger":
      return "border border-destructive/40 bg-danger-light text-danger-ink";
    default:
      return "border border-border-strong bg-muted text-muted-foreground";
  }
}

export function toneDot(tone: Tone): string {
  switch (tone) {
    case "info":
      return "bg-info";
    case "success":
      return "bg-success";
    case "warn":
      return "bg-warning";
    case "danger":
      return "bg-destructive";
    default:
      return "bg-muted-foreground";
  }
}

export function toneBar(tone: Tone): string {
  switch (tone) {
    case "info":
      return "bg-info";
    case "success":
      return "bg-success";
    case "warn":
      return "bg-warning";
    case "danger":
      return "bg-destructive";
    default:
      return "bg-border-strong";
  }
}

export function toneText(tone: Tone): string {
  switch (tone) {
    case "info":
      return "text-info-ink";
    case "success":
      return "text-success-ink";
    case "warn":
      return "text-warning-ink";
    case "danger":
      return "text-danger-ink";
    default:
      return "text-muted-foreground";
  }
}

/** Tauri 侧 awaiting-approval + approved 换「已批准」档；调用方可据此选 tone。 */
export function badgeTone(status: string, approved: boolean, isNode: boolean): Tone {
  if (!isNode && status === "awaiting-approval" && approved) return "success";
  return statusTone(status);
}

export function reasonKey(code: string): string {
  return `orchestration.reason.${code}`;
}

/** 相对时间：使用注入的 now（毫秒），未知返回原串。 */
export function relativeTimeKey(at: string, now: number): { key: string; n: number } | null {
  const parsed = Date.parse(at);
  if (!Number.isFinite(parsed)) return null;
  const seconds = Math.max(0, Math.floor((now - parsed) / 1000));
  if (seconds < 60) return { key: "orchestration.time.secondsAgo", n: seconds };
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return { key: "orchestration.time.minutesAgo", n: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: "orchestration.time.hoursAgo", n: hours };
  return { key: "orchestration.time.daysAgo", n: Math.floor(hours / 24) };
}

export function formatClock(at: string): string {
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? at : parsed.toLocaleTimeString();
}

export function formatDateTime(at: string): string {
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? at : parsed.toLocaleString();
}

// ==================== 工作流图（只读 DAG 布局） ====================

export interface LayoutInputNode {
  key: string;
  dependsOn?: string[];
}

export interface WorkflowNodePosition {
  key: string;
  layer: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorkflowEdge {
  from: string;
  to: string;
}

export interface WorkflowLayout {
  nodes: WorkflowNodePosition[];
  edges: WorkflowEdge[];
  width: number;
  height: number;
}

export const NODE_WIDTH = 200;
export const NODE_HEIGHT = 64;
export const GAP_X = 72;
export const GAP_Y = 24;
export const PADDING = 24;

export function layoutWorkflow(plan: { nodes: LayoutInputNode[] } | null): WorkflowLayout {
  if (!plan || plan.nodes.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }
  const known = new Set(plan.nodes.map((node) => node.key));
  const layers = resolveLayers(plan.nodes, known);

  const byLayer = new Map<number, LayoutInputNode[]>();
  for (const node of plan.nodes) {
    const layer = layers.get(node.key) ?? 0;
    const bucket = byLayer.get(layer) ?? [];
    bucket.push(node);
    byLayer.set(layer, bucket);
  }

  const positions = new Map<string, WorkflowNodePosition>();
  const nodes: WorkflowNodePosition[] = [];
  const layerNumbers = [...byLayer.keys()].sort((a, b) => a - b);
  for (const layer of layerNumbers) {
    const bucket = byLayer.get(layer) ?? [];
    bucket.forEach((node, row) => {
      const position: WorkflowNodePosition = {
        key: node.key,
        layer,
        row,
        x: PADDING + layer * (NODE_WIDTH + GAP_X),
        y: PADDING + row * (NODE_HEIGHT + GAP_Y),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      };
      positions.set(node.key, position);
      nodes.push(position);
    });
  }

  const edges: WorkflowEdge[] = [];
  for (const node of plan.nodes) {
    for (const dependency of node.dependsOn ?? []) {
      if (!positions.has(dependency) || !positions.has(node.key)) continue;
      edges.push({ from: dependency, to: node.key });
    }
  }

  const maxLayer = layerNumbers[layerNumbers.length - 1] ?? 0;
  const maxRows = Math.max(...layerNumbers.map((layer) => (byLayer.get(layer) ?? []).length), 0);
  return {
    nodes,
    edges,
    width: PADDING * 2 + (maxLayer + 1) * NODE_WIDTH + maxLayer * GAP_X,
    height: PADDING * 2 + maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * GAP_Y,
  };
}

function resolveLayers(nodes: LayoutInputNode[], known: Set<string>): Map<string, number> {
  const layers = new Map<string, number>();
  const visiting = new Set<string>();
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const layerOf = (key: string): number => {
    const cached = layers.get(key);
    if (cached !== undefined) return cached;
    if (visiting.has(key)) return 0;
    const node = byKey.get(key);
    if (!node) return 0;
    visiting.add(key);
    let layer = 0;
    for (const dependency of node.dependsOn ?? []) {
      if (!known.has(dependency)) continue;
      layer = Math.max(layer, layerOf(dependency) + 1);
    }
    visiting.delete(key);
    layers.set(key, layer);
    return layer;
  };
  for (const node of nodes) layerOf(node.key);
  return layers;
}

// ==================== 执行流水线（泳道 + 分段） ====================

export interface PipelineNode {
  key: string;
  title: string;
  status: string;
  attempt: number;
  dispatchedAt?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface PipelineEvent {
  seq: number;
  kind: string;
  nodeKey: string | null;
  attempt: number | null;
  at: string;
}

export type PipelineStage = "ready" | "dispatching" | "running" | "awaiting-input" | "verifying";

export interface PipelineSegment {
  stage: PipelineStage;
  startMs: number;
  endMs: number;
}

export interface PipelineLane {
  nodeKey: string;
  title: string;
  status: string;
  attempt: number;
  segments: PipelineSegment[];
  result: string | null;
  startMs: number;
  endMs: number;
}

export interface PipelineLayout {
  lanes: PipelineLane[];
  startMs: number;
  endMs: number;
  durationMs: number;
}

const STAGE_EVENTS: Record<string, PipelineStage> = {
  node_ready: "ready",
  dispatched: "dispatching",
  node_running: "running",
  awaiting_input: "awaiting-input",
  verifying: "verifying",
};

const TERMINAL_EVENTS = new Set(["node_succeeded", "node_failed", "node_cancelled", "node_skipped"]);
const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled", "skipped"]);

export function pipelineLanes(
  nodes: PipelineNode[],
  events: PipelineEvent[],
  startedAt: string | null | undefined,
  now: number,
): PipelineLayout {
  const startedMs = parseTime(startedAt);
  const started = startedMs ?? earliestEvent(events) ?? now;
  const lanes = nodes.map((node) => laneFor(node, events, started, now));
  const endMs = Math.max(now, ...lanes.map((lane) => lane.endMs), started);
  return {
    lanes,
    startMs: started,
    endMs,
    durationMs: startedMs === null ? 0 : Math.max(0, endMs - started),
  };
}

function laneFor(
  node: PipelineNode,
  events: PipelineEvent[],
  started: number,
  now: number,
): PipelineLane {
  const nodeEvents = events
    .filter((event) => event.nodeKey === node.key)
    .filter((event) => event.attempt === null || event.attempt === node.attempt)
    .sort((a, b) => a.seq - b.seq);

  const segments: PipelineSegment[] = [];
  let result: string | null = null;
  let openStage: PipelineStage | null = null;
  let openAt: number | null = null;
  let lastTime = started;

  for (const event of nodeEvents) {
    const at = parseTime(event.at);
    if (at === null) continue;
    if (openStage !== null && openAt !== null && at > openAt) {
      segments.push({ stage: openStage, startMs: openAt, endMs: at });
    }
    lastTime = Math.max(lastTime, at);
    if (TERMINAL_EVENTS.has(event.kind)) {
      openStage = null;
      openAt = null;
      result = event.kind.replace("node_", "");
      continue;
    }
    openStage = STAGE_EVENTS[event.kind] ?? openStage;
    openAt = at;
  }

  if (openStage !== null && openAt !== null) {
    const end = parseTime(node.endedAt) ?? now;
    if (end > openAt) segments.push({ stage: openStage, startMs: openAt, endMs: end });
    lastTime = Math.max(lastTime, end);
  } else if (segments.length === 0) {
    const fallbackStart = parseTime(node.dispatchedAt) ?? parseTime(node.startedAt) ?? started;
    const fallbackEnd = parseTime(node.endedAt) ?? now;
    if (fallbackEnd > fallbackStart) {
      segments.push({ stage: stageForStatus(node.status), startMs: fallbackStart, endMs: fallbackEnd });
    }
    lastTime = Math.max(lastTime, fallbackEnd);
  } else {
    lastTime = Math.max(lastTime, parseTime(node.endedAt) ?? segments[segments.length - 1]!.endMs);
  }

  if (result === null && TERMINAL_STATUSES.has(node.status)) result = node.status;

  return {
    nodeKey: node.key,
    title: node.title,
    status: node.status,
    attempt: node.attempt,
    segments,
    result,
    startMs: started,
    endMs: Math.max(lastTime, started),
  };
}

function stageForStatus(status: string): PipelineStage {
  switch (status) {
    case "dispatching":
      return "dispatching";
    case "running":
      return "running";
    case "awaiting-input":
      return "awaiting-input";
    case "verifying":
      return "verifying";
    default:
      return "ready";
  }
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function earliestEvent(events: PipelineEvent[]): number | null {
  let earliest: number | null = null;
  for (const event of events) {
    const at = parseTime(event.at);
    if (at === null) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}
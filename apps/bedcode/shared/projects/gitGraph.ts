/**
 * Git 提交图布局（纯函数，无界面依赖）。
 *
 * 输入是按拓扑序排列的提交（子提交先于父提交，后端 `git log --topo-order` 保证），
 * 输出逐行的车道号与三类连线：汇入本行的 `incoming`、本行分叉出去的 `outgoing`、
 * 只是穿过的 `through`。渲染层据此按行画竖线 / 圆点，不做任何绘制决策。
 */
import type { GitCommit } from "./types";

export const GIT_GRAPH_PALETTE_SIZE = 8;

export interface GitGraphEdge {
  id: number;
  lane: number;
  from: number;
  to: number;
  color: number;
}

export interface GitGraphRow {
  commit: GitCommit;
  lane: number;
  color: number;
  incoming: GitGraphEdge[];
  outgoing: GitGraphEdge[];
  through: GitGraphEdge[];
}

export interface GitGraphLayout {
  rows: GitGraphRow[];
  laneCount: number;
}

interface LaneState {
  target: string;
  color: number;
}

function dedupeEdges(edges: GitGraphEdge[]): GitGraphEdge[] {
  const seen = new Set<string>();
  return edges.filter((edge) => {
    const key = `${edge.lane}:${edge.color}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function layoutGitGraph(commits: GitCommit[]): GitGraphLayout {
  const rowOfHash = new Map<string, number>();
  commits.forEach((commit, row) => {
    rowOfHash.set(commit.hash, row);
  });

  const active: (LaneState | null)[] = [];
  const edges: GitGraphEdge[] = [];
  const laneOfRow: number[] = [];
  const colorOfRow: number[] = [];
  let nextColor = 0;
  let nextEdgeId = 0;

  const takeColor = (): number => nextColor++ % GIT_GRAPH_PALETTE_SIZE;
  const firstFreeLane = (): number => {
    const index = active.indexOf(null);
    if (index >= 0) return index;
    active.push(null);
    return active.length - 1;
  };

  commits.forEach((commit, row) => {
    const matches: number[] = [];
    for (let lane = 0; lane < active.length; lane += 1) {
      if (active[lane]?.target === commit.hash) matches.push(lane);
    }

    let lane: number;
    let color: number;
    if (matches.length > 0) {
      lane = matches[0]!;
      color = active[lane]?.color ?? takeColor();
      for (const matched of matches) active[matched] = null;
    } else {
      lane = firstFreeLane();
      color = takeColor();
    }
    laneOfRow[row] = lane;
    colorOfRow[row] = color;

    commit.parents.forEach((parent, parentIndex) => {
      let targetLane: number;
      if (parentIndex === 0) {
        targetLane = lane;
        active[targetLane] = { target: parent, color };
      } else {
        const existing = active.findIndex((state) => state?.target === parent);
        if (existing >= 0) {
          targetLane = existing;
        } else {
          targetLane = firstFreeLane();
          active[targetLane] = { target: parent, color: takeColor() };
        }
      }
      const target = active[targetLane];
      edges.push({
        id: nextEdgeId++,
        lane: targetLane,
        from: row,
        to: rowOfHash.get(parent) ?? -1,
        color: target?.color ?? color,
      });
    });

    if (commit.parents.length === 0) active[lane] = null;
  });

  const rows: GitGraphRow[] = commits.map((commit, row) => ({
    commit,
    lane: laneOfRow[row]!,
    color: colorOfRow[row]!,
    incoming: [],
    outgoing: [],
    through: [],
  }));

  let laneCount = 0;
  for (const lane of laneOfRow) laneCount = Math.max(laneCount, lane + 1);

  for (const edge of edges) {
    laneCount = Math.max(laneCount, edge.lane + 1);
    rows[edge.from]?.outgoing.push(edge);
    if (edge.to >= 0 && edge.to < rows.length) rows[edge.to]!.incoming.push(edge);
    const end = edge.to >= 0 ? edge.to : rows.length;
    for (let row = edge.from + 1; row < end; row += 1) rows[row]!.through.push(edge);
  }

  for (const row of rows) {
    row.incoming = dedupeEdges(row.incoming);
    row.outgoing = dedupeEdges(row.outgoing);
    row.through = dedupeEdges(row.through);
  }

  return { rows, laneCount };
}
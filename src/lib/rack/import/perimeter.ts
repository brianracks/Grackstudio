import { dist, dropCollinearVertices, polygonArea } from "./geometry.ts";
import type { SrcPoint } from "./types.ts";

export interface PlanSegment {
  a: SrcPoint;
  b: SrcPoint;
}

interface GraphNode {
  x: number;
  y: number;
  edges: number[];
}

interface GraphEdge {
  a: number;
  b: number;
}

interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/**
 * The single closed outline that encloses the building.
 * Interior walls, racks, dimension lines, and a sheet border around the drawing are left out.
 * Nearly axis-aligned edges snap straight. A clearly angled wall stays angled.
 */
export function outerPerimeter(segments: PlanSegment[], tolerance: number): SrcPoint[] | null {
  const graph = buildGraph(segments, tolerance);
  if (graph.nodes.length < 3) return null;
  const span = graphSpan(graph);
  bridgeBoundaryGaps(graph, Math.min(Math.max(tolerance * 8, span * 0.04), span * 0.12));
  dropShortSpurs(graph, Math.max(tolerance, span * 0.01));
  const loops = componentOuterLoops(graph);
  const chosen = chooseBuildingLoop(loops);
  if (!chosen) return null;
  return simplifyPerimeter(chosen, Math.max(tolerance, span * 0.004));
}

/** Straighten a traced outline and keep corners that are genuinely diagonal. */
export function simplifyPerimeter(points: SrcPoint[], tolerance: number): SrcPoint[] {
  const reduced = rdpClosed(points, tolerance);
  const snapped = snapNearlyOrthogonal(reduced.length >= 3 ? reduced : points);
  const cleaned = dropCollinearVertices(snapped, Math.max(tolerance, 1e-6));
  return cleaned.length >= 3 ? cleaned : snapped;
}

function buildGraph(segments: PlanSegment[], tolerance: number): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const indexOf = new Map<string, number>();
  const cell = Math.max(tolerance, 1e-6);

  const nodeId = (point: SrcPoint): number => {
    const kx = Math.round(point.x / cell);
    const ky = Math.round(point.y / cell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const existing = indexOf.get(`${kx + ox}:${ky + oy}`);
        if (existing == null) continue;
        if (dist(point, nodes[existing]) <= tolerance) return existing;
      }
    }
    const id = nodes.length;
    nodes.push({ x: point.x, y: point.y, edges: [] });
    indexOf.set(`${kx}:${ky}`, id);
    return id;
  };

  for (const segment of segments) {
    if (dist(segment.a, segment.b) <= tolerance) continue;
    const a = nodeId(segment.a);
    const b = nodeId(segment.b);
    if (a === b) continue;
    const duplicate = nodes[a].edges.some((edgeId) => {
      const edge = edges[edgeId];
      return (edge.a === a && edge.b === b) || (edge.a === b && edge.b === a);
    });
    if (duplicate) continue;
    const edgeId = edges.length;
    edges.push({ a, b });
    nodes[a].edges.push(edgeId);
    nodes[b].edges.push(edgeId);
  }
  return { nodes, edges };
}

function graphSpan(graph: Graph): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of graph.nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x);
    maxY = Math.max(maxY, node.y);
  }
  if (!Number.isFinite(minX)) return 0;
  return Math.max(maxX - minX, maxY - minY, 1);
}

function bridgeBoundaryGaps(graph: Graph, reach: number) {
  if (!(reach > 0)) return;
  const box = bounds(graph.nodes);
  const degree = (id: number) => graph.nodes[id].edges.length;
  let guard = 0;
  while (guard < 8) {
    guard += 1;
    const loose = graph.nodes
      .map((node, id) => ({ id, node }))
      .filter(({ id, node }) => degree(id) === 1 && nearBox(node, box, reach));
    let best: { a: number; b: number; gap: number } | null = null;
    for (let i = 0; i < loose.length; i++) {
      for (let j = i + 1; j < loose.length; j++) {
        const gap = dist(loose[i].node, loose[j].node);
        if (gap > reach || gap <= 1e-6) continue;
        if (!best || gap < best.gap) best = { a: loose[i].id, b: loose[j].id, gap };
      }
    }
    if (!best) break;
    const edgeId = graph.edges.length;
    graph.edges.push({ a: best.a, b: best.b });
    graph.nodes[best.a].edges.push(edgeId);
    graph.nodes[best.b].edges.push(edgeId);
  }
}

function nearBox(
  point: { x: number; y: number },
  box: { minX: number; minY: number; maxX: number; maxY: number },
  margin: number,
): boolean {
  return (
    point.x - box.minX <= margin ||
    box.maxX - point.x <= margin ||
    point.y - box.minY <= margin ||
    box.maxY - point.y <= margin
  );
}

function dropShortSpurs(graph: Graph, minLength: number) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let id = 0; id < graph.nodes.length; id++) {
      if (graph.nodes[id].edges.length !== 1) continue;
      const edgeId = graph.nodes[id].edges[0];
      const edge = graph.edges[edgeId];
      const other = edge.a === id ? edge.b : edge.a;
      if (dist(graph.nodes[id], graph.nodes[other]) > minLength) continue;
      graph.nodes[id].edges = [];
      graph.nodes[other].edges = graph.nodes[other].edges.filter((item) => item !== edgeId);
      changed = true;
    }
  }
}

function componentOuterLoops(graph: Graph): SrcPoint[][] {
  const seen = new Set<number>();
  const loops: SrcPoint[][] = [];
  const order = graph.nodes
    .map((node, id) => ({ id, node }))
    .filter(({ node }) => node.edges.length > 0)
    .sort((a, b) => a.node.x - b.node.x || a.node.y - b.node.y);
  for (const start of order) {
    if (seen.has(start.id)) continue;
    const component = collectComponent(graph, start.id);
    for (const id of component) seen.add(id);
    const loop = walkOuter(graph, leftmost(graph, component));
    if (loop && loop.length >= 3 && polygonArea(loop) > 0) loops.push(loop);
  }
  return loops;
}

function collectComponent(graph: Graph, start: number): number[] {
  const seen = new Set<number>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id == null) break;
    for (const edgeId of graph.nodes[id].edges) {
      const edge = graph.edges[edgeId];
      const next = edge.a === id ? edge.b : edge.a;
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(next);
    }
  }
  return [...seen];
}

function leftmost(graph: Graph, ids: number[]): number {
  let best = ids[0];
  for (const id of ids) {
    const node = graph.nodes[id];
    const current = graph.nodes[best];
    if (node.x < current.x - 1e-9 || (Math.abs(node.x - current.x) <= 1e-9 && node.y < current.y)) {
      best = id;
    }
  }
  return best;
}

/** Keep the building outline. A sheet rectangle that wraps a smaller outline is dropped. */
function chooseBuildingLoop(loops: SrcPoint[][]): SrcPoint[] | null {
  if (loops.length === 0) return null;
  const ranked = [...loops].sort((a, b) => polygonArea(b) - polygonArea(a));
  const largest = ranked[0];
  if (!isRectangleOutline(largest)) return largest;
  const inside = ranked.filter((loop) => loop !== largest && loopInside(loop, largest, 0.02));
  if (inside.length === 0) return largest;
  return inside[0];
}

function loopInside(inner: SrcPoint[], outer: SrcPoint[], insetRatio: number): boolean {
  const box = pointBounds(outer);
  const padX = (box.maxX - box.minX) * insetRatio;
  const padY = (box.maxY - box.minY) * insetRatio;
  return inner.every(
    (point) =>
      point.x >= box.minX + padX &&
      point.x <= box.maxX - padX &&
      point.y >= box.minY + padY &&
      point.y <= box.maxY - padY,
  );
}

function isRectangleOutline(points: SrcPoint[]): boolean {
  if (points.length !== 4) return false;
  const box = pointBounds(points);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  if (width <= 0 || height <= 0) return false;
  return points.every((point) => {
    const onX = Math.abs(point.x - box.minX) <= width * 0.02 || Math.abs(point.x - box.maxX) <= width * 0.02;
    const onY = Math.abs(point.y - box.minY) <= height * 0.02 || Math.abs(point.y - box.maxY) <= height * 0.02;
    return onX && onY;
  });
}

function walkOuter(graph: Graph, start: number): SrcPoint[] | null {
  if (graph.nodes[start].edges.length === 0) return null;
  const path = [start];
  let current = start;
  let heading = 0;
  const limit = graph.edges.length * 2 + 4;
  for (let step = 0; step < limit; step++) {
    const node = graph.nodes[current];
    let best = -1;
    let bestSweep = Infinity;
    for (const edgeId of node.edges) {
      const edge = graph.edges[edgeId];
      const next = edge.a === current ? edge.b : edge.a;
      const previous = path.length >= 2 ? path[path.length - 2] : -1;
      if (next === previous && node.edges.length > 1) continue;
      const angle = Math.atan2(graph.nodes[next].y - node.y, graph.nodes[next].x - node.x);
      let sweep = heading + Math.PI - angle;
      while (sweep <= 1e-9) sweep += Math.PI * 2;
      while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
      if (sweep < bestSweep) {
        bestSweep = sweep;
        best = next;
      }
    }
    if (best < 0) return null;
    if (best === start && path.length >= 3) {
      return path.map((id) => ({ x: graph.nodes[id].x, y: graph.nodes[id].y }));
    }
    const from = graph.nodes[current];
    const to = graph.nodes[best];
    heading = Math.atan2(to.y - from.y, to.x - from.x);
    path.push(best);
    current = best;
  }
  return null;
}

function snapNearlyOrthogonal(points: SrcPoint[]): SrcPoint[] {
  if (points.length < 3) return points;
  const next = points.map((point) => ({ x: point.x, y: point.y }));
  const count = next.length;
  const jobs: Array<{ index: number; axis: "h" | "v"; value: number }> = [];
  for (let i = 0; i < count; i++) {
    const a = next[i];
    const b = next[(i + 1) % count];
    const angle = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
    const toHorizontal = Math.min(angle, 180 - angle);
    const toVertical = Math.abs(90 - angle);
    if (toHorizontal <= 12 && toHorizontal < toVertical) {
      jobs.push({ index: i, axis: "h", value: (a.y + b.y) / 2 });
    } else if (toVertical <= 12) {
      jobs.push({ index: i, axis: "v", value: (a.x + b.x) / 2 });
    }
  }
  for (const job of jobs) {
    const a = next[job.index];
    const b = next[(job.index + 1) % count];
    if (job.axis === "h") {
      a.y = job.value;
      b.y = job.value;
    } else {
      a.x = job.value;
      b.x = job.value;
    }
  }
  return next;
}

function rdpClosed(points: SrcPoint[], epsilon: number): SrcPoint[] {
  if (points.length < 4) return points;
  const open = [...points, points[0]];
  const simplified = rdp(open, epsilon);
  if (simplified.length >= 2 && dist(simplified[0], simplified[simplified.length - 1]) <= epsilon) {
    simplified.pop();
  }
  return simplified.length >= 3 ? simplified : points;
}

function rdp(points: SrcPoint[], epsilon: number): SrcPoint[] {
  if (points.length < 3) return points;
  let farthest = 0;
  let index = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const distance = pointLineDistance(points[i], first, last);
    if (distance > farthest) {
      farthest = distance;
      index = i;
    }
  }
  if (farthest <= epsilon) return [first, last];
  const left = rdp(points.slice(0, index + 1), epsilon);
  const right = rdp(points.slice(index), epsilon);
  return [...left.slice(0, -1), ...right];
}

function pointLineDistance(point: SrcPoint, a: SrcPoint, b: SrcPoint): number {
  const length = dist(a, b);
  if (length < 1e-9) return dist(point, a);
  return Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / length;
}

function bounds(nodes: GraphNode[]) {
  return pointBounds(nodes);
}

function pointBounds(points: Array<{ x: number; y: number }>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY };
}

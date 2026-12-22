import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { Box, Crosshair, PackageOpen, RotateCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  WALL_HEIGHT_IN,
  exteriorWallSegments,
  featureMetrics,
  featureWallMount,
  interiorWallSegments,
  openingsOnSegment,
  studioCamera,
  wallCutPieces,
  type WallSegment,
} from "@/lib/rack/building-features";
import { getRowMultiplicity, palletsPerBay, rowFootprint } from "@/lib/rack/geometry";
import { resolveBay } from "@/lib/rack/bay-config";
import {
  fenceFabricSpans,
  fenceLayout,
  normalizeFenceHeight,
  resolvedGates,
} from "@/lib/rack/chain-link";
import { guardRailPath } from "@/lib/rack/guard-rail";
import { palletLoads } from "@/lib/rack/pallet-loads";
import { wholeGroupSelection } from "@/lib/rack/plan-select";
import { useActiveGroup, useRackStore } from "@/lib/rack/store";
import {
  focusCameraForBounds,
  fadedColor,
  rackRowKey,
  rowHighlightMaterial,
  selectedRackRowKeys,
  selectionBoundsIn,
} from "@/lib/rack/three-focus";
import type {
  BuildingFeature,
  ChainLinkFence,
  ConfigGroup,
  Facility,
  SafetyElement,
} from "@/lib/rack/types";

type BoxItem = {
  position: [number, number, number];
  scale: [number, number, number];
  lookAt?: [number, number, number];
};

const _dummy = new THREE.Object3D();
const NO_FENCES: ChainLinkFence[] = [];

function InstancedBoxes({
  items,
  color,
  roughness = 0.45,
  metalness = 0.18,
  emissive,
  emissiveIntensity = 0,
}: {
  items: BoxItem[];
  color: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((item, i) => {
      _dummy.position.set(...item.position);
      _dummy.scale.set(...item.scale);
      if (item.lookAt) {
        _dummy.lookAt(item.lookAt[0], item.lookAt[1], item.lookAt[2]);
      } else {
        _dummy.quaternion.identity();
      }
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [invalidate, items]);
  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive ?? "#000000"}
        emissiveIntensity={emissiveIntensity}
        transparent={false}
        opacity={1}
        depthWrite
      />
    </instancedMesh>
  );
}

/**
 * 5.5 in stringer pallet. Deck boards run across the width with slots wide
 * enough to see the wire deck through them. Three stringers run front to
 * back and meet both decks; fork notches are only the missing bottom edge
 * between the bottom boards, so the top deck does not float.
 * `baseY` is the floor or the top of the beam face.
 */
function addWoodPallet(
  topBoards: BoxItem[],
  bottomBoards: BoxItem[],
  stringers: BoxItem[],
  x: number,
  baseY: number,
  z: number,
  width: number,
  depth: number,
) {
  const topT = 0.65;
  const botT = 0.65;
  const stringerH = 4.2;
  const notchH = 1.45;
  const stringerT = 1.5;
  const overlap = 0.16;
  const seams = 6;
  let gap = 1.6;
  let boardSum = depth - seams * gap;
  if (boardSum < depth * 0.7) {
    boardSum = depth * 0.7;
    gap = (depth - boardSum) / seams;
  }
  const lead = Math.min(5.75, Math.max(2.5, boardSum * 0.17));
  const inner = (boardSum - 2 * lead) / 5;
  let zCursor = z - depth / 2;
  const deckBottom = baseY + botT + stringerH;
  for (const boardD of [lead, inner, inner, inner, inner, inner, lead]) {
    topBoards.push({
      position: [x, deckBottom + topT / 2 - overlap / 2, zCursor + boardD / 2],
      scale: [width * 0.98, topT + overlap, boardD],
    });
    zCursor += boardD + gap;
  }

  const bottomD = Math.max(3.4, Math.min(5.5, depth * 0.12));
  const bottomZ = [z - depth / 2 + bottomD / 2, z, z + depth / 2 - bottomD / 2];
  for (const cz of bottomZ) {
    bottomBoards.push({
      position: [x, baseY + botT / 2, cz],
      scale: [width * 0.98, botT + overlap, bottomD],
    });
  }

  const inset = stringerT / 2 + 0.35;
  const bodyH = stringerH - notchH;
  for (const sx of [x - width / 2 + inset, x, x + width / 2 - inset]) {
    stringers.push({
      position: [sx, baseY + botT + notchH + bodyH / 2, z],
      scale: [stringerT, bodyH + overlap, depth * 0.98],
    });
    for (const cz of bottomZ) {
      stringers.push({
        position: [sx, baseY + botT + notchH / 2, cz],
        scale: [stringerT, notchH + overlap, bottomD * 0.92],
      });
    }
  }
}

function braceItem(
  start: [number, number, number],
  end: [number, number, number],
  thickness = 1.45,
): BoxItem {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  return {
    position: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2],
    scale: [thickness, thickness, Math.max(0.1, length)],
    lookAt: end,
  };
}

export type RowHighlight = "selected" | "dimmed" | "none";

function RackRow({
  group,
  rowIndex,
  showPallets,
  highlight = "none",
}: {
  group: ConfigGroup;
  rowIndex: number;
  showPallets: boolean;
  highlight?: RowHighlight;
}) {
  const bayConfigs = Array.from({ length: Math.max(1, group.baysPerRow) }, (_, b) =>
    resolveBay(group, rowIndex, b),
  );
  const uprightH = group.uprightHeight;
  const depth = group.uprightDepth;
  const colW = 3.4;
  const flueGap = group.rowSpacerLength || 12;
  const bays = bayConfigs.length;
  const totalLen = bayConfigs.reduce((sum, bay) => sum + bay.beamLength, 0);
  const postXs = [0];
  for (const bay of bayConfigs) postXs.push(postXs[postXs.length - 1] + bay.beamLength);
  const numSub = getRowMultiplicity(group);
  const deckKind = (group.deckingType || "").toLowerCase();
  const isWireDeck = deckKind.includes("wire") || deckKind.includes("mesh");
  const isProDeck = deckKind.includes("prodeck") || deckKind.includes("punched");
  const isWoodDeck = deckKind.includes("wood");
  const isSupports = deckKind.includes("support");

  const built = useMemo(() => {
    const columns: BoxItem[] = [];
    const braces: BoxItem[] = [];
    const beams: BoxItem[] = [];
    const wood: BoxItem[] = [];
    const palletBoards: BoxItem[] = [];
    const palletBottoms: BoxItem[] = [];
    const palletStringers: BoxItem[] = [];
    const cargo: BoxItem[] = [];
    const boots: BoxItem[] = [];
    const ends: BoxItem[] = [];
    const channels: BoxItem[] = [];
    const planks: BoxItem[] = [];
    const slots: BoxItem[] = [];
    const supports: BoxItem[] = [];
    const wires: BoxItem[] = [];

    for (let r = 0; r < numSub; r++) {
      const totalDepth = numSub * depth + (numSub - 1) * flueGap;
      const zOffset = r * (depth + flueGap) - totalDepth / 2 + depth / 2;
      const pickZ = zOffset + depth / 2;
      const rearZ = zOffset - depth / 2;
      // One diagonal per panel (Z-brace). Odd sub-rows mirror so
      // back-to-back frames read as / \ instead of //.
      const mirrored = r % 2 === 1;
      const zA = mirrored ? pickZ : rearZ;
      const zB = mirrored ? rearZ : pickZ;

      for (let b = 0; b <= bays; b++) {
        const xPos = postXs[b] - totalLen / 2;
        const colXOffset = b === 0 ? -colW / 2 : b === bays ? colW / 2 : 0;
        const x = xPos + colXOffset;
        columns.push({
          position: [x, uprightH / 2, pickZ],
          scale: [colW, uprightH, colW],
        });
        columns.push({
          position: [x, uprightH / 2, rearZ],
          scale: [colW, uprightH, colW],
        });
        braces.push({
          position: [x, 6, zOffset],
          scale: [2, 1.55, depth],
        });
        braces.push({
          position: [x, uprightH - 6, zOffset],
          scale: [2, 1.55, depth],
        });

        if (group.hasColumnProtectors) {
          boots.push({ position: [x, 6, pickZ], scale: [6, 12, 6] });
          boots.push({ position: [x, 6, rearZ], scale: [6, 12, 6] });
        }

        const braceSpan = uprightH - 12;
        const numPanels = Math.max(2, Math.round(uprightH / 48));
        const panelH = braceSpan / numPanels;
        for (let i = 0; i < numPanels; i++) {
          const yStart = 6 + i * panelH;
          const yEnd = 6 + (i + 1) * panelH;
          const flip = i % 2 === 1;
          const zStart = flip ? zB : zA;
          const zEnd = flip ? zA : zB;
          braces.push(braceItem([x, yStart, zStart], [x, yEnd, zEnd]));
          if (i > 0) {
            braces.push({ position: [x, yStart, zOffset], scale: [2, 1.55, depth] });
          }
        }
      }

      for (let b = 0; b < bays; b++) {
        const bayWidth = bayConfigs[b].beamLength;
        const xStart = postXs[b] - totalLen / 2;
        const xMid = xStart + bayWidth / 2;
        for (const lvl of bayConfigs[b].beamLevels) {
          const faceH = Number.parseFloat(lvl.faceHeight) || 5;
          beams.push({
            position: [xMid, lvl.height, pickZ],
            scale: [bayWidth - 0.6, faceH, 3.2],
          });
          beams.push({
            position: [xMid, lvl.height, rearZ],
            scale: [bayWidth - 0.6, faceH, 3.2],
          });

          const deckY = lvl.height + faceH / 2 + 0.35;
          const innerW = bayWidth - 3.2;
          const innerD = depth - 1.6;

          if (isWireDeck) {
            channels.push({
              position: [xMid, lvl.height + faceH / 2 - 0.45, pickZ + 0.45],
              scale: [bayWidth - 1.2, 1.7, 0.85],
            });
            channels.push({
              position: [xMid, lvl.height + faceH / 2 - 0.45, rearZ - 0.45],
              scale: [bayWidth - 1.2, 1.7, 0.85],
            });
            const numSupports = Math.max(3, Math.round(bayWidth / 18));
            for (let c = 0; c <= numSupports; c++) {
              const cx = xStart + 2.2 + (c * (bayWidth - 4.4)) / numSupports;
              channels.push({
                position: [cx, lvl.height + faceH / 2 - 0.15, zOffset],
                scale: [1.5, 1.05, depth - 1.2],
              });
            }
            // 6" × 8" grid, including while pallets are on, so the grate shows
            // through the deck slots and the open bays between bottom boards.
            const wireW = 0.42;
            const numCross = Math.max(8, Math.round(innerW / 6));
            const numLong = Math.max(4, Math.round(innerD / 8));
            const x0 = xStart + (bayWidth - innerW) / 2;
            const z0 = zOffset - innerD / 2;
            for (let w = 0; w <= numCross; w++) {
              const wx = x0 + (w * innerW) / numCross;
              wires.push({
                position: [wx, deckY, zOffset],
                scale: [wireW, wireW, innerD],
              });
            }
            for (let w = 0; w <= numLong; w++) {
              const wz = z0 + (w * innerD) / numLong;
              wires.push({
                position: [xMid, deckY + 0.06, wz],
                scale: [innerW, wireW, wireW],
              });
            }
          } else if (isProDeck) {
            const numPlanks = Math.max(3, Math.round(bayWidth / 18));
            const plankW = (bayWidth - 1.2) / numPlanks;
            const numSlots = Math.max(5, Math.round(depth / 8));
            for (let pk = 0; pk < numPlanks; pk++) {
              const pkX = xStart + 0.6 + (pk + 0.5) * plankW;
              planks.push({
                position: [pkX, lvl.height + faceH / 2 + 0.55, zOffset],
                scale: [plankW - 0.35, 1.15, depth + 0.8],
              });
              for (let sl = 0; sl < numSlots; sl++) {
                const slZ = zOffset - depth / 2 + 2 + (sl * (depth - 4)) / Math.max(1, numSlots - 1);
                slots.push({
                  position: [pkX, lvl.height + faceH / 2 + 1.15, slZ],
                  scale: [plankW - 1.1, 0.12, 1.4],
                });
              }
            }
          } else if (isWoodDeck) {
            wood.push({
              position: [xMid, lvl.height + faceH / 2 + 0.6, zOffset],
              scale: [bayWidth - 2, 1.2, depth - 2],
            });
          } else if (isSupports) {
            const n = bayWidth >= 144 ? 4 : 3;
            for (let s = 1; s <= n; s++) {
              const sx = xStart + (s * bayWidth) / (n + 1);
              supports.push({
                position: [sx, lvl.height + faceH / 2 + 0.4, zOffset],
                scale: [2.2, 1.4, depth - 1],
              });
            }
          }
        }

        if (showPallets) {
          const per = palletsPerBay(bayWidth);
          const colMargin = 3.5;
          const palletGap = 3;
          const palletW = (bayWidth - 2 * colMargin - (per - 1) * palletGap) / per;
          // 48 in stringer length on a 42 in frame: covers both beams plus a short overhang.
          const palletDepth = depth + 6;
          for (const load of palletLoads(
            bayConfigs[b].beamLevels.map((lvl) => ({
              height: lvl.height,
              faceH: Number.parseFloat(lvl.faceHeight) || 4,
            })),
          )) {
            for (let p = 0; p < per; p++) {
              const px = xStart + colMargin + p * (palletW + palletGap) + palletW / 2;
              addWoodPallet(
                palletBoards,
                palletBottoms,
                palletStringers,
                px,
                load.seatY,
                zOffset,
                palletW,
                palletDepth,
              );
              cargo.push({
                position: [px, load.seatY + 5.5 + load.cargoH / 2, zOffset],
                scale: [palletW - 0.5, load.cargoH, palletDepth - 1],
              });
            }
          }
        }
      }
    }

    if (group.hasEndProtectors) {
      const totalDepth = numSub * depth + (numSub - 1) * flueGap;
      ends.push({
        position: [-totalLen / 2 - 6, 21, totalDepth / 2 - depth / 2],
        scale: [8, 42, totalDepth + 8],
      });
      ends.push({
        position: [totalLen / 2 + 6, 21, totalDepth / 2 - depth / 2],
        scale: [8, 42, totalDepth + 8],
      });
    }

    return {
      columns,
      braces,
      beams,
      wood,
      palletBoards,
      palletBottoms,
      palletStringers,
      cargo,
      boots,
      ends,
      channels,
      planks,
      slots,
      supports,
      wires,
    };
  }, [
    group,
    rowIndex,
    showPallets,
    uprightH,
    depth,
    flueGap,
    bays,
    totalLen,
    numSub,
    isWireDeck,
    isProDeck,
    isWoodDeck,
    isSupports,
  ]);

  // Selected rows keep their normal colors with only a slight neutral
  // lift. Non-selected rows fade by color only — desaturated and
  // lightened toward pale gray, but fully solid (opacity 1, depth
  // writing on) — so the building keeps its 3D integrity while the
  // true-color picked group stands out. Isolate mode hides them instead.
  const material = rowHighlightMaterial(highlight);
  const lift = material.emissive;
  const frameHighlight = material.frameHighlight;
  const loadHighlight = material.loadHighlight;
  const rowColor = (hex: string) => (material.fadeColors ? fadedColor(hex) : hex);
  return (
    <group>
      <InstancedBoxes items={built.columns} color={rowColor(group.uprightColor)} roughness={0.4} emissive={lift} emissiveIntensity={frameHighlight} />
      <InstancedBoxes
        items={built.braces}
        color={rowColor(group.uprightColor)}
        roughness={0.42}
        metalness={0.22}
        emissive={lift}
        emissiveIntensity={frameHighlight}
       
      />
      <InstancedBoxes items={built.beams} color={rowColor(group.beamColor)} roughness={0.32} emissive={lift} emissiveIntensity={frameHighlight} />
      <InstancedBoxes items={built.wood} color={rowColor("#c4a574")} roughness={0.75} metalness={0.05} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.palletBoards} color={rowColor("#f0d3a4")} roughness={0.78} metalness={0.02} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.palletBottoms} color={rowColor("#e2c08a")} roughness={0.8} metalness={0.02} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.palletStringers} color={rowColor("#c9a36e")} roughness={0.84} metalness={0.02} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.cargo} color={rowColor("#d2a679")} roughness={0.85} metalness={0} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.boots} color={rowColor("#eab308")} roughness={0.5} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.ends} color={rowColor("#ca8a04")} roughness={0.45} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.channels} color={rowColor("#7b8794")} roughness={0.38} metalness={0.55} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.planks} color={rowColor("#94a3b8")} roughness={0.4} metalness={0.45} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.slots} color={rowColor("#1e293b")} roughness={0.7} metalness={0.2} />
      <InstancedBoxes items={built.supports} color={rowColor("#475569")} roughness={0.45} metalness={0.3} emissive={lift} emissiveIntensity={loadHighlight} />
      <InstancedBoxes items={built.wires} color={rowColor("#cfd6dd")} roughness={0.28} metalness={0.72} emissive={lift} emissiveIntensity={loadHighlight} />
    </group>
  );
}

function SafetyMesh({ el, origin }: { el: SafetyElement; origin: { xFt: number; yFt: number } }) {
  const dx = (el.xFt - origin.xFt) * 12;
  const dz = (el.yFt - origin.yFt) * 12;
  if (el.type === "bollard") {
    return (
      <mesh position={[dx, 21, dz]}>
        <cylinderGeometry args={[4, 4, 42, 16]} />
        <meshStandardMaterial color="#eab308" roughness={0.4} />
      </mesh>
    );
  }
  const isDouble = el.type === "guard_rail_double";
  const path = guardRailPath(el);
  const postH = isDouble ? 43 : 19;
  const segments = path.segments.map((seg) => {
    const x1 = (seg.x1 - origin.xFt) * 12;
    const z1 = (seg.y1 - origin.yFt) * 12;
    const x2 = (seg.x2 - origin.xFt) * 12;
    const z2 = (seg.y2 - origin.yFt) * 12;
    return {
      position: [(x1 + x2) / 2, 0, (z1 + z2) / 2] as [number, number, number],
      rotation: Math.atan2(-(z2 - z1), x2 - x1),
      length: Math.hypot(x2 - x1, z2 - z1),
    };
  });
  return (
    <group>
      {segments.map((seg, index) => (
        <group key={index} position={seg.position} rotation={[0, seg.rotation, 0]}>
          <mesh position={[0, isDouble ? 12 : 10, 0]}>
            <boxGeometry args={[seg.length, 4, 3]} />
            <meshStandardMaterial color="#eab308" />
          </mesh>
          {isDouble ? (
            <mesh position={[0, 32, 0]}>
              <boxGeometry args={[seg.length, 4, 3]} />
              <meshStandardMaterial color="#eab308" />
            </mesh>
          ) : null}
        </group>
      ))}
      {path.posts.map((post, index) => (
        <mesh
          key={`post-${index}`}
          position={[(post.xFt - origin.xFt) * 12, postH / 2, (post.yFt - origin.yFt) * 12]}
        >
          <boxGeometry args={[4, postH, 4]} />
          <meshStandardMaterial color="#ca8a04" />
        </mesh>
      ))}
    </group>
  );
}

function WallRun({
  segments,
  origin,
  color,
  facility,
  features,
}: {
  segments: WallSegment[];
  origin: { xFt: number; yFt: number };
  color: string;
  facility: Facility;
  features: BuildingFeature[];
}) {
  const meshes: Array<{
    key: string;
    position: [number, number, number];
    rotation: number;
    length: number;
    height: number;
    thickness: number;
  }> = [];
  for (const segment of segments) {
    const dx = (segment.b.xFt - segment.a.xFt) * 12;
    const dz = (segment.b.yFt - segment.a.yFt) * 12;
    const length = Math.hypot(dx, dz);
    if (length < 1) continue;
    const rotation = Math.atan2(-dz, dx);
    const dirX = dx / length;
    const dirZ = dz / length;
    const startX = (segment.a.xFt - origin.xFt) * 12;
    const startZ = (segment.a.yFt - origin.yFt) * 12;
    const pieces = wallCutPieces(
      length,
      WALL_HEIGHT_IN,
      openingsOnSegment(segment.id, features, facility),
    );
    for (const [index, piece] of pieces.entries()) {
      meshes.push({
        key: `${segment.id}-${index}`,
        position: [
          startX + dirX * piece.alongIn,
          piece.yIn,
          startZ + dirZ * piece.alongIn,
        ],
        rotation,
        length: piece.lengthIn,
        height: piece.heightIn,
        thickness: segment.thicknessIn,
      });
    }
  }
  return (
    <>
      {meshes.map((mesh) => (
        <mesh key={mesh.key} position={mesh.position} rotation={[0, mesh.rotation, 0]}>
          <boxGeometry args={[mesh.length, mesh.height, mesh.thickness]} />
          <meshStandardMaterial color={color} roughness={0.55} />
        </mesh>
      ))}
    </>
  );
}

function PlanWalls({ origin }: { origin: { xFt: number; yFt: number } }) {
  const facility = useRackStore((s) => s.facility);
  const features = useRackStore((s) => s.buildingFeatures);
  const outline = facility.outline && facility.outline.length >= 3 ? facility.outline : null;
  const interior = facility.interiorWalls ?? [];
  if (!outline && interior.length === 0) return null;
  const exterior = exteriorWallSegments(facility);
  const inside = interiorWallSegments(facility);
  return (
    <>
      <WallRun
        segments={exterior}
        origin={origin}
        color="#c8ced6"
        facility={facility}
        features={features}
      />
      {inside.length > 0 ? (
        <WallRun
          segments={inside}
          origin={origin}
          color="#c8ced6"
          facility={facility}
          features={features}
        />
      ) : null}
    </>
  );
}

function FeatureMesh({
  feature,
  origin,
  columnHeightIn,
}: {
  feature: BuildingFeature;
  origin: { xFt: number; yFt: number };
  columnHeightIn: number;
}) {
  const metrics = featureMetrics(feature);
  const facility = useRackStore((s) => s.facility);
  const mount = featureWallMount(feature, facility);
  const xFt = mount ? mount.xFt : feature.xFt;
  const yFt = mount ? mount.yFt : feature.yFt;
  const dx = (xFt - origin.xFt) * 12;
  const dz = (yFt - origin.yFt) * 12;
  const rot = (-feature.rotation * Math.PI) / 180;
  const width = metrics.widthFt * 12;
  const doubled = feature.manDoor === "3-0-double" || feature.manDoor === "6-0-double";
  const span = mount?.depthIn ?? 6;

  if (feature.kind === "column") {
    const side = metrics.widthFt * 12;
    return (
      <group position={[dx, 0, dz]}>
        <mesh position={[0, columnHeightIn / 2, 0]}>
          <boxGeometry args={[side, columnHeightIn, side]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.25} roughness={0.4} />
        </mesh>
        <mesh position={[0, 1, 0]}>
          <boxGeometry args={[side + 4, 2, side + 4]} />
          <meshStandardMaterial color="#64748b" metalness={0.5} roughness={0.4} />
        </mesh>
      </group>
    );
  }

  if (feature.kind === "dock_door") {
    const height = 120;
    const slatCount = 8;
    const slatH = 10;
    const step = (height - 18) / slatCount;
    return (
      <group position={[dx, 0, dz]} rotation={[0, rot, 0]}>
        <mesh position={[-width / 2, height / 2, 0]}>
          <boxGeometry args={[4, height, span]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        <mesh position={[width / 2, height / 2, 0]}>
          <boxGeometry args={[4, height, span]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        <mesh position={[0, height - 3, 0]}>
          <boxGeometry args={[width + 4, 6, span]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        {Array.from({ length: slatCount }, (_, i) => (
          <mesh key={i} position={[0, 6 + i * step + slatH / 2, 0]}>
            <boxGeometry args={[Math.max(width - 8, 8), slatH, 3]} />
            <meshStandardMaterial
              color={i % 2 === 0 ? "#f8fafc" : "#cbd5e1"}
              roughness={0.4}
              metalness={0.05}
            />
          </mesh>
        ))}
      </group>
    );
  }

  if (feature.kind === "man_door") {
    const height = 84;
    return (
      <group position={[dx, 0, dz]} rotation={[0, rot, 0]}>
        <mesh position={[-width / 2, height / 2, 0]}>
          <boxGeometry args={[2.5, height + 4, span]} />
          <meshStandardMaterial color="#57534e" roughness={0.55} />
        </mesh>
        <mesh position={[width / 2, height / 2, 0]}>
          <boxGeometry args={[2.5, height + 4, span]} />
          <meshStandardMaterial color="#57534e" roughness={0.55} />
        </mesh>
        <mesh position={[0, height, 0]}>
          <boxGeometry args={[width, 3, span]} />
          <meshStandardMaterial color="#57534e" roughness={0.55} />
        </mesh>
        <mesh position={[doubled ? -width / 4 : 0, 40, 0]}>
          <boxGeometry args={[doubled ? width / 2 - 2 : width - 3, 76, 3]} />
          <meshStandardMaterial color="#f5f5f4" roughness={0.62} />
        </mesh>
        {doubled ? (
          <mesh position={[width / 4, 40, 0]}>
            <boxGeometry args={[width / 2 - 2, 76, 3]} />
            <meshStandardMaterial color="#e7e5e4" roughness={0.62} />
          </mesh>
        ) : null}
        {(mount ? [span / 2 + 0.7, -(span / 2 + 0.7)] : [2]).map((handleZ) => (
          <mesh key={handleZ} position={[width * 0.28, 40, handleZ]}>
            <boxGeometry args={[1.5, 7, 1.5]} />
            <meshStandardMaterial color="#78716c" metalness={0.45} roughness={0.35} />
          </mesh>
        ))}
      </group>
    );
  }

  if (feature.kind === "elec_panel") {
    const faceZ = span / 2 - 0.3;
    return (
      <group position={[dx, 60, dz]} rotation={[0, rot, 0]}>
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[width, 48, span]} />
          <meshStandardMaterial color="#d1d5db" metalness={0.12} roughness={0.55} />
        </mesh>
        {(mount ? [faceZ, -faceZ] : [3.2]).map((z) => (
          <mesh key={z} position={[0, 0, z]}>
            <boxGeometry args={[Math.max(width * 0.72, 4), 28, 0.6]} />
            <meshStandardMaterial color="#4b5563" metalness={0.2} roughness={0.45} />
          </mesh>
        ))}
      </group>
    );
  }

  return (
    <group position={[dx, 0, dz]} rotation={[0, rot, 0]}>
      <mesh position={[0, 72, 0]}>
        <cylinderGeometry args={[4, 4, 144, 12]} />
        <meshStandardMaterial color="#dc2626" roughness={0.38} metalness={0.2} />
      </mesh>
      <mesh position={[0, 78, 6]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[1.8, 1.8, 12, 10]} />
        <meshStandardMaterial color="#b91c1c" metalness={0.3} roughness={0.4} />
      </mesh>
      <mesh position={[0, 78, 12]}>
        <torusGeometry args={[9, 1.8, 8, 20]} />
        <meshStandardMaterial color="#991b1b" metalness={0.35} roughness={0.4} />
      </mesh>
    </group>
  );
}

type CylinderItem = {
  position: [number, number, number];
  radius: number;
  height: number;
};

function InstancedCylinders({ items, color }: { items: CylinderItem[]; color: string }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((item, i) => {
      _dummy.position.set(...item.position);
      _dummy.scale.set(item.radius * 2, item.height, item.radius * 2);
      _dummy.quaternion.identity();
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [invalidate, items]);
  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]}>
      <cylinderGeometry args={[0.5, 0.5, 1, 10]} />
      <meshStandardMaterial color={color} roughness={0.35} metalness={0.65} />
    </instancedMesh>
  );
}

/**
 * Procedural chain-link diamond mesh. One 128px tile holds 8 diamonds
 * across; panels repeat it so each diamond reads ~2 in, like real fabric.
 * Lines are opaque on transparency and cut with alphaTest, so panels sort
 * like solid geometry and stay cheap on phones.
 */
function makeChainLinkTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.strokeStyle = "#dbe7f0";
    ctx.lineWidth = 5;
    const step = size / 4;
    for (let i = -size; i <= size * 2; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function FabricPanel({
  lengthIn,
  heightIn,
  baseTexture,
}: {
  lengthIn: number;
  heightIn: number;
  baseTexture: THREE.CanvasTexture;
}) {
  const texture = useMemo(() => {
    const clone = baseTexture.clone();
    clone.needsUpdate = true;
    // Stylized ~6 in diamonds: true 2 in mesh is subpixel at studio zoom
    // and the fence disappears. Tile = 8 diamonds across.
    clone.repeat.set(Math.max(0.25, lengthIn / 48), Math.max(0.25, heightIn / 48));
    return clone;
  }, [baseTexture, lengthIn, heightIn]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[0, heightIn / 2 + 1, 0]}>
      {/* Faint backing tint so the fabric reads at a distance; the diamond
          mesh above it carries the chain-link look up close. */}
      <mesh>
        <planeGeometry args={[lengthIn, heightIn]} />
        <meshBasicMaterial
          color="#8fb0c4"
          transparent
          opacity={0.08}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh>
        <planeGeometry args={[lengthIn, heightIn]} />
        <meshStandardMaterial
          map={texture}
        color="#5f7c92"
        transparent
        alphaTest={0.04}
        side={THREE.DoubleSide}
          roughness={0.4}
          metalness={0.55}
        />
      </mesh>
    </group>
  );
}

function GateLeaf({
  hinge,
  rotationY,
  leafIn,
  heightIn,
  baseTexture,
}: {
  hinge: [number, number, number];
  rotationY: number;
  leafIn: number;
  heightIn: number;
  baseTexture: THREE.CanvasTexture;
}) {
  const frame = "#8fa3b5";
  const diagLen = Math.hypot(leafIn - 3, heightIn - 8);
  const diagAngle = Math.atan2(heightIn - 8, leafIn - 3);
  return (
    <group position={hinge} rotation={[0, rotationY, 0]}>
      <mesh position={[leafIn / 2, heightIn - 1, 0]}>
        <boxGeometry args={[leafIn, 1.7, 1.7]} />
        <meshStandardMaterial color={frame} roughness={0.35} metalness={0.65} />
      </mesh>
      <mesh position={[leafIn / 2, 3, 0]}>
        <boxGeometry args={[leafIn, 1.7, 1.7]} />
        <meshStandardMaterial color={frame} roughness={0.35} metalness={0.65} />
      </mesh>
      {[1, leafIn - 1].map((x) => (
        <mesh key={x} position={[x, heightIn / 2 + 1, 0]}>
          <boxGeometry args={[1.7, heightIn, 1.7]} />
          <meshStandardMaterial color={frame} roughness={0.35} metalness={0.65} />
        </mesh>
      ))}
      <mesh position={[leafIn / 2, heightIn / 2 + 1, 0]} rotation={[0, 0, diagAngle]}>
        <boxGeometry args={[diagLen, 1.1, 1.1]} />
        <meshStandardMaterial color={frame} roughness={0.35} metalness={0.65} />
      </mesh>
      <group position={[leafIn / 2, 0, 0]}>
        <FabricPanel lengthIn={leafIn - 2} heightIn={heightIn - 5} baseTexture={baseTexture} />
      </group>
    </group>
  );
}

/**
 * Chain-link fences + gates from the floor plan: instanced posts at the
 * computed layout positions (line <=10 ft OC, terminal/gate heavier),
 * diamond-mesh fabric panels and top rail per solid span, gate leaves
 * swung open ~60 degrees like the plan/PDF drawing.
 */
function ChainLinkFences({ origin }: { origin: { xFt: number; yFt: number } }) {
  const fences = useRackStore((s) => s.facility.chainLinkFences) ?? NO_FENCES;
  const baseTexture = useMemo(
    () => (typeof document === "undefined" ? null : makeChainLinkTexture()),
    [],
  );
  useEffect(() => () => baseTexture?.dispose(), [baseTexture]);

  const built = useMemo(() => {
    const posts: CylinderItem[] = [];
    const rails: BoxItem[] = [];
    const panels: Array<{
      key: string;
      position: [number, number, number];
      rotation: number;
      lengthIn: number;
      heightIn: number;
    }> = [];
    const leaves: Array<{
      key: string;
      hinge: [number, number, number];
      rotationY: number;
      leafIn: number;
      heightIn: number;
    }> = [];
    const toIn = (p: { xFt: number; yFt: number }): [number, number] => [
      (p.xFt - origin.xFt) * 12,
      (p.yFt - origin.yFt) * 12,
    ];
    for (const fence of fences) {
      const heightIn = normalizeFenceHeight(fence.heightFt) * 12;
      const layout = fenceLayout(fence.points, fence.gates ?? []);
      for (const post of layout.posts) {
        const [x, z] = toIn(post.point);
        posts.push({
          position: [x, (heightIn + 3) / 2, z],
          radius: post.kind === "line" ? 1.05 : post.kind === "gate" ? 1.75 : 1.55,
          height: heightIn + 3,
        });
      }
      for (const [index, span] of fenceFabricSpans(fence).entries()) {
        const [x1, z1] = toIn(span.a);
        const [x2, z2] = toIn(span.b);
        panels.push({
          key: `${fence.id}-span-${index}`,
          position: [(x1 + x2) / 2, 0, (z1 + z2) / 2],
          rotation: -span.angleRad,
          lengthIn: span.lengthFt * 12,
          heightIn: heightIn - 2,
        });
        rails.push(braceItem([x1, heightIn - 0.8, z1], [x2, heightIn - 0.8, z2], 1.5));
      }
      for (const gate of resolvedGates(fence)) {
        const swing = (60 * Math.PI) / 180;
        const leafDefs =
          gate.widthFt >= 10
            ? [
                { hinge: gate.a, leafFt: gate.openingFt / 2, dir: 1 },
                { hinge: gate.b, leafFt: gate.openingFt / 2, dir: -1 },
              ]
            : [{ hinge: gate.a, leafFt: gate.openingFt, dir: 1 }];
        for (const [index, leaf] of leafDefs.entries()) {
          const closedAngle = leaf.dir > 0 ? gate.angleRad : gate.angleRad + Math.PI;
          const openAngle = closedAngle - leaf.dir * swing;
          const [hx, hz] = toIn(leaf.hinge);
          leaves.push({
            key: `${fence.id}-${gate.gate.id}-${index}`,
            hinge: [hx, 0, hz],
            rotationY: -openAngle,
            leafIn: leaf.leafFt * 12,
            heightIn: heightIn - 4,
          });
        }
      }
    }
    return { posts, rails, panels, leaves };
  }, [fences, origin.xFt, origin.yFt]);

  if (fences.length === 0 || !baseTexture) return null;
  return (
    <group>
      <InstancedCylinders items={built.posts} color="#93a5b5" />
      <InstancedBoxes items={built.rails} color="#a9bccb" roughness={0.35} metalness={0.65} />
      {built.panels.map((panel) => (
        <group key={panel.key} position={panel.position} rotation={[0, panel.rotation, 0]}>
          <FabricPanel
            lengthIn={panel.lengthIn}
            heightIn={panel.heightIn}
            baseTexture={baseTexture}
          />
        </group>
      ))}
      {built.leaves.map(({ key, ...leaf }) => (
        <GateLeaf key={key} {...leaf} baseTexture={baseTexture} />
      ))}
    </group>
  );
}

function Scene({
  isolate,
  onRowClick,
}: {
  isolate: boolean;
  onRowClick: (groupIndex: number, rowIndex: number) => void;
}) {
  const groups = useRackStore((s) => s.groups);
  const selectedItems = useRackStore((s) => s.selectedItems);
  const selectedKeys = useMemo(() => selectedRackRowKeys(selectedItems), [selectedItems]);
  const hasSelection = selectedKeys.size > 0;
  const safety = useRackStore((s) => s.safetyElements);
  const features = useRackStore((s) => s.buildingFeatures);
  const showPallets = useRackStore((s) => s.showPallets);
  const visible = groups.filter((g) => g.visibleInFloorPlan !== false);
  const origin = { xFt: 0, yFt: 0, rotation: 0 };
  const columnHeightIn = Math.max(288, ...groups.map((group) => group.uprightHeight || 0));

  return (
    <>
      {visible.map((group) =>
        group.rowLayouts.map((row, rIdx) => {
          const groupIndex = groups.indexOf(group);
          const highlight: RowHighlight = !hasSelection
            ? "none"
            : selectedKeys.has(rackRowKey(groupIndex, rIdx))
              ? "selected"
              : "dimmed";
          // Isolate hides unselected rows entirely; walls/features stay so
          // the group keeps its place in the building.
          if (isolate && highlight === "dimmed") return null;
          const { lengthFt, depthFt } = rowFootprint(group, rIdx);
          const dx = (row.xFt + lengthFt / 2 - origin.xFt) * 12;
          const dz = (row.yFt + depthFt / 2 - origin.yFt) * 12;
          return (
            <group
              key={`${group.id}-${row.id}-${rIdx}`}
              position={[dx, 0, dz]}
              rotation={[0, (-row.rotation * Math.PI) / 180, 0]}
              onClick={(event) => {
                // A click, not an orbit drag: R3F reports how far the
                // pointer moved between press and release.
                if (event.button !== 0 || event.delta > 8) return;
                event.stopPropagation();
                onRowClick(groupIndex, rIdx);
              }}
              onPointerOver={(event) => {
                event.stopPropagation();
                document.body.style.cursor = "pointer";
              }}
              onPointerOut={() => {
                document.body.style.cursor = "";
              }}
            >
              <RackRow group={group} rowIndex={rIdx} showPallets={showPallets} highlight={highlight} />
            </group>
          );
        }),
      )}
      {safety.map((el) => (
        <SafetyMesh key={el.id} el={el} origin={origin} />
      ))}
      {features.map((feature) => (
        <FeatureMesh
          key={feature.id}
          feature={feature}
          origin={origin}
          columnHeightIn={columnHeightIn}
        />
      ))}
      <PlanWalls origin={origin} />
      <ChainLinkFences origin={origin} />
    </>
  );
}

function CameraRig({
  resetKey,
  focusKey,
  clickedRowSignature,
}: {
  resetKey: number;
  focusKey: number;
  /** Signature of a row just picked by clicking it in 3D, if any. */
  clickedRowSignature: { current: string | null };
}) {
  const facility = useRackStore((s) => s.facility);
  const viewReset = useRackStore((s) => s.viewReset);
  const groups = useRackStore((s) => s.groups);
  const selectedItems = useRackStore((s) => s.selectedItems);
  const { camera, controls, invalidate, size } = useThree();
  const bounds = useMemo(
    () => selectionBoundsIn(groups, selectedItems),
    [groups, selectedItems],
  );
  const signature = useMemo(
    () => [...selectedRackRowKeys(selectedItems)].sort().join(","),
    [selectedItems],
  );
  const framedSignature = useRef<string | null>(null);
  const framedFocusKey = useRef(0);
  const homeReset = useRef({ resetKey, viewReset });

  const applyView = (view: {
    position: [number, number, number];
    target: [number, number, number];
  }) => {
    camera.position.set(view.position[0], view.position[1], view.position[2]);
    camera.lookAt(view.target[0], view.target[1], view.target[2]);
    const perspective = camera as THREE.PerspectiveCamera;
    const reach = Math.hypot(
      view.position[0] - view.target[0],
      view.position[1] - view.target[1],
      view.position[2] - view.target[2],
    );
    perspective.far = Math.max(20000, reach * 6);
    perspective.updateProjectionMatrix();
    const ctrl = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null;
    if (ctrl?.target) {
      ctrl.target.set(view.target[0], view.target[1], view.target[2]);
      ctrl.update?.();
    }
    invalidate();
  };

  // Mount, facility change, Reset view, and resize land on a framing: the
  // selected rows when a selection exists (so arriving in 3D with a group
  // picked shows that group), the whole building after an explicit reset.
  useLayoutEffect(() => {
    const aspect = size.height > 0 ? size.width / size.height : 1.6;
    const resetPressed =
      homeReset.current.resetKey !== resetKey || homeReset.current.viewReset !== viewReset;
    homeReset.current = { resetKey, viewReset };
    if (bounds && !resetPressed) {
      applyView(focusCameraForBounds(bounds, aspect, 40));
      framedSignature.current = signature;
    } else {
      applyView(studioCamera(facility, aspect, 40));
      framedSignature.current = signature;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, controls, facility, invalidate, resetKey, size.height, size.width, viewReset]);

  // Cycling groups while in 3D glides the camera to frame the newly
  // selected rows. Grabbing the view cancels the glide. Clicking a row in
  // 3D is the exception: the camera stays put so rows can be clicked one
  // after another to inspect their specs; Focus selected rows still frames
  // the clicked row on demand.
  useEffect(() => {
    if (!bounds) return;
    if (clickedRowSignature.current === signature) {
      clickedRowSignature.current = null;
      framedSignature.current = signature;
      framedFocusKey.current = focusKey;
      return;
    }
    if (framedSignature.current === signature && framedFocusKey.current === focusKey) return;
    framedSignature.current = signature;
    framedFocusKey.current = focusKey;
    const aspect = size.height > 0 ? size.width / size.height : 1.6;
    const view = focusCameraForBounds(bounds, aspect, 40);
    const ctrl = controls as unknown as {
      target?: THREE.Vector3;
      update?: () => void;
      addEventListener?: (type: string, fn: () => void) => void;
      removeEventListener?: (type: string, fn: () => void) => void;
    } | null;
    const fromPos = camera.position.clone();
    const fromTarget = ctrl?.target?.clone() ?? new THREE.Vector3(...view.target);
    const toPos = new THREE.Vector3(...view.position);
    const toTarget = new THREE.Vector3(...view.target);
    let raf = 0;
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
    ctrl?.addEventListener?.("start", cancel);
    const start = performance.now();
    const duration = 650;
    const step = (now: number) => {
      if (cancelled) return;
      const t = Math.min(1, (now - start) / duration);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      camera.position.lerpVectors(fromPos, toPos, ease);
      if (ctrl?.target) {
        ctrl.target.lerpVectors(fromTarget, toTarget, ease);
        ctrl.update?.();
      } else {
        camera.lookAt(toTarget);
      }
      invalidate();
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancel();
      ctrl?.removeEventListener?.("start", cancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, focusKey]);

  return null;
}

/** Stop the WebGL loop while the tab is in the background. Demand mode resumes on return. */
function PauseWhenHidden() {
  const set = useThree((s) => s.set);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        set({ frameloop: "never" });
        return;
      }
      set({ frameloop: "demand" });
      invalidate();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [invalidate, set]);
  return null;
}

/** Keep a two-finger pan from scrolling or zooming the page behind the studio. */
function BlockBrowserGestures() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const block = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    const el = gl.domElement;
    el.style.touchAction = "none";
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, [gl]);
  return null;
}

function isPhoneWebgl(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    window.matchMedia("(max-width: 900px)").matches
  );
}

function webglPixelRatio(): [number, number] {
  return isPhoneWebgl() ? [1, 1.5] : [1, 2];
}

export function ThreeView() {
  const autoRotate = useRackStore((s) => s.autoRotate);
  const showPallets = useRackStore((s) => s.showPallets);
  const setAutoRotate = useRackStore((s) => s.setAutoRotate);
  const setShowPallets = useRackStore((s) => s.setShowPallets);
  const clearSelection = useRackStore((s) => s.clearSelection);
  const selectRackRow = useRackStore((s) => s.selectRackRow);
  const group = useActiveGroup();
  const groups = useRackStore((s) => s.groups);
  const selectedItems = useRackStore((s) => s.selectedItems);
  const [resetKey, setResetKey] = useState(0);
  const [focusKey, setFocusKey] = useState(0);
  const [isolate, setIsolate] = useState(false);
  const clickedRowSignature = useRef<string | null>(null);
  const selectedKeys = selectedRackRowKeys(selectedItems);
  const selectedRows = selectedKeys.size;
  // Single click on a row: highlight just it and move the group selector
  // (and configuration specs) to its group, without moving the camera.
  const handleRowClick = (groupIndex: number, rowIndex: number) => {
    const signature = rackRowKey(groupIndex, rowIndex);
    // Only mark a signature change for the camera to skip; re-clicking the
    // already-selected row changes nothing the camera would react to.
    if (!(selectedKeys.size === 1 && selectedKeys.has(signature))) {
      clickedRowSignature.current = signature;
    }
    selectRackRow(groupIndex, rowIndex);
  };
  const wholeGroup = wholeGroupSelection(groups, selectedItems);
  const selectionLabel =
    selectedRows === 0
      ? "no rows selected"
      : wholeGroup
        ? `${wholeGroup.id} · all ${selectedRows} rows highlighted`
        : `${selectedRows} row${selectedRows === 1 ? "" : "s"} highlighted`;

  return (
    <div className="relative min-h-0 flex-1 touch-none bg-paper">
      <Canvas
        className="touch-none"
        frameloop="demand"
        dpr={webglPixelRatio()}
        camera={{ fov: 40, near: 0.1, far: 8000, position: [-220, 90, 160] }}
        gl={{ antialias: !isPhoneWebgl(), alpha: false }}
        onCreated={({ gl }) => {
          gl.setClearColor("#e8eef4");
        }}
      >
        <color attach="background" args={["#e8eef4"]} />
        <hemisphereLight args={["#f8fafc", "#94a3b8", 0.55]} />
        <ambientLight intensity={0.55} />
        <directionalLight position={[220, 420, 280]} intensity={0.95} />
        <directionalLight position={[-180, 180, -120]} intensity={0.32} />
        <directionalLight position={[40, 120, -200]} intensity={0.22} />
        <gridHelper args={[2400, 80, "#94a3b8", "#cbd5e1"]} />
        <Scene isolate={isolate} onRowClick={handleRowClick} />
        <OrbitControls
          makeDefault
          enableDamping
          enablePan
          dampingFactor={0.08}
          autoRotate={autoRotate}
          autoRotateSpeed={0.6}
          minDistance={60}
          maxDistance={40000}
          touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }}
        />
        <BlockBrowserGestures />
        <PauseWhenHidden />
        <CameraRig
          resetKey={resetKey}
          focusKey={focusKey}
          clickedRowSignature={clickedRowSignature}
        />
      </Canvas>
      <div className="no-print absolute top-4 left-4 max-w-[min(100%-2rem,20rem)] rounded-xl border border-border bg-background/92 p-3 text-xs shadow-xl">
        <div className="font-semibold">3D camera</div>
        <p className="mt-1 text-muted">
          Drag to orbit · scroll or pinch to zoom · two fingers pan · click a row to select it
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setShowPallets(!showPallets)}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-2 font-semibold text-accent-foreground"
          >
            {showPallets ? <Box className="size-3" /> : <PackageOpen className="size-3" />}
            Pallets {showPallets ? "on" : "off"}
          </button>
          <button
            type="button"
            onClick={() => setAutoRotate(!autoRotate)}
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-2 hover:bg-surface-elevated"
          >
            Auto-rotate {autoRotate ? "on" : "off"}
          </button>
          <button
            type="button"
            onClick={() => setResetKey((n) => n + 1)}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2 hover:bg-surface-elevated"
          >
            <RotateCcw className="size-3" />
            Reset view
          </button>
          <button
            type="button"
            onClick={() => setFocusKey((n) => n + 1)}
            disabled={selectedRows === 0}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2 hover:bg-surface-elevated disabled:opacity-40"
          >
            <Crosshair className="size-3" />
            Focus selected rows
          </button>
          <button
            type="button"
            onClick={() => setIsolate(!isolate)}
            aria-pressed={isolate}
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-2 hover:bg-surface-elevated"
          >
            Isolate selected {isolate ? "on" : "off"}
          </button>
          <button
            type="button"
            onClick={() => {
              clearSelection();
              setIsolate(false);
              setResetKey((n) => n + 1);
            }}
            disabled={selectedRows === 0}
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-2 font-semibold hover:bg-surface-elevated disabled:opacity-40"
          >
            Clear highlight
          </button>
        </div>
        <p className="mt-2 text-muted">
          {group.id} · {selectionLabel}
          {isolate && selectedRows > 0 ? " · other rows hidden" : ""} ·{" "}
          {showPallets ? "hide pallets to see wire decks" : "wire decks visible"}
        </p>
      </div>
    </div>
  );
}

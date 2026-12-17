/**
 * Stage 5 — Majority Voting, Integrity Verification & Packet Assembly
 */

import type { CellDecodedOutput, StageResult } from '../../spec/types';
import type { AssemblyOutput, AssemblyStage } from '../types';

export const majorityAssemblyStage: AssemblyStage = {
  id: 'majority-assembly',
  label: '[v1.0 Standard] Majority Voting + Integrity Check',

  run(
    cells,
    momentOutput,
    colorOutput,
    frameMapper,
    externalKBlocks
  ): StageResult<AssemblyOutput> {
    const t0 = performance.now();
    const headerCells = cells.filter((c) => c.role === 'header');
    const payloadCells = cells.filter((c) => c.role === 'payload');

    const decodedCells = new Map<number, CellDecodedOutput>();
    for (const cell of cells) {
      const mom = momentOutput.moments.get(cell.index);
      const col = colorOutput.colors.get(cell.index);
      if (!mom || !col) continue;

      const combinedConf =
        mom.confidence === 0 ? 0 : (mom.confidence + col.confidence) * 0.5;

      decodedCells.set(cell.index, {
        cell,
        angleBits: mom.angleBits,
        outerBits: col.outerBits,
        innerBits: col.innerBits,
        momentConfidence: mom.confidence,
        colorConfidence: col.confidence,
        confidence: combinedConf,
        centroidX: mom.centroidX,
        centroidY: mom.centroidY,
      });
    }

    const res = frameMapper.decodeFromCells(
      decodedCells,
      headerCells,
      payloadCells,
      externalKBlocks
    );

    return {
      ok: res.ok,
      data: {
        packet: res.packet,
        integrityOk: res.integrityOk,
        decodedCells,
        diagnostics: res.diagnostics,
      },
      fallbackUsed: !res.ok,
      fallbackReason: res.reason,
      metrics: {
        durationMs: performance.now() - t0,
        details: {
          integrityOk: res.integrityOk,
          seedId: res.packet?.seedId ?? res.diagnostics?.decodedSeedId ?? -1,
          kBlocks: res.packet?.kBlocks ?? res.diagnostics?.decodedKBlocks ?? -1,
          receivedTag: res.diagnostics?.receivedTagHex ?? '-',
          computedTag: res.diagnostics?.computedTagHex ?? '-',
        },
      },
    };
  },
};

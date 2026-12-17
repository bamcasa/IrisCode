import { describe, expect, it } from 'vitest';
import { PipelineLogger } from '@core/diagnostics/logger';
import { buildHexGrid, partitionHexGrid } from '@core/physical/hexGrid';
import { encodeDroplet } from '@core/transport/fountainEncoder';
import { createV1StandardMapper } from '@core/transport/frameMapper/repetitionMapper';
import { crc16CcittCodec } from '@core/transport/integrity/crc16ccitt';
import { encodeUtf8, packBytesToBlocks } from '@core/transport/wireFormat';
import type { CellDecodedOutput, FrameBuffer } from '@core/spec/types';
import { PRESET_CONFIGS } from '@pipeline/presets';
import { RxPipeline } from '@pipeline/rxPipeline';

describe('Diagnostic Logger & Stage 5 Diagnostics', () => {
  it('records, trims ring buffer, and exports text/JSON logs', () => {
    const logger = new PipelineLogger({ maxEntries: 3 });
    logger.log('info', 'SYSTEM', 'msg1');
    logger.log('warn', 'STAGE3', 'msg2', { lowConf: 2 }, 10);
    logger.log('error', 'STAGE5', 'msg3', { rxTag: '0x1234' }, 11);
    logger.log('info', 'FOUNTAIN', 'msg4', undefined, 12);

    const entries = logger.getEntries();
    expect(entries).toHaveLength(3);
    expect(entries[0].message).toBe('msg2');
    expect(entries[2].message).toBe('msg4');
    expect(logger.exportText()).toContain('[STAGE5] #tick=11 msg3');
    expect(JSON.parse(logger.exportJson())).toHaveLength(3);

    logger.clear();
    expect(logger.getEntries()).toHaveLength(0);
  });

  it('captures detailed Stage 5 diagnostics when CRC mismatches', () => {
    const cells = buildHexGrid(7, 14.5, { x: 220, y: 220 });
    const parts = partitionHexGrid(cells);
    const mapper = createV1StandardMapper(crc16CcittCodec);
    const chunks = packBytesToBlocks(encodeUtf8('Diagnostic Test Payload'));
    const pkt = encodeDroplet(chunks, 15, crc16CcittCodec);
    const symMap = mapper.encodeToCells(pkt, parts.header, parts.payload);

    // Build decoded map and corrupt all repetitions of byte 0 high nibble
    const decMap = new Map<number, CellDecodedOutput>();
    for (const [idx, sym] of symMap.entries()) {
      decMap.set(idx, {
        cell: cells[idx],
        angleBits: sym.angleBits,
        outerBits: sym.outerBits,
        innerBits: sym.innerBits,
        momentConfidence: 1,
        colorConfidence: 1,
        confidence: 1,
        centroidX: 1,
        centroidY: 0,
      });
    }

    for (let i = 0; i < parts.payload.length; i += 24) {
      const c = parts.payload[i];
      const orig = decMap.get(c.index)!;
      decMap.set(c.index, {
        ...orig,
        angleBits: (orig.angleBits + 3) % 8,
      });
    }

    const res = mapper.decodeFromCells(decMap, parts.header, parts.payload);
    expect(res.ok).toBe(false);
    expect(res.diagnostics).toBeDefined();
    expect(res.diagnostics!.decodedSeedId).toBe(15);
    expect(res.diagnostics!.decodedKBlocks).toBe(chunks.length);
    expect(res.diagnostics!.receivedTagHex).not.toBe(
      res.diagnostics!.computedTagHex
    );
    expect(res.diagnostics!.headerValidCells).toBe(18);
  });

  it('RxPipeline logs STAGE5 error with txDiff on blank frame', () => {
    const logger = new PipelineLogger();
    const rx = new RxPipeline(PRESET_CONFIGS['standard-v1'].selection, 0, logger);
    const blank: FrameBuffer = {
      width: 440,
      height: 440,
      data: new Uint8ClampedArray(440 * 440 * 4),
    };
    const fakeTxPkt = {
      seedId: 7,
      kBlocks: 3,
      payload: new Uint8Array(12),
      integrityTag: 0x1234,
    };

    rx.processFrame(blank, 99, fakeTxPkt);
    const s5Err = logger
      .getEntries()
      .find((e) => e.category === 'STAGE5' && e.level === 'error');
    expect(s5Err).toBeDefined();
    expect(s5Err!.frameTick).toBe(99);
    expect(s5Err!.details?.txDiff).toBeDefined();
  });
});

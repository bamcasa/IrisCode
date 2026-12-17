import { renderIrisFrame, type Canvas2DLike } from '../core/physical/glyphRenderer';
import { angleBitsToRadians } from '../core/physical/symbolModulator';
import { BYTES_PER_DROPLET, MAX_SEED_ID } from '../core/spec/constants';
import type { AnimatedCellState, DropletPacket } from '../core/spec/types';
import { encodeDroplet } from '../core/transport/fountainEncoder';
import { encodeUtf8, packBytesToBlocks } from '../core/transport/wireFormat';
import { resolveModules, type AlgorithmSelection, type ResolvedModules } from './presets';

export interface TxSnapshot {
  readonly seedId: number;
  readonly kBlocks: number;
  readonly payloadBytes: number;
  readonly payloadCellCount: number;
  readonly frameTick: number;
  readonly lastPacket: DropletPacket | null;
}

export class TxPipeline {
  private modules: ResolvedModules;
  private chunks: Uint8Array[] = [];
  private payloadByteLength = 0;
  private currentSeed = 0;
  private frameTick = 0;
  private lastPacket: DropletPacket | null = null;
  private cellStates = new Map<number, AnimatedCellState>();

  constructor(selection: AlgorithmSelection, initialMessage: string) {
    this.modules = resolveModules(selection);
    this.setMessage(initialMessage);
  }

  updateSelection(selection: AlgorithmSelection): void {
    this.modules = resolveModules(selection);
    this.cellStates.clear();
    this.currentSeed = 0;
    this.stepFrame();
  }

  setMessage(text: string): void {
    const raw = encodeUtf8(text || 'IrisCode');
    this.payloadByteLength = raw.length;
    this.chunks = packBytesToBlocks(raw, BYTES_PER_DROPLET);
    this.currentSeed = 0;
    this.frameTick = 0;
    this.cellStates.clear();
    this.stepFrame();
  }

  stepFrame(): DropletPacket {
    this.currentSeed = (this.currentSeed % MAX_SEED_ID) + 1;
    this.frameTick++;

    const packet = encodeDroplet(
      this.chunks,
      this.currentSeed,
      this.modules.integrityCodec,
      BYTES_PER_DROPLET
    );
    this.lastPacket = packet;

    const { header, payload, ecc } = this.modules.partitions;
    const symbolMap = this.modules.frameMapper.encodeToCells(
      packet,
      header,
      payload,
      ecc
    );

    for (const [idx, sym] of symbolMap.entries()) {
      const prev = this.cellStates.get(idx);
      const targetAngle = angleBitsToRadians(sym.angleBits);
      this.cellStates.set(idx, {
        ...sym,
        prevAngle: prev ? prev.targetAngle : targetAngle,
        targetAngle,
      });
    }

    return packet;
  }

  render(ctx: Canvas2DLike, interpAlpha = 1.0): void {
    const { profile, partitions } = this.modules;
    renderIrisFrame(ctx, {
      canvasSize: profile.canvasSize,
      center: { x: profile.canvasSize / 2, y: profile.canvasSize / 2 },
      maxRing: profile.maxRing,
      cellRadius: profile.cellRadius,
      cells: partitions.all,
      cellStates: this.cellStates,
      interpAlpha,
      frameTick: this.frameTick,
    });
  }

  getSnapshot(): TxSnapshot {
    return {
      seedId: this.currentSeed,
      kBlocks: this.chunks.length,
      payloadBytes: this.payloadByteLength,
      payloadCellCount: this.modules.partitions.payload.length,
      frameTick: this.frameTick,
      lastPacket: this.lastPacket,
    };
  }

  getModules(): ResolvedModules {
    return this.modules;
  }
}

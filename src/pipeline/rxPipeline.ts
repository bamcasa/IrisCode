import { PipelineLogger, type LogEntry } from '../core/diagnostics/logger';
import { BYTES_PER_DROPLET } from '../core/spec/constants';
import type {
  DecoderState,
  DropletPacket,
  FrameBuffer,
  StageResult,
} from '../core/spec/types';
import {
  createDecoderState,
  extractDecodedText,
  insertDroplet,
} from '../core/transport/gaussianDecoder';
import { estimateBlackLevelOffset } from '../core/vision/stage4-color/blackLevel';
import type {
  AssemblyOutput,
  ColorOutput,
  MomentOutput,
  RegistrationOutput,
  ShutterOutput,
} from '../core/vision/types';
import {
  resolveModules,
  type AlgorithmSelection,
  type ResolvedModules,
} from './presets';

export interface RxStageTrace {
  readonly stage1: StageResult<RegistrationOutput>;
  readonly stage2?: StageResult<ShutterOutput>;
  readonly stage3?: StageResult<MomentOutput>;
  readonly stage4?: StageResult<ColorOutput>;
  readonly stage5?: StageResult<AssemblyOutput>;
  readonly totalMs: number;
}

export interface RxSnapshot {
  readonly decoderState: DecoderState;
  readonly decodedText: string | null;
  readonly lastTrace: RxStageTrace | null;
  readonly logs: readonly LogEntry[];
}

function diffExpectedPacket(
  expected: DropletPacket,
  actual: DropletPacket | null,
  decodedSeedId?: number,
  decodedKBlocks?: number
): Record<string, unknown> {
  const actualSeed = actual?.seedId ?? decodedSeedId ?? -1;
  const actualK = actual?.kBlocks ?? decodedKBlocks ?? -1;
  const mismatchedBytes: number[] = [];

  if (actual) {
    for (let i = 0; i < expected.payload.length; i++) {
      if (expected.payload[i] !== actual.payload[i]) {
        mismatchedBytes.push(i);
      }
    }
  }

  return {
    txSeed: expected.seedId,
    rxSeed: actualSeed,
    seedMatch: expected.seedId === actualSeed,
    txK: expected.kBlocks,
    rxK: actualK,
    kMatch: expected.kBlocks === actualK,
    mismatchedPayloadBytes: actual ? mismatchedBytes : 'no-payload',
    mismatchedByteCount: actual ? mismatchedBytes.length : -1,
  };
}

export class RxPipeline {
  private modules: ResolvedModules;
  private decoderState: DecoderState;
  private decodedText: string | null = null;
  private prevFrame: FrameBuffer | null = null;
  private lastTrace: RxStageTrace | null = null;
  private externalKBlocks: number;
  private readonly logger: PipelineLogger;

  constructor(
    selection: AlgorithmSelection,
    externalKBlocks = 0,
    logger?: PipelineLogger
  ) {
    this.modules = resolveModules(selection);
    this.externalKBlocks = externalKBlocks;
    this.decoderState = createDecoderState(externalKBlocks, BYTES_PER_DROPLET);
    this.logger = logger ?? new PipelineLogger({ maxEntries: 300 });
    this.logger.log('info', 'SYSTEM', 'RxPipeline 초기화', {
      profile: selection.profileId,
      mapper: selection.frameMapperId,
      integrity: selection.integrityId,
      stage1: selection.registrationId,
      stage2: selection.shutterId,
      stage4: selection.colorId,
    });
  }

  getLogger(): PipelineLogger {
    return this.logger;
  }

  updateSelection(selection: AlgorithmSelection): void {
    this.modules = resolveModules(selection);
    this.logger.log('info', 'SYSTEM', '알고리즘 구성 변경', {
      profile: selection.profileId,
      mapper: selection.frameMapperId,
      integrity: selection.integrityId,
      stage1: selection.registrationId,
      stage2: selection.shutterId,
      stage4: selection.colorId,
    });
    this.reset(this.externalKBlocks);
  }

  setExternalKBlocks(kBlocks: number): void {
    this.externalKBlocks = kBlocks;
    if (this.modules.frameMapper.id === 'legacy-baseline') {
      this.reset(kBlocks);
    }
  }

  reset(kBlocks = 0): void {
    const initialK =
      this.modules.frameMapper.id === 'legacy-baseline'
        ? this.externalKBlocks
        : kBlocks;
    this.decoderState = createDecoderState(initialK, BYTES_PER_DROPLET);
    this.decodedText = null;
    this.prevFrame = null;
    this.lastTrace = null;
    this.logger.log('info', 'SYSTEM', `디코더 상태 리셋 (initialK=${initialK})`);
  }

  processFrame(
    frame: FrameBuffer,
    frameTick?: number,
    expectedTxPacket?: DropletPacket | null
  ): RxStageTrace {
    const tStart = performance.now();
    const {
      profile,
      partitions,
      registration,
      shutter,
      moment,
      color,
      assembly,
      frameMapper,
    } = this.modules;
    const center = { x: profile.canvasSize / 2, y: profile.canvasSize / 2 };

    // Stage 1: Geometric Registration
    const s1 = registration.run(frame, partitions.all, {
      canonicalSize: profile.canvasSize,
      cellRadius: profile.cellRadius,
      center,
    });

    if (!s1.ok) {
      this.decoderState.rxDropCount++;
      this.logger.log(
        'error',
        'STAGE1',
        `기하 정합 실패: ${s1.fallbackReason ?? 'unknown'}`,
        { inliers: s1.data.inlierCount },
        frameTick
      );
      this.lastTrace = {
        stage1: s1,
        totalMs: performance.now() - tStart,
      };
      return this.lastTrace;
    }

    if (s1.fallbackUsed) {
      this.logger.log(
        'warn',
        'STAGE1',
        `기하 정합 Fallback: ${s1.fallbackReason}`,
        { inliers: s1.data.inlierCount },
        frameTick
      );
    }

    // Stage 2: Rolling Shutter Detection & Stitching
    const s2 = shutter.run(frame, this.prevFrame, s1.data.samplePoints, frameTick);
    this.prevFrame = {
      width: frame.width,
      height: frame.height,
      data: new Uint8ClampedArray(frame.data),
    };

    if (!s2.ok) {
      this.decoderState.rxDropCount++;
      this.logger.log(
        'warn',
        'STAGE2',
        `롤링 셔터 프레임 폐기: ${s2.fallbackReason}`,
        { seamY: s2.data.seamY, mismatches: s2.data.mismatchCount },
        frameTick
      );
      this.lastTrace = {
        stage1: s1,
        stage2: s2,
        totalMs: performance.now() - tStart,
      };
      return this.lastTrace;
    }

    if (s2.data.stitched) {
      this.logger.log(
        'info',
        'STAGE2',
        `시공간 봉합 적용 (seamY=${s2.data.seamY?.toFixed(1)})`,
        { mismatches: s2.data.mismatchCount },
        frameTick
      );
    }

    const alignedFrame = s2.data.frame;
    const effRadius = profile.cellRadius * s1.data.scaleFactor;
    const bullseyePt = s1.data.samplePoints[0];
    const centerPt = bullseyePt ? { x: bullseyePt.u, y: bullseyePt.v } : center;

    // Pre-estimate background glare offset from pure dark margin before Stage 3 & Stage 4
    const preGlareOffset = estimateBlackLevelOffset(
      alignedFrame,
      centerPt,
      effRadius
    );

    // Stage 3: 1st-Order Spatial Moment
    const s3 = moment.run(
      alignedFrame,
      s1.data.samplePoints,
      effRadius,
      preGlareOffset
    );
    if (s3.data.lowConfidenceCount > 0) {
      this.logger.log(
        'warn',
        'STAGE3',
        `모멘트 저신뢰도 셀 ${s3.data.lowConfidenceCount}개 (mean|C|=${s3.data.meanMagnitude.toFixed(2)})`,
        undefined,
        frameTick
      );
    }

    // Stage 4: Photometric & Dual-Tone Color Recovery
    const s4 = color.run(
      alignedFrame,
      s1.data.samplePoints,
      s3.data,
      effRadius,
      centerPt
    );
    if (s4.data.lowConfidenceCount > 0) {
      this.logger.log(
        'warn',
        'STAGE4',
        `색상 거리 초과 셀 ${s4.data.lowConfidenceCount}개 (glare=${s4.data.glareOffset.toFixed(1)}, ccm=${s4.data.ccmApplied})`,
        undefined,
        frameTick
      );
    }

    // Stage 5: Majority Voting, Integrity Check & Packet Assembly
    const s5 = assembly.run(
      partitions.all,
      s3.data,
      s4.data,
      frameMapper,
      this.externalKBlocks
    );

    if (s5.ok && s5.data.packet) {
      const pkt = s5.data.packet;
      const targetK = pkt.kBlocks > 0 ? pkt.kBlocks : this.externalKBlocks;
      const diag = s5.data.diagnostics;

      if (targetK > 0) {
        if (this.decoderState.kBlocks !== targetK) {
          this.logger.log(
            'warn',
            'FOUNTAIN',
            `K_BLOCKS 변경 감지 (${this.decoderState.kBlocks} -> ${targetK}), 가우스 행렬 재초기화`,
            { seedId: pkt.seedId },
            frameTick
          );
          const prevDrops = this.decoderState.rxDropCount;
          this.decoderState = createDecoderState(targetK, BYTES_PER_DROPLET);
          this.decoderState.rxDropCount = prevDrops;
          this.decodedText = null;
        }
        const res = insertDroplet(this.decoderState, pkt);
        if (res.solvedNow) {
          this.decodedText = extractDecodedText(this.decoderState);
          this.logger.log(
            'info',
            'FOUNTAIN',
            `전체 복원 완료! (Rank ${res.solvedCount}/${res.kBlocks}, 성공 ${this.decoderState.rxSuccessCount}, 폐기 ${this.decoderState.rxDropCount})`,
            { seedId: pkt.seedId, tag: diag?.receivedTagHex },
            frameTick
          );
        } else if (res.rankIncreased) {
          this.logger.log(
            'info',
            'STAGE5',
            `패킷 통과 Seed=#${pkt.seedId} K=${pkt.kBlocks} → Rank ${res.solvedCount}/${res.kBlocks}`,
            {
              tag: diag?.receivedTagHex,
              hdrParity: diag ? `${diag.headerParityMatches}/${diag.headerValidCells}` : undefined,
              payParity: diag ? `${diag.payloadParityMatches}/${diag.payloadValidCells}` : undefined,
            },
            frameTick
          );
        } else {
          this.logger.log(
            'debug',
            'STAGE5',
            `패킷 통과 (선형 종속/이미 복원됨) Seed=#${pkt.seedId}`,
            { tag: diag?.receivedTagHex },
            frameTick
          );
        }
      }
    } else {
      this.decoderState.rxDropCount++;
      const diag = s5.data.diagnostics;
      const details: Record<string, unknown> = {
        reason: s5.fallbackReason,
        rxSeed: diag?.decodedSeedId,
        rxK: diag?.decodedKBlocks,
        rxTag: diag?.receivedTagHex,
        calcTag: diag?.computedTagHex,
        headerCells: diag
          ? `${diag.headerValidCells}/${diag.headerTotalCells} (parity=${diag.headerParityMatches})`
          : undefined,
        payloadCells: diag
          ? `${diag.payloadValidCells}/${diag.payloadTotalCells} (parity=${diag.payloadParityMatches})`
          : undefined,
        stage3LowConf: s3.data.lowConfidenceCount,
        stage4LowConf: s4.data.lowConfidenceCount,
        glareOffset: Number(s4.data.glareOffset.toFixed(1)),
        headerVotes: diag?.headerSlotSummary,
      };
      if (expectedTxPacket) {
        details.txDiff = diffExpectedPacket(
          expectedTxPacket,
          s5.data.packet,
          diag?.decodedSeedId,
          diag?.decodedKBlocks
        );
      }

      this.logger.log(
        'error',
        'STAGE5',
        `Stage 5 패킷 폐기: ${s5.fallbackReason ?? 'unknown'}`,
        details,
        frameTick
      );
    }

    this.lastTrace = {
      stage1: s1,
      stage2: s2,
      stage3: s3,
      stage4: s4,
      stage5: s5,
      totalMs: performance.now() - tStart,
    };
    return this.lastTrace;
  }

  getSnapshot(): RxSnapshot {
    return {
      decoderState: this.decoderState,
      decodedText: this.decodedText,
      lastTrace: this.lastTrace,
      logs: [...this.logger.getEntries()],
    };
  }

  getModules(): ResolvedModules {
    return this.modules;
  }
}

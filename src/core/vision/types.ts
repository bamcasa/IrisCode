/**
 * IrisCode Vision Decoding Pipeline — Stage Contracts (Stages 1 to 5)
 * Each stage follows: Input -> Process -> Output -> Fallback
 */

import type {
  CellColorResult,
  CellDecodedOutput,
  CellMomentResult,
  CellSamplePoint,
  DropletPacket,
  FrameBuffer,
  HexCell,
  Point2D,
  StageResult,
} from '../spec/types';
import type { FrameMapper, FrameMapperDiagnostics } from '../transport/frameMapper/types';

export interface RegistrationOutput {
  readonly samplePoints: readonly CellSamplePoint[];
  readonly scaleFactor: number;
  readonly detectedAnchors: readonly Point2D[];
  readonly inlierCount: number;
  readonly homographyMatrix: readonly number[] | null;
}

export interface RegistrationContext {
  readonly canonicalSize: number;
  readonly cellRadius: number;
  readonly center: Point2D;
}

export interface RegistrationStage {
  readonly id: 'direct-crop' | 'homography-ransac';
  readonly label: string;
  run(
    frame: FrameBuffer,
    cells: readonly HexCell[],
    ctx: RegistrationContext
  ): StageResult<RegistrationOutput>;
}

export interface ShutterOutput {
  readonly frame: FrameBuffer;
  readonly seamDetected: boolean;
  readonly seamY: number | null;
  readonly mismatchCount: number;
  readonly stitched: boolean;
}

export interface ShutterStage {
  readonly id: 'passthrough' | 'timing-seam-drop' | 'timing-seam-stitch';
  readonly label: string;
  run(
    frame: FrameBuffer,
    prevFrame: FrameBuffer | null,
    samplePoints: readonly CellSamplePoint[],
    frameTick?: number
  ): StageResult<ShutterOutput>;
}

export interface MomentOutput {
  readonly moments: ReadonlyMap<number, CellMomentResult>;
  readonly lowConfidenceCount: number;
  readonly meanMagnitude: number;
}

export interface MomentStage {
  readonly id: 'spatial-moment-1st';
  readonly label: string;
  run(
    frame: FrameBuffer,
    samplePoints: readonly CellSamplePoint[],
    effectiveCellRadius: number,
    glareOffset: number
  ): StageResult<MomentOutput>;
}

export interface ColorOutput {
  readonly colors: ReadonlyMap<number, CellColorResult>;
  readonly glareOffset: number;
  readonly lowConfidenceCount: number;
  readonly ccmApplied: boolean;
}

export interface ColorStage {
  readonly id: 'dual-tone-basic' | 'dual-tone-ccm';
  readonly label: string;
  run(
    frame: FrameBuffer,
    samplePoints: readonly CellSamplePoint[],
    momentOutput: MomentOutput,
    effectiveCellRadius: number,
    centerPoint: Point2D
  ): StageResult<ColorOutput>;
}

export interface AssemblyOutput {
  readonly packet: DropletPacket | null;
  readonly integrityOk: boolean;
  readonly decodedCells: ReadonlyMap<number, CellDecodedOutput>;
  readonly diagnostics?: FrameMapperDiagnostics;
}

export interface AssemblyStage {
  readonly id: 'majority-assembly';
  readonly label: string;
  run(
    cells: readonly HexCell[],
    momentOutput: MomentOutput,
    colorOutput: ColorOutput,
    frameMapper: FrameMapper,
    externalKBlocks?: number
  ): StageResult<AssemblyOutput>;
}

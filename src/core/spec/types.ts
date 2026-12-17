/**
 * IrisCode Technical Specification v1.0 — Core Types & Data Structures
 * Section 5: Reference API / Data Structures + Pipeline Stage Contracts
 */

export type CellRole =
  | 'bullseye'
  | 'header'
  | 'payload'
  | 'anchor'
  | 'timing'
  | 'ecc';

export interface Point2D {
  x: number;
  y: number;
}

export interface PaletteColor {
  readonly index: number;
  readonly name: string;
  readonly hex: string;
  readonly rgb: readonly [number, number, number];
}

export type ProfileId = 'standard-7' | 'high-density-25';

export interface SystemProfile {
  readonly id: ProfileId;
  readonly label: string;
  readonly maxRing: number;
  readonly cellRadius: number;
  readonly canvasSize: number;
  readonly eccRings: readonly number[];
}

export interface HexCell {
  readonly index: number;
  readonly q: number;
  readonly r: number;
  readonly ring: number;
  readonly x: number;
  readonly y: number;
  readonly role: CellRole;
  /** -1 if not anchor, else 0..5 */
  readonly cornerIndex: number;
}

export interface CellSymbol {
  /** 3-bit quantized angle index (0..7 => 0°..315°) */
  readonly angleBits: number;
  /** 3-bit outer color palette index (0..7) */
  readonly outerBits: number;
  /** 3-bit inner core color palette index (0..7) */
  readonly innerBits: number;
}

export interface AnimatedCellState extends CellSymbol {
  prevAngle: number;
  targetAngle: number;
}

export interface DropletPacket {
  readonly seedId: number;
  readonly kBlocks: number;
  readonly payload: Uint8Array;
  readonly integrityTag: number;
}

export type DecoderPhase = 'IDLE' | 'COLLECTING' | 'FULL_RANK_SOLVED';

export interface DecoderState {
  readonly kBlocks: number;
  readonly bytesPerDroplet: number;
  readonly basisRows: Array<Uint8Array | null>;
  readonly basisPayloads: Array<Uint8Array | null>;
  solvedCount: number;
  rxSuccessCount: number;
  rxDropCount: number;
  phase: DecoderPhase;
  isDecoded: boolean;
}

/**
 * Raw RGBA FrameBuffer (environment-agnostic, works in Node / Worker / Browser)
 */
export interface FrameBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

export interface StageMetrics {
  readonly durationMs: number;
  readonly details?: Record<string, number | string | boolean>;
}

/**
 * Unified Stage Contract: Input -> Process -> Output -> Fallback
 */
export interface StageResult<T> {
  readonly ok: boolean;
  readonly data: T;
  readonly fallbackUsed: boolean;
  readonly fallbackReason?: string;
  readonly metrics: StageMetrics;
}

export interface CellSamplePoint {
  readonly cell: HexCell;
  readonly u: number;
  readonly v: number;
  readonly inBounds: boolean;
}

export interface CellMomentResult {
  readonly cellIndex: number;
  readonly angleBits: number;
  readonly centroidX: number;
  readonly centroidY: number;
  readonly magnitude: number;
  readonly confidence: number;
}

export interface CellColorResult {
  readonly cellIndex: number;
  readonly outerBits: number;
  readonly innerBits: number;
  readonly outerDistSq: number;
  readonly innerDistSq: number;
  readonly confidence: number;
  readonly lowConfidence: boolean;
}

export interface CellDecodedOutput {
  readonly cell: HexCell;
  readonly angleBits: number;
  readonly outerBits: number;
  readonly innerBits: number;
  readonly momentConfidence: number;
  readonly colorConfidence: number;
  readonly confidence: number;
  readonly centroidX: number;
  readonly centroidY: number;
}

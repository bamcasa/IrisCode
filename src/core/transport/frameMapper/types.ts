import type { CellDecodedOutput, CellSymbol, DropletPacket, HexCell } from '../../spec/types';
import type { IntegrityCodec } from '../integrity/types';

export type FrameMapperId = 'v1-standard' | 'legacy-baseline';

export interface FrameMapperDiagnostics {
  readonly mapperId: FrameMapperId;
  readonly decodedSeedId: number;
  readonly decodedKBlocks: number;
  readonly receivedTagHex: string;
  readonly computedTagHex: string | null;
  readonly headerValidCells: number;
  readonly headerTotalCells: number;
  readonly headerParityMatches: number;
  readonly payloadValidCells: number;
  readonly payloadTotalCells: number;
  readonly payloadParityMatches: number;
  readonly payloadHex: string | null;
  readonly headerSlotSummary: string[];
}

export interface FrameMapperDecodeResult {
  readonly ok: boolean;
  readonly packet: DropletPacket | null;
  readonly integrityOk: boolean;
  readonly reason?: string;
  readonly headerVotes?: Record<string, number>;
  readonly diagnostics?: FrameMapperDiagnostics;
}

export interface FrameMapper {
  readonly id: FrameMapperId;
  readonly label: string;
  readonly integrityCodec: IntegrityCodec;
  /** Map a DropletPacket onto header/payload/ecc cell symbols keyed by HexCell.index */
  encodeToCells(
    packet: DropletPacket,
    headerCells: readonly HexCell[],
    payloadCells: readonly HexCell[],
    eccCells?: readonly HexCell[]
  ): Map<number, CellSymbol>;
  /** Recover a DropletPacket from decoded cell outputs using majority voting */
  decodeFromCells(
    decodedCells: ReadonlyMap<number, CellDecodedOutput>,
    headerCells: readonly HexCell[],
    payloadCells: readonly HexCell[],
    externalKBlocks?: number
  ): FrameMapperDecodeResult;
}

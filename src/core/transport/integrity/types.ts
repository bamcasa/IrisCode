export type IntegrityCodecId = 'checksum8' | 'crc16';

export interface IntegrityCodec {
  readonly id: IntegrityCodecId;
  readonly label: string;
  readonly bitWidth: 8 | 16;
  compute(seedId: number, payload: Uint8Array): number;
  verify(seedId: number, payload: Uint8Array, tag: number): boolean;
}

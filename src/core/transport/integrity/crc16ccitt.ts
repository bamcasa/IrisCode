/**
 * [v1.0 Standard] CRC-16-CCITT (Poly=0x1021, Init=0xFFFF, XorOut=0x0000)
 * Spec 3.3: Input = SeedID (1B) || DropletPayload (12B)
 */

import type { IntegrityCodec } from './types';

export function computeCrc16Ccitt(
  seedId: number,
  payload: Uint8Array
): number {
  let crc = 0xffff;

  const updateByte = (byteVal: number) => {
    crc ^= (byteVal & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  };

  updateByte(seedId & 0xff);
  for (let i = 0; i < payload.length; i++) {
    updateByte(payload[i]);
  }

  return crc & 0xffff;
}

export const crc16CcittCodec: IntegrityCodec = {
  id: 'crc16',
  label: '[v1.0 Standard] CRC-16-CCITT (0x1021)',
  bitWidth: 16,
  compute: computeCrc16Ccitt,
  verify(seedId: number, payload: Uint8Array, tag: number): boolean {
    return computeCrc16Ccitt(seedId, payload) === (tag & 0xffff);
  },
};

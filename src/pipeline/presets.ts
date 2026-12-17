import { buildHexGrid, partitionHexGrid, type HexGridPartitions } from '../core/physical/hexGrid';
import { BYTES_PER_DROPLET, PROFILES } from '../core/spec/constants';
import type { ProfileId, SystemProfile } from '../core/spec/types';
import {
  createLegacyBaselineMapper,
  createV1StandardMapper,
} from '../core/transport/frameMapper/repetitionMapper';
import type { FrameMapper, FrameMapperId } from '../core/transport/frameMapper/types';
import { checksum8Codec } from '../core/transport/integrity/checksum8';
import { crc16CcittCodec } from '../core/transport/integrity/crc16ccitt';
import type { IntegrityCodec, IntegrityCodecId } from '../core/transport/integrity/types';
import { directCropRegistration } from '../core/vision/stage1-registration/directCrop';
import { createHomographyRansacRegistration } from '../core/vision/stage1-registration/homographyRansac';
import { passthroughShutter } from '../core/vision/stage2-shutter/passthrough';
import { createTimingSeamShutter } from '../core/vision/stage2-shutter/timingSeam';
import { spatialMomentStage } from '../core/vision/stage3-moment/spatialMoment';
import {
  dualToneBasicStage,
  dualToneCcmStage,
} from '../core/vision/stage4-color/dualToneColor';
import { majorityAssemblyStage } from '../core/vision/stage5-assembly/majorityAssembler';
import type {
  AssemblyStage,
  ColorStage,
  MomentStage,
  RegistrationStage,
  ShutterStage,
} from '../core/vision/types';

export type RegistrationId = 'direct-crop' | 'homography-ransac';
export type ShutterId = 'passthrough' | 'timing-seam-drop' | 'timing-seam-stitch';
export type ColorId = 'dual-tone-basic' | 'dual-tone-ccm';

export interface AlgorithmSelection {
  profileId: ProfileId;
  frameMapperId: FrameMapperId;
  integrityId: IntegrityCodecId;
  registrationId: RegistrationId;
  shutterId: ShutterId;
  colorId: ColorId;
}

export const PRESET_CONFIGS: Record<
  'standard-v1' | 'baseline-legacy' | 'draft-robust',
  { label: string; selection: AlgorithmSelection }
> = {
  'standard-v1': {
    label: 'v1.0 Standard (In-Band K + CRC-16 + CCM)',
    selection: {
      profileId: 'standard-7',
      frameMapperId: 'v1-standard',
      integrityId: 'crc16',
      registrationId: 'direct-crop',
      shutterId: 'passthrough',
      colorId: 'dual-tone-ccm',
    },
  },
  'baseline-legacy': {
    label: 'Baseline Prototype (7-Ring + Checksum-8)',
    selection: {
      profileId: 'standard-7',
      frameMapperId: 'legacy-baseline',
      integrityId: 'checksum8',
      registrationId: 'direct-crop',
      shutterId: 'passthrough',
      colorId: 'dual-tone-basic',
    },
  },
  'draft-robust': {
    label: 'Draft Robust (Homography + Seam Stitch + CCM)',
    selection: {
      profileId: 'standard-7',
      frameMapperId: 'v1-standard',
      integrityId: 'crc16',
      registrationId: 'homography-ransac',
      shutterId: 'timing-seam-stitch',
      colorId: 'dual-tone-ccm',
    },
  },
};

export interface ResolvedModules {
  readonly profile: SystemProfile;
  readonly partitions: HexGridPartitions;
  readonly integrityCodec: IntegrityCodec;
  readonly frameMapper: FrameMapper;
  readonly registration: RegistrationStage;
  readonly shutter: ShutterStage;
  readonly moment: MomentStage;
  readonly color: ColorStage;
  readonly assembly: AssemblyStage;
}

export function resolveModules(selection: AlgorithmSelection): ResolvedModules {
  const profile = PROFILES[selection.profileId];
  const center = { x: profile.canvasSize / 2, y: profile.canvasSize / 2 };
  const cells = buildHexGrid(
    profile.maxRing,
    profile.cellRadius,
    center,
    profile.eccRings
  );
  const partitions = partitionHexGrid(cells);

  const integrityCodec =
    selection.integrityId === 'checksum8' ? checksum8Codec : crc16CcittCodec;

  const frameMapper =
    selection.frameMapperId === 'legacy-baseline'
      ? createLegacyBaselineMapper(integrityCodec)
      : createV1StandardMapper(integrityCodec);

  const registration =
    selection.registrationId === 'homography-ransac'
      ? createHomographyRansacRegistration({ fallbackToDirectCrop: true })
      : directCropRegistration;

  let shutter: ShutterStage = passthroughShutter;
  if (selection.shutterId === 'timing-seam-drop') {
    shutter = createTimingSeamShutter('drop');
  } else if (selection.shutterId === 'timing-seam-stitch') {
    shutter = createTimingSeamShutter('stitch');
  }

  const color =
    selection.colorId === 'dual-tone-ccm'
      ? dualToneCcmStage
      : dualToneBasicStage;

  return {
    profile,
    partitions,
    integrityCodec,
    frameMapper,
    registration,
    shutter,
    moment: spatialMomentStage,
    color,
    assembly: majorityAssemblyStage,
  };
}

export function getDropletByteSize(): number {
  return BYTES_PER_DROPLET;
}

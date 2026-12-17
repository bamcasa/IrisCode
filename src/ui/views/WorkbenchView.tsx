import { useEffect, useRef, useState } from 'react';
import {
  drawCometGlyph,
  renderIrisFrame,
} from '../../core/physical/glyphRenderer';
import { buildHexGrid, partitionHexGrid } from '../../core/physical/hexGrid';
import {
  angleBitsToRadians,
  packSymbol9Bit,
  unpackSymbol9Bit,
} from '../../core/physical/symbolModulator';
import {
  BYTES_PER_DROPLET,
  INNER_SAMPLE_OFFSET_RATIO,
  OUTER_AXIAL_OFFSET_RATIO,
  OUTER_LATERAL_OFFSET_RATIO,
  PALETTE_8,
  PROFILES,
} from '../../core/spec/constants';
import type {
  AnimatedCellState,
  DecoderState,
  FrameBuffer,
  ProfileId,
} from '../../core/spec/types';
import { encodeDroplet } from '../../core/transport/fountainEncoder';
import { createV1StandardMapper } from '../../core/transport/frameMapper/repetitionMapper';
import {
  createDecoderState,
  extractDecodedText,
  insertDroplet,
} from '../../core/transport/gaussianDecoder';
import { computeChecksum8 } from '../../core/transport/integrity/checksum8';
import { computeCrc16Ccitt, crc16CcittCodec } from '../../core/transport/integrity/crc16ccitt';
import { sampleSeedIndices } from '../../core/transport/prng';
import { encodeUtf8, packBytesToBlocks } from '../../core/transport/wireFormat';
import { directCropRegistration } from '../../core/vision/stage1-registration/directCrop';
import { createHomographyRansacRegistration } from '../../core/vision/stage1-registration/homographyRansac';
import { passthroughShutter } from '../../core/vision/stage2-shutter/passthrough';
import { createTimingSeamShutter } from '../../core/vision/stage2-shutter/timingSeam';
import {
  extractCellMoment,
  spatialMomentStage,
} from '../../core/vision/stage3-moment/spatialMoment';
import { estimateBlackLevelOffset } from '../../core/vision/stage4-color/blackLevel';
import {
  dualToneBasicStage,
  dualToneCcmStage,
  matchNearestPaletteColor,
} from '../../core/vision/stage4-color/dualToneColor';
import { majorityAssemblyStage } from '../../core/vision/stage5-assembly/majorityAssembler';
import type { AlgorithmSelection } from '../../pipeline/presets';

type LabId = 'physical' | 'transport' | 'vision';

interface Props {
  selection: AlgorithmSelection;
  importedFrame: { frame: FrameBuffer; tick: number } | null;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function WorkbenchView({ selection, importedFrame }: Props) {
  const [activeLab, setActiveLab] = useState<LabId>('physical');

  // --- Lab A: Physical & Single-Cell 9-Bit Comet ---
  const [gridProfile, setGridProfile] = useState<ProfileId>('standard-7');
  const [angleBits, setAngleBits] = useState(1);
  const [outerBits, setOuterBits] = useState(3);
  const [innerBits, setInnerBits] = useState(4);
  const [cellReadback, setCellReadback] = useState<{
    angleBits: number;
    outerBits: number;
    innerBits: number;
    magnitude: number;
  } | null>(null);
  const cellCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const profileObj = PROFILES[gridProfile];
  const gridCells = buildHexGrid(
    profileObj.maxRing,
    profileObj.cellRadius,
    { x: profileObj.canvasSize / 2, y: profileObj.canvasSize / 2 },
    profileObj.eccRings
  );
  const gridParts = partitionHexGrid(gridCells);

  useEffect(() => {
    if (activeLab !== 'physical') return;
    const canvas = cellCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const testRadius = 64;

    ctx.fillStyle = '#050609';
    ctx.fillRect(0, 0, size, size);

    // Draw zoomed cell boundary guide
    ctx.strokeStyle = '#1e2538';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, testRadius, 0, Math.PI * 2);
    ctx.stroke();

    drawCometGlyph(
      ctx,
      cx,
      cy,
      testRadius,
      angleBitsToRadians(angleBits),
      PALETTE_8[outerBits].hex,
      PALETTE_8[innerBits].hex
    );

    // Run standalone Stage 3 + Stage 4 on this single rendered cell
    const img = ctx.getImageData(0, 0, size, size);
    const fb: FrameBuffer = { width: size, height: size, data: img.data };
    const mom = extractCellMoment(fb, cx, cy, testRadius, 0, 0);

    const rad = angleBitsToRadians(mom.angleBits);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const ax = testRadius * OUTER_AXIAL_OFFSET_RATIO;
    const lat = testRadius * OUTER_LATERAL_OFFSET_RATIO;
    const baseX = cx + cos * ax;
    const baseY = cy + sin * ax;
    const sampleAt = (x: number, y: number) => {
      const px = Math.max(0, Math.min(size - 1, Math.round(x)));
      const py = Math.max(0, Math.min(size - 1, Math.round(y)));
      const i = (py * size + px) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]] as const;
    };
    const o1 = sampleAt(baseX - sin * lat, baseY + cos * lat);
    const o2 = sampleAt(baseX + sin * lat, baseY - cos * lat);
    const outMatch = matchNearestPaletteColor(
      (o1[0] + o2[0]) * 0.5,
      (o1[1] + o2[1]) * 0.5,
      (o1[2] + o2[2]) * 0.5,
      0
    );
    const inn = sampleAt(
      cx + cos * (testRadius * INNER_SAMPLE_OFFSET_RATIO),
      cy + sin * (testRadius * INNER_SAMPLE_OFFSET_RATIO)
    );
    const inMatch = matchNearestPaletteColor(inn[0], inn[1], inn[2], 0);

    // Draw recovered moment vector arrow
    ctx.strokeStyle = '#00e676';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + mom.centroidX * 4, cy + mom.centroidY * 4);
    ctx.stroke();

    setCellReadback({
      angleBits: mom.angleBits,
      outerBits: outMatch.index,
      innerBits: inMatch.index,
      magnitude: mom.magnitude,
    });
  }, [activeLab, angleBits, outerBits, innerBits]);

  // --- Lab B: Transport, PRNG, Integrity & Gaussian Step Lab ---
  const [labText, setLabText] = useState('IrisCode Modular Transport Test 2026');
  const [manualSeed, setManualSeed] = useState(42);
  const [chunks, setChunks] = useState<Uint8Array[]>(() =>
    packBytesToBlocks(encodeUtf8('IrisCode Modular Transport Test 2026'), BYTES_PER_DROPLET)
  );
  const [gaussState, setGaussState] = useState<DecoderState>(() =>
    createDecoderState(
      packBytesToBlocks(encodeUtf8('IrisCode Modular Transport Test 2026'), BYTES_PER_DROPLET).length,
      BYTES_PER_DROPLET
    )
  );
  const [gaussLog, setGaussLog] = useState<string[]>([]);
  const [decodedResult, setDecodedResult] = useState<string | null>(null);

  const reinitTransportLab = (nextText: string) => {
    const nextChunks = packBytesToBlocks(encodeUtf8(nextText || 'IrisCode'), BYTES_PER_DROPLET);
    setChunks(nextChunks);
    setGaussState(createDecoderState(nextChunks.length, BYTES_PER_DROPLET));
    setGaussLog([`초기화 완료: K=${nextChunks.length} 블록`]);
    setDecodedResult(null);
  };

  const prngSample = sampleSeedIndices(manualSeed, chunks.length);
  const previewDroplet = encodeDroplet(chunks, manualSeed, crc16CcittCodec, BYTES_PER_DROPLET);
  const previewChk8 = computeChecksum8(manualSeed, previewDroplet.payload);
  const previewCrc16 = computeCrc16Ccitt(manualSeed, previewDroplet.payload);

  const injectOneSeed = (seedToUse: number) => {
    const clone: DecoderState = {
      ...gaussState,
      basisRows: gaussState.basisRows.map((r) => (r ? new Uint8Array(r) : null)),
      basisPayloads: gaussState.basisPayloads.map((p) => (p ? new Uint8Array(p) : null)),
    };
    const pkt = encodeDroplet(chunks, seedToUse, crc16CcittCodec, BYTES_PER_DROPLET);
    const res = insertDroplet(clone, pkt);
    setGaussState(clone);
    setGaussLog((prev) => [
      `Seed #${seedToUse} (idx=[${sampleSeedIndices(seedToUse, chunks.length).indices.join(',')}]) → ${
        res.rankIncreased ? 'Rank +1' : '선형 종속(중복)'
      } [${clone.solvedCount}/${clone.kBlocks}]`,
      ...prev.slice(0, 11),
    ]);
    if (clone.isDecoded) {
      setDecodedResult(extractDecodedText(clone));
    }
  };

  // --- Lab C: Vision Stage 1..5 Step Inspector ---
  const [inspectorTick, setInspectorTick] = useState(1);
  const [inspectorSeed, setInspectorSeed] = useState(42);
  const [inspectorGlare, setInspectorGlare] = useState(25);
  const [inspectorStageView, setInspectorStageView] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [inspectorSummary, setInspectorSummary] = useState<string>('');
  const inspectorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const syntheticFrameRef = useRef<FrameBuffer | null>(null);

  const generateOrRunInspector = (useImported: boolean) => {
    const canvas = inspectorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const prof = PROFILES['standard-7'];
    const center = { x: prof.canvasSize / 2, y: prof.canvasSize / 2 };
    const cells = buildHexGrid(prof.maxRing, prof.cellRadius, center);
    const parts = partitionHexGrid(cells);
    const mapper = createV1StandardMapper(crc16CcittCodec);

    let frame: FrameBuffer;
    let tickUsed = inspectorTick;

    if (useImported && importedFrame) {
      frame = importedFrame.frame;
      tickUsed = importedFrame.tick;
      const img = new ImageData(
        new Uint8ClampedArray(frame.data),
        frame.width,
        frame.height
      );
      ctx.putImageData(img, 0, 0);
    } else {
      const testChunks = packBytesToBlocks(
        encodeUtf8('Vision Stage Inspector Test Payload!'),
        BYTES_PER_DROPLET
      );
      const pkt = encodeDroplet(testChunks, inspectorSeed, crc16CcittCodec);
      const syms = mapper.encodeToCells(pkt, parts.header, parts.payload);
      const animMap = new Map<number, AnimatedCellState>();
      for (const [idx, s] of syms.entries()) {
        const ang = angleBitsToRadians(s.angleBits);
        animMap.set(idx, { ...s, prevAngle: ang, targetAngle: ang });
      }
      renderIrisFrame(ctx, {
        canvasSize: prof.canvasSize,
        center,
        maxRing: prof.maxRing,
        cellRadius: prof.cellRadius,
        cells,
        cellStates: animMap,
        interpAlpha: 1,
        frameTick: tickUsed,
      });

      if (inspectorGlare > 0) {
        ctx.fillStyle = `rgba(255,255,255,${inspectorGlare * 0.003})`;
        ctx.fillRect(0, 0, prof.canvasSize, prof.canvasSize);
      }
      const imgData = ctx.getImageData(0, 0, prof.canvasSize, prof.canvasSize);
      frame = { width: prof.canvasSize, height: prof.canvasSize, data: imgData.data };
    }

    syntheticFrameRef.current = frame;

    const regStage =
      selection.registrationId === 'homography-ransac'
        ? createHomographyRansacRegistration({ fallbackToDirectCrop: true })
        : directCropRegistration;
    const shutStage =
      selection.shutterId === 'passthrough'
        ? passthroughShutter
        : createTimingSeamShutter(
            selection.shutterId === 'timing-seam-drop' ? 'drop' : 'stitch'
          );
    const colStage =
      selection.colorId === 'dual-tone-ccm' ? dualToneCcmStage : dualToneBasicStage;

    const s1 = regStage.run(frame, cells, {
      canonicalSize: prof.canvasSize,
      cellRadius: prof.cellRadius,
      center,
    });
    const s2 = shutStage.run(frame, null, s1.data.samplePoints, tickUsed);
    const effR = prof.cellRadius * s1.data.scaleFactor;
    const glareEst = estimateBlackLevelOffset(s2.data.frame, center, effR);
    const s3 = spatialMomentStage.run(
      s2.data.frame,
      s1.data.samplePoints,
      effR,
      glareEst
    );
    const s4 = colStage.run(
      s2.data.frame,
      s1.data.samplePoints,
      s3.data,
      effR,
      center
    );
    const s5 = majorityAssemblyStage.run(cells, s3.data, s4.data, mapper);

    // Overlay inspection graphics based on selected stage view
    ctx.save();
    if (inspectorStageView === 1) {
      for (const sp of s1.data.samplePoints) {
        ctx.fillStyle = sp.cell.role === 'anchor' ? '#ffea00' : '#00f0ff';
        ctx.beginPath();
        ctx.arc(sp.u, sp.v, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (inspectorStageView === 3) {
      for (const sp of s1.data.samplePoints) {
        const m = s3.data.moments.get(sp.cell.index);
        if (!m) continue;
        ctx.strokeStyle = m.confidence > 0 ? '#00e676' : '#ff007a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sp.u, sp.v);
        ctx.lineTo(sp.u + m.centroidX * 3.5, sp.v + m.centroidY * 3.5);
        ctx.stroke();
      }
    } else if (inspectorStageView === 4) {
      for (const sp of s1.data.samplePoints) {
        const col = s4.data.colors.get(sp.cell.index);
        if (!col) continue;
        ctx.strokeStyle = col.lowConfidence ? '#ff007a' : PALETTE_8[col.outerBits].hex;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(sp.u, sp.v, effR * 0.85, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (inspectorStageView === 5) {
      ctx.strokeStyle = s5.ok ? '#00e676' : '#ff007a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(center.x, center.y, prof.maxRing * effR * 1.75, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    setInspectorSummary(
      JSON.stringify(
        {
          stage1: {
            id: regStage.id,
            ok: s1.ok,
            inliers: s1.data.inlierCount,
            ms: Number(s1.metrics.durationMs.toFixed(2)),
          },
          stage2: {
            id: shutStage.id,
            seamDetected: s2.data.seamDetected,
            mismatches: s2.data.mismatchCount,
            ms: Number(s2.metrics.durationMs.toFixed(2)),
          },
          stage3: {
            meanMagnitude: Number(s3.data.meanMagnitude.toFixed(3)),
            lowConf: s3.data.lowConfidenceCount,
            ms: Number(s3.metrics.durationMs.toFixed(2)),
          },
          stage4: {
            id: colStage.id,
            glareOffset: Number(s4.data.glareOffset.toFixed(2)),
            ccmApplied: s4.data.ccmApplied,
            lowConf: s4.data.lowConfidenceCount,
            ms: Number(s4.metrics.durationMs.toFixed(2)),
          },
          stage5: {
            ok: s5.ok,
            integrityOk: s5.data.integrityOk,
            seedId: s5.data.packet?.seedId ?? null,
            kBlocks: s5.data.packet?.kBlocks ?? null,
            payloadHex: s5.data.packet ? toHex(s5.data.packet.payload) : null,
          },
        },
        null,
        2
      )
    );
  };

  useEffect(() => {
    if (activeLab === 'vision') {
      generateOrRunInspector(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLab, inspectorSeed, inspectorTick, inspectorGlare, inspectorStageView, selection]);

  const packed9Bit = packSymbol9Bit(angleBits, outerBits, innerBits);
  const unpackedCheck = unpackSymbol9Bit(packed9Bit);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="btn-row">
        <button
          type="button"
          className={`tab-btn ${activeLab === 'physical' ? 'active' : ''}`}
          onClick={() => setActiveLab('physical')}
        >
          ⬡ Lab A · 물리·기하 &amp; 9-Bit 글리프
        </button>
        <button
          type="button"
          className={`tab-btn ${activeLab === 'transport' ? 'active' : ''}`}
          onClick={() => setActiveLab('transport')}
        >
          🔢 Lab B · PRNG · CRC · 가우스 소거법
        </button>
        <button
          type="button"
          className={`tab-btn ${activeLab === 'vision' ? 'active' : ''}`}
          onClick={() => setActiveLab('vision')}
        >
          👁️ Lab C · 비전 Stage 1~5 단계별 검사기
        </button>
      </div>

      {activeLab === 'physical' && (
        <div className="main-grid">
          <div className="card">
            <div className="card-header">
              <div className="card-title">⬡ 2.1 결정론적 육각 격자 (buildHexGrid)</div>
              <span className="badge">{gridCells.length} Cells</span>
            </div>

            <div className="field-group">
              <label>프로파일 선택</label>
              <select
                value={gridProfile}
                onChange={(e) => setGridProfile(e.target.value as ProfileId)}
              >
                <option value="standard-7">Standard 7-Ring (169셀)</option>
                <option value="high-density-25">High-Density 25-Ring (1,951셀)</option>
              </select>
            </div>

            <div className="stats-grid">
              <div className="stat-box">
                <div className="stat-label">Header (Ring 1~2)</div>
                <div className="stat-val">{gridParts.header.length} 셀</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Payload</div>
                <div className="stat-val">{gridParts.payload.length} 셀</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Anchor / Timing / ECC</div>
                <div className="stat-val">
                  {gridParts.anchor.length} / {gridParts.timing.length} / {gridParts.ecc.length}
                </div>
              </div>
            </div>

            <div className="mono-box">
              {`Profile: ${profileObj.label}\nMaxRing=${profileObj.maxRing}, R_cell=${profileObj.cellRadius}px, Canvas=${profileObj.canvasSize}x${profileObj.canvasSize}\nSample Cell (q=2, r=-1) -> (${
                gridCells.find((c) => c.q === 2 && c.r === -1)?.x.toFixed(4) ?? '-'
              }, ${
                gridCells.find((c) => c.q === 2 && c.r === -1)?.y.toFixed(4) ?? '-'
              })`}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">☄️ 2.3 단일 Comet 글리프 &amp; Stage 3/4 단독 역복원</div>
              <span className="badge ok">S = {packed9Bit} (0x{packed9Bit.toString(16).toUpperCase().padStart(3, '0')})</span>
            </div>

            <div className="canvas-wrap" style={{ maxWidth: 240, maxHeight: 240 }}>
              <canvas ref={cellCanvasRef} width={220} height={220} />
            </div>

            <div className="control-row">
              <label>
                <span>AngleBits (0..7 → {angleBits * 45}°)</span>
                <span className="val">{angleBits}</span>
              </label>
              <input
                type="range"
                min={0}
                max={7}
                value={angleBits}
                onChange={(e) => setAngleBits(Number(e.target.value))}
              />
            </div>

            <div className="field-group">
              <label>Outer Color (PALETTE_8[{outerBits}] · {PALETTE_8[outerBits].name})</label>
              <div className="swatch-row">
                {PALETTE_8.map((c) => (
                  <button
                    key={c.index}
                    type="button"
                    className={`swatch-btn ${outerBits === c.index ? 'selected' : ''}`}
                    style={{ background: c.hex }}
                    onClick={() => setOuterBits(c.index)}
                    title={c.name}
                  />
                ))}
              </div>
            </div>

            <div className="field-group">
              <label>Inner Core Color (PALETTE_8[{innerBits}] · {PALETTE_8[innerBits].name})</label>
              <div className="swatch-row">
                {PALETTE_8.map((c) => (
                  <button
                    key={c.index}
                    type="button"
                    className={`swatch-btn ${innerBits === c.index ? 'selected' : ''}`}
                    style={{ background: c.hex }}
                    onClick={() => setInnerBits(c.index)}
                    title={c.name}
                  />
                ))}
              </div>
            </div>

            {cellReadback && (
              <div className="mono-box">
                {`[단독 패킹] S=${packed9Bit} -> Angle=${unpackedCheck.angleBits}, Outer=${unpackedCheck.outerBits}, Inner=${unpackedCheck.innerBits}\n[단독 비전 역복원] Angle=${cellReadback.angleBits}, Outer=${cellReadback.outerBits}, Inner=${cellReadback.innerBits}, |C|=${cellReadback.magnitude.toFixed(2)}px`}
              </div>
            )}
          </div>
        </div>
      )}

      {activeLab === 'transport' && (
        <div className="main-grid">
          <div className="card">
            <div className="card-header">
              <div className="card-title">🔢 3.1~3.3 Wire · PRNG · Integrity 단독 실행</div>
              <span className="badge">K = {chunks.length}</span>
            </div>

            <div className="control-row">
              <label>
                <span>원본 페이로드 (Wire Format 16-BE 길이 헤더 자동 추가)</span>
              </label>
              <textarea
                value={labText}
                onChange={(e) => {
                  setLabText(e.target.value);
                  reinitTransportLab(e.target.value);
                }}
              />
            </div>

            <div className="field-group">
              <label>테스트 Seed ID (1 ~ 250)</label>
              <div className="btn-row">
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={manualSeed}
                  onChange={(e) =>
                    setManualSeed(Math.max(1, Math.min(250, Number(e.target.value))))
                  }
                  style={{ width: 100 }}
                />
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => injectOneSeed(manualSeed)}
                >
                  ➕ 이 Seed 드로플릿 1개 주입
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const next = (manualSeed % 250) + 1;
                    setManualSeed(next);
                    injectOneSeed(next);
                  }}
                >
                  🎲 다음 Seed 자동 주입
                </button>
              </div>
            </div>

            <div className="mono-box">
              {`mulberry32(${manualSeed} * 7919) firstRandom = ${prngSample.firstRandom.toFixed(8)}\nDegree d = ${prngSample.degree}, Indices = [${prngSample.indices.join(', ')}]\nDroplet Payload (12B) = ${toHex(previewDroplet.payload)}\nChecksum-8 = 0x${previewChk8.toString(16).padStart(2, '0').toUpperCase()} | CRC-16-CCITT = 0x${previewCrc16.toString(16).padStart(4, '0').toUpperCase()}`}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">🧮 3.5 On-the-Fly 가우스 소거법 상태 머신</div>
              <button
                type="button"
                className="btn small"
                onClick={() => reinitTransportLab(labText)}
              >
                🔄 행렬 리셋
              </button>
            </div>

            <div className="control-row">
              <label>
                <span>Phase: {gaussState.phase}</span>
                <span className="val">
                  Rank {gaussState.solvedCount} / {gaussState.kBlocks}
                </span>
              </label>
              <div className="matrix-grid">
                {gaussState.basisRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`chunk-cell ${row !== null ? 'solved' : ''}`}
                  >
                    {idx + 1}
                  </div>
                ))}
              </div>
            </div>

            <div className="mono-box" style={{ minHeight: 140 }}>
              {gaussState.basisRows
                .map((row, idx) =>
                  row
                    ? `Row[${idx}]: [${Array.from(row).join('')}]`
                    : `Row[${idx}]: <empty>`
                )
                .join('\n')}
            </div>

            {decodedResult && (
              <div className="decoded-output" style={{ color: 'var(--success)' }}>
                ✅ [역대입 완료] {decodedResult}
              </div>
            )}

            <div className="mono-box" style={{ maxHeight: 130, overflowY: 'auto' }}>
              {gaussLog.join('\n')}
            </div>
          </div>
        </div>
      )}

      {activeLab === 'vision' && (
        <div className="main-grid">
          <div className="card">
            <div className="card-header">
              <div className="card-title">👁️ Stage 1~5 단계별 단독 비전 검사</div>
              <span className="badge">Overlay: Stage {inspectorStageView}</span>
            </div>

            <div className="canvas-wrap">
              <canvas ref={inspectorCanvasRef} width={440} height={440} />
            </div>

            <div className="btn-row">
              {([1, 3, 4, 5] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`btn small ${inspectorStageView === st ? 'primary' : ''}`}
                  onClick={() => setInspectorStageView(st)}
                >
                  Stage {st} 오버레이
                </button>
              ))}
              {importedFrame && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => generateOrRunInspector(true)}
                >
                  📥 루프백 캡처 프레임으로 검사
                </button>
              )}
            </div>

            <div className="algo-grid">
              <div className="field-group">
                <label>테스트 Seed</label>
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={inspectorSeed}
                  onChange={(e) => setInspectorSeed(Number(e.target.value))}
                />
              </div>
              <div className="field-group">
                <label>합성 Glare ({inspectorGlare}%)</label>
                <input
                  type="range"
                  min={0}
                  max={70}
                  value={inspectorGlare}
                  onChange={(e) => setInspectorGlare(Number(e.target.value))}
                />
              </div>
              <div className="field-group">
                <label>Frame Tick</label>
                <input
                  type="number"
                  min={0}
                  value={inspectorTick}
                  onChange={(e) => setInspectorTick(Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">📊 Stage 1 → 5 출력 &amp; Fallback 리포트</div>
              <button
                type="button"
                className="btn small primary"
                onClick={() => generateOrRunInspector(false)}
              >
                ▶ 합성 프레임 재실행
              </button>
            </div>

            <div className="mono-box" style={{ flex: 1 }}>
              {inspectorSummary || '실행 중...'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

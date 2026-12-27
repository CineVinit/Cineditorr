import { detectHwAccelNative, isTauriDesktop, NativeHwAccelReport } from '../desktop/tauriBridge';

export type HwAccelMode = 'auto' | 'hardware' | 'software';

export interface CodecCapability {
  codec: string;
  label: string;
  supported: boolean;
  smooth: boolean;
  powerEfficient: boolean;
}

export interface HwAccelDiagnostics {
  probedAt: string;
  environment: 'desktop' | 'browser';
  gpuRenderer: string | null;
  codecs: CodecCapability[];
  ffmpegAvailable: boolean;
  hwaccels: string[];
  hwDecoders: string[];
  hwEncoders: string[];
  intelQsvDetected: boolean;
  windowsMfDetected: boolean;
  d3d11vaDetected: boolean;
  recommendedMode: 'hardware' | 'software';
  activeSummary: string;
  runtimeFallbackReason: string | null;
}

const TEST_CODECS: Array<{ codec: string; label: string; contentType: string }> = [
  { codec: 'h264', label: 'H.264 (AVC)', contentType: 'video/mp4; codecs="avc1.4d401f"' },
  { codec: 'vp8', label: 'VP8 (WebM)', contentType: 'video/webm; codecs="vp8"' },
  { codec: 'vp9', label: 'VP9 (WebM)', contentType: 'video/webm; codecs="vp09.00.10.08"' },
  { codec: 'av1', label: 'AV1', contentType: 'video/mp4; codecs="av01.0.04M.08"' },
];

let cachedDiagnostics: HwAccelDiagnostics | null = null;
let runtimeFallbackReason: string | null = null;

function detectWebGlGpuRenderer(): string | null {
  if (typeof document === 'undefined') return null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const gl =
      canvas.getContext('webgl2', { powerPreference: 'low-power' }) ||
      canvas.getContext('webgl', { powerPreference: 'low-power' });
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string | null)
      : (gl.getParameter(gl.RENDERER) as string | null);
    // Explicitly release the temporary context so zero GPU memory lingers
    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) loseExt.loseContext();
    return typeof renderer === 'string' && renderer.trim() ? renderer.trim() : null;
  } catch {
    return null;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

async function probeBrowserCodecs(): Promise<CodecCapability[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaCapabilities?.decodingInfo) {
    return TEST_CODECS.map((c) => ({
      codec: c.codec,
      label: c.label,
      supported: c.codec === 'h264' || c.codec === 'vp8',
      smooth: false,
      powerEfficient: false,
    }));
  }

  const results: CodecCapability[] = [];
  for (const item of TEST_CODECS) {
    try {
      const info = await navigator.mediaCapabilities.decodingInfo({
        type: 'file',
        video: {
          contentType: item.contentType,
          width: 1280,
          height: 720,
          bitrate: 2_500_000,
          framerate: 30,
        },
      });
      results.push({
        codec: item.codec,
        label: item.label,
        supported: Boolean(info.supported),
        smooth: Boolean(info.smooth),
        powerEfficient: Boolean(info.powerEfficient),
      });
    } catch {
      results.push({
        codec: item.codec,
        label: item.label,
        supported: false,
        smooth: false,
        powerEfficient: false,
      });
    }
  }
  return results;
}

export function getCachedHwAccelDiagnostics(): HwAccelDiagnostics | null {
  return cachedDiagnostics;
}

export function recordHwAccelRuntimeFallback(reason: string): void {
  runtimeFallbackReason = reason;
  if (cachedDiagnostics) {
    cachedDiagnostics = {
      ...cachedDiagnostics,
      runtimeFallbackReason: reason,
      activeSummary: 'Software fallback active after hardware failure',
    };
  }
}

export function clearHwAccelRuntimeFallback(): void {
  runtimeFallbackReason = null;
  if (cachedDiagnostics) {
    cachedDiagnostics = { ...cachedDiagnostics, runtimeFallbackReason: null };
  }
}

/**
 * Probes real runtime hardware decoding/encoding capabilities.
 * Never assumes Intel Quick Sync or GPU acceleration unless actually reported.
 */
export async function probeHwAccelCapabilities(forceRefresh = false): Promise<HwAccelDiagnostics> {
  if (cachedDiagnostics && !forceRefresh) return cachedDiagnostics;

  const isDesktop = isTauriDesktop();
  const [gpuRenderer, codecs, nativeReport]: [
    string | null,
    CodecCapability[],
    NativeHwAccelReport | null,
  ] = await Promise.all([
    Promise.resolve(detectWebGlGpuRenderer()),
    probeBrowserCodecs(),
    isDesktop ? detectHwAccelNative().catch(() => null) : Promise.resolve(null),
  ]);

  const hwaccels = nativeReport?.hwaccels ?? [];
  const hwDecoders = nativeReport?.hwDecoders ?? [];
  const hwEncoders = nativeReport?.hwEncoders ?? [];
  const ffmpegAvailable = Boolean(nativeReport?.ffmpegAvailable);

  const intelQsvDetected =
    hwaccels.includes('qsv') || hwEncoders.some((e) => e.includes('qsv'));
  const d3d11vaDetected = hwaccels.includes('d3d11va') || hwaccels.includes('dxva2');
  const windowsMfDetected = hwEncoders.some((e) => e.endsWith('_mf'));
  const browserHwLikely = codecs.some((c) => c.supported && c.powerEfficient);

  const recommendedMode: 'hardware' | 'software' =
    (intelQsvDetected || windowsMfDetected || d3d11vaDetected || browserHwLikely) &&
    !runtimeFallbackReason
      ? 'hardware'
      : 'software';

  let activeSummary = 'Software decoding/encoding (safe fallback)';
  if (runtimeFallbackReason) {
    activeSummary = `Software fallback (${runtimeFallbackReason})`;
  } else if (intelQsvDetected) {
    activeSummary = 'Intel Quick Sync Video detected (FFmpeg + WebView2)';
  } else if (windowsMfDetected || d3d11vaDetected) {
    activeSummary = 'Windows hardware acceleration detected (D3D11VA / MF)';
  } else if (browserHwLikely) {
    activeSummary = 'Browser/WebView2 reports power-efficient decoding';
  } else if (!isDesktop) {
    activeSummary = 'Browser preview mode (FFmpeg QSV probe requires Windows desktop app)';
  }

  cachedDiagnostics = {
    probedAt: new Date().toISOString(),
    environment: isDesktop ? 'desktop' : 'browser',
    gpuRenderer,
    codecs,
    ffmpegAvailable,
    hwaccels,
    hwDecoders,
    hwEncoders,
    intelQsvDetected,
    windowsMfDetected,
    d3d11vaDetected,
    recommendedMode,
    activeSummary,
    runtimeFallbackReason,
  };
  return cachedDiagnostics;
}

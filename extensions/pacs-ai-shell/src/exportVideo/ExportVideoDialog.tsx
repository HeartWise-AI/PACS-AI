import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FooterAction, ImageModal } from '@ohif/ui-next';
import {
  chooseFormat,
  clampFps,
  clampRange,
  defaultFileName,
  defaultFps,
  frameIndices,
  isExportableDisplaySet,
  keptImageRect,
  outputSize,
  safeFileName,
  SizeChoice,
  ultrasoundRegionBounds,
  VideoFormat,
} from './exportVideoLogic';
import { drawCurrentFrame, imageSize, isStackViewport, keptCanvasSize, showFrame, StackViewportLike } from './frameCapture';
import { createSink, encoderSupport } from './videoEncoders';

type Props = {
  hide: () => void;
  servicesManager: any;
  viewportId: string;
};

type Progress = { current: number; total: number } | null;

function displaySetOfViewport(services, viewportId: string) {
  const uids: string[] = services.viewportGridService.getDisplaySetsUIDsForViewport(viewportId) || [];
  return uids.map(uid => services.displaySetService.getDisplaySetByUID(uid)).find(isExportableDisplaySet);
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const numberInput =
  'h-8 w-20 rounded border border-input bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary';

export default function ExportVideoDialog({ hide, servicesManager, viewportId }: Props) {
  const { t } = useTranslation('ExportVideo');
  const services = servicesManager.services;
  const viewport = services.cornerstoneViewportService.getCornerstoneViewport(viewportId);
  const stack: StackViewportLike | null = isStackViewport(viewport) ? viewport : null;
  const displaySet = useMemo(() => displaySetOfViewport(services, viewportId), [services, viewportId]);
  const total = stack ? stack.getImageIds().length : 0;
  const isUs = !!displaySet?.Modality?.includes('US');

  const [filename, setFilename] = useState(defaultFileName(displaySet?.Modality));
  const [format, setFormat] = useState<VideoFormat>('mp4');
  const [formats, setFormats] = useState<VideoFormat[]>([]);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(total);
  const [fps, setFps] = useState(clampFps(defaultFps(displaySet)));
  const [size, setSize] = useState<SizeChoice>('native');
  const [annotations, setAnnotations] = useState(true);
  const [watermark, setWatermark] = useState(true);
  const [hideTopBanner, setHideTopBanner] = useState(isUs);
  const [progress, setProgress] = useState<Progress>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);

  // Escape, the modal's close button or an outside click unmount the dialog:
  // stop a running export (its finally block restores the viewport).
  useEffect(() => () => abort.current?.abort(), []);

  const keep = useMemo(() => {
    if (!stack) {
      return { x: 0, y: 0, width: 1, height: 1 };
    }
    const { columns, rows } = imageSize(stack);
    return keptImageRect(columns, rows, hideTopBanner, ultrasoundRegionBounds(displaySet));
  }, [stack, hideTopBanner, displaySet]);

  const dims = useMemo(() => {
    if (!stack) {
      return { width: 512, height: 512 };
    }
    const kept = keptCanvasSize(stack, keep);
    return outputSize(size, kept.width, kept.height);
  }, [stack, keep, size]);

  // Which formats this browser can write at this size.
  useEffect(() => {
    let live = true;
    encoderSupport(dims.width, dims.height, fps).then(support => {
      if (!live) {
        return;
      }
      const available = (['mp4', 'webm'] as VideoFormat[]).filter(f => chooseFormat(support, f) === f);
      setFormats(available);
      const best = chooseFormat(support, 'mp4');
      if (best) {
        setFormat(current => (available.includes(current) ? current : best));
      }
      setNotice(!support.webCodecsH264 && support.mediaRecorderWebm ? t('mp4Unavailable') : null);
    });
    return () => {
      live = false;
    };
  }, [dims.width, dims.height, fps, t]);

  // Preview of the frame shown, as it will be exported.
  useEffect(() => {
    if (!stack || !preview.current || progress) {
      return;
    }
    const canvas = preview.current;
    canvas.width = dims.width;
    canvas.height = dims.height;
    drawCurrentFrame(stack, canvas, {
      keep,
      annotations,
      watermark: watermark ? t('watermarkText') : undefined,
    }).catch(() => undefined);
  }, [stack, keep, dims, annotations, watermark, progress, t]);

  const seconds = useMemo(() => {
    const [a, b] = clampRange(from, to, total);
    return Math.round(((b - a + 1) / clampFps(fps)) * 10) / 10;
  }, [from, to, total, fps]);

  const runExport = useCallback(async () => {
    if (!stack || !formats.length) {
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    const indices = frameIndices(from, to, total);
    const rate = clampFps(fps);
    const cine = services.cineService?.getState?.()?.cines?.[viewportId];
    const wasPlaying = !!cine?.isPlaying;
    const original = stack.getCurrentImageIdIndex();
    services.cineService?.setCine?.({ id: viewportId, isPlaying: false });
    const out = document.createElement('canvas');
    out.width = dims.width;
    out.height = dims.height;
    let sink;
    try {
      sink = await createSink(format, dims.width, dims.height, rate);
      setProgress({ current: 0, total: indices.length });
      for (let i = 0; i < indices.length; i++) {
        if (controller.signal.aborted) {
          throw new DOMException('cancelled', 'AbortError');
        }
        await showFrame(stack, indices[i]);
        await drawCurrentFrame(stack, out, {
          keep,
          annotations,
          watermark: watermark ? t('watermarkText') : undefined,
        });
        await sink.addFrame(out, i);
        setProgress({ current: i + 1, total: indices.length });
      }
      const blob = await sink.finish();
      download(blob, safeFileName(filename, sink.format));
      services.uiNotificationService?.show({
        title: t('title'),
        message: t('done', { frames: indices.length, seconds }),
        type: 'success',
      });
      hide();
    } catch (error) {
      sink?.cancel();
      const cancelled = (error as Error)?.name === 'AbortError';
      services.uiNotificationService?.show({
        title: t('title'),
        message: cancelled ? t('cancelled') : t('failed', { message: (error as Error)?.message || String(error) }),
        type: cancelled ? 'info' : 'error',
      });
      setProgress(null);
    } finally {
      abort.current = null;
      await showFrame(stack, original).catch(() => undefined);
      if (wasPlaying) {
        services.cineService?.setCine?.({ id: viewportId, isPlaying: true });
      }
    }
  }, [stack, formats, from, to, total, fps, services, viewportId, dims, format, keep, annotations, watermark, t, filename, seconds, hide]);

  if (!stack || !displaySet) {
    return <div className="text-foreground p-4">{t('disabled')}</div>;
  }

  const busy = !!progress;
  const formatOptions = formats.map(value => ({ value, label: t(value === 'mp4' ? 'formatMp4' : 'formatWebm') }));
  const sizeOptions = [
    { value: 'native', label: t('sizeNative') },
    { value: '1024', label: '1024' },
    { value: '512', label: '512' },
  ];

  return (
    <ImageModal>
      <ImageModal.Body>
        <ImageModal.ImageVisual>
          <div className="flex h-full w-full items-center justify-center">
            <canvas
              ref={preview}
              data-testid="export-video-preview"
              aria-label={t('preview')}
              className="max-h-full max-w-full"
            />
          </div>
        </ImageModal.ImageVisual>
        <ImageModal.ImageOptions>
          <div className="flex items-end space-x-2">
            <ImageModal.Filename value={filename} onChange={e => setFilename(e.target.value)} disabled={busy}>
              {t('fileName')}
            </ImageModal.Filename>
            {formatOptions.length > 0 && (
              <ImageModal.Filetype selected={format} onSelect={v => setFormat(v as VideoFormat)} options={formatOptions} />
            )}
          </div>
          <div className="text-foreground space-y-1">
            <div className="text-base">{t('frames')}</div>
            <div className="flex items-center gap-2 text-sm">
              <label className="flex items-center gap-1">
                {t('from')}
                <input type="number" min={1} max={total} value={from} disabled={busy} className={numberInput}
                  data-testid="export-video-from" onChange={e => setFrom(Number(e.target.value))} />
              </label>
              <label className="flex items-center gap-1">
                {t('to')}
                <input type="number" min={1} max={total} value={to} disabled={busy} className={numberInput}
                  data-testid="export-video-to" onChange={e => setTo(Number(e.target.value))} />
              </label>
            </div>
          </div>
          <div className="text-foreground flex items-end gap-3">
            <label className="space-y-1 text-sm">
              <div className="text-base">{t('fps')}</div>
              <input type="number" min={1} max={120} step={0.5} value={fps} disabled={busy} className={numberInput}
                data-testid="export-video-fps" onChange={e => setFps(Number(e.target.value))} />
            </label>
            <div className="space-y-1">
              <div className="text-base">{t('size')}</div>
              <ImageModal.Filetype selected={size} onSelect={v => setSize(v as SizeChoice)} options={sizeOptions} />
            </div>
          </div>
          <div className="text-muted-foreground text-xs" data-testid="export-video-summary">
            {t('frameCount', { count: frameIndices(from, to, total).length, fps: clampFps(fps), seconds })} · {dims.width}×{dims.height}
          </div>
          <ImageModal.SwitchOption checked={annotations} onCheckedChange={setAnnotations}>
            {t('includeAnnotations')}
          </ImageModal.SwitchOption>
          <ImageModal.SwitchOption checked={watermark} onCheckedChange={setWatermark}>
            {t('watermark')}
          </ImageModal.SwitchOption>
          <ImageModal.SwitchOption checked={hideTopBanner} onCheckedChange={setHideTopBanner}>
            {t('hideTopBanner')}
          </ImageModal.SwitchOption>
          {isUs && (
            <p className="rounded border border-orange-500/40 bg-orange-500/10 p-2 text-xs text-orange-200" data-testid="export-video-us-warning">
              {t('usWarning')}
            </p>
          )}
          <p className="text-muted-foreground text-xs">{t('noOverlays')}</p>
          {notice && <p className="text-xs text-orange-200">{notice}</p>}
          {!formats.length && <p className="text-xs text-red-300">{t('unsupported')}</p>}
          {busy && (
            <div className="space-y-1" data-testid="export-video-progress">
              <div className="text-foreground text-xs">
                {t('encoding', { current: progress.current, total: progress.total })}
              </div>
              <div className="bg-muted h-2 w-full overflow-hidden rounded">
                <div className="bg-primary h-full transition-[width]"
                  style={{ width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%` }} />
              </div>
            </div>
          )}
          <FooterAction className="mt-2">
            <FooterAction.Right>
              <FooterAction.Secondary onClick={() => (busy ? abort.current?.abort() : hide())}>
                {t('cancel')}
              </FooterAction.Secondary>
              <FooterAction.Primary onClick={runExport} disabled={busy || !formats.length}>
                {t('export')}
              </FooterAction.Primary>
            </FooterAction.Right>
          </FooterAction>
        </ImageModal.ImageOptions>
      </ImageModal.Body>
    </ImageModal>
  );
}

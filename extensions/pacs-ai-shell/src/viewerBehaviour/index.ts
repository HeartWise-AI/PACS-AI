import { applyPacsAiHotkeys } from './hotkeyBindings';
import { startCineAutoplay, stopCineAutoplay } from './cineAutoplay';
import { applyPacsAiCinePlayer } from './PacsAiCinePlayer';
import { startDisplaySetOrder, stopDisplaySetOrder } from './displaySetOrder';
import { addExportVideoButton, retranslateToolbarLabels } from '../exportVideo';

export { withPacsAiHotkeys, applyPacsAiHotkeys } from './hotkeyBindings';
export {
  AUTOPLAY_MODALITIES,
  preferredFrameRate,
  startCineAutoplay,
  stopCineAutoplay,
} from './cineAutoplay';
export { cineFrameRate, resolveFrameRate, roundFrameRate } from './cineFrameRate';
export { default as PacsAiCinePlayer, applyPacsAiCinePlayer } from './PacsAiCinePlayer';
export { startDisplaySetOrder, stopDisplaySetOrder } from './displaySetOrder';
export {
  default as CurrentSeriesLabel,
  addCurrentSeriesLabel,
  CURRENT_SERIES_BUTTON_ID,
  CURRENT_SERIES_UI_TYPE,
} from './CurrentSeriesLabel';

/**
 * The PACS-AI viewer behaviour (F15) for the mode being entered: arrow keys
 * change the series and page keys the image, in the study browser's series
 * order (displaySetOrder), our cine player, and cine autoplay for US and XA.
 * Run from onModeEnter; safe to run twice for the same mode (the second run
 * changes nothing).
 */
export function enterPacsAiViewerBehaviour(servicesManager): void {
  const services = servicesManager?.services;
  if (!services) {
    return;
  }
  applyPacsAiHotkeys(services.customizationService);
  applyPacsAiCinePlayer(services.customizationService);
  startDisplaySetOrder(servicesManager);
  startCineAutoplay(servicesManager);
  // After the mode seeded the toolbar: our button after Capture, raw labels fixed.
  addExportVideoButton(servicesManager);
  retranslateToolbarLabels(servicesManager);
}

/** Undoes enterPacsAiViewerBehaviour (the customizations end with the mode). */
export function exitPacsAiViewerBehaviour(servicesManager): void {
  stopCineAutoplay(servicesManager);
  stopDisplaySetOrder(servicesManager);
}

/**
 * "Export video" (Exporter la vidéo): a toolbar button next to OHIF's Capture
 * that saves the cine loop of the active US/XA viewport as MP4 (H.264) or
 * WebM. Built only on public OHIF extension APIs (commands module, toolbar
 * service register/evaluate functions, uiModalService, Icons.addIcon) so it
 * carries over OHIF upgrades without patching core.
 */
import React from 'react';
import i18n from '@ohif/i18n';
import { Icons } from '@ohif/ui-next';
import ExportVideoDialog from './ExportVideoDialog';
import { isExportableDisplaySet } from './exportVideoLogic';
import { isStackViewport } from './frameCapture';

export const EXPORT_VIDEO_COMMAND = 'pacsAiShowExportVideoModal';
export const EXPORT_VIDEO_BUTTON_ID = 'PacsAiExportVideo';
export const EXPORT_VIDEO_EVALUATE = 'evaluate.pacsAi.cineExport';
export const EXPORT_VIDEO_ICON = 'pacs-ai-export-video';
/** OHIF's image capture button; ours goes right after it. */
export const CAPTURE_BUTTON_ID = 'Capture';

/** Film frame with a down arrow (stroke icon, follows the toolbar colour). */
export function ExportVideoIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <rect x="4" y="6" width="15" height="12" rx="2" />
      <path d="M19 10.5l5-3v9l-5-3" />
      <path d="M11.5 20.5v4M9.5 22.5l2 2 2-2" />
    </svg>
  );
}

/** A cine loop is exportable from this viewport (evaluate function body). */
export function cineExportState(services, viewportId: string) {
  const disabled = { disabled: true, disabledText: i18n.t('ExportVideo:disabled') };
  if (!viewportId) {
    return disabled;
  }
  const viewport = services.cornerstoneViewportService?.getCornerstoneViewport(viewportId);
  if (!isStackViewport(viewport) || viewport.getImageIds().length < 2) {
    return disabled;
  }
  const uids: string[] = services.viewportGridService?.getDisplaySetsUIDsForViewport(viewportId) || [];
  const exportable = uids.some(uid => isExportableDisplaySet(services.displaySetService.getDisplaySetByUID(uid)));
  return exportable ? undefined : disabled;
}

export function getExportVideoCommands({ servicesManager }) {
  const actions = {
    [EXPORT_VIDEO_COMMAND]: () => {
      const { uiModalService, viewportGridService } = servicesManager.services;
      const viewportId = viewportGridService.getActiveViewportId();
      if (cineExportState(servicesManager.services, viewportId)) {
        return;
      }
      uiModalService.show({
        content: ExportVideoDialog,
        title: i18n.t('ExportVideo:title'),
        contentProps: { servicesManager, viewportId },
        containerClassName: 'max-w-4xl p-4',
      });
    },
  };
  return {
    actions,
    definitions: { [EXPORT_VIDEO_COMMAND]: { commandFn: actions[EXPORT_VIDEO_COMMAND] } },
    defaultContext: 'VIEWER',
  };
}

/** Section ids are inserted right after `afterId`, or at the end. */
export function insertAfter(list: string[], afterId: string, id: string): string[] {
  const without = list.filter(item => item !== id);
  const at = without.indexOf(afterId);
  return at < 0 ? [...without, id] : [...without.slice(0, at + 1), id, ...without.slice(at + 1)];
}

/**
 * Registers the button and its evaluate function, and puts it after Capture
 * in every section that has Capture (the primary toolbar). Idempotent.
 */
export function addExportVideoButton(servicesManager): void {
  const { toolbarService } = servicesManager?.services || {};
  if (!toolbarService) {
    return;
  }
  toolbarService.registerEvaluateFunction?.(EXPORT_VIDEO_EVALUATE, ({ viewportId }) =>
    cineExportState(servicesManager.services, viewportId)
  );
  const label = i18n.t('ExportVideo:button');
  toolbarService.register(
    [
      {
        id: EXPORT_VIDEO_BUTTON_ID,
        uiType: 'ohif.toolButton',
        props: {
          icon: EXPORT_VIDEO_ICON,
          label,
          tooltip: label,
          commands: EXPORT_VIDEO_COMMAND,
          evaluate: ['evaluate.action', EXPORT_VIDEO_EVALUATE],
        },
      },
    ],
    true
  );
  const sections: Record<string, string[]> = toolbarService.state?.buttonSections || {};
  let placed = false;
  Object.entries(sections).forEach(([key, ids]) => {
    if (Array.isArray(ids) && ids.includes(CAPTURE_BUTTON_ID)) {
      sections[key] = insertAfter(ids, CAPTURE_BUTTON_ID, EXPORT_VIDEO_BUTTON_ID);
      placed = true;
    }
  });
  if (placed) {
    // Broadcast the changed sections (public API; same state object).
    toolbarService.setButtons(toolbarService.getButtons());
  } else if (toolbarService.sections?.primary) {
    toolbarService.updateSection(toolbarService.sections.primary, [EXPORT_VIDEO_BUTTON_ID]);
  }
}

/** "Namespace:Key with spaces" left untranslated (labels computed at import). */
export const RAW_KEY = /^[A-Za-z][A-Za-z0-9]*:[^\s].*\s/;

function retranslate(value: unknown): unknown {
  if (typeof value === 'string' && RAW_KEY.test(value) && i18n.exists(value)) {
    return i18n.t(value);
  }
  if (Array.isArray(value)) {
    return value.map(retranslate);
  }
  if (value && typeof value === 'object' && !React.isValidElement(value)) {
    const out = value as Record<string, unknown>;
    for (const key of ['label', 'tooltip', 'disabledText', 'title', 'items', 'primary', 'secondary', 'props']) {
      if (key in out) {
        out[key] = retranslate(out[key]);
      }
    }
    return out;
  }
  return value;
}

/**
 * OHIF computes toolbar labels at import, before our i18n fix (see
 * registerLocales), so "Buttons:Window Level" & co. stayed raw: translate
 * them again on mode enter.
 */
export function retranslateToolbarLabels(servicesManager): void {
  const { toolbarService } = servicesManager?.services || {};
  const buttons = toolbarService?.getButtons?.();
  if (!buttons) {
    return;
  }
  Object.values(buttons).forEach(button => retranslate((button as { props?: unknown }).props));
  toolbarService.setButtons(buttons);
}

let iconAdded = false;
export function registerExportVideoIcon(): void {
  if (!iconAdded && (Icons as unknown as { addIcon?: Function }).addIcon) {
    (Icons as unknown as { addIcon: Function }).addIcon(EXPORT_VIDEO_ICON, ExportVideoIcon);
    iconAdded = true;
  }
}

import React, { useEffect } from 'react';

import { IconPresentationProvider, ToolButton } from '@ohif/ui-next';
import { Toolbar, usePatientInfo } from '@ohif/extension-default';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import { VIEWER_HEADER_SECTION } from '@pacs-ai/extension-inference/src/toolbar/getToolbarModule';

/**
 * Toolbar section of the chat button, filled by @pacs-ai/extension-chat on
 * every mode entry (its CHAT_BUTTON_SECTION; the shell does not import the
 * chat package).
 */
const CHAT_BUTTON_SECTION = 'pacsAiChat';

/**
 * The viewer header bar: the mode's primary toolbar, the PACS-AI header
 * section (the run-model menu, a toolbar button from
 * @pacs-ai/extension-inference) and the chat button section, centred in a
 * rounded bar.
 *
 * Built from the default extension's ViewerHeader as PACS-AI changed it: the
 * ui-next Header it used had its logo, secondary toolbar, undo/redo, patient
 * information and settings menu blocks removed, leaving only the centred
 * children. This bar renders that same markup without the Header component,
 * so ui-next's Header stays as upstream ships it.
 */
function PacsAiViewerHeader() {
  const { patientInfo } = usePatientInfo();
  const { setPatientInfo } = useStudyContext();

  useEffect(() => {
    // check if patientInfo is not empty (has PatientName and PatientID)
    if (patientInfo && patientInfo.PatientName && patientInfo.PatientID) {
      setPatientInfo({
        PatientName: patientInfo.PatientName,
        PatientID: patientInfo.PatientID,
      });
    }
  }, [patientInfo, setPatientInfo]);

  return (
    <IconPresentationProvider
      size="large"
      IconContainer={ToolButton}
    >
      <div className="pacs-ai-viewer-toolbar mb-2 w-full rounded-lg border border-white/10 bg-white/[0.05] p-1.5">
        <div className="pacs-ai-viewer-toolbar-tools">
          <Toolbar buttonSection="primary" />
        </div>
        <div className="pacs-ai-viewer-toolbar-actions">
          <Toolbar buttonSection={VIEWER_HEADER_SECTION} />
          <Toolbar buttonSection={CHAT_BUTTON_SECTION} />
        </div>
      </div>
    </IconPresentationProvider>
  );
}

export default PacsAiViewerHeader;

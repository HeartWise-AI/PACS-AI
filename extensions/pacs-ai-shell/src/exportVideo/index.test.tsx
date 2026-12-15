const translations: Record<string, string> = {
  'ExportVideo:button': 'Exporter la vidéo',
  'ExportVideo:title': 'Exporter la vidéo',
  'ExportVideo:disabled': 'Sélectionnez une boucle ciné',
  'Buttons:Window Level': 'Fenêtre/Niveau',
};
jest.mock(
  '@ohif/i18n',
  () => ({
    __esModule: true,
    default: { t: (key: string) => translations[key] ?? key, exists: (key: string) => key in translations },
  }),
  { virtual: true }
);
const mockAddIcon = jest.fn();
jest.mock('@ohif/ui-next', () => ({ Icons: { addIcon: (...args) => mockAddIcon(...args) } }), { virtual: true });
jest.mock('./ExportVideoDialog', () => ({ __esModule: true, default: () => null }));

import {
  addExportVideoButton,
  cineExportState,
  EXPORT_VIDEO_BUTTON_ID,
  EXPORT_VIDEO_COMMAND,
  EXPORT_VIDEO_EVALUATE,
  getExportVideoCommands,
  insertAfter,
  registerExportVideoIcon,
  retranslateToolbarLabels,
} from './index';

function stackViewport(frames: number) {
  return {
    element: document.createElement('div'),
    canvas: document.createElement('canvas'),
    getImageIds: () => Array.from({ length: frames }, (_, i) => `img${i}`),
    getCurrentImageIdIndex: () => 0,
    setImageIdIndex: jest.fn(),
    render: jest.fn(),
    worldToCanvas: jest.fn(),
    getImageData: jest.fn(),
  };
}

function services({ modality = 'US', frames = 30, viewport = stackViewport(30) as unknown } = {}) {
  return {
    cornerstoneViewportService: { getCornerstoneViewport: () => viewport },
    viewportGridService: { getDisplaySetsUIDsForViewport: () => ['ds1'], getActiveViewportId: () => 'vp1' },
    displaySetService: { getDisplaySetByUID: () => ({ Modality: modality, numImageFrames: frames }) },
    uiModalService: { show: jest.fn() },
  };
}

describe('export video button state', () => {
  test('enabled on a US or XA cine loop', () => {
    expect(cineExportState(services(), 'vp1')).toBeUndefined();
    expect(cineExportState(services({ modality: 'XA' }), 'vp1')).toBeUndefined();
  });

  test('disabled with a reason on a single frame, other modality or non-stack viewport', () => {
    const off = { disabled: true, disabledText: 'Sélectionnez une boucle ciné' };
    expect(cineExportState(services({ frames: 1, viewport: stackViewport(1) }), 'vp1')).toEqual(off);
    expect(cineExportState(services({ modality: 'CT' }), 'vp1')).toEqual(off);
    expect(cineExportState(services({ viewport: { type: 'video' } }), 'vp1')).toEqual(off);
    expect(cineExportState(services(), '')).toEqual(off);
  });
});

describe('export video command', () => {
  test('opens the dialog for the active viewport', () => {
    const s = services();
    const { actions, definitions } = getExportVideoCommands({ servicesManager: { services: s } });
    expect(definitions[EXPORT_VIDEO_COMMAND].commandFn).toBe(actions[EXPORT_VIDEO_COMMAND]);
    actions[EXPORT_VIDEO_COMMAND]();
    expect(s.uiModalService.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Exporter la vidéo', contentProps: expect.objectContaining({ viewportId: 'vp1' }) })
    );
  });

  test('does nothing on a viewport without a cine loop', () => {
    const s = services({ modality: 'CT' });
    getExportVideoCommands({ servicesManager: { services: s } }).actions[EXPORT_VIDEO_COMMAND]();
    expect(s.uiModalService.show).not.toHaveBeenCalled();
  });
});

describe('export video toolbar placement', () => {
  test('insertAfter puts the id right after Capture, once', () => {
    expect(insertAfter(['Zoom', 'Capture', 'Layout'], 'Capture', 'X')).toEqual(['Zoom', 'Capture', 'X', 'Layout']);
    expect(insertAfter(['X', 'Capture'], 'Capture', 'X')).toEqual(['Capture', 'X']);
    expect(insertAfter(['Zoom'], 'Capture', 'X')).toEqual(['Zoom', 'X']);
  });

  test('registers the button and evaluator, and places it after Capture', () => {
    const state = { buttons: {}, buttonSections: { primary: ['Zoom', 'Capture', 'Layout'], other: ['Zoom'] } };
    const toolbarService = {
      state,
      sections: { primary: 'primary' },
      register: jest.fn(buttons => buttons.forEach(b => (state.buttons[b.id] = b))),
      registerEvaluateFunction: jest.fn(),
      setButtons: jest.fn(),
      getButtons: () => state.buttons,
      updateSection: jest.fn(),
    };
    const servicesManager = { services: { ...services(), toolbarService } };
    addExportVideoButton(servicesManager);
    addExportVideoButton(servicesManager);
    expect(state.buttonSections.primary).toEqual(['Zoom', 'Capture', EXPORT_VIDEO_BUTTON_ID, 'Layout']);
    expect(state.buttonSections.other).toEqual(['Zoom']);
    expect(toolbarService.registerEvaluateFunction).toHaveBeenCalledWith(EXPORT_VIDEO_EVALUATE, expect.any(Function));
    const button = state.buttons[EXPORT_VIDEO_BUTTON_ID];
    expect(button.props).toEqual(
      expect.objectContaining({ label: 'Exporter la vidéo', commands: EXPORT_VIDEO_COMMAND })
    );
    const evaluate = toolbarService.registerEvaluateFunction.mock.calls[0][1];
    expect(evaluate({ viewportId: 'vp1' })).toBeUndefined();
    expect(toolbarService.updateSection).not.toHaveBeenCalled();
  });

  test('without Capture, the button goes to the end of the primary section', () => {
    const toolbarService = {
      state: { buttons: {}, buttonSections: {} },
      sections: { primary: 'primary' },
      register: jest.fn(),
      registerEvaluateFunction: jest.fn(),
      setButtons: jest.fn(),
      getButtons: () => ({}),
      updateSection: jest.fn(),
    };
    addExportVideoButton({ services: { toolbarService } });
    expect(toolbarService.updateSection).toHaveBeenCalledWith('primary', [EXPORT_VIDEO_BUTTON_ID]);
  });
});

describe('raw toolbar labels and icon', () => {
  test('"Namespace:Key with spaces" labels computed at import are translated again', () => {
    const buttons = {
      WindowLevel: { props: { label: 'Buttons:Window Level', tooltip: 'Buttons:Window Level', items: [{ props: { label: 'Buttons:Window Level' } }] } },
      Zoom: { props: { label: 'Zoom' } },
      Unknown: { props: { label: 'Buttons:Not A Key' } },
    };
    const toolbarService = { getButtons: () => buttons, setButtons: jest.fn() };
    retranslateToolbarLabels({ services: { toolbarService } });
    expect(buttons.WindowLevel.props.label).toBe('Fenêtre/Niveau');
    expect(buttons.WindowLevel.props.tooltip).toBe('Fenêtre/Niveau');
    expect(buttons.WindowLevel.props.items[0].props.label).toBe('Fenêtre/Niveau');
    expect(buttons.Zoom.props.label).toBe('Zoom');
    expect(buttons.Unknown.props.label).toBe('Buttons:Not A Key');
    expect(toolbarService.setButtons).toHaveBeenCalledWith(buttons);
  });

  test('the icon is added once', () => {
    registerExportVideoIcon();
    registerExportVideoIcon();
    expect(mockAddIcon).toHaveBeenCalledTimes(1);
    expect(mockAddIcon).toHaveBeenCalledWith('pacs-ai-export-video', expect.any(Function));
  });
});

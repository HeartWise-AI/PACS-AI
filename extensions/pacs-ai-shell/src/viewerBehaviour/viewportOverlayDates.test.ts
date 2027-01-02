import i18n from 'i18next';
import CustomizationService from '@ohif/core/src/services/CustomizationService/CustomizationService';
import ohifOverlay from '../../../cornerstone/src/customizations/viewportOverlayCustomization';
import { withViewerStudyDate } from './viewportOverlayDates';

const { language } = i18n;
afterEach(() => {
  i18n.language = language;
});

const TOP_LEFT = 'viewportOverlay.topLeft';

function serviceWithOverlay() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- no commands are run
  const service = new CustomizationService({ configuration: {}, commandsManager: {} } as any);
  const { Default } = service.Scope;
  service.setCustomizations(ohifOverlay as never, Default);
  service.setCustomizations({ [TOP_LEFT]: { $apply: withViewerStudyDate } } as never, Default);
  return service;
}

test("OHIF's overlay keeps its items, with the study date in the language of the viewer", () => {
  const items = serviceWithOverlay().getCustomization(TOP_LEFT) as unknown as Array<{
    id: string;
    inheritsFrom: string;
    contentF: (props: unknown) => string;
  }>;
  expect(items.map(item => item.id)).toEqual(ohifOverlay[TOP_LEFT].map(item => item.id));
  expect(items[0]).toMatchObject({ id: 'StudyDate', inheritsFrom: 'ohif.overlayItem' });

  const props = { referenceInstance: { StudyDate: '20001205', SeriesDescription: 'Run 1' } };
  i18n.language = 'fr';
  expect(items.map(item => item.contentF(props))).toEqual(['5 déc. 2000', 'Run 1']);
  i18n.language = 'en-US';
  expect(items[0].contentF(props)).toBe('Dec 5, 2000');
});

test('a mode with its own overlay keeps it', () => {
  const service = serviceWithOverlay();
  service.setCustomizations({ [TOP_LEFT]: [{ id: 'Own' }] } as never, service.Scope.Mode);
  expect(service.getCustomization(TOP_LEFT)).toEqual([{ id: 'Own' }]);
});

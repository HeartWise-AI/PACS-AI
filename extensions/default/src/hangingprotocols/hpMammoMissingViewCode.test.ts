import ImageSet from '../../../../platform/core/src/classes/ImageSet';
import HangingProtocolService from '../../../../platform/core/src/services/HangingProtocolService/HangingProtocolService';
import getHangingProtocolModule from '../getHangingProtocolModule';
import viewCode from './utils/viewCode';
import registerHangingProtocolAttributes from './utils/registerHangingProtocolAttributes';

const STUDY_UID = '1.2.826.0.1.3680043.10.543.1';
const CARDIAC_SERIES_UID = '1.2.826.0.1.3680043.10.543.1.1';
const NULL_SEQUENCE_SERIES_UID = '1.2.826.0.1.3680043.10.543.1.2';
const CC_SERIES_UID = '1.2.826.0.1.3680043.10.543.1.3';
const MAMMO_PROTOCOL_ID = '@ohif/hpMammo';

const ccViewCode = [{ CodingSchemeDesignator: 'SCT', CodeValue: '399162004' }];

function instance(fields) {
  return {
    StudyInstanceUID: STUDY_UID,
    SOPInstanceUID: `${fields.SeriesInstanceUID}.1`,
    Modality: 'CT',
    SeriesNumber: 1,
    SeriesDescription: '',
    PatientOrientation: ['A', 'R'],
    ...fields,
  };
}

function displaySetFrom(instances, fields) {
  const imageSet = new ImageSet(instances);
  imageSet.setAttributes({
    displaySetInstanceUID: fields.SeriesInstanceUID,
    StudyInstanceUID: STUDY_UID,
    SeriesInstanceUID: fields.SeriesInstanceUID,
    SeriesDescription: instances[0].SeriesDescription,
    SeriesNumber: instances[0].SeriesNumber,
    Modality: instances[0].Modality,
    numImageFrames: instances.length,
  });
  return imageSet;
}

function cardiacSeries() {
  const series = instance({
    SeriesInstanceUID: CARDIAC_SERIES_UID,
    SeriesDescription: 'Axial',
    Modality: 'CT',
  });
  return displaySetFrom([series], series);
}

function nullViewCodeSeries() {
  const series = instance({
    SeriesInstanceUID: NULL_SEQUENCE_SERIES_UID,
    SeriesDescription: 'Localizer',
    Modality: 'CT',
    SeriesNumber: 2,
    ViewCodeSequence: null,
  });
  return displaySetFrom([series], series);
}

function ccSeries() {
  const series = instance({
    SeriesInstanceUID: CC_SERIES_UID,
    SeriesDescription: 'R CC',
    Modality: 'MG',
    SeriesNumber: 3,
    PatientOrientation: ['P', 'L'],
    ViewCodeSequence: ccViewCode,
  });
  return displaySetFrom([series], series);
}

function study() {
  return { StudyInstanceUID: STUDY_UID, ModalitiesInStudy: ['CT'] };
}

function createService() {
  const commandsManager = { run: jest.fn(), runCommand: jest.fn() };
  const hangingProtocolService = new HangingProtocolService(commandsManager, { services: {} });
  registerHangingProtocolAttributes({
    servicesManager: { services: { hangingProtocolService } },
  });
  getHangingProtocolModule().forEach(({ name, protocol }) => {
    hangingProtocolService.addProtocol(name, protocol);
  });
  return hangingProtocolService;
}

function protocolChanges(service) {
  const events = [];
  service.subscribe(service.EVENTS.PROTOCOL_CHANGED, event => {
    events.push(event);
  });
  return events;
}

function runProtocol(service, displaySets, protocolId) {
  const activeStudy = study();
  return service.run({ studies: [activeStudy], activeStudy, displaySets }, protocolId, {
    stageIndex: 0,
  });
}

describe('mammography hanging protocol view code', () => {
  describe('viewCode', () => {
    it('returns undefined when the view-code sequence is missing', () => {
      expect(viewCode({ images: [{}] })).toBeUndefined();
      expect(viewCode({ images: [{ ViewCodeSequence: null }] })).toBeUndefined();
      expect(viewCode({ images: [{ ViewCodeSequence: [] }] })).toBeUndefined();
      expect(viewCode({})).toBeUndefined();
      expect(viewCode(undefined)).toBeUndefined();
    });

    it('returns the designator and value from a single read of the sequence', () => {
      let reads = 0;
      const displaySet = {
        images: [
          {
            get ViewCodeSequence() {
              reads += 1;
              if (reads > 1) {
                return undefined;
              }
              return ccViewCode;
            },
          },
        ],
      };

      expect(viewCode(displaySet)).toBe('SCT:399162004');
      expect(reads).toBe(1);
    });

    it('returns undefined when the sequence item has no code', () => {
      expect(
        viewCode({
          images: [{ ViewCodeSequence: [{ CodingSchemeDesignator: 'SCT' }] }],
        })
      ).toBeUndefined();
    });
  });

  describe('applying the protocol the viewer route applies', () => {
    it('places a study in the default layout when no mammography protocol is requested', () => {
      const service = createService();
      const events = protocolChanges(service);
      const displaySets = [cardiacSeries()];

      expect(() => runProtocol(service, displaySets, 'default')).not.toThrow();

      expect(events).toHaveLength(1);
      expect(events[0].protocol.id).toBe('default');
      expect(
        events[0].displaySetMatchDetails.get('defaultDisplaySetId').displaySetInstanceUID
      ).toBe(CARDIAC_SERIES_UID);
    });

    it('finishes mammography layout for a study whose series have no view code', () => {
      const service = createService();
      const events = protocolChanges(service);
      const displaySets = [cardiacSeries(), nullViewCodeSeries()];

      expect(() => runProtocol(service, displaySets, MAMMO_PROTOCOL_ID)).not.toThrow();

      expect(events).toHaveLength(1);
      expect(events[0].protocol.id).toBe(MAMMO_PROTOCOL_ID);
      expect(events[0].viewportMatchDetails.size).toBeGreaterThan(0);
    });

    it('accepts the mammography protocol id in any case', () => {
      const service = createService();
      const events = protocolChanges(service);

      expect(() => runProtocol(service, [cardiacSeries()], '@OHIF/HPMammo')).not.toThrow();

      expect(events).toHaveLength(1);
      expect(events[0].protocol.id).toBe(MAMMO_PROTOCOL_ID);
    });

    it('keeps a series that has a view code when another series has none', () => {
      const service = createService();
      const events = protocolChanges(service);
      const displaySets = [cardiacSeries(), nullViewCodeSeries(), ccSeries()];

      expect(() => runProtocol(service, displaySets, MAMMO_PROTOCOL_ID)).not.toThrow();

      expect(events).toHaveLength(1);
      expect(events[0].displaySetMatchDetails.get('RCC').displaySetInstanceUID).toBe(CC_SERIES_UID);
    });

    it('switches an already loaded study onto the mammography layout', () => {
      const service = createService();
      const displaySets = [cardiacSeries(), nullViewCodeSeries(), ccSeries()];
      runProtocol(service, displaySets, 'default');
      const events = protocolChanges(service);

      expect(() => service.setProtocol(MAMMO_PROTOCOL_ID, { stageIndex: 0 })).not.toThrow();

      expect(events).toHaveLength(1);
      expect(events[0].protocol.id).toBe(MAMMO_PROTOCOL_ID);
      expect(events[0].displaySetMatchDetails.get('RCC').displaySetInstanceUID).toBe(CC_SERIES_UID);
    });
  });
});

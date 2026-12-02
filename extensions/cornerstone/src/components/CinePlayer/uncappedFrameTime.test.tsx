import fs from 'fs';
import path from 'path';
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { act } from 'react';
import dcmjs from 'dcmjs';
import { Enums, StackViewport, getEnabledElement } from '@cornerstonejs/core';
import { utilities } from '@cornerstonejs/tools';
import { AppConfigProvider } from '@state';
import CineProvider from '../../../../../platform/ui-next/src/contextProviders/CineProvider';
import CineService from '../../../../../platform/core/src/services/CineService/CineService';
import getSopClassHandlerModule from '../../../../default/src/getSopClassHandlerModule';
import ActiveViewportBehavior from '../../utils/ActiveViewportBehavior';
import initCineService from '../../initCineService';
import { autoplayViewport, preferredFrameRate } from '../../../../pacs-ai-shell/src/viewerBehaviour/cineAutoplay';
import CinePlayer from './CinePlayer';

const { DicomMetaDictionary } = dcmjs.data;

/** Playback must stay inside this range. 60 fps is one frame per 16.7 ms. */
const MIN_FPS = 1;
const MAX_FPS = 60;
const MIN_DELAY_MS = 1000 / MAX_FPS;

const ULTRASOUND_MULTIFRAME = '1.2.840.10008.5.1.4.1.1.3.1';
const XA_STORAGE = '1.2.840.10008.5.1.4.1.1.12.1';

jest.mock('@ohif/ui-next', () => {
  const cine = jest.requireActual(
    '../../../../../platform/ui-next/src/contextProviders/CineProvider.tsx'
  );
  return { useCine: cine.useCine };
});

jest.mock('@cornerstonejs/core', () => {
  class StackViewport {}
  class VideoViewport {}
  class VolumeViewport {}
  class BaseVolumeViewport {}
  return {
    Enums: {
      Events: {
        VIEWPORT_NEW_IMAGE_SET: 'VIEWPORT_NEW_IMAGE_SET',
        VOLUME_VIEWPORT_NEW_VOLUME: 'VOLUME_VIEWPORT_NEW_VOLUME',
        DYNAMIC_VOLUME_DIMENSION_GROUP_CHANGED: 'DYNAMIC_VOLUME_DIMENSION_GROUP_CHANGED',
      },
      ViewportStatus: { RENDERED: 'rendered' },
    },
    eventTarget: {
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    cache: { getVolume: jest.fn() },
    getEnabledElement: jest.fn(),
    StackViewport,
    VideoViewport,
    VolumeViewport,
    BaseVolumeViewport,
    metaData: { get: jest.fn() },
    utilities: {
      triggerEvent: jest.fn(),
      scroll: jest.fn(),
      isGenericViewport: () => false,
    },
  };
});

jest.mock('@cornerstonejs/tools', () => {
  const cine = jest.requireActual(
    '../../../../../node_modules/@cornerstonejs/tools/dist/esm/utilities/cine/playClip.js'
  );
  return {
    utilities: {
      cine: {
        playClip: cine.playClip,
        stopClip: cine.stopClip,
      },
    },
  };
});

function tag(tagHex, vr, value) {
  return { [tagHex]: { vr, Value: value } };
}

/**
 * The stack SOP class handler's display set for one multiframe instance.
 * Frame Time is the DICOM JSON decimal string, the shape QIDO metadata has
 * after dcmjs naturalizeDataset.
 */
function displaySetFromFrameTime(frameTime: string, modality: 'US' | 'XA' | 'OT') {
  const sopClassUID = modality === 'XA' ? XA_STORAGE : ULTRASOUND_MULTIFRAME;
  const instance = DicomMetaDictionary.naturalizeDataset({
    ...tag('00080016', 'UI', [sopClassUID]),
    ...tag('00080018', 'UI', ['1.2.3.4.5.6']),
    ...tag('00080020', 'DA', ['20200101']),
    ...tag('00080030', 'TM', ['120000']),
    ...tag('00080060', 'CS', [modality]),
    ...tag('0008103E', 'LO', ['Synthetic']),
    ...tag('00181063', 'DS', [frameTime]),
    ...tag('0020000D', 'UI', ['1.2.3']),
    ...tag('0020000E', 'UI', ['1.2.3.4']),
    ...tag('00200011', 'IS', ['1']),
    ...tag('00200013', 'IS', ['1']),
    ...tag('00280008', 'IS', ['8']),
    ...tag('00280010', 'US', [2]),
    ...tag('00280011', 'US', [2]),
  });
  const imageId = 'wadors:synthetic/frames/1';
  const appContext = {
    appConfig: {},
    extensionManager: {
      getActiveDataSource: () => [
        {
          getImageIdsForDisplaySet: () => [imageId],
          retrieve: {},
        },
      ],
      getModuleEntry: () => ({
        exports: {
          getDynamicVolumeInfo: () => ({
            isDynamicVolume: false,
            timePoints: [[imageId]],
            splittingTag: null,
          }),
        },
      }),
    },
    servicesManager: {
      services: {
        customizationService: {
          getCustomization: () => ({
            sortFunctions: {},
            defaultSortFunctionName: 'default',
          }),
        },
      },
    },
  };
  const stackHandler = getSopClassHandlerModule(appContext)[0];
  const [displaySet] = stackHandler.getDisplaySetsFromSeries([instance]);
  return displaySet;
}

/** Modalities the cornerstone customization turns cine on for, from the source file. */
function shippedAutoCineModalities(): string[] {
  const source = fs.readFileSync(
    path.join(__dirname, '../../customizations/miscCustomization.ts'),
    'utf8'
  );
  const match = source.match(/autoCineModalities:\s*\[([^\]]*)\]/);
  const codes = match?.[1].match(/'([^']+)'/g) ?? [];
  return codes.map(code => code.slice(1, -1));
}

function stackViewport() {
  return Object.assign(new StackViewport(), {
    id: 'vp',
    getImageIds: () => ['frame-1', 'frame-2'],
    getTargetImageIdIndex: () => 0,
    viewportStatus: Enums.ViewportStatus.RENDERED,
  });
}

function intervalDelaysWhile(run: () => void): number[] {
  const delays: number[] = [];
  const spy = jest.spyOn(window, 'setInterval').mockImplementation(((
    _handler: TimerHandler,
    timeout?: number
  ) => {
    delays.push(Number(timeout));
    return 1 as unknown as ReturnType<typeof setInterval>;
  }) as typeof window.setInterval);
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return delays;
}

function expectSafePlayback(framesPerSecond: number, delays: number[]) {
  expect(delays.length).toBeGreaterThan(0);
  delays.forEach(delay => {
    expect(delay).toBeGreaterThanOrEqual(MIN_DELAY_MS);
  });
  expect(Number.isFinite(framesPerSecond)).toBe(true);
  expect(framesPerSecond).toBeGreaterThanOrEqual(MIN_FPS);
  expect(framesPerSecond).toBeLessThanOrEqual(MAX_FPS);
}

describe('DICOM frame time cine playback', () => {
  let element: HTMLElement;
  const originalPlayClip = utilities.cine.playClip;
  const cineServices: InstanceType<typeof CineService>[] = [];

  function clearSharedCineState() {
    cineServices.forEach(service => {
      const state = service.getState?.();
      if (state?.cines) {
        Object.keys(state.cines).forEach(id => delete state.cines[id]);
      }
    });
  }

  beforeEach(() => {
    clearSharedCineState();
    cleanup();
    utilities.cine.playClip = originalPlayClip;
    element = document.createElement('div');
    (getEnabledElement as jest.Mock).mockImplementation(() => ({
      viewportId: 'vp',
      viewport: stackViewport(),
    }));
  });

  afterEach(() => {
    clearSharedCineState();
    utilities.cine.playClip = originalPlayClip;
    cleanup();
    utilities.cine.stopClip(element);
    cineServices.length = 0;
  });

  test('the stack display set keeps the naturalized Frame Time', () => {
    const displaySet = displaySetFromFrameTime('0.001', 'US');
    expect(displaySet.FrameRate).toBe('0.001');
    expect(displaySet.instance.FrameTime).toBe('0.001');
    expect(displaySet.Modality).toBe('US');
  });

  test.each([
    ['US', '0.001'],
    ['XA', '0.001'],
    ['US', '10'],
  ])(
    '%s frame time %s ms does not schedule a sub-frame interval',
    (modality: 'US' | 'XA', frameTime) => {
      const displaySet = displaySetFromFrameTime(frameTime, modality);
      const cineService = {
        getState: () => ({ isCineEnabled: false }),
        setIsCineEnabled: jest.fn(),
        setCine: jest.fn(),
      };
      autoplayViewport(
        {
          services: {
            cineService,
            displaySetService: {
              getDisplaySetByUID: () => displaySet,
            },
            viewportGridService: {
              getDisplaySetsUIDsForViewport: () => [displaySet.displaySetInstanceUID],
            },
          },
        },
        'vp'
      );

      expect(cineService.setIsCineEnabled).toHaveBeenCalledWith(true);
      expect(cineService.setCine).toHaveBeenCalled();
      const { frameRate, isPlaying } = cineService.setCine.mock.calls.at(-1)[0];
      expect(isPlaying).toBe(true);

      const delays = intervalDelaysWhile(() => {
        utilities.cine.playClip(element, { framesPerSecond: frameRate, viewportId: 'vp' });
      });
      expectSafePlayback(frameRate, delays);
      expect(preferredFrameRate(displaySet)).toBeLessThanOrEqual(MAX_FPS);
      expect(preferredFrameRate(displaySet)).toBeGreaterThanOrEqual(MIN_FPS);
    }
  );

  test('a 15 fps and a 51 fps series keep their acquisition rate', () => {
    const fifteen = displaySetFromFrameTime('66.67', 'US');
    expect(preferredFrameRate(fifteen)).toBe(15);

    const echo = displaySetFromFrameTime('19.5', 'US');
    expect(preferredFrameRate(echo)).toBe(51);

    const delays = intervalDelaysWhile(() => {
      utilities.cine.playClip(element, { framesPerSecond: preferredFrameRate(fifteen) });
    });
    expect(delays[0]).toBeCloseTo(1000 / 15, 5);
  });

  test('opening a US series with a 0.001 ms frame time plays at a bounded rate', () => {
    const displaySet = displaySetFromFrameTime('0.001', 'US');
    const played: number[] = [];
    const realPlay = utilities.cine.playClip;
    utilities.cine.playClip = (el, options) => {
      played.push(options.framesPerSecond);
      return realPlay(el, options);
    };

    const cineService = new CineService();
    cineServices.push(cineService);
    const servicesManager = {
      services: {
        cineService,
        displaySetService: {
          getDisplaySetByUID: () => displaySet,
        },
        viewportGridService: {
          getState: () => ({
            viewports: new Map([
              [
                'vp',
                {
                  viewportId: 'vp',
                  viewportOptions: { viewportType: 'stack' },
                  displaySetInstanceUIDs: [displaySet.displaySetInstanceUID],
                },
              ],
            ]),
          }),
          getDisplaySetsUIDsForViewport: () => [displaySet.displaySetInstanceUID],
          getActiveViewportId: () => 'vp',
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active' },
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => null,
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { VIEWPORT_DATA_CHANGED: 'data' },
        },
        customizationService: {
          getCustomization: (key: string) => {
            if (key === 'autoCineModalities') {
              return shippedAutoCineModalities();
            }
            if (key === 'cinePlayer') {
              return () => null;
            }
            return undefined;
          },
        },
      },
    };
    initCineService(servicesManager);

    const delays: number[] = [];
    const spy = jest.spyOn(window, 'setInterval').mockImplementation(((
      _handler: TimerHandler,
      timeout?: number
    ) => {
      delays.push(Number(timeout));
      return 1 as unknown as ReturnType<typeof setInterval>;
    }) as typeof window.setInterval);

    const ui = render(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <div />
        </CineProvider>
      </AppConfigProvider>
    );

    ui.rerender(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <ActiveViewportBehavior
            servicesManager={servicesManager}
            viewportId="vp"
          />
          <CinePlayer
            enabledVPElement={element}
            viewportId="vp"
            servicesManager={servicesManager}
          />
        </CineProvider>
      </AppConfigProvider>
    );

    act(() => {
      autoplayViewport(servicesManager, 'vp');
    });
    act(() => {
      ui.unmount();
    });

    spy.mockRestore();
    utilities.cine.playClip = realPlay;

    expect(shippedAutoCineModalities()).toEqual(expect.arrayContaining(['US']));
    expect(cineService.getState().isCineEnabled).toBe(true);
    expect(played.length).toBeGreaterThan(0);
    expect(delays.length).toBeGreaterThan(0);
    delays.forEach(delay => expect(delay).toBeGreaterThanOrEqual(MIN_DELAY_MS));
    played.forEach(framesPerSecond => {
      expect(Number.isFinite(framesPerSecond)).toBe(true);
      expect(framesPerSecond).toBeGreaterThanOrEqual(MIN_FPS);
      expect(framesPerSecond).toBeLessThanOrEqual(MAX_FPS);
    });
  });

  test('frame time 0 does not schedule a zero-delay render loop', () => {
    const displaySet = displaySetFromFrameTime('0', 'US');
    expect(displaySet.FrameRate).toBe('0');
    expect(1000 / displaySet.FrameRate).toBe(Infinity);
    const played: number[] = [];
    const realPlay = utilities.cine.playClip;
    utilities.cine.playClip = (el, options) => {
      played.push(options.framesPerSecond);
      return realPlay(el, options);
    };
    const cineService = new CineService();
    cineServices.push(cineService);
    const servicesManager = {
      services: {
        cineService,
        displaySetService: { getDisplaySetByUID: () => displaySet },
        viewportGridService: {
          getState: () => ({
            viewports: new Map([
              [
                'vp',
                {
                  viewportId: 'vp',
                  viewportOptions: { viewportType: 'stack' },
                  displaySetInstanceUIDs: [displaySet.displaySetInstanceUID],
                },
              ],
            ]),
          }),
          getDisplaySetsUIDsForViewport: () => [displaySet.displaySetInstanceUID],
          getActiveViewportId: () => 'vp',
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active' },
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => null,
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { VIEWPORT_DATA_CHANGED: 'data' },
        },
        customizationService: {
          getCustomization: (key: string) => (key === 'cinePlayer' ? () => null : undefined),
        },
      },
    };
    initCineService(servicesManager);

    const delays: number[] = [];
    const spy = jest.spyOn(window, 'setInterval').mockImplementation(((
      _handler: TimerHandler,
      timeout?: number
    ) => {
      delays.push(Number(timeout));
      return 1 as unknown as ReturnType<typeof setInterval>;
    }) as typeof window.setInterval);

    const ui = render(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <div />
        </CineProvider>
      </AppConfigProvider>
    );
    ui.rerender(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <CinePlayer
            enabledVPElement={element}
            viewportId="vp"
            servicesManager={servicesManager}
          />
        </CineProvider>
      </AppConfigProvider>
    );
    act(() => {
      cineService.setIsCineEnabled(true);
    });
    act(() => {
      ui.unmount();
    });

    spy.mockRestore();
    utilities.cine.playClip = realPlay;

    expect(played).toEqual(Array(played.length).fill(24));
    delays.forEach(delay => expect(delay).toBeGreaterThanOrEqual(MIN_DELAY_MS));
  });

  test('a series acquired at 15 fps still plays at 15 fps', () => {
    const displaySet = displaySetFromFrameTime('66.67', 'XA');
    const played: number[] = [];
    const realPlay = utilities.cine.playClip;
    utilities.cine.playClip = (el, options) => {
      played.push(options.framesPerSecond);
      return realPlay(el, options);
    };
    const cineService = new CineService();
    cineServices.push(cineService);
    const servicesManager = {
      services: {
        cineService,
        displaySetService: { getDisplaySetByUID: () => displaySet },
        viewportGridService: {
          getState: () => ({
            viewports: new Map([
              [
                'vp',
                {
                  viewportId: 'vp',
                  viewportOptions: { viewportType: 'stack' },
                  displaySetInstanceUIDs: [displaySet.displaySetInstanceUID],
                },
              ],
            ]),
          }),
          getDisplaySetsUIDsForViewport: () => [displaySet.displaySetInstanceUID],
          getActiveViewportId: () => 'vp',
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active' },
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => null,
          subscribe: () => ({ unsubscribe() {} }),
          EVENTS: { VIEWPORT_DATA_CHANGED: 'data' },
        },
        customizationService: {
          getCustomization: (key: string) => (key === 'cinePlayer' ? () => null : undefined),
        },
      },
    };
    initCineService(servicesManager);

    const ui = render(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <div />
        </CineProvider>
      </AppConfigProvider>
    );
    ui.rerender(
      <AppConfigProvider value={{ autoPlayCine: true }}>
        <CineProvider service={cineService}>
          <CinePlayer
            enabledVPElement={element}
            viewportId="vp"
            servicesManager={servicesManager}
          />
        </CineProvider>
      </AppConfigProvider>
    );
    act(() => {
      autoplayViewport(servicesManager, 'vp');
    });
    act(() => {
      ui.unmount();
    });

    utilities.cine.playClip = realPlay;
    expect(played).toContain(15);
  });
});

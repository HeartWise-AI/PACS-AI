import { SOPClassHandlerId } from './id';
import { utils } from '@ohif/core';
import i18n from '@ohif/i18n';
import { utilities as csUtils, Enums as csEnums } from '@cornerstonejs/core';

const SOP_CLASS_UIDS = {
  VIDEO_MICROSCOPIC_IMAGE_STORAGE: '1.2.840.10008.5.1.4.1.1.77.1.2.1',
  VIDEO_PHOTOGRAPHIC_IMAGE_STORAGE: '1.2.840.10008.5.1.4.1.1.77.1.4.1',
  VIDEO_ENDOSCOPIC_IMAGE_STORAGE: '1.2.840.10008.5.1.4.1.1.77.1.1.1',
  /** Video only when encoded with one of the supported video transfer syntaxes */
  SECONDARY_CAPTURE_IMAGE_STORAGE: '1.2.840.10008.5.1.4.1.1.7',
  MULTIFRAME_TRUE_COLOR_SECONDARY_CAPTURE_IMAGE_STORAGE: '1.2.840.10008.5.1.4.1.1.7.4',
};

const sopClassUids = Object.values(SOP_CLASS_UIDS);

const SupportedTransferSyntaxes = {
  MPEG4_AVC_264_HIGH_PROFILE: '1.2.840.10008.1.2.4.102',
  MPEG4_AVC_264_BD_COMPATIBLE_HIGH_PROFILE: '1.2.840.10008.1.2.4.103',
  MPEG4_AVC_264_HIGH_PROFILE_FOR_2D_VIDEO: '1.2.840.10008.1.2.4.104',
  MPEG4_AVC_264_HIGH_PROFILE_FOR_3D_VIDEO: '1.2.840.10008.1.2.4.105',
  MPEG4_AVC_264_STEREO_HIGH_PROFILE: '1.2.840.10008.1.2.4.106',
  HEVC_265_MAIN_PROFILE: '1.2.840.10008.1.2.4.107',
  HEVC_265_MAIN_10_PROFILE: '1.2.840.10008.1.2.4.108',
};

const supportedTransferSyntaxUIDs = Object.values(SupportedTransferSyntaxes);

/**
 * Returns a loader that retrieves the video once per display set and publishes
 * the resulting URL as the rendered URL cornerstone's video viewports play.
 * The rendered retrieve fetches with the session authorization and returns a
 * blob URL, because a media element cannot attach request headers itself.
 */
function createGetVideoUrl(dataSource, videoUrlParams, imageId) {
  let videoUrlPromise;

  const retrieveVideoUrl = async () => {
    if (!dataSource.retrieve.renderedURL) {
      return dataSource.retrieve.directURL(videoUrlParams);
    }
    const { url } = await dataSource.retrieve.renderedURL(videoUrlParams);
    return url;
  };

  return () => {
    if (!videoUrlPromise) {
      videoUrlPromise = retrieveVideoUrl().then(url => {
        if (!url) {
          throw new Error(`Unable to retrieve video for ${imageId}`);
        }
        csUtils.genericMetadataProvider.add(imageId, {
          type: 'imageUrlModule',
          metadata: { rendered: url },
        });
        return url;
      });
      videoUrlPromise.catch(() => {
        videoUrlPromise = undefined;
      });
    }
    return videoUrlPromise;
  };
}

const _getDisplaySetsFromSeries = (instances, servicesManager, extensionManager) => {
  const dataSource = extensionManager.getActiveDataSource()[0];
  const thumbnailSrc = null;
  return instances
    .filter(metadata => {
      const tsuid =
        metadata.AvailableTransferSyntaxUID || metadata.TransferSyntaxUID || metadata['00083002'];

      return supportedTransferSyntaxUIDs.includes(tsuid);
    })
    .map(instance => {
      const { Modality, SOPInstanceUID, SeriesDescription = 'VIDEO', imageId } = instance;
      const { SeriesNumber, SeriesDate, SeriesInstanceUID, StudyInstanceUID, NumberOfFrames, url } =
        instance;
      const videoUrlParams = {
        instance,
        singlepart: 'video',
        tag: 'PixelData',
        url,
      };
      const getVideoUrl = createGetVideoUrl(dataSource, videoUrlParams, imageId);
      const displaySet = {
        //plugin: id,
        Modality,
        displaySetInstanceUID: utils.guid(),
        SeriesDescription,
        SeriesNumber,
        SeriesDate,
        SOPInstanceUID,
        SeriesInstanceUID,
        StudyInstanceUID,
        SOPClassHandlerId,
        referencedImages: null,
        measurements: null,
        getVideoUrl,
        viewportType: csEnums.ViewportType.VIDEO,
        instances: [instance],
        getThumbnailSrc: dataSource.retrieve.getGetThumbnailSrc?.(instance),
        thumbnailSrc,
        imageIds: [imageId],
        isDerivedDisplaySet: true,
        isLoaded: false,
        sopClassUids,
        numImageFrames: NumberOfFrames,
        instance,
        supportsWindowLevel: true,
        label: SeriesDescription || `${i18n.t('Series')} ${SeriesNumber} - ${i18n.t(Modality)}`,
      };
      return displaySet;
    });
};

export default function getSopClassHandlerModule(params) {
  const { servicesManager, extensionManager } = params;
  const getDisplaySetsFromSeries = instances => {
    return _getDisplaySetsFromSeries(instances, servicesManager, extensionManager);
  };

  return [
    {
      name: 'dicom-video',
      sopClassUids,
      getDisplaySetsFromSeries,
    },
  ];
}

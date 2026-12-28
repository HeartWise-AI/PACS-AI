import React from 'react';
import { useTranslation } from 'react-i18next';
import { viewerLocale } from '@pacs-ai/extension-core/src/utils/viewerDate';

/** What the study context carries of a series; everything but the number is optional. */
export interface PickableSeries {
  seriesNumber?: string | number;
  description?: string;
  modality?: string;
  imageSrc?: string;
  numImageFrames?: number | string;
  frameCount?: number;
  // Frames per second.
  frameRate?: number;
  // "10:20"
  acquisitionTime?: string;
}

interface SeriesRowProps {
  row: PickableSeries;
  checked: boolean;
  // The limit is reached: the row can be read and reached with the keys, not ticked.
  blocked: boolean;
  // Keeps the line of the reason in every row, so ticking never moves the list.
  reserveReason: boolean;
  tabIndex: 0 | -1;
  onClick: (event: React.MouseEvent) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onFocus: () => void;
}

const UID = /^\d+(\.\d+){4,}$/;
// Only a label, from what the series says of itself: it never changes what can be ticked.
const isFluoroscopy = ({ description, modality }: PickableSeries) =>
  modality?.toUpperCase() === 'RF' || /fluoro|radioscop|\bscopie\b/i.test(description ?? '');

const stateClasses = (checked: boolean, blocked: boolean) => {
  if (checked) {
    return 'cursor-pointer border-[#C8F03C] bg-[#2A3226] hover:bg-[#333D2D]';
  }
  return blocked
    ? 'cursor-not-allowed border-[#2E3434] bg-[#1A1E1F]'
    : 'cursor-pointer border-[#383F3E] bg-[#262C2E] hover:border-[#8E968D] hover:bg-[#2E3537]';
};

export const SeriesRow = React.forwardRef<HTMLDivElement, SeriesRowProps>(function SeriesRow(
  { row, checked, blocked, reserveReason, ...handlers },
  ref
) {
  const { t } = useTranslation('AIModelButton');
  const description = row.description?.trim();
  const frames = Number(row.frameCount ?? row.numImageFrames);
  const facts = [
    `${t('SeriesModalSeries')} ${row.seriesNumber ?? '—'}`,
    frames > 1 && t('SeriesModalFrames', { count: frames }),
    row.frameRate &&
      t('SeriesModalFrameRate', {
        rate: new Intl.NumberFormat(viewerLocale()).format(row.frameRate),
      }),
    row.acquisitionTime,
  ].filter(Boolean);

  return (
    <div
      ref={ref}
      role="checkbox"
      aria-checked={checked}
      aria-disabled={blocked || undefined}
      data-testid="select-series-row"
      className={`grid w-full select-none scroll-my-12 grid-cols-[72px_minmax(0,1fr)_24px] items-center gap-3 rounded-lg border p-2 text-left outline-none focus-visible:shadow-[0_0_0_2px_#1E2224,0_0_0_4px_#FFFFFF] sm:grid-cols-[88px_minmax(0,1fr)_24px] ${stateClasses(
        checked,
        blocked
      )}`}
      {...handlers}
    >
      <span className="flex h-[72px] w-[72px] items-center justify-center overflow-hidden rounded bg-black sm:h-[88px] sm:w-[88px]">
        {row.imageSrc ? (
          <img
            src={row.imageSrc}
            alt=""
            draggable={false}
            className={`h-full w-full object-contain ${blocked ? 'opacity-50' : ''}`}
          />
        ) : (
          <span className="text-[12px] text-[#A9B0A8]">{row.modality}</span>
        )}
      </span>{' '}
      <span className="min-w-0">
        <span
          className={`overflow-hidden break-words text-[14px] font-semibold leading-5 [-webkit-box-orient:vertical] [-webkit-line-clamp:2] [display:-webkit-box] ${
            blocked ? 'text-[#A9B0A8]' : 'text-[#F2F4F1]'
          }`}
        >
          {description && !UID.test(description) ? description : t('SeriesModalNoDescription')}
        </span>{' '}
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-4 text-[#A9B0A8]">
          {isFluoroscopy(row) && (
            <span
              className="rounded bg-[#1C2A40] px-1.5 text-[11px] font-semibold text-[#9CC3FF]"
              data-testid="select-series-fluoroscopy"
            >
              {t('SeriesModalFluoroscopy')}
            </span>
          )}{' '}
          <span>{facts.join(' · ')}</span>
        </span>{' '}
        {reserveReason && (
          <span className="block min-h-[16px] text-[12px] leading-4 text-[#F5C451]">
            {blocked && t('SeriesModalRowLimit')}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 items-center justify-center rounded border-2 ${
          checked
            ? 'border-[#C8F03C] bg-[#C8F03C] text-[#0B0D0C]'
            : blocked
              ? 'border-[#454D4C]'
              : 'border-[#8E968D]'
        }`}
      >
        {checked && (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.5"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
    </div>
  );
});

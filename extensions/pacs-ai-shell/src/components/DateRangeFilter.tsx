import React, { useEffect, useRef, useState } from 'react';
import { DayPickerRangeController } from 'react-dates';
import type { Moment } from 'moment';
import { useTranslation } from 'react-i18next';
import {
  viewerDateFormatLabel,
  viewerDateInputFormat,
} from '@pacs-ai/extension-core/src/utils/viewerDate';
import { parseDateInput } from './parseDateInput';
import closeInactive from '../assets/pacs/icons/close-inactive.png';

interface Dates {
  startDate: Moment | null;
  endDate: Moment | null;
}

type Side = keyof Dates;

interface DateRangeFilterProps extends Dates {
  /** Called with a whole range, or with no date at all, never with half a range. */
  onDatesChange: (dates: Dates) => void;
  /** True while the fields do not hold a range, or nothing at all: it must not be searched. */
  onInvalidChange: (invalid: boolean) => void;
  /** The user searched: also mark a date that is missing or not typed to its end. */
  showErrors?: boolean;
  renderMonthElement?: React.ComponentProps<typeof DayPickerRangeController>['renderMonthElement'];
}

const FIELDS = [
  {
    side: 'startDate',
    id: 'FilterStartDate',
    label: 'WorklistStartDate',
    placeholder: 'WorklistStartDatePlaceholder',
  },
  {
    side: 'endDate',
    id: 'FilterEndDate',
    label: 'WorklistEndDate',
    placeholder: 'WorklistEndDatePlaceholder',
  },
] as const;
const ERROR_ID = 'FilterDateError';
// "12/25/2026"
const WHOLE_DATE_LENGTH = 10;

const isSameDay = (one: Moment | null, other: Moment | null) =>
  one?.format('YYYYMMDD') === other?.format('YYYYMMDD');

const textsOf = ({ startDate, endDate }: Dates, format: string) => ({
  format,
  startDate: startDate?.format(format) ?? '',
  endDate: endDate?.format(format) ?? '',
});

const datesOf = (texts: ReturnType<typeof textsOf>): Dates => ({
  startDate: parseDateInput(texts.startDate, texts.format),
  endDate: parseDateInput(texts.endDate, texts.format),
});

/**
 * The first and last day of a search. The two texts are the state and are always read together.
 * The fields of react-dates also accept a day in the American order, whatever the language.
 */
export function DateRangeFilter({
  startDate,
  endDate,
  onDatesChange,
  onInvalidChange,
  showErrors = false,
  renderMonthElement,
}: DateRangeFilterProps) {
  const { t } = useTranslation('StudyList');
  const format = viewerDateInputFormat();
  const [texts, setTexts] = useState(() => textsOf({ startDate, endDate }, format));
  // The field in use; the calendar is open for it.
  const [active, setActive] = useState<Side | null>(null);
  const [isInCalendar, setIsInCalendar] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputs = useRef<Record<Side, HTMLInputElement | null>>({ startDate: null, endDate: null });

  // The page set other dates, or the language changed.
  useEffect(() => {
    setTexts(current => {
      const shown = datesOf(current);
      return current.format === format &&
        isSameDay(shown.startDate, startDate) &&
        isSameDay(shown.endDate, endDate)
        ? current
        : textsOf({ startDate, endDate }, format);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate?.format('YYYYMMDD'), endDate?.format('YYYYMMDD'), format]);

  const dates = datesOf(texts);
  const isEmpty = !texts.startDate.trim() && !texts.endDate.trim();
  const isReversed = !!dates.startDate && !!dates.endDate && dates.endDate < dates.startDate;
  const isInvalid = !isEmpty && (!dates.startDate || !dates.endDate || isReversed);

  useEffect(() => onInvalidChange(isInvalid), [isInvalid, onInvalidChange]);

  const isMarked = (side: Side) => {
    const text = texts[side].trim();
    if (!text) {
      return showErrors && !isEmpty;
    }
    if (!dates[side]) {
      return showErrors || active !== side || text.length >= WHOLE_DATE_LENGTH;
    }
    // Both may still be changed one after the other.
    return side === 'endDate' && isReversed && (showErrors || !active);
  };

  const change = (next: typeof texts) => {
    setTexts(next);
    const read = datesOf(next);
    const isRange = read.startDate && read.endDate && read.startDate <= read.endDate;
    if (isRange || (!next.startDate.trim() && !next.endDate.trim())) {
      onDatesChange(read);
    }
  };

  const close = () => {
    setActive(null);
    setIsInCalendar(false);
  };

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const closeOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        close();
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [active]);

  // After the first day was picked, or the calendar was left with the keyboard.
  useEffect(() => {
    if (active && !isInCalendar) {
      inputs.current[active]?.focus();
    }
  }, [active, isInCalendar]);

  const hasError = isMarked('startDate') || isMarked('endDate');

  return (
    <div className="w-full">
      <div
        ref={containerRef}
        className="pacs-date-range relative w-full"
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
            close();
          }
        }}
        onKeyDown={event => {
          if (event.key === 'Escape' && active) {
            event.stopPropagation();
            inputs.current[active]?.focus();
            close();
          }
        }}
      >
        <div className="DateRangePickerInput">
          {FIELDS.map(({ side, id, label, placeholder }, index) => (
            <React.Fragment key={side}>
              {index > 0 && <div className="DateRangePickerInput_arrow" />}
              <div className="DateInput">
                <input
                  ref={input => {
                    inputs.current[side] = input;
                  }}
                  id={id}
                  type="text"
                  autoComplete="off"
                  className="DateInput_input"
                  value={texts[side]}
                  placeholder={t(placeholder, { format: viewerDateFormatLabel() })}
                  aria-label={t(label)}
                  aria-invalid={isMarked(side) || undefined}
                  aria-describedby={isMarked(side) ? ERROR_ID : undefined}
                  onChange={event => {
                    setActive(side);
                    change({ ...texts, [side]: event.target.value });
                  }}
                  onFocus={() => {
                    setActive(side);
                    setIsInCalendar(false);
                  }}
                  onClick={() => setActive(side)}
                  onKeyDown={event => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      setActive(side);
                      setIsInCalendar(true);
                    } else if (event.key === 'Enter') {
                      // The page searches: the calendar would cover the results.
                      close();
                    }
                  }}
                  onBlur={() =>
                    setTexts(current => ({
                      ...current,
                      [side]: datesOf(current)[side]?.format(current.format) ?? current[side],
                    }))
                  }
                />
              </div>
            </React.Fragment>
          ))}
        </div>
        {active && (
          <div className="DateRangePicker_picker absolute left-0 top-full mt-2">
            <DayPickerRangeController
              startDate={dates.startDate}
              endDate={isReversed ? null : dates.endDate}
              focusedInput={active}
              onDatesChange={picked => change(textsOf(picked, format))}
              onFocusChange={next => {
                if (next) {
                  setActive(next);
                } else {
                  // The last day was picked.
                  inputs.current.endDate?.focus();
                  close();
                }
              }}
              initialVisibleMonth={
                dates[active] || dates.startDate || dates.endDate
                  ? () => (dates[active] ?? dates.startDate ?? dates.endDate)!.clone()
                  : null
              }
              isFocused={isInCalendar}
              onBlur={() => setIsInCalendar(false)}
              isOutsideRange={() => false}
              minimumNights={0}
              numberOfMonths={2}
              hideKeyboardShortcutsPanel
              renderMonthElement={renderMonthElement}
            />
          </div>
        )}
        {!isEmpty && (
          <button
            type="button"
            onClick={() => {
              close();
              change(textsOf({ startDate: null, endDate: null }, format));
            }}
            aria-label={t('WorklistClearDates')}
            className="focus-visible:ring-primary absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded focus:outline-none focus-visible:ring-2"
          >
            <img
              src={closeInactive}
              alt=""
              className="w-4"
            />
          </button>
        )}
      </div>
      {hasError && (
        <p
          id={ERROR_ID}
          role="alert"
          className="mt-1 text-[13px] text-[#FFB199]"
        >
          {t('WorklistDateInvalid', { format: viewerDateFormatLabel() })}
        </p>
      )}
    </div>
  );
}

export default DateRangeFilter;

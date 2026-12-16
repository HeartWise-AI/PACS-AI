import { getWorklistPaginationItems } from './worklistPagination';

describe('worklist pagination', () => {
  it('shows every page for a short result set', () => {
    expect(getWorklistPaginationItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('condenses a large result set around the current page', () => {
    expect(getWorklistPaginationItems(50, 100)).toEqual([
      1,
      'start-ellipsis',
      49,
      50,
      51,
      'end-ellipsis',
      100,
    ]);
  });

  it('keeps useful neighboring pages near either edge', () => {
    expect(getWorklistPaginationItems(2, 100)).toEqual([1, 2, 3, 4, 5, 'end-ellipsis', 100]);
    expect(getWorklistPaginationItems(99, 100)).toEqual([1, 'start-ellipsis', 96, 97, 98, 99, 100]);
  });
});

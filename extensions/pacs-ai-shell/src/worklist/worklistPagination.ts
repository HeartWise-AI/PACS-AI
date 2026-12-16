export type WorklistPaginationItem = number | 'start-ellipsis' | 'end-ellipsis';

export function getWorklistPaginationItems(
  currentPage: number,
  totalPages: number
): WorklistPaginationItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: Math.max(0, totalPages) }, (_, index) => index + 1);
  }

  const page = Math.min(Math.max(1, currentPage), totalPages);
  if (page <= 4) {
    return [1, 2, 3, 4, 5, 'end-ellipsis', totalPages];
  }
  if (page >= totalPages - 3) {
    return [
      1,
      'start-ellipsis',
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [1, 'start-ellipsis', page - 1, page, page + 1, 'end-ellipsis', totalPages];
}

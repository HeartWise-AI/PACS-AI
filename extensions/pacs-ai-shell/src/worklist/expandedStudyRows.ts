export type ExpandedStudyRows = Record<string, true>;

export function toggleExpandedStudyRow(
  expandedStudyRows: ExpandedStudyRows,
  studyInstanceUID: string
): ExpandedStudyRows {
  // Keep the study list accordion-like so opening several detailed histories
  // cannot make the worklist grow into a second document-sized scroll area.
  if (!expandedStudyRows[studyInstanceUID]) {
    return { [studyInstanceUID]: true };
  }

  return {};
}

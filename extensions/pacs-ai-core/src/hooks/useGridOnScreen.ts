import { useViewportGrid } from '@ohif/ui-next';

/** The viewports of the grid, as the viewer renders them or as the grid service has them. */
export interface ViewportGrid {
  activeViewportId?: string | null;
  viewports?: unknown;
}

/**
 * The viewport grid of this render. ViewportGridService gives it in an effect and announces a change in a timeout: a
 * component that listens to the service shows the last exam for a moment after the viewer shows the next one.
 */
export default function useGridOnScreen(): ViewportGrid {
  const [grid] = useViewportGrid();
  return grid;
}

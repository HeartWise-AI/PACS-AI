/**
 * The procedure phase a stored model result says it is of, when that is another phase than the
 * diagnostic one; null for a diagnostic result or one that does not say. Read from the result
 * itself (study-service writes it there, also when a run is reclassified), for the surfaces
 * that show a result without the phase lines of the viewer.
 */
export function otherRunPhaseOfResult(result: unknown): string | null {
  if (typeof result !== 'object' || result === null) {
    return null;
  }
  const { runPhase, diagnosticSelection } = result as {
    runPhase?: unknown;
    diagnosticSelection?: unknown;
  };
  const selection =
    typeof diagnosticSelection === 'object' && diagnosticSelection !== null
      ? (diagnosticSelection as { runPhase?: unknown }).runPhase
      : null;
  return (
    [selection, runPhase]
      .map(phase => (typeof phase === 'string' ? phase.trim() : ''))
      .find(phase => phase && phase !== 'diagnostic') ?? null
  );
}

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

/**
 * The same for the result of an execution as api-pacs gives it: api-pacs names the phase on
 * the envelope (`runPhase`, "unknown" when the run and its job disagree), study-service in the
 * result itself.
 */
export function otherRunPhaseOfExecutionResult(
  execution: { runPhase?: string | null; result?: unknown } | null | undefined
): string | null {
  const named = execution?.runPhase?.trim();
  return named && named !== 'diagnostic' ? named : otherRunPhaseOfResult(execution?.result ?? null);
}

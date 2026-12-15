/**
 * The solver's default tolerances, as stated in exports (ADR-011). A mirror of
 * crates/kinematics-core/src/tolerances.rs (the guarded source); a test keeps the two equal.
 */
export const SOLVER_TOLERANCES = {
  residualTol: 1e-10,
  rankRelTol: 1e-9,
  limitTol: 1e-9,
  rateTol: 1e-8,
  maxIterations: 50,
} as const;

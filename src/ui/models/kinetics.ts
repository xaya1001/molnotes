/** Hyperbolic protein loss as a percentage of the baseline. */
export function degradation(dmax: number, halfMax: number, drug: number) {
  return (dmax * drug) / (halfMax + drug);
}

/** Concentration giving 50% absolute loss, if it can be reached at finite concentration. */
export function absoluteHalfLoss(dmax: number, halfMax: number) {
  return dmax > 50 ? (halfMax * 50) / (dmax - 50) : null;
}

/** Protein level as a percentage of baseline, with constant synthesis before and after washout. */
export function proteinAt(
  time: number,
  halfLife: number,
  kdeg: number,
  washout: number,
) {
  const basal = Math.LN2 / halfLife;
  const steady = basal / (basal + kdeg);
  const atWashout = steady + (1 - steady) * Math.exp(-(basal + kdeg) * washout);
  return (
    100 *
    (time <= washout
      ? steady + (1 - steady) * Math.exp(-(basal + kdeg) * time)
      : 1 + (atWashout - 1) * Math.exp(-basal * (time - washout)))
  );
}

/** Rapid equilibrium, excess inhibitor, constant free concentration. */
export const kobs = (inhibitor: number, ki: number, kinact: number) =>
  (kinact * inhibitor) / (ki + inhibitor);

/** Fraction inactivated from initially active protein, without resynthesis or depletion. */
export const engagement = (rate: number, minutes: number) =>
  -Math.expm1(-rate * minutes);

/** Ki and the result in nM, ATP and Km in the same units. */
export function apparentKi(kiNm: number, atpUm: number, kmUm: number) {
  return kiNm * (1 + atpUm / kmUm);
}

export function competitiveIC50(ki: number, substrateOverKm: number) {
  return ki * (1 + substrateOverKm);
}

/** Free ligand and Kd in nM; Kd > 0; reversible 1:1 equilibrium. */
export function occupancy(ligand: number, kd: number) {
  return ligand / (kd + ligand);
}

/** Mean residence time in the inverse units of the dissociation rate. */
export function residence(koff: number) {
  return 1 / koff;
}

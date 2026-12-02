export const FSR_RESIDENTIAL_SIDE_FEE = 495;

export interface RecruitingInputs {
  grossCommission: string;
  closedSides: string;
  agentSplit: string;
  monthlyFee: string;
  annualFee: string;
  transactionFee: string;
  hasSplitCap: boolean;
  splitCap: string;
}

export type RecruitingField = Exclude<keyof RecruitingInputs, "hasSplitCap">;

export interface RecruitingComparison {
  currentSplitCost: number;
  currentOtherFees: number;
  currentBrokerageCost: number;
  fsrBrokerageCost: number;
  currentNet: number;
  fsrNet: number;
  difference: number;
  closedSides: number;
}

export const RECRUITING_EXAMPLE: RecruitingInputs = {
  grossCommission: "100000",
  closedSides: "10",
  agentSplit: "80",
  monthlyFee: "0",
  annualFee: "0",
  transactionFee: "0",
  hasSplitCap: false,
  splitCap: "16000",
};

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function parseAmount(raw: string, max: number) {
  const trimmed = raw.trim();
  // Empty values stay unknown. Reject exponent syntax and nonfinite values.
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

export function compareRecruitingPlan(inputs: RecruitingInputs): {
  comparison: RecruitingComparison | null;
  errors: Partial<Record<RecruitingField, string>>;
} {
  const errors: Partial<Record<RecruitingField, string>> = {};
  const grossCommission = parseAmount(inputs.grossCommission, 10_000_000);
  const closedSides = parseAmount(inputs.closedSides, 1000);
  const agentSplit = parseAmount(inputs.agentSplit, 100);
  const monthlyFee = parseAmount(inputs.monthlyFee, 100_000);
  const annualFee = parseAmount(inputs.annualFee, 1_000_000);
  const transactionFee = parseAmount(inputs.transactionFee, 100_000);
  const splitCap = inputs.hasSplitCap ? parseAmount(inputs.splitCap, 10_000_000) : null;

  if (grossCommission === null) errors.grossCommission = "Enter commission income from $0 to $10,000,000.";
  if (closedSides === null || !Number.isInteger(closedSides)) errors.closedSides = "Enter a whole number of closed sides from 0 to 1,000.";
  if (agentSplit === null) errors.agentSplit = "Enter the percentage you keep, from 0 to 100.";
  if (monthlyFee === null) errors.monthlyFee = "Enter a monthly fee from $0 to $100,000. Use 0 if none.";
  if (annualFee === null) errors.annualFee = "Enter an annual fee from $0 to $1,000,000. Use 0 if none.";
  if (transactionFee === null) errors.transactionFee = "Enter a fee per side from $0 to $100,000. Use 0 if none.";
  if (inputs.hasSplitCap && splitCap === null) errors.splitCap = "Enter an annual split cap from $0 to $10,000,000.";
  if (grossCommission !== null && grossCommission > 0 && closedSides === 0) {
    errors.closedSides = "Enter at least one closed side for commission income above $0.";
  }

  if (Object.keys(errors).length || grossCommission === null || closedSides === null
    || agentSplit === null || monthlyFee === null || annualFee === null || transactionFee === null) {
    return { comparison: null, errors };
  }

  const uncappedSplitCost = grossCommission * (100 - agentSplit) / 100;
  const currentSplitCost = money(inputs.hasSplitCap && splitCap !== null
    ? Math.min(uncappedSplitCost, splitCap)
    : uncappedSplitCost);
  const currentOtherFees = money(monthlyFee * 12 + annualFee + transactionFee * closedSides);
  const currentBrokerageCost = money(currentSplitCost + currentOtherFees);
  const fsrBrokerageCost = money(closedSides * FSR_RESIDENTIAL_SIDE_FEE);
  const currentNet = money(grossCommission - currentBrokerageCost);
  const fsrNet = money(grossCommission - fsrBrokerageCost);

  return {
    errors,
    comparison: {
      currentSplitCost,
      currentOtherFees,
      currentBrokerageCost,
      fsrBrokerageCost,
      currentNet,
      fsrNet,
      difference: money(fsrNet - currentNet),
      closedSides,
    },
  };
}

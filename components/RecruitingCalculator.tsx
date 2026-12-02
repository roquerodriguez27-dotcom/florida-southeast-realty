"use client";

import { useId, useState } from "react";
import {
  compareRecruitingPlan,
  FSR_RESIDENTIAL_SIDE_FEE,
  RECRUITING_EXAMPLE,
  type RecruitingField,
  type RecruitingInputs,
} from "@/lib/recruiting";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const signedDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2, signDisplay: "exceptZero" });

export default function RecruitingCalculator() {
  const id = useId();
  const [inputs, setInputs] = useState<RecruitingInputs>({ ...RECRUITING_EXAMPLE });
  const { comparison, errors } = compareRecruitingPlan(inputs);

  function field(key: RecruitingField, label: string, options: { hint?: string; max?: number; step?: string } = {}) {
    const error = errors[key];
    return (
      <div>
        <label htmlFor={`${id}-${key}`} className="block text-sm font-medium text-tide">{label}</label>
        {options.hint && <p id={`${id}-${key}-hint`} className="mt-1 text-sm leading-relaxed text-ink/65">{options.hint}</p>}
        <input
          id={`${id}-${key}`}
          name={key}
          type="number"
          inputMode={key === "closedSides" ? "numeric" : "decimal"}
          min="0"
          max={options.max}
          step={options.step ?? "0.01"}
          value={inputs[key]}
          onChange={(event) => setInputs((current) => ({ ...current, [key]: event.target.value }))}
          aria-invalid={Boolean(error)}
          aria-describedby={[options.hint ? `${id}-${key}-hint` : "", error ? `${id}-${key}-error` : ""].filter(Boolean).join(" ") || undefined}
          className={`mt-2 w-full rounded-sm border bg-white px-4 py-3 text-base text-ink ${error ? "border-hibiscus" : "border-tide/25"}`}
        />
        {error && <p id={`${id}-${key}-error`} className="mt-2 text-sm text-hibiscus">{error}</p>}
      </div>
    );
  }

  return (
    <section id="commission-calculator" aria-labelledby={`${id}-heading`} className="scroll-mt-24 bg-keystone py-16 md:py-20">
      <div className="container-fsre">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.16em] text-hibiscus">Compare the numbers</p>
          <h2 id={`${id}-heading`} className="mt-3 font-display text-3xl leading-tight text-tide md:text-4xl">What could you keep with FSR?</h2>
          <p className="mt-4 text-base leading-relaxed text-ink/75">
            Compare your current brokerage costs with {dollars.format(FSR_RESIDENTIAL_SIDE_FEE)} per closed residential transaction side.
            Start with the example below, then enter your own annual production and fees.
          </p>
        </div>

        <div className="mt-9 grid items-start gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-sm border border-tide/15 bg-white p-6 md:p-8">
            <fieldset>
              <legend className="font-display text-xl text-tide">Your annual residential sales</legend>
              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                {field("grossCommission", "Annual gross commission ($)", { hint: "Income before brokerage splits and fees.", max: 10_000_000 })}
                {field("closedSides", "Closed transaction sides", { hint: "Count each side you close in that same year.", max: 1000, step: "1" })}
              </div>
            </fieldset>

            <fieldset className="mt-7 border-t border-tide/10 pt-6">
              <legend className="px-1 font-display text-xl text-tide">Your current brokerage</legend>
              <div className="mt-3 grid gap-5 sm:grid-cols-2">
                {field("agentSplit", "Commission you keep (%)", { hint: "For an 80/20 split, enter 80.", max: 100 })}
                {field("transactionFee", "Additional fee per closed side ($)", { hint: "Use 0 if your brokerage has no side fee.", max: 100_000 })}
                {field("monthlyFee", "Monthly brokerage fees ($)", { max: 100_000 })}
                {field("annualFee", "Annual brokerage fees ($)", { max: 1_000_000 })}
              </div>
              <label className="mt-6 flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-tide">
                <input
                  type="checkbox"
                  checked={inputs.hasSplitCap}
                  onChange={(event) => setInputs((current) => ({ ...current, hasSplitCap: event.target.checked }))}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-tide)]"
                />
                My current brokerage caps its share of my commission each year.
              </label>
              {inputs.hasSplitCap && <div className="mt-4">
                {field("splitCap", "Annual cap on brokerage split ($)", {
                  hint: "The cap applies only to the percentage split. Monthly, annual and per-side fees continue in this estimate.",
                  max: 10_000_000,
                })}
              </div>}
            </fieldset>
            <button type="button" onClick={() => setInputs({ ...RECRUITING_EXAMPLE })} className="mt-6 min-h-11 text-sm font-medium text-tide underline underline-offset-4">
              Reset to example
            </button>
          </div>

          <div className="rounded-sm bg-tide p-6 text-sand md:p-8 lg:sticky lg:top-28">
            <p className="text-sm font-medium uppercase tracking-[0.14em] text-brass">Annual comparison</p>
            <div aria-live="polite" aria-atomic="true">
              {comparison ? <>
                <p className="mt-5 text-base text-sand/85">Estimated change with FSR</p>
                <p className="mt-2 break-words font-display text-4xl leading-tight md:text-5xl">{signedDollars.format(comparison.difference)}</p>
                <p className="mt-3 text-sm leading-relaxed text-sand/80">
                  {comparison.difference > 0
                    ? "More commission retained with FSR, using the figures you entered."
                    : comparison.difference < 0
                      ? "Less commission retained with FSR. Your current plan costs less using these figures."
                      : "Both plans have the same brokerage cost using these figures."}
                </p>
                <dl className="mt-7 space-y-4 border-y border-sand/20 py-6 text-sm">
                  <div className="flex justify-between gap-4"><dt className="text-sand/80">Current brokerage costs</dt><dd className="shrink-0 font-medium">{dollars.format(comparison.currentBrokerageCost)}</dd></div>
                  <div className="flex justify-between gap-4"><dt className="text-sand/80">FSR: {comparison.closedSides} sides × ${FSR_RESIDENTIAL_SIDE_FEE}</dt><dd className="shrink-0 font-medium">{dollars.format(comparison.fsrBrokerageCost)}</dd></div>
                  <div className="flex justify-between gap-4 border-t border-sand/15 pt-4"><dt className="text-sand/80">You retain with your current plan</dt><dd className="shrink-0 font-medium">{dollars.format(comparison.currentNet)}</dd></div>
                  <div className="flex justify-between gap-4"><dt className="text-sand/80">You retain with FSR</dt><dd className="shrink-0 font-medium">{dollars.format(comparison.fsrNet)}</dd></div>
                </dl>
              </> : <div className="my-6 rounded-sm border border-sand/25 p-5">
                <p className="font-display text-xl">Complete your comparison</p>
                <p className="mt-3 text-sm leading-relaxed text-sand/80">Check the highlighted fields. Enter 0 for a fee you do not pay; an empty field cannot be calculated.</p>
              </div>}
            </div>
            <p className="mt-5 text-sm leading-relaxed text-sand/75">
              Illustrative estimate before taxes and business expenses, including MLS, association, licensing and insurance costs.
              The comparison assumes the same production at both brokerages and a full year of current recurring fees.
              Referral, team, franchise and other charges are excluded unless entered in the current fees.
              Savings and income are not guaranteed; review the written affiliation terms.
            </p>
            <a href="#apply" className="mt-7 block rounded-sm bg-hibiscus px-5 py-3.5 text-center text-base font-medium text-white transition-colors hover:bg-hibiscus-dark">Discuss your plan with Roque</a>
            <p className="mt-4 text-center text-sm text-sand/65">Your calculator entries stay in this page and are not sent with an inquiry.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

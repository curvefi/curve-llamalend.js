import type { TAmount, TGas } from "../../../interfaces.js";
import type { ILoanBase, ILoanEstimateGasBase } from "../common/loan.js";

export interface ILoanV2 extends ILoanBase {
    repayBands: (params: { debt: TAmount; address?: string; shrink?: boolean }) => Promise<[number, number]>;
    repayPrices: (params: { debt: TAmount; address?: string; shrink?: boolean }) => Promise<string[]>;
    repayHealth: (params: { debt: TAmount; shrink?: boolean; full?: boolean; address?: string }) => Promise<string>;
    repay: (params: { debt: TAmount; address?: string; shrink?: boolean; isMax?: boolean }) => Promise<string>;

    estimateGas: ILoanEstimateGasBase & {
        repay: (params: { debt: TAmount; address?: string; shrink?: boolean }) => Promise<TGas>;
    };
}

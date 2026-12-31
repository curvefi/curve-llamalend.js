import type { TAmount, TGas } from "../../../interfaces.js";
import type { ILoanBase, ILoanEstimateGasBase } from "../common/loan.js";

export interface ILoanV1 extends ILoanBase {
    repayBands: (params: { debt: TAmount; address?: string }) => Promise<[number, number]>;
    repayPrices: (params: { debt: TAmount; address?: string }) => Promise<string[]>;
    repayHealth: (params: { debt: TAmount; full?: boolean; address?: string }) => Promise<string>;
    repay: (params: { debt: TAmount; address?: string; isMax?: boolean }) => Promise<string>;

    estimateGas: ILoanEstimateGasBase & {
        repay: (params: { debt: TAmount; address?: string }) => Promise<TGas>;
    };
}

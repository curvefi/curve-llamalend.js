import type { TAmount, TGas } from "../../../interfaces.js";

export interface IAmm {
    maxSwappable: (i: number, j: number) => Promise<string>;
    swapExpected: (i: number, j: number, amount: TAmount) => Promise<string>;
    swapRequired: (i: number, j: number, outAmount: TAmount) => Promise<string>;
    swapPriceImpact: (i: number, j: number, amount: TAmount) => Promise<string>;
    swapIsApproved: (i: number, amount: TAmount) => Promise<boolean>;
    swapApprove: (i: number, amount: TAmount, isMax?: boolean) => Promise<string[]>;
    swap: (i: number, j: number, amount: TAmount, slippage?: number, isMax?: boolean) => Promise<string>;
    estimateGas: {
        swapApprove: (i: number, amount: TAmount, isMax?: boolean) => Promise<TGas>;
        swap: (i: number, j: number, amount: TAmount, slippage?: number) => Promise<TGas>;
    };
}

import type { IDict, TAmount, TGas } from "../../../interfaces.js";

export interface ILeverage {
    maxLeverage: (N?: number) => Promise<string>;
    createLoanMaxRecv: (collateral: TAmount, range: number) => Promise<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>;
    createLoanMaxRecvAllRanges: (collateral: TAmount) => Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>>;
    createLoanCollateral: (userCollateral: TAmount, debt: TAmount) => Promise<{ collateral: string, leverage: string, routeIdx: number }>;
    getRouteName: (routeIdx: number) => Promise<string>;
    getMaxRange: (collateral: TAmount, debt: TAmount) => Promise<number>;
    createLoanBands: (collateral: TAmount, debt: TAmount, range: number) => Promise<[number, number]>;
    createLoanBandsAllRanges: (collateral: TAmount, debt: TAmount) => Promise<IDict<[number, number] | null>>;
    createLoanPrices: (collateral: TAmount, debt: TAmount, range: number) => Promise<string[]>;
    createLoanPricesAllRanges: (collateral: TAmount, debt: TAmount) => Promise<IDict<[string, string] | null>>;
    createLoanHealth: (collateral: TAmount, debt: TAmount, range: number, full?: boolean) => Promise<string>;
    createLoanIsApproved: (collateral: TAmount) => Promise<boolean>;
    createLoanApprove: (collateral: TAmount, isMax?: boolean) => Promise<string[]>;
    priceImpact: (collateral: TAmount, debt: TAmount) => Promise<string>;
    createLoan: (collateral: TAmount, debt: TAmount, range: number, slippage?: number, isMax?: boolean) => Promise<string>;
    estimateGas: {
        createLoanApprove: (collateral: TAmount, isMax?: boolean) => Promise<TGas>;
        createLoan: (collateral: TAmount, debt: TAmount, range: number, slippage?: number) => Promise<TGas>;
    };
}

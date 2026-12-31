import type { TAmount, TGas } from "../../../interfaces.js";

export interface IDeleverage {
    repayStablecoins: (collateral: TAmount) => Promise<{ stablecoins: string, routeIdx: number }>;
    getRouteName: (routeIdx: number) => Promise<string>;
    isAvailable: (deleverageCollateral: TAmount, address?: string) => Promise<boolean>;
    isFullRepayment: (deleverageCollateral: TAmount, address?: string) => Promise<boolean>;
    repayBands: (collateral: TAmount, address?: string) => Promise<[number, number]>;
    repayPrices: (collateral: TAmount, address?: string) => Promise<string[]>;
    repayHealth: (collateral: TAmount, full?: boolean, address?: string) => Promise<string>;
    repay: (collateral: TAmount, slippage?: number) => Promise<string>;
    priceImpact: (collateral: TAmount) => Promise<string>;
    estimateGas: {
        repay: (collateral: TAmount, slippage?: number) => Promise<TGas>;
    };
}

import type { IRates } from "../../../interfaces.js";

export interface IStats {
    parameters: () => Promise<{
        fee: string,
        admin_fee: string,
        rates: IRates,
        future_rates: IRates,
        liquidation_discount: string,
        loan_discount: string,
    }>;
    balances: () => Promise<[string, string]>;
    maxMinBands: () => Promise<[number, number]>;
    activeBand: () => Promise<number>;
    liquidatingBand: () => Promise<number | null>;
    bandBalances: (n: number) => Promise<{ stablecoin: string, collateral: string }>;
    bandsBalances: () => Promise<{ [index: number]: { stablecoin: string, collateral: string } }>;
    totalSupply: () => Promise<string>;
    totalDebt: () => Promise<string>;
    totalStablecoin: () => Promise<string>;
    totalCollateral: () => Promise<string>;
    capAndAvailable: () => Promise<{ cap: string, available: string }>;
    oracleAddress: () => Promise<string>;
}

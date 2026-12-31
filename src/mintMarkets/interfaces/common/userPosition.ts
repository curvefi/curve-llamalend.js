import type { IDict, TAmount } from "../../../interfaces.js";

export interface IUserPosition {
    userLoanExists: (address?: string) => Promise<boolean>;
    userDebt: (address?: string) => Promise<string>;
    userStateBigInt: (address?: string) => Promise<{ _collateral: bigint, _stablecoin: bigint, _debt: bigint, _N: bigint }>;
    userState: (address?: string) => Promise<{ collateral: string, stablecoin: string, debt: string, N: string, isSoftLiquidation: boolean }>;
    userHealth: (full?: boolean, address?: string) => Promise<string>;
    userDiscounts: (address?: string) => Promise<{ loanDiscount: string, liquidationDiscount: string }>;
    userBandsBigInt: (address?: string) => Promise<[bigint, bigint]>;
    userBands: (address?: string) => Promise<number[]>;
    userRange: (address?: string) => Promise<number>;
    userPrices: (address?: string) => Promise<string[]>;
    userLoss: (userAddress?: string) => Promise<{
        deposited_collateral: string,
        current_collateral_estimation: string,
        loss: string,
        loss_pct: string,
    }>;
    userBandsBalances: (address?: string) => Promise<IDict<{ stablecoin: string, collateral: string }>>;
    currentLeverage: (userAddress?: string) => Promise<string>;
    currentPnL: (userAddress?: string) => Promise<Record<string, string>>;
    getCurrentLeverageParams: (userAddress: string) => Promise<{ stateCollateral: string, totalDepositFromUser: TAmount }>;
}

import {IDict} from "../../../interfaces.js";

export interface IUserPosition {
    userLoanExists: (address?: string) => Promise<boolean>,
    userStateBigInt: (address?: string) => Promise<{ _collateral: bigint, _borrowed: bigint, _debt: bigint, _N: bigint, isSoftLiquidation: boolean }>,
    userBandsBigInt:(address: string) => Promise<bigint[]>,
    userState: (address?: string) => Promise<{ collateral: string, borrowed: string, debt: string, N: string, isSoftLiquidation: boolean }>,
    userHealth: (full?: boolean, address?: string) => Promise<string>,
    userDiscounts: (address?: string) => Promise<{ loanDiscount: string, liquidationDiscount: string }>,
    userBands: (address?: string) => Promise<number[]>,
    userRange: (address?: string) => Promise<number>,
    userPrices: (address?: string) => Promise<string[]>,
    userLoss: (userAddress?: string) => Promise<{ 
        deposited_collateral: string, 
        current_collateral_estimation: string, 
        loss: string, 
        loss_pct: string 
    }>,
    userBandsBalances: (address?: string) => Promise<IDict<{ collateral: string, borrowed: string }>>,
    currentLeverage: (userAddress?: string) => Promise<string>,
    currentPnL: (userAddress?: string) => Promise<Record<string, string>>,
    userBoost: (address?: string) => Promise<string>,
    forceUpdateUserState: (newTx: string, userAddress?: string) => Promise<void>,
    getCurrentLeverageParams: (userAddress: string) => Promise<{ stateCollateral: string, totalDepositFromUser: string }>,
    clearCache: () => void,
}

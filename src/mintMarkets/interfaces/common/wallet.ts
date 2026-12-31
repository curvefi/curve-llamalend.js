export interface IWallet {
    balances: (address?: string) => Promise<{ stablecoin: string, collateral: string }>;
}

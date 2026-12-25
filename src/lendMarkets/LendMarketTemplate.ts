import type { Llamalend } from "../llamalend.js";
import {IDict, IQuoteOdos, IOneWayMarket} from "../interfaces.js";
import {ILeverageZapV2} from "./interfaces/leverageZapV2.js";
import {IUserPosition, IWallet, IPrices, IAmm, IVault, ICollateralRewards} from "./interfaces/common/index.js";
import {IStatsV1, ILoanV1, ILeverageV1} from "./interfaces/v1/index.js";
import {IStatsV2, ILoanV2, ILeverageV2} from "./interfaces/v2/index.js";
import {
    LeverageV1ZapV1Module,
    LeverageV1LegacyZapModule,
    LeverageV1TransientZapModule,
    StatsV1Module,
    LoanV1Module,
} from "./modules/v1/index.js";
import {
    LeverageV2ZapV1Module,
    LeverageV2ZapV2Module,
    StatsV2Module,
    LoanV2Module,
} from "./modules/v2/index.js";
import {
    UserPositionModule,
    WalletModule,
    PricesModule,
    AmmModule,
    VaultModule,
    CollateralRewardsModule,
} from "./modules/common/index.js";

type LoanForVersion<V extends 'v1' | 'v2'> = V extends 'v1' ? ILoanV1 : ILoanV2;
type StatsForVersion<V extends 'v1' | 'v2'> = V extends 'v1' ? IStatsV1 : IStatsV2;
type LeverageForVersion<V extends 'v1' | 'v2'> = V extends 'v1' ? ILeverageV1 : ILeverageV2;

type V1ModuleConstructors = {
    UserPosition: typeof UserPositionModule;
    Stats: typeof StatsV1Module;
    Wallet: typeof WalletModule;
    Prices: typeof PricesModule;
    Amm: typeof AmmModule;
    Vault: typeof VaultModule;
    CollateralRewards: typeof CollateralRewardsModule;
    Loan: typeof LoanV1Module;
    Leverage: typeof LeverageV1ZapV1Module;
    LeverageZapV2: typeof LeverageV1TransientZapModule;
};

type V2ModuleConstructors = {
    UserPosition: typeof UserPositionModule;
    Wallet: typeof WalletModule;
    Prices: typeof PricesModule;
    Amm: typeof AmmModule;
    Vault: typeof VaultModule;
    CollateralRewards: typeof CollateralRewardsModule;
    Stats: typeof StatsV2Module;
    Loan: typeof LoanV2Module;
    Leverage: typeof LeverageV2ZapV1Module;
    LeverageZapV2: typeof LeverageV2ZapV2Module;
};

const versionModules: { v1: V1ModuleConstructors; v2: V2ModuleConstructors } = {
    v1: {
        UserPosition: UserPositionModule,
        Wallet: WalletModule,
        Prices: PricesModule,
        Amm: AmmModule,
        Vault: VaultModule,
        CollateralRewards: CollateralRewardsModule,
        Stats: StatsV1Module,
        Loan: LoanV1Module,
        Leverage: LeverageV1ZapV1Module,
        LeverageZapV2: LeverageV1TransientZapModule,
    },
    v2: {
        UserPosition: UserPositionModule,
        Wallet: WalletModule,
        Prices: PricesModule,
        Amm: AmmModule,
        Vault: VaultModule,
        CollateralRewards: CollateralRewardsModule,
        Stats: StatsV2Module,
        Loan: LoanV2Module,
        Leverage: LeverageV2ZapV1Module,
        LeverageZapV2: LeverageV2ZapV2Module,
    },
};

const marketIndex = (id: string): number => Number(id.split('-').slice(-1)[0]);

const v1UsesTransientZap = (marketId: number, aliases: IDict<string>): boolean => {
    const startId = aliases.leverage_markets_transient_start_id;
    return startId !== undefined && marketId >= Number(startId);
};

const leverageZapAlias = (version: 'v1' | 'v2', marketId: number, aliases: IDict<string>): string => {
    if (version === 'v2') return 'leverage_zap_v2_llv2';
    return v1UsesTransientZap(marketId, aliases) ? 'leverage_zap_v2_transient' : 'leverage_zap_v2';
};

export class LendMarketTemplate<V extends 'v1' | 'v2' = 'v1' | 'v2'> {
    private llamalend: Llamalend;
    id: string;
    name: string;
    version: V;
    addresses: {
        amm: string,
        controller: string,
        borrowed_token: string,
        collateral_token: string,
        monetary_policy: string,
        vault: string,
        gauge: string,
    };
    borrowed_token: {
        address: string;
        name: string;
        symbol: string;
        decimals: number;
    };
    collateral_token: {
        address: string;
        name: string;
        symbol: string;
        decimals: number;
    }
    coinAddresses: [string, string]
    coinDecimals: [number, number]
    defaultBands: number
    minBands: number
    maxBands: number
    swapDataCache: IDict<IQuoteOdos> = {}

    userPosition: IUserPosition;
    wallet: IWallet;
    prices: IPrices;
    amm: IAmm;
    vault: IVault;
    collateralRewards: ICollateralRewards;
    stats: StatsForVersion<V>;
    loan: LoanForVersion<V>;
    leverage: LeverageForVersion<V>;
    leverageZapV2: ILeverageZapV2;

    constructor(id: string, marketData: IOneWayMarket, llamalend: Llamalend) {
        this.llamalend = llamalend;
        this.version = (marketData.version || 'v1') as V;
        this.id = id;
        this.name = marketData.name;
        this.addresses = marketData.addresses;
        this.borrowed_token = marketData.borrowed_token;
        this.collateral_token = marketData.collateral_token;
        this.coinDecimals = [this.borrowed_token.decimals, this.collateral_token.decimals]
        this.coinAddresses = [this.borrowed_token.address, this.collateral_token.address]
        this.defaultBands = 10
        this.minBands = 4
        this.maxBands = 50
        
        const modules = versionModules[this.version];

        const userPosition = new modules.UserPosition(this);
        const stats = new modules.Stats(this);
        const wallet = new modules.Wallet(this);
        const prices = new modules.Prices(this);
        const amm = new modules.Amm(this);
        const vault = new modules.Vault(this);
        const collateralRewards = new modules.CollateralRewards(this);
        const loan = new modules.Loan(this);
        const leverageZapV1 = new modules.Leverage(this);
        const leverageZapV2 = this.version === 'v1' && !v1UsesTransientZap(marketIndex(this.id), this.llamalend.constants.ALIASES)
            ? new LeverageV1LegacyZapModule(this)
            : new modules.LeverageZapV2(this);


        this.userPosition = {
            userLoanExists: userPosition.userLoanExists.bind(userPosition),
            userStateBigInt: userPosition.userStateBigInt.bind(userPosition),
            userState: userPosition.userState.bind(userPosition),
            userHealth: userPosition.userHealth.bind(userPosition),
            userDiscounts: userPosition.userDiscounts.bind(userPosition),
            userBandsBigInt: userPosition.userBandsBigInt.bind(userPosition),
            userBands: userPosition.userBands.bind(userPosition),
            userRange: userPosition.userRange.bind(userPosition),
            userPrices: userPosition.userPrices.bind(userPosition),
            userLoss: userPosition.userLoss.bind(userPosition),
            userBandsBalances: userPosition.userBandsBalances.bind(userPosition),
            currentLeverage: userPosition.currentLeverage.bind(userPosition),
            currentPnL: userPosition.currentPnL.bind(userPosition),
            userBoost: userPosition.userBoost.bind(userPosition),
            forceUpdateUserState: userPosition.forceUpdateUserState.bind(userPosition),
            getCurrentLeverageParams: userPosition.getCurrentLeverageParams.bind(userPosition),
            clearCache: userPosition.clearCache.bind(userPosition),
        }

        this.stats = {
            parameters: stats.statsParameters.bind(stats),
            rates: stats.statsRates.bind(stats),
            futureRates: stats.statsFutureRates.bind(stats),
            balances: stats.statsBalances.bind(stats),
            bandsInfo: stats.statsBandsInfo.bind(stats),
            bandBalances: stats.statsBandBalances.bind(stats),
            bandsBalances: stats.statsBandsBalances.bind(stats),
            totalDebt: stats.statsTotalDebt.bind(stats),
            ammBalances: stats.statsAmmBalances.bind(stats),
            capAndAvailable: stats.statsCapAndAvailable.bind(stats),
            adminPercentage: stats.statsAdminPercentage.bind(stats),
            oracleAddress: stats.oracleAddress.bind(stats),
        } as StatsForVersion<V>

        this.wallet = {
            balances: wallet.balances.bind(wallet),
        }

        this.prices = {
            A: prices.A.bind(prices),
            basePrice: prices.basePrice.bind(prices),
            oraclePrice: prices.oraclePrice.bind(prices),
            oraclePriceBand: prices.oraclePriceBand.bind(prices),
            price: prices.price.bind(prices),
            calcTickPrice: prices.calcTickPrice.bind(prices),
            calcBandPrices: prices.calcBandPrices.bind(prices),
            calcRangePct: prices.calcRangePct.bind(prices),
            getPrices: prices.getPrices.bind(prices),
            calcPrices: prices.getPrices.bind(prices),
            checkRange: prices.checkRange.bind(prices),
        }


        this.amm = {
            maxSwappable: amm.maxSwappable.bind(amm),
            swapExpected: amm.swapExpected.bind(amm),
            swapRequired: amm.swapRequired.bind(amm),
            swapPriceImpact: amm.swapPriceImpact.bind(amm),
            swapIsApproved: amm.swapIsApproved.bind(amm),
            swapApprove: amm.swapApprove.bind(amm),
            swap: amm.swap.bind(amm),
        }

        this.loan = {
            createLoanMaxRecv: loan.createLoanMaxRecv.bind(loan),
            createLoanMaxRecvAllRanges: loan.createLoanMaxRecvAllRanges.bind(loan),
            getMaxRange: loan.getMaxRange.bind(loan),
            createLoanBands: loan.createLoanBands.bind(loan),
            createLoanBandsAllRanges: loan.createLoanBandsAllRanges.bind(loan),
            createLoanPrices: loan.createLoanPrices.bind(loan),
            createLoanPricesAllRanges: loan.createLoanPricesAllRanges.bind(loan),
            createLoanHealth: loan.createLoanHealth.bind(loan),
            createLoanIsApproved: loan.createLoanIsApproved.bind(loan),
            createLoanApprove: loan.createLoanApprove.bind(loan),
            createLoan: loan.createLoan.bind(loan),

            borrowMoreMaxRecv: loan.borrowMoreMaxRecv.bind(loan),
            borrowMoreBands: loan.borrowMoreBands.bind(loan),
            borrowMorePrices: loan.borrowMorePrices.bind(loan),
            borrowMoreHealth: loan.borrowMoreHealth.bind(loan),
            borrowMoreIsApproved: loan.borrowMoreIsApproved.bind(loan),
            borrowMoreApprove: loan.borrowMoreApprove.bind(loan),
            borrowMore: loan.borrowMore.bind(loan),
            borrowMoreFutureLeverage: loan.borrowMoreFutureLeverage.bind(loan),

            addCollateralBands: loan.addCollateralBands.bind(loan),
            addCollateralPrices: loan.addCollateralPrices.bind(loan),
            addCollateralHealth: loan.addCollateralHealth.bind(loan),
            addCollateralIsApproved: loan.addCollateralIsApproved.bind(loan),
            addCollateralApprove: loan.addCollateralApprove.bind(loan),
            addCollateral: loan.addCollateral.bind(loan),
            addCollateralFutureLeverage: loan.addCollateralFutureLeverage.bind(loan),

            maxRemovable: loan.maxRemovable.bind(loan),
            removeCollateralBands: loan.removeCollateralBands.bind(loan),
            removeCollateralPrices: loan.removeCollateralPrices.bind(loan),
            removeCollateralHealth: loan.removeCollateralHealth.bind(loan),
            tokensToShrink: loan.tokensToShrink.bind(loan),
            isRepayWithShrinkAvailable: loan.isRepayWithShrinkAvailable.bind(loan),
            removeCollateral: loan.removeCollateral.bind(loan),
            removeCollateralFutureLeverage: loan.removeCollateralFutureLeverage.bind(loan),

            repayBands: loan.repayBands.bind(loan),
            repayPrices: loan.repayPrices.bind(loan),
            repayIsApproved: loan.repayIsApproved.bind(loan),
            repayApprove: loan.repayApprove.bind(loan),
            repayHealth: loan.repayHealth.bind(loan),
            repay: loan.repay.bind(loan),
            repayFutureLeverage: loan.repayFutureLeverage.bind(loan),

            fullRepayIsApproved: loan.fullRepayIsApproved.bind(loan),
            fullRepayApprove: loan.fullRepayApprove.bind(loan),
            fullRepay: loan.fullRepay.bind(loan),

            tokensToLiquidate: loan.tokensToLiquidate.bind(loan),
            calcPartialFrac: loan.calcPartialFrac.bind(loan),
            liquidateIsApproved: loan.liquidateIsApproved.bind(loan),
            liquidateApprove: loan.liquidateApprove.bind(loan),
            liquidate: loan.liquidate.bind(loan),

            selfLiquidateIsApproved: loan.selfLiquidateIsApproved.bind(loan),
            selfLiquidateApprove: loan.selfLiquidateApprove.bind(loan),
            selfLiquidate: loan.selfLiquidate.bind(loan),

            partialSelfLiquidateIsApproved: loan.partialSelfLiquidateIsApproved.bind(loan),
            partialSelfLiquidateApprove: loan.partialSelfLiquidateApprove.bind(loan),
            partialSelfLiquidate: loan.partialSelfLiquidate.bind(loan),

            estimateGas: {
                createLoanApprove: loan.estimateGas.createLoanApprove,
                createLoan: loan.createLoanEstimateGas.bind(loan),
                borrowMoreApprove: loan.estimateGas.borrowMoreApprove,
                borrowMore: loan.borrowMoreEstimateGas.bind(loan),
                addCollateralApprove: loan.estimateGas.addCollateralApprove,
                addCollateral: loan.addCollateralEstimateGas.bind(loan),
                removeCollateral: loan.removeCollateralEstimateGas.bind(loan),
                repayApprove: loan.estimateGas.repayApprove,
                repay: loan.repayEstimateGas.bind(loan),
                fullRepayApprove: loan.estimateGas.fullRepayApprove,
                fullRepay: loan.fullRepayEstimateGas.bind(loan),
                liquidateApprove: loan.estimateGas.liquidateApprove,
                liquidate: loan.liquidateEstimateGas.bind(loan),
                selfLiquidateApprove: loan.estimateGas.selfLiquidateApprove,
                selfLiquidate: loan.selfLiquidateEstimateGas.bind(loan),
                partialSelfLiquidateApprove: loan.estimateGas.partialSelfLiquidateApprove,
                partialSelfLiquidate: loan.partialSelfLiquidateEstimateGas.bind(loan),
            },
        } as LoanForVersion<V>

        this.vault = {
            maxDeposit: vault.vaultMaxDeposit.bind(vault),
            previewDeposit: vault.vaultPreviewDeposit.bind(vault),
            depositIsApproved: vault.vaultDepositIsApproved.bind(vault),
            depositApprove: vault.vaultDepositApprove.bind(vault),
            deposit: vault.vaultDeposit.bind(vault),
            maxMint: vault.vaultMaxMint.bind(vault),
            previewMint: vault.vaultPreviewMint.bind(vault),
            mintIsApproved: vault.vaultMintIsApproved.bind(vault),
            mintApprove: vault.vaultMintApprove.bind(vault),
            mint: vault.vaultMint.bind(vault),
            maxWithdraw: vault.vaultMaxWithdraw.bind(vault),
            previewWithdraw: vault.vaultPreviewWithdraw.bind(vault),
            withdraw: vault.vaultWithdraw.bind(vault),
            maxRedeem: vault.vaultMaxRedeem.bind(vault),
            previewRedeem: vault.vaultPreviewRedeem.bind(vault),
            redeem: vault.vaultRedeem.bind(vault),
            convertToShares: vault.vaultConvertToShares.bind(vault),
            convertToAssets: vault.vaultConvertToAssets.bind(vault),
            stakeIsApproved: vault.vaultStakeIsApproved.bind(vault),
            stakeApprove: vault.vaultStakeApprove.bind(vault),
            stake: vault.vaultStake.bind(vault),
            unstake: vault.vaultUnstake.bind(vault),
            rewardsOnly: vault.vaultRewardsOnly.bind(vault),
            isGaugeKilled: vault.isGaugeKilled.bind(vault),
            isGaugeRegistered: vault.isGaugeRegistered.bind(vault),
            totalLiquidity: vault.vaultTotalLiquidity.bind(vault),
            crvApr: vault.vaultCrvApr.bind(vault),
            claimableCrv: vault.vaultClaimableCrv.bind(vault),
            claimCrv: vault.vaultClaimCrv.bind(vault),
            rewardTokens: vault.vaultRewardTokens.bind(vault),
            rewardsApr: vault.vaultRewardsApr.bind(vault),
            claimableRewards: vault.vaultClaimableRewards.bind(vault),
            claimRewards: vault.vaultClaimRewards.bind(vault),
            estimateGas: {
                depositApprove: vault.vaultDepositApproveEstimateGas.bind(vault),
                deposit: vault.vaultDepositEstimateGas.bind(vault),
                mintApprove: vault.vaultMintApproveEstimateGas.bind(vault),
                mint: vault.vaultMintEstimateGas.bind(vault),
                withdraw: vault.vaultWithdrawEstimateGas.bind(vault),
                redeem: vault.vaultRedeemEstimateGas.bind(vault),
                stakeApprove: vault.vaultStakeApproveEstimateGas.bind(vault),
                stake: vault.vaultStakeEstimateGas.bind(vault),
                unstake: vault.vaultUnstakeEstimateGas.bind(vault),
                claimCrv: vault.vaultClaimCrvEstimateGas.bind(vault),
                claimRewards: vault.vaultClaimRewardsEstimateGas.bind(vault),
            },
        }

        this.collateralRewards = {
            callbackAddress: collateralRewards.callbackAddress.bind(collateralRewards),
            isCollateralRewardEnable: collateralRewards.isCollateralRewardEnable.bind(collateralRewards),
            isCallbackKilled: collateralRewards.isCallbackKilled.bind(collateralRewards),
            isCallbackRegistered: collateralRewards.isCallbackRegistered.bind(collateralRewards),
            stats: collateralRewards.stats.bind(collateralRewards),
            totalCollateral: collateralRewards.totalCollateral.bind(collateralRewards),
            userCollateral: collateralRewards.userCollateral.bind(collateralRewards),
            claimableCrv: collateralRewards.claimableCrv.bind(collateralRewards),
            claimCrv: collateralRewards.claimCrv.bind(collateralRewards),
            estimateGas: {
                claimCrv: collateralRewards.claimCrvEstimateGas.bind(collateralRewards),
            },
        }

        this.leverage = {
            hasLeverage: leverageZapV1.hasLeverage.bind(leverageZapV1),

            maxLeverage: leverageZapV1.maxLeverage.bind(leverageZapV1),

            createLoanMaxRecv: leverageZapV1.leverageCreateLoanMaxRecv.bind(leverageZapV1),
            createLoanMaxRecvAllRanges: leverageZapV1.leverageCreateLoanMaxRecvAllRanges.bind(leverageZapV1),
            createLoanExpectedCollateral: leverageZapV1.leverageCreateLoanExpectedCollateral.bind(leverageZapV1),
            createLoanPriceImpact: leverageZapV1.leverageCreateLoanPriceImpact.bind(leverageZapV1),
            createLoanMaxRange: leverageZapV1.leverageCreateLoanMaxRange.bind(leverageZapV1),
            createLoanBands: leverageZapV1.leverageCreateLoanBands.bind(leverageZapV1),
            createLoanBandsAllRanges: leverageZapV1.leverageCreateLoanBandsAllRanges.bind(leverageZapV1),
            createLoanPrices: leverageZapV1.leverageCreateLoanPrices.bind(leverageZapV1),
            createLoanPricesAllRanges: leverageZapV1.leverageCreateLoanPricesAllRanges.bind(leverageZapV1),
            createLoanHealth: leverageZapV1.leverageCreateLoanHealth.bind(leverageZapV1),
            createLoanIsApproved: leverageZapV1.leverageCreateLoanIsApproved.bind(leverageZapV1),
            createLoanApprove: leverageZapV1.leverageCreateLoanApprove.bind(leverageZapV1),
            createLoanRouteImage: leverageZapV1.leverageCreateLoanRouteImage.bind(leverageZapV1),
            createLoan: leverageZapV1.leverageCreateLoan.bind(leverageZapV1),

            borrowMoreMaxRecv: leverageZapV1.leverageBorrowMoreMaxRecv.bind(leverageZapV1),
            borrowMoreExpectedCollateral: leverageZapV1.leverageBorrowMoreExpectedCollateral.bind(leverageZapV1),
            borrowMorePriceImpact: leverageZapV1.leverageBorrowMorePriceImpact.bind(leverageZapV1),
            borrowMoreBands: leverageZapV1.leverageBorrowMoreBands.bind(leverageZapV1),
            borrowMorePrices: leverageZapV1.leverageBorrowMorePrices.bind(leverageZapV1),
            borrowMoreHealth: leverageZapV1.leverageBorrowMoreHealth.bind(leverageZapV1),
            borrowMoreIsApproved: leverageZapV1.leverageCreateLoanIsApproved.bind(leverageZapV1),
            borrowMoreApprove: leverageZapV1.leverageCreateLoanApprove.bind(leverageZapV1),
            borrowMoreRouteImage: leverageZapV1.leverageBorrowMoreRouteImage.bind(leverageZapV1),
            borrowMore: leverageZapV1.leverageBorrowMore.bind(leverageZapV1),
            borrowMoreFutureLeverage: leverageZapV1.leverageBorrowMoreFutureLeverage.bind(leverageZapV1),

            repayExpectedBorrowed: leverageZapV1.leverageRepayExpectedBorrowed.bind(leverageZapV1),
            repayPriceImpact: leverageZapV1.leverageRepayPriceImpact.bind(leverageZapV1),
            repayIsFull: leverageZapV1.leverageRepayIsFull.bind(leverageZapV1),
            repayIsAvailable: leverageZapV1.leverageRepayIsAvailable.bind(leverageZapV1),
            repayBands: leverageZapV1.leverageRepayBands.bind(leverageZapV1),
            repayPrices: leverageZapV1.leverageRepayPrices.bind(leverageZapV1),
            repayHealth: leverageZapV1.leverageRepayHealth.bind(leverageZapV1),
            repayIsApproved: leverageZapV1.leverageRepayIsApproved.bind(leverageZapV1),
            repayApprove: leverageZapV1.leverageRepayApprove.bind(leverageZapV1),
            repayRouteImage: leverageZapV1.leverageRepayRouteImage.bind(leverageZapV1),
            repay: leverageZapV1.leverageRepay.bind(leverageZapV1),
            repayFutureLeverage: leverageZapV1.leverageRepayFutureLeverage.bind(leverageZapV1),

            estimateGas: {
                createLoanApprove: leverageZapV1.leverageCreateLoanApproveEstimateGas.bind(leverageZapV1),
                createLoan: leverageZapV1.leverageCreateLoanEstimateGas.bind(leverageZapV1),

                borrowMoreApprove: leverageZapV1.leverageCreateLoanApproveEstimateGas.bind(leverageZapV1),
                borrowMore: leverageZapV1.leverageBorrowMoreEstimateGas.bind(leverageZapV1),

                repayApprove: leverageZapV1.leverageRepayApproveEstimateGas.bind(leverageZapV1),
                repay: leverageZapV1.leverageRepayEstimateGas.bind(leverageZapV1),
            },
        } as LeverageForVersion<V>

        this.leverageZapV2 = {
            hasLeverage: leverageZapV2.hasLeverage.bind(leverageZapV2),

            maxLeverage: leverageZapV2.maxLeverage.bind(leverageZapV2),
            maxEquityLeverage: leverageZapV2.maxEquityLeverage.bind(leverageZapV2),

            createLoanMaxRecv: leverageZapV2.leverageCreateLoanMaxRecv.bind(leverageZapV2),
            createLoanMaxRecvAllRanges: leverageZapV2.leverageCreateLoanMaxRecvAllRanges.bind(leverageZapV2),
            createLoanExpectedCollateral: leverageZapV2.leverageCreateLoanExpectedCollateral.bind(leverageZapV2),
            createLoanMaxRange: leverageZapV2.leverageCreateLoanMaxRange.bind(leverageZapV2),
            createLoanBandsAllRanges: leverageZapV2.leverageCreateLoanBandsAllRanges.bind(leverageZapV2),
            createLoanPricesAllRanges: leverageZapV2.leverageCreateLoanPricesAllRanges.bind(leverageZapV2),
            createLoanIsApproved: leverageZapV2.leverageCreateLoanIsApproved.bind(leverageZapV2),
            createLoanApprove: leverageZapV2.leverageCreateLoanApprove.bind(leverageZapV2),
            createLoanExpectedMetrics: leverageZapV2.leverageCreateLoanExpectedMetrics.bind(leverageZapV2),
            calcMinRecv: leverageZapV2.calcMinRecv.bind(leverageZapV2),

            isControllerApproved: leverageZapV2.leverageIsControllerApproved.bind(leverageZapV2),
            setControllerApproval: leverageZapV2.leverageSetControllerApproval.bind(leverageZapV2),

            createLoan: leverageZapV2.leverageCreateLoan.bind(leverageZapV2),

            borrowMoreMaxRecv: leverageZapV2.leverageBorrowMoreMaxRecv.bind(leverageZapV2),
            borrowMoreExpectedCollateral: leverageZapV2.leverageBorrowMoreExpectedCollateral.bind(leverageZapV2),
            borrowMoreIsApproved: leverageZapV2.leverageCreateLoanIsApproved.bind(leverageZapV2),
            borrowMoreApprove: leverageZapV2.leverageCreateLoanApprove.bind(leverageZapV2),
            borrowMoreExpectedMetrics: leverageZapV2.leverageBorrowMoreExpectedMetrics.bind(leverageZapV2),
            borrowMore: leverageZapV2.leverageBorrowMore.bind(leverageZapV2),
            borrowMoreFutureLeverage: leverageZapV2.leverageBorrowMoreFutureLeverage.bind(leverageZapV2),

            repayExpectedBorrowed: leverageZapV2.leverageRepayExpectedBorrowed.bind(leverageZapV2),
            repayIsFull: leverageZapV2.leverageRepayIsFull.bind(leverageZapV2),
            repayIsAvailable: leverageZapV2.leverageRepayIsAvailable.bind(leverageZapV2),
            repayExpectedMetrics: leverageZapV2.leverageRepayExpectedMetrics.bind(leverageZapV2),
            repayIsApproved: leverageZapV2.leverageRepayIsApproved.bind(leverageZapV2),
            repayApprove: leverageZapV2.leverageRepayApprove.bind(leverageZapV2),
            repay: leverageZapV2.leverageRepay.bind(leverageZapV2),
            repayFutureLeverage: leverageZapV2.leverageRepayFutureLeverage.bind(leverageZapV2),

            estimateGas: {
                createLoanApprove: leverageZapV2.leverageCreateLoanApproveEstimateGas.bind(leverageZapV2),
                createLoan: leverageZapV2.leverageCreateLoanEstimateGas.bind(leverageZapV2),

                borrowMoreApprove: leverageZapV2.leverageCreateLoanApproveEstimateGas.bind(leverageZapV2),
                borrowMore: leverageZapV2.leverageBorrowMoreEstimateGas.bind(leverageZapV2),

                repayApprove: leverageZapV2.leverageRepayApproveEstimateGas.bind(leverageZapV2),
                repay: leverageZapV2.leverageRepayEstimateGas.bind(leverageZapV2),

                setControllerApproval: leverageZapV2.leverageSetControllerApprovalEstimateGas.bind(leverageZapV2),
            },
        }

    }

    public getLlamalend(): Llamalend {
        return this.llamalend;
    }

    public getZapAddress(): string {
        return this.llamalend.constants.ALIASES[leverageZapAlias(this.version, marketIndex(this.id), this.llamalend.constants.ALIASES)];
    }
}

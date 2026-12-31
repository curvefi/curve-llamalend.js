import type { Llamalend } from "../llamalend.js";
import type { IDict, ILlamma } from "../interfaces.js";
import type {
    IAmm,
    IDeleverage,
    ILeverage,
    ILeverageV2,
    ILeverageZapV2,
    IPrices,
    IStats,
    IUserPosition,
    IWallet,
} from "./interfaces/common/index.js";
import type { ILoanV1 } from "./interfaces/v1/index.js";
import type { ILoanV2 } from "./interfaces/v2/index.js";
import {
    AmmModule,
    DeleverageModule,
    LeverageModule,
    LeverageV2Module,
    LeverageZapV2BaseModule,
    PricesModule,
    UserPositionModule,
    WalletModule,
} from "./modules/common/index.js";
import {
    LeverageV1LegacyZapModule,
    LeverageV1TransientZapModule,
    LoanV1LegacyModule,
    LoanV1Module,
    StatsV1Module,
    UserPositionLegacyModule,
} from "./modules/v1/index.js";
import {
    LeverageV2TransientZapModule,
    LoanV2Module,
    StatsV2Module,
} from "./modules/v2/index.js";

type LoanForVersion<V extends 'v1' | 'v2'> = V extends 'v1' ? ILoanV1 : ILoanV2;

const commonModules = {
    Wallet: WalletModule,
    Prices: PricesModule,
    Amm: AmmModule,
    Leverage: LeverageModule,
    LeverageV2: LeverageV2Module,
    Deleverage: DeleverageModule,
};

const versionModules = {
    v1Legacy: {
        ...commonModules,
        UserPosition: UserPositionLegacyModule,
        Stats: StatsV1Module,
        Loan: LoanV1LegacyModule,
        LeverageZapV2: LeverageV1LegacyZapModule,
    },
    v1: {
        ...commonModules,
        UserPosition: UserPositionModule,
        Stats: StatsV1Module,
        Loan: LoanV1Module,
        LeverageZapV2: LeverageV1TransientZapModule,
    },
    v2: {
        ...commonModules,
        UserPosition: UserPositionModule,
        Stats: StatsV2Module,
        Loan: LoanV2Module,
        LeverageZapV2: LeverageV2TransientZapModule,
    },
};

const v1UsesTransientZap = (index: number | undefined, aliases: IDict<string>): boolean => {
    const startId = aliases.leverage_mint_markets_transient_start_id;
    return index !== undefined && startId !== undefined && index >= Number(startId);
};

export class MintMarketTemplate<V extends 'v1' | 'v2' = 'v1' | 'v2'> {
    private llamalend: Llamalend;
    private leverageZapV2Module: LeverageZapV2BaseModule;
    id: string;
    version: V;
    address: string;
    controller: string;
    monetaryPolicy: string;
    collateral: string;
    leverageZap: string;
    deleverageZap: string;
    healthCalculator: string | undefined;
    collateralSymbol: string;
    collateralDecimals: number;
    coins: string[];
    coinAddresses: string[];
    coinDecimals: number[];
    minBands: number;
    maxBands: number;
    defaultBands: number;
    A: number;
    tickSpace: number;
    isDeleverageSupported: boolean;
    index?: number;

    userPosition: IUserPosition;
    stats: IStats;
    wallet: IWallet;
    prices: IPrices;
    amm: IAmm;
    loan: LoanForVersion<V>;
    leverage: ILeverage;
    leverageV2: ILeverageV2;
    leverageZapV2: ILeverageZapV2;
    deleverage: IDeleverage;

    constructor(id: string, llammaData: ILlamma, llamalend: Llamalend) {
        this.llamalend = llamalend;
        this.id = id;
        this.version = (llammaData.version || 'v1') as V;
        this.address = llammaData.amm_address;
        this.controller = llammaData.controller_address;
        this.monetaryPolicy = llammaData.monetary_policy_address;
        this.collateral = llammaData.collateral_address;
        this.leverageZap = llammaData.leverage_zap;
        this.deleverageZap = llammaData.deleverage_zap;
        this.healthCalculator = llammaData.health_calculator_zap;
        this.collateralSymbol = llammaData.collateral_symbol;
        this.collateralDecimals = Number(llammaData.collateral_decimals);
        this.coins = ["crvUSD", llammaData.collateral_symbol];
        this.coinAddresses = [this.llamalend.crvUsdAddress, llammaData.collateral_address];
        this.coinDecimals = [18, Number(llammaData.collateral_decimals)];
        this.minBands = llammaData.min_bands;
        this.maxBands = llammaData.max_bands;
        this.defaultBands = llammaData.default_bands;
        this.A = llammaData.A;
        this.tickSpace = 1 / llammaData.A * 100;
        this.isDeleverageSupported = this.version === 'v1' && (llammaData.is_deleverage_supported ?? false);
        this.index = llammaData.index;

        const isLegacy = this.version === 'v1' && !this.isDeleverageSupported;
        const modules = versionModules[isLegacy ? 'v1Legacy' : this.version];

        const userPosition = new modules.UserPosition(this);
        const stats = new modules.Stats(this);
        const wallet = new modules.Wallet(this);
        const prices = new modules.Prices(this);
        const amm = new modules.Amm(this);
        const loan = new modules.Loan(this);
        const leverage = new modules.Leverage(this);
        const leverageV2 = new modules.LeverageV2(this);
        const leverageZapV2 = this.version === 'v1' && !v1UsesTransientZap(this.index, this.llamalend.constants.ALIASES)
            ? new LeverageV1LegacyZapModule(this)
            : new modules.LeverageZapV2(this);
        const deleverage = new modules.Deleverage(this);
        this.leverageZapV2Module = leverageZapV2;

        this.userPosition = {
            userLoanExists: userPosition.userLoanExists.bind(userPosition),
            userDebt: userPosition.userDebt.bind(userPosition),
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
            getCurrentLeverageParams: userPosition.getCurrentLeverageParams.bind(userPosition),
        }

        this.stats = {
            parameters: stats.statsParameters.bind(stats),
            balances: stats.statsBalances.bind(stats),
            maxMinBands: stats.statsMaxMinBands.bind(stats),
            activeBand: stats.statsActiveBand.bind(stats),
            liquidatingBand: stats.statsLiquidatingBand.bind(stats),
            bandBalances: stats.statsBandBalances.bind(stats),
            bandsBalances: stats.statsBandsBalances.bind(stats),
            totalSupply: stats.statsTotalSupply.bind(stats),
            totalDebt: stats.statsTotalDebt.bind(stats),
            totalStablecoin: stats.statsTotalStablecoin.bind(stats),
            totalCollateral: stats.statsTotalCollateral.bind(stats),
            capAndAvailable: stats.statsCapAndAvailable.bind(stats),
            oracleAddress: stats.oracleAddress.bind(stats),
        }

        this.wallet = {
            balances: wallet.balances.bind(wallet),
        }

        this.prices = {
            basePrice: prices.basePrice.bind(prices),
            oraclePrice: prices.oraclePrice.bind(prices),
            oraclePriceBand: prices.oraclePriceBand.bind(prices),
            price: prices.price.bind(prices),
            calcTickPrice: prices.calcTickPrice.bind(prices),
            calcBandPrices: prices.calcBandPrices.bind(prices),
            calcRangePct: prices.calcRangePct.bind(prices),
            getPrices: prices.getPrices.bind(prices),
            calcPrices: prices.calcPrices.bind(prices),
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
            estimateGas: {
                swapApprove: amm.swapApproveEstimateGas.bind(amm),
                swap: amm.swapEstimateGas.bind(amm),
            },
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
            removeCollateral: loan.removeCollateral.bind(loan),
            removeCollateralFutureLeverage: loan.removeCollateralFutureLeverage.bind(loan),

            tokensToShrink: loan.tokensToShrink.bind(loan),
            isRepayWithShrinkAvailable: loan.isRepayWithShrinkAvailable.bind(loan),

            repayBands: loan.repayBands.bind(loan),
            repayPrices: loan.repayPrices.bind(loan),
            repayHealth: loan.repayHealth.bind(loan),
            repayIsApproved: loan.repayIsApproved.bind(loan),
            repayApprove: loan.repayApprove.bind(loan),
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

            estimateGas: loan.estimateGas,
        } as LoanForVersion<V>

        this.leverage = {
            maxLeverage: leverage.maxLeverage.bind(leverage),
            createLoanMaxRecv: leverage.leverageCreateLoanMaxRecv.bind(leverage),
            createLoanMaxRecvAllRanges: leverage.leverageCreateLoanMaxRecvAllRanges.bind(leverage),
            createLoanCollateral: leverage.leverageCreateLoanCollateral.bind(leverage),
            getRouteName: leverage.leverageGetRouteName.bind(leverage),
            getMaxRange: leverage.leverageGetMaxRange.bind(leverage),
            createLoanBands: leverage.leverageCreateLoanBands.bind(leverage),
            createLoanBandsAllRanges: leverage.leverageCreateLoanBandsAllRanges.bind(leverage),
            createLoanPrices: leverage.leverageCreateLoanPrices.bind(leverage),
            createLoanPricesAllRanges: leverage.leverageCreateLoanPricesAllRanges.bind(leverage),
            createLoanHealth: leverage.leverageCreateLoanHealth.bind(leverage),
            createLoanIsApproved: loan.createLoanIsApproved.bind(loan),
            createLoanApprove: loan.createLoanApprove.bind(loan),
            priceImpact: leverage.leveragePriceImpact.bind(leverage),
            createLoan: leverage.leverageCreateLoan.bind(leverage),
            estimateGas: {
                createLoanApprove: loan.estimateGas.createLoanApprove,
                createLoan: leverage.leverageCreateLoanEstimateGas.bind(leverage),
            },
        }

        this.leverageV2 = {
            hasLeverage: leverageV2.hasLeverage.bind(leverageV2),

            maxLeverage: leverageV2.maxLeverage.bind(leverageV2),

            createLoanMaxRecv: leverageV2.leverageCreateLoanMaxRecv.bind(leverageV2),
            createLoanMaxRecvAllRanges: leverageV2.leverageCreateLoanMaxRecvAllRanges.bind(leverageV2),
            createLoanExpectedCollateral: leverageV2.leverageCreateLoanExpectedCollateral.bind(leverageV2),
            createLoanPriceImpact: leverageV2.leverageCreateLoanPriceImpact.bind(leverageV2),
            createLoanMaxRange: leverageV2.leverageCreateLoanMaxRange.bind(leverageV2),
            createLoanBands: leverageV2.leverageCreateLoanBands.bind(leverageV2),
            createLoanBandsAllRanges: leverageV2.leverageCreateLoanBandsAllRanges.bind(leverageV2),
            createLoanPrices: leverageV2.leverageCreateLoanPrices.bind(leverageV2),
            createLoanPricesAllRanges: leverageV2.leverageCreateLoanPricesAllRanges.bind(leverageV2),
            createLoanHealth: leverageV2.leverageCreateLoanHealth.bind(leverageV2),
            createLoanIsApproved: leverageV2.leverageCreateLoanIsApproved.bind(leverageV2),
            createLoanApprove: leverageV2.leverageCreateLoanApprove.bind(leverageV2),
            createLoanRouteImage: leverageV2.leverageCreateLoanRouteImage.bind(leverageV2),
            createLoan: leverageV2.leverageCreateLoan.bind(leverageV2),

            borrowMoreMaxRecv: leverageV2.leverageBorrowMoreMaxRecv.bind(leverageV2),
            borrowMoreExpectedCollateral: leverageV2.leverageBorrowMoreExpectedCollateral.bind(leverageV2),
            borrowMorePriceImpact: leverageV2.leverageBorrowMorePriceImpact.bind(leverageV2),
            borrowMoreBands: leverageV2.leverageBorrowMoreBands.bind(leverageV2),
            borrowMorePrices: leverageV2.leverageBorrowMorePrices.bind(leverageV2),
            borrowMoreHealth: leverageV2.leverageBorrowMoreHealth.bind(leverageV2),
            borrowMoreIsApproved: leverageV2.leverageCreateLoanIsApproved.bind(leverageV2),
            borrowMoreApprove: leverageV2.leverageCreateLoanApprove.bind(leverageV2),
            borrowMoreRouteImage: leverageV2.leverageBorrowMoreRouteImage.bind(leverageV2),
            borrowMore: leverageV2.leverageBorrowMore.bind(leverageV2),
            borrowMoreFutureLeverage: leverageV2.leverageBorrowMoreFutureLeverage.bind(leverageV2),

            repayExpectedBorrowed: leverageV2.leverageRepayExpectedBorrowed.bind(leverageV2),
            repayPriceImpact: leverageV2.leverageRepayPriceImpact.bind(leverageV2),
            repayIsFull: leverageV2.leverageRepayIsFull.bind(leverageV2),
            repayIsAvailable: leverageV2.leverageRepayIsAvailable.bind(leverageV2),
            repayBands: leverageV2.leverageRepayBands.bind(leverageV2),
            repayPrices: leverageV2.leverageRepayPrices.bind(leverageV2),
            repayHealth: leverageV2.leverageRepayHealth.bind(leverageV2),
            repayIsApproved: leverageV2.leverageRepayIsApproved.bind(leverageV2),
            repayApprove: leverageV2.leverageRepayApprove.bind(leverageV2),
            repayRouteImage: leverageV2.leverageRepayRouteImage.bind(leverageV2),
            repay: leverageV2.leverageRepay.bind(leverageV2),
            repayFutureLeverage: leverageV2.leverageRepayFutureLeverage.bind(leverageV2),

            estimateGas: {
                createLoanApprove: leverageV2.leverageCreateLoanApproveEstimateGas.bind(leverageV2),
                createLoan: leverageV2.leverageCreateLoanEstimateGas.bind(leverageV2),

                borrowMoreApprove: leverageV2.leverageCreateLoanApproveEstimateGas.bind(leverageV2),
                borrowMore: leverageV2.leverageBorrowMoreEstimateGas.bind(leverageV2),

                repayApprove: leverageV2.leverageRepayApproveEstimateGas.bind(leverageV2),
                repay: leverageV2.leverageRepayEstimateGas.bind(leverageV2),
            },
        }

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
            borrowMoreIsApproved: leverageZapV2.leverageBorrowMoreIsApproved.bind(leverageZapV2),
            borrowMoreApprove: leverageZapV2.leverageBorrowMoreApprove.bind(leverageZapV2),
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

        this.deleverage = {
            repayStablecoins: deleverage.deleverageRepayStablecoins.bind(deleverage),
            getRouteName: deleverage.deleverageGetRouteName.bind(deleverage),
            isAvailable: deleverage.deleverageIsAvailable.bind(deleverage),
            isFullRepayment: deleverage.deleverageIsFullRepayment.bind(deleverage),
            repayBands: deleverage.deleverageRepayBands.bind(deleverage),
            repayPrices: deleverage.deleverageRepayPrices.bind(deleverage),
            repayHealth: deleverage.deleverageRepayHealth.bind(deleverage),
            priceImpact: deleverage.deleveragePriceImpact.bind(deleverage),
            repay: deleverage.deleverageRepay.bind(deleverage),
            estimateGas: {
                repay: deleverage.deleverageRepayEstimateGas.bind(deleverage),
            },
        }
    }

    public getLlamalend(): Llamalend {
        return this.llamalend;
    }

    public getZapAddress(): string {
        return this.leverageZapV2.hasLeverage() ? this.leverageZapV2Module.getLeverageZapAddress() : this.leverageZap;
    }
}

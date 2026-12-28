import memoize from "memoizee";
import BigNumber from "bignumber.js";
import type { Llamalend } from "../llamalend.js";
import {
    _getAddress,
    parseUnits,
    BN,
    toBN,
    fromBN,
    getBalances,
    ensureAllowance,
    ensureBufferedAllowance,
    hasAllowance,
    ensureAllowanceEstimateGas,
    isEth,
    _cutZeros,
    formatUnits,
    smartNumber,
    MAX_ALLOWANCE,
    MAX_ACTIVE_BAND,
    _mulBy1_3,
    DIGas,
    calculateFutureLeverage,
    calculateApprovalAmount,
} from "../utils.js";
import {IDict, ILlamma, TGas, IRates} from "../interfaces.js";
import {_getUserCollateralCrvUsd, _getUserCollateralCrvUsdFull} from "../external-api.js";
import { ILeverageV2 } from "./interfaces/leverage.js";
import { ILeverageZapV2 } from "./interfaces/leverageZapV2.js";
import { LeverageV2Module, MintLeverageZapV2Module, MintLeverageZapV2TransientModule } from "./modules/index.js";


const mintUsesTransientZap = (index: number | undefined, aliases: IDict<string>): boolean => {
    const startId = aliases.leverage_mint_markets_transient_start_id;
    return index !== undefined && startId !== undefined && index >= Number(startId);
};

export class MintMarketTemplate {
    private llamalend: Llamalend;
    id: string;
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
    tickSpace: number; // %
    isDeleverageSupported: boolean;
    index?: number;
    estimateGas: {
        createLoanApprove: (collateral: number | string, isMax?: boolean) => Promise<TGas>,
        createLoan: (collateral: number | string, debt: number | string, range: number) => Promise<TGas>,
        addCollateralApprove: (collateral: number | string, isMax?: boolean) => Promise<TGas>,
        addCollateral: (collateral: number | string, address?: string) => Promise<TGas>,
        borrowMoreApprove: (collateral: number | string, isMax?: boolean) => Promise<TGas>,
        borrowMore: (collateral: number | string, debt: number | string) => Promise<TGas>,
        repayApprove: (debt: number | string, isMax?: boolean) => Promise<TGas>,
        repay: (debt: number | string, address?: string) => Promise<TGas>,
        fullRepayApprove: (address?: string, isMax?: boolean) => Promise<TGas>,
        fullRepay: (address?: string) => Promise<TGas>,
        swapApprove: (i: number, amount: number | string, isMax?: boolean) => Promise<TGas>,
        swap: (i: number, j: number, amount: number | string, slippage?: number) => Promise<TGas>,
        liquidateApprove: (address: string, isMax?: boolean) => Promise<TGas>,
        liquidate: (address: string, slippage?: number) => Promise<TGas>,
        selfLiquidateApprove: (address?: string, isMax?: boolean) => Promise<TGas>,
        selfLiquidate: (slippage?: number) => Promise<TGas>,
    };
    stats: {
        parameters: () => Promise<{
            fee: string, // %
            admin_fee: string, // %
            rates: IRates,
            future_rates: IRates,
            liquidation_discount: string, // %
            loan_discount: string, // %
        }>,
        balances: () => Promise<[string, string]>,
        maxMinBands: () => Promise<[number, number]>,
        activeBand:() => Promise<number>,
        liquidatingBand:() => Promise<number | null>,
        bandBalances:(n: number) => Promise<{ stablecoin: string, collateral: string }>,
        bandsBalances: () => Promise<{ [index: number]: { stablecoin: string, collateral: string } }>,
        totalSupply: () => Promise<string>,
        totalDebt: () => Promise<string>,
        totalStablecoin: () => Promise<string>,
        totalCollateral: () => Promise<string>,
        capAndAvailable: () => Promise<{ "cap": string, "available": string }>,
    };
    wallet: {
        balances: (address?: string) => Promise<{ stablecoin: string, collateral: string }>,
    };
    leverage: {
        maxLeverage: (N?: number) => Promise<string>,
        createLoanMaxRecv: (collateral: number | string, range: number) => Promise<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>,
        createLoanMaxRecvAllRanges: (collateral: number | string) => Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>>,
        createLoanCollateral: (userCollateral: number | string, debt: number | string) => Promise<{ collateral: string, leverage: string, routeIdx: number }>,
        getRouteName: (routeIdx: number) => Promise<string>,
        getMaxRange: (collateral: number | string, debt: number | string) => Promise<number>,
        createLoanBands: (collateral: number | string, debt: number | string, range: number) => Promise<[number, number]>,
        createLoanBandsAllRanges: (collateral: number | string, debt: number | string) => Promise<IDict<[number, number] | null>>,
        createLoanPrices: (collateral: number | string, debt: number | string, range: number) => Promise<string[]>,
        createLoanPricesAllRanges: (collateral: number | string, debt: number | string) => Promise<IDict<[string, string] | null>>,
        createLoanHealth: (collateral: number | string, debt: number | string, range: number, full?: boolean, address?: string) => Promise<string>,
        createLoanIsApproved: (collateral: number | string) => Promise<boolean>,
        createLoanApprove: (collateral: number | string, isMax?: boolean) => Promise<string[]>,
        priceImpact: (collateral: number | string, debt: number | string) => Promise<string>,
        createLoan: (collateral: number | string, debt: number | string, range: number, slippage?: number, isMax?: boolean) => Promise<string>,
        estimateGas: {
            createLoanApprove: (collateral: number | string, isMax?: boolean) => Promise<TGas>,
            createLoan: (collateral: number | string, debt: number | string, range: number, slippage?: number) => Promise<TGas>,
        }
    }
    leverageV2: ILeverageV2
    leverageZapV2: ILeverageZapV2
    deleverage: {
        repayStablecoins: (collateral: number | string) => Promise<{ stablecoins: string, routeIdx: number }>,
        getRouteName: (routeIdx: number) => Promise<string>,
        isAvailable: (deleverageCollateral: number | string, address?: string) => Promise<boolean>,
        isFullRepayment: (deleverageCollateral: number | string, address?: string) => Promise<boolean>,
        repayBands: (collateral: number | string, address?: string) => Promise<[number, number]>,
        repayPrices: (collateral: number | string, address?: string) => Promise<string[]>,
        repayHealth: (collateral: number | string, full?: boolean, address?: string) => Promise<string>,
        repay: (collateral: number | string, slippage?: number) => Promise<string>,
        priceImpact: (collateral: number | string) => Promise<string>,
        estimateGas: {
            repay: (collateral: number | string, slippage?: number) => Promise<number>,
        }
    }

    constructor(id: string, llammaData: ILlamma, llamalend: Llamalend) {
        this.llamalend = llamalend;
        this.id = id;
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
        this.isDeleverageSupported = llammaData.is_deleverage_supported ?? false;
        this.index = llammaData.index;
        this.estimateGas = {
            createLoanApprove: this.createLoanApproveEstimateGas.bind(this),
            createLoan: this.createLoanEstimateGas.bind(this),
            addCollateralApprove: this.addCollateralApproveEstimateGas.bind(this),
            addCollateral: this.addCollateralEstimateGas.bind(this),
            borrowMoreApprove: this.borrowMoreApproveEstimateGas.bind(this),
            borrowMore: this.borrowMoreEstimateGas.bind(this),
            repayApprove: this.repayApproveEstimateGas.bind(this),
            repay: this.repayEstimateGas.bind(this),
            fullRepayApprove: this.fullRepayApproveEstimateGas.bind(this),
            fullRepay: this.fullRepayEstimateGas.bind(this),
            swapApprove: this.swapApproveEstimateGas.bind(this),
            swap: this.swapEstimateGas.bind(this),
            liquidateApprove: this.liquidateApproveEstimateGas.bind(this),
            liquidate: this.liquidateEstimateGas.bind(this),
            selfLiquidateApprove: this.selfLiquidateApproveEstimateGas.bind(this),
            selfLiquidate: this.selfLiquidateEstimateGas.bind(this),
        }
        this.stats = {
            parameters: this.statsParameters.bind(this),
            balances: this.statsBalances.bind(this),
            maxMinBands: this.statsMaxMinBands.bind(this),
            activeBand: this.statsActiveBand.bind(this),
            liquidatingBand: this.statsLiquidatingBand.bind(this),
            bandBalances: this.statsBandBalances.bind(this),
            bandsBalances: this.statsBandsBalances.bind(this),
            totalSupply: this.statsTotalSupply.bind(this),
            totalDebt: this.statsTotalDebt.bind(this),
            totalStablecoin: this.statsTotalStablecoin.bind(this),
            totalCollateral: this.statsTotalCollateral.bind(this),
            capAndAvailable: this.statsCapAndAvailable.bind(this),
        }
        this.wallet = {
            balances: this.walletBalances.bind(this),
        }
        this.leverage = {
            maxLeverage: this.maxLeverage.bind(this),
            createLoanMaxRecv: this.leverageCreateLoanMaxRecv.bind(this),
            createLoanMaxRecvAllRanges: this.leverageCreateLoanMaxRecvAllRanges.bind(this),
            createLoanCollateral: this.leverageCreateLoanCollateral.bind(this),
            getRouteName: this.leverageGetRouteName.bind(this),
            getMaxRange: this.leverageGetMaxRange.bind(this),
            createLoanBands: this.leverageCreateLoanBands.bind(this),
            createLoanBandsAllRanges: this.leverageCreateLoanBandsAllRanges.bind(this),
            createLoanPrices: this.leverageCreateLoanPrices.bind(this),
            createLoanPricesAllRanges: this.leverageCreateLoanPricesAllRanges.bind(this),
            createLoanHealth: this.leverageCreateLoanHealth.bind(this),
            createLoanIsApproved: this.createLoanIsApproved.bind(this),
            createLoanApprove: this.createLoanApprove.bind(this),
            priceImpact: this.leveragePriceImpact.bind(this),
            createLoan: this.leverageCreateLoan.bind(this),
            estimateGas: {
                createLoanApprove: this.createLoanApproveEstimateGas.bind(this),
                createLoan: this.leverageCreateLoanEstimateGas.bind(this),
            },
        }

        const leverageV2 = new LeverageV2Module(this);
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

        const leverageZapV2 = mintUsesTransientZap(this.index, this.llamalend.constants.ALIASES)
            ? new MintLeverageZapV2TransientModule(this)
            : new MintLeverageZapV2Module(this);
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
            repayStablecoins: this.deleverageRepayStablecoins.bind(this),
            getRouteName: this.deleverageGetRouteName.bind(this),
            isAvailable: this.deleverageIsAvailable.bind(this),
            isFullRepayment: this.deleverageIsFullRepayment.bind(this),
            repayBands: this.deleverageRepayBands.bind(this),
            repayPrices: this.deleverageRepayPrices.bind(this),
            repayHealth: this.deleverageRepayHealth.bind(this),
            priceImpact: this.deleveragePriceImpact.bind(this),
            repay: this.deleverageRepay.bind(this),
            estimateGas: {
                repay: this.deleverageRepayEstimateGas.bind(this),
            },
        }
    }

    // ---------------- STATS ----------------

    private _buildRatesObject(rate: bigint): IRates {
        const borrowApr = toBN(rate).times(365).times(86400).times(100).toString();
        // borrowApy = e**(rate*365*86400) - 1
        const borrowApy = String(((2.718281828459 ** (toBN(rate).times(365).times(86400)).toNumber()) - 1) * 100);
        return {
            borrowApr,
            borrowApy,
            lendApr: "0",
            lendApy: "0",
        };
    }

    public statsParameters = memoize(async (): Promise<{
        fee: string, // %
        admin_fee: string, // %
        rates: IRates,
        future_rates: IRates,
        liquidation_discount: string, // %
        loan_discount: string, // %
    }> => {
        const llammaContract = this.llamalend.contracts[this.address].multicallContract;
        const controllerContract = this.llamalend.contracts[this.controller].multicallContract;
        const monetaryPolicyContract = this.llamalend.contracts[this.monetaryPolicy].multicallContract;

        const calls = [
            llammaContract.fee(),
            llammaContract.admin_fee(),
            llammaContract.rate(),
            "rate(address)" in this.llamalend.contracts[this.monetaryPolicy].contract ? monetaryPolicyContract.rate(this.controller) : monetaryPolicyContract.rate(),
            controllerContract.liquidation_discount(),
            controllerContract.loan_discount(),
        ]

        const [_fee, _admin_fee, _rate, _mp_rate, _liquidation_discount, _loan_discount]: bigint[] = await this.llamalend.multicallProvider.all(calls) as bigint[];
        const [fee, admin_fee, liquidation_discount, loan_discount] = [_fee, _admin_fee, _liquidation_discount, _loan_discount]
            .map((x) => formatUnits(x * BigInt(100)));

        const rates = this._buildRatesObject(_rate);
        const future_rates = this._buildRatesObject(_mp_rate);

        return { fee, admin_fee, rates, future_rates, liquidation_discount, loan_discount }
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private async statsBalances(): Promise<[string, string]> {
        const crvusdContract = this.llamalend.contracts[this.llamalend.crvUsdAddress].multicallContract;
        const collateralContract = this.llamalend.contracts[isEth(this.collateral) ? this.llamalend.constants.WETH : this.collateral].multicallContract;
        const contract = this.llamalend.contracts[this.address].multicallContract;
        const calls = [
            crvusdContract.balanceOf(this.address),
            collateralContract.balanceOf(this.address),
            contract.admin_fees_x(),
            contract.admin_fees_y(),
        ]
        const [_crvusdBalance, _collateralBalance, _crvusdAdminFees, _collateralAdminFees]: bigint[] = await this.llamalend.multicallProvider.all(calls);

        return [
            formatUnits(_crvusdBalance - _crvusdAdminFees),
            formatUnits(_collateralBalance - _collateralAdminFees, this.collateralDecimals),
        ];
    }

    private statsMaxMinBands = memoize(async (): Promise<[number, number]> => {
        const llammaContract = this.llamalend.contracts[this.address].multicallContract;

        const calls1 = [
            llammaContract.max_band(),
            llammaContract.min_band(),
        ]

        return (await this.llamalend.multicallProvider.all(calls1) as BigNumber[]).map((_b) => Number(_b)) as [number, number];
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private statsActiveBand = memoize(async (): Promise<number> => {
        return Number((await this.llamalend.contracts[this.address].contract.active_band_with_skip()))
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private async statsLiquidatingBand(): Promise<number | null> {
        const activeBand = await this.statsActiveBand();
        const { stablecoin, collateral } = await this.statsBandBalances(activeBand);
        if (Number(stablecoin) > 0 && Number(collateral) > 0) return activeBand;
        return null
    }

    private async statsBandBalances(n: number): Promise<{ stablecoin: string, collateral: string }> {
        const llammaContract = this.llamalend.contracts[this.address].multicallContract;
        const calls = [];
        calls.push(llammaContract.bands_x(n), llammaContract.bands_y(n));

        const _balances: bigint[] = await this.llamalend.multicallProvider.all(calls);

        return {
            stablecoin: formatUnits(_balances[0]),
            collateral: formatUnits(_balances[1], this.collateralDecimals),
        }
    }

    private async statsBandsBalances(): Promise<{ [index: number]: { stablecoin: string, collateral: string } }> {
        const [max_band, min_band]: number[] = await this.statsMaxMinBands();

        const llammaContract = this.llamalend.contracts[this.address].multicallContract;
        const calls = [];
        for (let i = min_band; i <= max_band; i++) {
            calls.push(llammaContract.bands_x(i), llammaContract.bands_y(i));
        }

        const _bands: bigint[] = await this.llamalend.multicallProvider.all(calls);

        const bands: { [index: number]: { stablecoin: string, collateral: string } } = {};
        for (let i = min_band; i <= max_band; i++) {
            const _i = i - min_band
            let collateral = formatUnits(_bands[(2 * _i) + 1]);
            collateral = collateral.split(".")[0] + "." +
                (collateral.split(".")[1] || "0").slice(0, this.coinDecimals[1]);
            bands[i] = {
                stablecoin: formatUnits(_bands[2 * _i]),
                collateral,
            }
        }

        return bands
    }

    private statsTotalSupply = memoize(async (): Promise<string> => {
        const controllerContract = this.llamalend.contracts[this.controller].multicallContract;
        const calls = [controllerContract.minted(), controllerContract.redeemed()]
        const [_minted, _redeemed]: bigint[] = await this.llamalend.multicallProvider.all(calls);

        return toBN(_minted).minus(toBN(_redeemed)).toString();
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private statsTotalDebt = memoize(async (): Promise<string> => {
        const debt = await this.llamalend.contracts[this.controller].contract.total_debt(this.llamalend.constantOptions);

        return formatUnits(debt);
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private statsTotalStablecoin = memoize(async (): Promise<string> => {
        const stablecoinContract = this.llamalend.contracts[this.llamalend.crvUsdAddress].multicallContract;
        const ammContract = this.llamalend.contracts[this.address].multicallContract;

        const [_balance, _fee]: bigint[] = await this.llamalend.multicallProvider.all([
            stablecoinContract.balanceOf(this.address),
            ammContract.admin_fees_x(),
        ]);

        return toBN(_balance).minus(toBN(_fee)).toString()
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private statsTotalCollateral = memoize(async (): Promise<string> => {
        const collateralContract = this.llamalend.contracts[isEth(this.collateral) ? this.llamalend.constants.WETH : this.collateral].multicallContract;
        const ammContract = this.llamalend.contracts[this.address].multicallContract;

        const [_balance, _fee]: bigint[] = await this.llamalend.multicallProvider.all([
            collateralContract.balanceOf(this.address),
            ammContract.admin_fees_y(),
        ]);

        return toBN(_balance, this.collateralDecimals).minus(toBN(_fee, this.collateralDecimals)).toString()
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    private statsCapAndAvailable = memoize(async (): Promise<{ "cap": string, "available": string }> => {
        const factoryContract = this.llamalend.contracts[this.llamalend.constants.FACTORY].multicallContract;
        const crvusdContract = this.llamalend.contracts[this.llamalend.crvUsdAddress].multicallContract;

        const [_cap, _available]: bigint[] = await this.llamalend.multicallProvider.all([
            factoryContract.debt_ceiling(this.controller),
            crvusdContract.balanceOf(this.controller),
        ]);

        return { "cap": this.llamalend.formatUnits(_cap), "available": this.llamalend.formatUnits(_available) }
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    // ---------------------------------------

    public async loanExists(address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        return  await this.llamalend.contracts[this.controller].contract.loan_exists(address, this.llamalend.constantOptions);
    }

    public async userDebt(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const debt = await this.llamalend.contracts[this.controller].contract.debt(address, this.llamalend.constantOptions);

        return formatUnits(debt);
    }

    public async userHealth(full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        let _health = await this.llamalend.contracts[this.controller].contract.health(address, full, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async userDiscounts(address = ""): Promise<{ loanDiscount: string, liquidationDiscount: string }> {
        address = _getAddress.call(this.llamalend, address);
        const controller = this.llamalend.contracts[this.controller].multicallContract;
        const calls = [controller.loan_discount(), controller.liquidation_discounts(address)];
        if (this.isDeleverageSupported) calls.push(controller.extra_health(address));

        const [_loanDiscount, _liquidationDiscount, _extraHealth = BigInt(0)] = await this.llamalend.multicallProvider.all(calls) as bigint[];
        return {
            loanDiscount: formatUnits((_loanDiscount + _extraHealth) * BigInt(100)),
            liquidationDiscount: formatUnits(_liquidationDiscount * BigInt(100)),
        };
    }

    public async userBands(address = ""): Promise<number[]> {
        address = _getAddress.call(this.llamalend, address);
        const _bands = await this.llamalend.contracts[this.address].contract.read_user_tick_numbers(address, this.llamalend.constantOptions) as BigNumber[];

        return _bands.map((_t) => Number(_t)).reverse();
    }

    public async userRange(address = ""): Promise<number> {
        const [n2, n1] = await this.userBands(address);
        if (n1 == n2) return 0;
        return n2 - n1 + 1;
    }

    public async userPrices(address = ""): Promise<string[]> {
        address = _getAddress.call(this.llamalend, address);
        const _prices = await this.llamalend.contracts[this.controller].contract.user_prices(address, this.llamalend.constantOptions) as bigint[];

        return _prices.map((_p) =>formatUnits(_p)).reverse();
    }

    public async _userState(address = ""): Promise<{ _collateral: bigint, _stablecoin: bigint, _debt: bigint }> {
        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.controller].contract;
        const [_collateral, _stablecoin, _debt] = await contract.user_state(address, this.llamalend.constantOptions) as bigint[];

        return { _collateral, _stablecoin, _debt }
    }

    public async userState(address = ""): Promise<{ collateral: string, stablecoin: string, debt: string, isSoftLiquidation: boolean }> {
        const { _collateral, _stablecoin, _debt } = await this._userState(address);

        return {
            collateral: formatUnits(_collateral, this.collateralDecimals),
            stablecoin: formatUnits(_stablecoin),
            debt: formatUnits(_debt),
            isSoftLiquidation: !!_debt && !!_stablecoin,
        };
    }

    public async userLoss(userAddress = ""): Promise<{ deposited_collateral: string, current_collateral_estimation: string, loss: string, loss_pct: string }> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const [deposited_collateral, _current_collateral_estimation] = await Promise.all([
            _getUserCollateralCrvUsd(this.llamalend.constants.NETWORK_NAME, this.controller, userAddress),
            this.llamalend.contracts[this.address].contract.get_y_up(userAddress),
        ]);
        const current_collateral_estimation = this.llamalend.formatUnits(_current_collateral_estimation, this.collateralDecimals);

        if (BN(deposited_collateral).lte(0)) {
            return {
                deposited_collateral,
                current_collateral_estimation,
                loss: "0.0",
                loss_pct: "0.0",
            };
        }
        const loss = BN(deposited_collateral).minus(current_collateral_estimation).toString()
        const loss_pct = BN(loss).div(deposited_collateral).times(100).toString();

        return {
            deposited_collateral,
            current_collateral_estimation,
            loss,
            loss_pct,
        };
    }

    public async userBandsBalances(address = ""): Promise<IDict<{ stablecoin: string, collateral: string }>> {
        const [n2, n1] = await this.userBands(address);
        if (n1 == 0 && n2 == 0) return {};

        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.address].contract;
        const [_stablecoins, _collaterals] = await contract.get_xy(address, this.llamalend.constantOptions) as [bigint[], bigint[]];

        const res: IDict<{ stablecoin: string, collateral: string }> = {};
        for (let i = n1; i <= n2; i++) {
            res[i] = {
                stablecoin: formatUnits(_stablecoins[i - n1], 18),
                collateral: formatUnits(_collaterals[i - n1], this.collateralDecimals),
            };
        }

        return res
    }

    public oracleAddress = memoize(async (): Promise<string> => {
        const _address = await this.llamalend.contracts[this.address].contract.price_oracle_contract(this.llamalend.constantOptions) as string;
        return _address;
    },
    {
        promise: true,
    });

    public async oraclePrice(): Promise<string> {
        const _price = await this.llamalend.contracts[this.address].contract.price_oracle(this.llamalend.constantOptions) as bigint;
        return formatUnits(_price);
    }

    public async oraclePriceBand(): Promise<number> {
        const oraclePriceBN = BN(await this.oraclePrice());
        const basePriceBN = BN(await this.basePrice());
        const A_BN = BN(this.A);
        const multiplier = oraclePriceBN.lte(basePriceBN) ? A_BN.minus(1).div(A_BN) : A_BN.div(A_BN.minus(1));
        const term = oraclePriceBN.lte(basePriceBN) ? 1 : -1;
        const compareFunc = oraclePriceBN.lte(basePriceBN) ?
            (oraclePriceBN: BigNumber, currentTickPriceBN: BigNumber) => oraclePriceBN.lte(currentTickPriceBN) :
            (oraclePriceBN: BigNumber, currentTickPriceBN: BigNumber) => oraclePriceBN.gt(currentTickPriceBN);

        let band = 0;
        let currentTickPriceBN = oraclePriceBN.lte(basePriceBN) ? basePriceBN.times(multiplier) : basePriceBN;
        while (compareFunc(oraclePriceBN, currentTickPriceBN)) {
            currentTickPriceBN = currentTickPriceBN.times(multiplier);
            band += term;
        }

        return band;
    }

    public async price(): Promise<string> {
        const _price = await this.llamalend.contracts[this.address].contract.get_p(this.llamalend.constantOptions) as bigint;
        return formatUnits(_price);
    }

    public basePrice = memoize(async(): Promise<string> => {
        const _price = await this.llamalend.contracts[this.address].contract.get_base_price(this.llamalend.constantOptions) as bigint;
        return formatUnits(_price);
    },
    {
        promise: true,
        maxAge: 60 * 1000, // 1m
    });

    public async calcTickPrice(n: number): Promise<string> {
        const basePrice = await this.basePrice();
        const basePriceBN = BN(basePrice);
        const A_BN = BN(this.A);

        return _cutZeros(basePriceBN.times(A_BN.minus(1).div(A_BN).pow(n)).toFixed(18))
    }

    public async calcBandPrices(n: number): Promise<[string, string]> {
        return [await this.calcTickPrice(n + 1), await this.calcTickPrice(n)]
    }

    public calcRangePct(range: number): string {
        /**
         * Calculates range in terms of price difference %
         * @param  {number} range Number of bands in range
         * @return {string}       Range in %
         */
        const A_BN = BN(this.A);
        const startBN = BN(1);
        const endBN = A_BN.minus(1).div(A_BN).pow(range);

        return startBN.minus(endBN).times(100).toString()
    }

    // ---------------- WALLET BALANCES ----------------

    private async walletBalances(address = ""): Promise<{ collateral: string, stablecoin: string }> {
        const [collateral, stablecoin] = await getBalances.call(this.llamalend, [this.collateral, this.llamalend.crvUsdAddress], address);
        return { stablecoin, collateral }
    }

    // ---------------- CREATE LOAN ----------------

    public _checkRange(range: number): void {
        if (range < this.minBands) throw Error(`range must be >= ${this.minBands}`);
        if (range > this.maxBands) throw Error(`range must be <= ${this.maxBands}`);
    }

    public async createLoanMaxRecv(collateral: number | string, range: number): Promise<string> {
        this._checkRange(range);
        const _collateral = parseUnits(collateral, this.collateralDecimals);

        return formatUnits(await this.llamalend.contracts[this.controller].contract.max_borrowable(...(this.isDeleverageSupported ? [_collateral, range, 0] : [_collateral, range]), this.llamalend.constantOptions));
    }

    public createLoanMaxRecvAllRanges = memoize(async (collateral: number | string): Promise<{ [index: number]: string }> => {
        const _collateral = parseUnits(collateral, this.collateralDecimals);

        const calls = [];
        for (let N = this.minBands; N <= this.maxBands; N++) {
            calls.push(this.llamalend.contracts[this.controller].multicallContract.max_borrowable(...(this.isDeleverageSupported ? [_collateral, N, 0] : [_collateral, N])));
        }
        const _amounts = await this.llamalend.multicallProvider.all(calls) as bigint[];

        const res: { [index: number]: string } = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            res[N] = formatUnits(_amounts[N - this.minBands]);
        }

        return res;
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    public async getMaxRange(collateral: number | string, debt: number | string): Promise<number> {
        const maxRecv = await this.createLoanMaxRecvAllRanges(collateral);
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (BN(debt).gt(BN(maxRecv[N]))) return N - 1;
        }

        return this.maxBands;
    }

    private async _calcN1(_collateral: bigint, _debt: bigint, range: number): Promise<bigint> {
        this._checkRange(range);
        return await this.llamalend.contracts[this.controller].contract.calculate_debt_n1(_collateral, _debt, range, this.llamalend.constantOptions);
    }

    private async _calcN1AllRanges(_collateral: bigint, _debt: bigint, maxN: number): Promise<bigint[]> {
        const calls = [];
        for (let N = this.minBands; N <= maxN; N++) {
            calls.push(this.llamalend.contracts[this.controller].multicallContract.calculate_debt_n1(_collateral, _debt, N));
        }
        return await this.llamalend.multicallProvider.all(calls) as bigint[];
    }

    public async _getPrices(_n2: bigint, _n1: bigint): Promise<string[]> {
        const contract = this.llamalend.contracts[this.address].multicallContract;
        return (await this.llamalend.multicallProvider.all([
            contract.p_oracle_down(_n2),
            contract.p_oracle_up(_n1),
        ]) as bigint[]).map((_p) => formatUnits(_p));
    }

    public async _calcPrices(_n2: bigint, _n1: bigint): Promise<[string, string]> {
        return [await this.calcTickPrice(Number(_n2) + 1), await this.calcTickPrice(Number(_n1))];
    }

    private async _createLoanBands(collateral: number | string, debt: number | string, range: number): Promise<[bigint, bigint]> {
        const _n1 = await this._calcN1(parseUnits(collateral, this.collateralDecimals), parseUnits(debt), range);
        const _n2 = _n1 + BigInt(range - 1);

        return [_n2, _n1];
    }

    private async _createLoanBandsAllRanges(collateral: number | string, debt: number | string): Promise<{ [index: number]: [bigint, bigint] }> {
        const maxN = await this.getMaxRange(collateral, debt);
        const _n1_arr = await this._calcN1AllRanges(parseUnits(collateral, this.collateralDecimals), parseUnits(debt), maxN);
        const _n2_arr: bigint[] = [];
        for (let N = this.minBands; N <= maxN; N++) {
            _n2_arr.push(_n1_arr[N - this.minBands] + BigInt(N - 1));
        }

        const res: { [index: number]: [bigint, bigint] } = {};
        for (let N = this.minBands; N <= maxN; N++) {
            res[N] = [_n2_arr[N - this.minBands], _n1_arr[N - this.minBands]];
        }

        return res;
    }

    public async createLoanBands(collateral: number | string, debt: number | string, range: number): Promise<[number, number]> {
        const [_n2, _n1] = await this._createLoanBands(collateral, debt, range);

        return [Number(_n2), Number(_n1)];
    }

    public async createLoanBandsAllRanges(collateral: number | string, debt: number | string): Promise<{ [index: number]: [number, number] | null }> {
        const _bandsAllRanges = await this._createLoanBandsAllRanges(collateral, debt);

        const bandsAllRanges: { [index: number]: [number, number] | null } = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (_bandsAllRanges[N]) {
                bandsAllRanges[N] = _bandsAllRanges[N].map(Number) as [number, number];
            } else {
                bandsAllRanges[N] = null
            }
        }

        return bandsAllRanges;
    }

    public async createLoanPrices(collateral: number | string, debt: number | string, range: number): Promise<string[]> {
        const [_n2, _n1] = await this._createLoanBands(collateral, debt, range);

        return await this._getPrices(_n2, _n1);
    }

    public async createLoanPricesAllRanges(collateral: number | string, debt: number | string): Promise<{ [index: number]: [string, string] | null }> {
        const _bandsAllRanges = await this._createLoanBandsAllRanges(collateral, debt);

        const pricesAllRanges: { [index: number]: [string, string] | null } = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (_bandsAllRanges[N]) {
                pricesAllRanges[N] = await this._calcPrices(..._bandsAllRanges[N]);
            } else {
                pricesAllRanges[N] = null
            }
        }

        return pricesAllRanges;
    }

    public async createLoanHealth(collateral: number | string, debt: number | string, range: number, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, _debt, full, range, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async createLoanIsApproved(collateral: number | string): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.collateral], [collateral], this.llamalend.signerAddress, this.controller);
    }

    private async createLoanApproveEstimateGas (collateral: number | string, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    public async createLoanApprove(collateral: number | string, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    private async _createLoan(collateral: number | string, debt: number | string, range: number, estimateGas: boolean): Promise<string | TGas> {
        if (await this.loanExists()) throw Error("Loan already created");
        this._checkRange(range);

        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        const contract = this.llamalend.contracts[this.controller].contract;
        const value = isEth(this.collateral) ? _collateral : this.llamalend.parseUnits("0");
        const gas = await contract.create_loan.estimateGas(_collateral, _debt, range, { ...this.llamalend.constantOptions, value });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.create_loan(_collateral, _debt, range, { ...this.llamalend.options, gasLimit, value })).hash
    }

    public async createLoanEstimateGas(collateral: number | string, debt: number | string, range: number): Promise<number> {
        if (!(await this.createLoanIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._createLoan(collateral, debt,  range, true) as number;
    }

    public async createLoan(collateral: number | string, debt: number | string, range: number, isMax = false): Promise<string> {
        await this.createLoanApprove(collateral, isMax);
        return await this._createLoan(collateral, debt, range, false) as string;
    }

    // ---------------- BORROW MORE ----------------

    public async borrowMoreMaxRecv(collateralAmount: number | string): Promise<string> {
        const { _collateral: _currentCollateral, _debt: _currentDebt } = await this._userState();
        const N = await this.userRange();
        const _collateral = _currentCollateral + parseUnits(collateralAmount, this.collateralDecimals);

        const contract = this.llamalend.contracts[this.controller].contract;
        const _debt: bigint = await contract.max_borrowable(...(this.isDeleverageSupported ? [_collateral, N, _currentDebt] : [_collateral, N]), this.llamalend.constantOptions);

        return formatUnits(_debt - _currentDebt);
    }

    private async _borrowMoreBands(collateral: number | string, debt: number | string): Promise<[bigint, bigint]> {
        const { _collateral: _currentCollateral, _debt: _currentDebt } = await this._userState();
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);

        const N = await this.userRange();
        const _collateral = _currentCollateral + parseUnits(collateral, this.collateralDecimals);
        const _debt = _currentDebt + parseUnits(debt);

        const _n1 = await this._calcN1(_collateral, _debt, N);
        const _n2 = _n1 + BigInt(N - 1);

        return [_n2, _n1];
    }

    public async borrowMoreBands(collateral: number | string, debt: number | string): Promise<[number, number]> {
        const [_n2, _n1] = await this._borrowMoreBands(collateral, debt);

        return [Number(_n2), Number(_n1)];
    }

    public async borrowMorePrices(collateral: number | string, debt: number | string): Promise<string[]> {
        const [_n2, _n1] = await this._borrowMoreBands(collateral, debt);

        return await this._getPrices(_n2, _n1);
    }

    public async borrowMoreHealth(collateral: number | string, debt: number | string, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, _debt, full, 0, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async borrowMoreIsApproved(collateral: number | string): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.collateral], [collateral], this.llamalend.signerAddress, this.controller);
    }

    private async borrowMoreApproveEstimateGas (collateral: number | string, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    public async borrowMoreApprove(collateral: number | string, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    private async _borrowMore(collateral: number | string, debt: number | string, estimateGas: boolean): Promise<string | TGas> {
        const { stablecoin, debt: currentDebt } = await this.userState();
        if (Number(currentDebt) === 0) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);
        if (Number(stablecoin) > 0) throw Error(`User ${this.llamalend.signerAddress} is already in liquidation mode`);

        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        const contract = this.llamalend.contracts[this.controller].contract;
        const value = isEth(this.collateral) ? _collateral : this.llamalend.parseUnits("0");
        const gas = await contract.borrow_more.estimateGas(_collateral, _debt, { ...this.llamalend.constantOptions, value });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.borrow_more(_collateral, _debt, { ...this.llamalend.options, gasLimit, value })).hash
    }

    public async borrowMoreEstimateGas(collateral: number | string, debt: number | string): Promise<number> {
        if (!(await this.borrowMoreIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._borrowMore(collateral, debt, true) as number;
    }

    public async borrowMore(collateral: number | string, debt: number | string, isMax = false): Promise<string> {
        await this.borrowMoreApprove(collateral, isMax);
        return await this._borrowMore(collateral, debt, false) as string;
    }

    public async _getCurrentLeverageParams(userAddress: string) {
        const [userCollateralData, { collateral: stateCollateral }] = await Promise.all([
            _getUserCollateralCrvUsdFull(this.llamalend.constants.NETWORK_NAME, this.controller, userAddress),
            this.userState(userAddress),
        ]);

        return {
            stateCollateral,
            totalDepositFromUser: userCollateralData.total_deposit_from_user_precise ?? userCollateralData.total_deposit_precise,
        };
    }

    public async borrowMoreFutureLeverage(collateral: number | string, debt: number | string, userAddress = ''): Promise<string> {
        if (!this.isDeleverageSupported) throw Error("This market does not support borrowMoreFutureLeverage");
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this._getCurrentLeverageParams(userAddress);

        const collateralFromDebt = await this.swapExpected(0, 1, debt);

        const futureCollateralState = BN(stateCollateral).plus(collateralFromDebt);
        const futureTotalDepositFromUserPrecise = BN(totalDepositFromUser).plus(collateral);
        
        return futureCollateralState.div(futureTotalDepositFromUserPrecise).toString();
    }

    // ---------------- ADD COLLATERAL ----------------

    private async _addCollateralBands(collateral: number | string, address = ""): Promise<[bigint, bigint]> {
        address = _getAddress.call(this.llamalend, address);
        const { _collateral: _currentCollateral, _debt: _currentDebt } = await this._userState(address);
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${address} does not exist`);

        const N = await this.userRange(address);
        const _collateral = _currentCollateral + parseUnits(collateral, this.collateralDecimals);
        const _n1 = await this._calcN1(_collateral, _currentDebt, N);
        const _n2 = _n1 + BigInt(N - 1);

        return [_n2, _n1];
    }

    public async addCollateralBands(collateral: number | string, address = ""): Promise<[number, number]> {
        const [_n2, _n1] = await this._addCollateralBands(collateral, address);

        return [Number(_n2), Number(_n1)];
    }

    public async addCollateralPrices(collateral: number | string, address = ""): Promise<string[]> {
        const [_n2, _n1] = await this._addCollateralBands(collateral, address);

        return await this._getPrices(_n2, _n1);
    }

    public async addCollateralHealth(collateral: number | string, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _collateral = parseUnits(collateral, this.collateralDecimals);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, 0, full, 0, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async addCollateralIsApproved(collateral: number | string): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.collateral], [collateral], this.llamalend.signerAddress, this.controller);
    }

    private async addCollateralApproveEstimateGas (collateral: number | string, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    public async addCollateralApprove(collateral: number | string, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.collateral], [collateral], this.controller, isMax);
    }

    private async _addCollateral(collateral: number | string, address: string, estimateGas: boolean): Promise<string | TGas> {
        const { stablecoin, debt: currentDebt } = await this.userState(address);
        if (Number(currentDebt) === 0) throw Error(`Loan for ${address} does not exist`);
        if (Number(stablecoin) > 0) throw Error(`User ${address} is already in liquidation mode`);

        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const contract = this.llamalend.contracts[this.controller].contract;
        const value = isEth(this.collateral) ? _collateral : this.llamalend.parseUnits("0");
        const gas = await contract.add_collateral.estimateGas(_collateral, address, { ...this.llamalend.constantOptions, value });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.add_collateral(_collateral, address, { ...this.llamalend.options, gasLimit, value })).hash
    }

    public async addCollateralEstimateGas(collateral: number | string, address = ""): Promise<number> {
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.addCollateralIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._addCollateral(collateral, address, true) as number;
    }

    public async addCollateral(collateral: number | string, address = "", isMax = false): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        await this.addCollateralApprove(collateral, isMax);
        return await this._addCollateral(collateral, address, false) as string;
    }

    public async addCollateralFutureLeverage(collateral: number | string, userAddress = ''): Promise<string> {
        this._checkLeverageForStats();
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this._getCurrentLeverageParams(userAddress);

        return calculateFutureLeverage(stateCollateral, totalDepositFromUser, collateral, 'add');
    }

    // ---------------- REMOVE COLLATERAL ----------------

    public async maxRemovable(): Promise<string> {
        const { _collateral: _currentCollateral, _debt: _currentDebt } = await this._userState();
        const N = await this.userRange();
        const _requiredCollateral = await this.llamalend.contracts[this.controller].contract.min_collateral(_currentDebt, N, this.llamalend.constantOptions)

        return formatUnits(_currentCollateral - _requiredCollateral, this.collateralDecimals);
    }

    private async _removeCollateralBands(collateral: number | string): Promise<[bigint, bigint]> {
        const { _collateral: _currentCollateral, _debt: _currentDebt } = await this._userState();
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);

        const N = await this.userRange();
        const _collateral = _currentCollateral - parseUnits(collateral, this.collateralDecimals);
        const _n1 = await this._calcN1(_collateral, _currentDebt, N);
        const _n2 = _n1 + BigInt(N - 1);

        return [_n2, _n1];
    }

    public async removeCollateralBands(collateral: number | string): Promise<[number, number]> {
        const [_n2, _n1] = await this._removeCollateralBands(collateral);

        return [Number(_n2), Number(_n1)];
    }

    public async removeCollateralPrices(collateral: number | string): Promise<string[]> {
        const [_n2, _n1] = await this._removeCollateralBands(collateral);

        return await this._getPrices(_n2, _n1);
    }

    public async removeCollateralHealth(collateral: number | string, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _collateral = parseUnits(collateral, this.collateralDecimals) * BigInt(-1);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, 0, full, 0, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    private async _removeCollateral(collateral: number | string, estimateGas: boolean): Promise<string | TGas> {
        const { stablecoin, debt: currentDebt } = await this.userState();
        if (Number(currentDebt) === 0) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);
        if (Number(stablecoin) > 0) throw Error(`User ${this.llamalend.signerAddress} is already in liquidation mode`);

        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const contract = this.llamalend.contracts[this.controller].contract;
        const gas = this.isDeleverageSupported ? await contract.remove_collateral.estimateGas(_collateral, this.llamalend.constantOptions) : await contract.remove_collateral.estimateGas(_collateral, isEth(this.collateral), this.llamalend.constantOptions);
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (this.isDeleverageSupported ? await contract.remove_collateral(_collateral, { ...this.llamalend.options, gasLimit }) : await contract.remove_collateral(_collateral, isEth(this.collateral), { ...this.llamalend.options, gasLimit })).hash
    }

    public async removeCollateralEstimateGas(collateral: number | string): Promise<number> {
        return await this._removeCollateral(collateral, true) as number;
    }

    public async removeCollateral(collateral: number | string): Promise<string> {
        return await this._removeCollateral(collateral, false) as string;
    }

    public async removeCollateralFutureLeverage(collateral: number | string, userAddress = ''): Promise<string> {
        this._checkLeverageForStats();
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this._getCurrentLeverageParams(userAddress);

        return calculateFutureLeverage(stateCollateral, totalDepositFromUser, collateral, 'remove');
    }

    // ---------------- REPAY ----------------

    private async _repayBands(debt: number | string, address: string): Promise<[bigint, bigint]> {
        address = _getAddress.call(this.llamalend, address);
        const { _collateral: _currentCollateral, _debt: _currentDebt, _stablecoin: _currentStablecoin } = await this._userState(address);
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${address} does not exist`);

        const N = await this.userRange(address);
        const _debt = _currentDebt - parseUnits(debt);
        const _n1 = _currentStablecoin === BigInt(0) ? await this._calcN1(_currentCollateral, _debt, N) : (await this.llamalend.contracts[this.address].contract.read_user_tick_numbers(address, this.llamalend.constantOptions) as bigint[])[0];
        const _n2 = _n1 + BigInt(N - 1);

        return [_n2, _n1];
    }

    public async repayBands(debt: number | string, address = ""): Promise<[number, number]> {
        const [_n2, _n1] = await this._repayBands(debt, address);

        return [Number(_n2), Number(_n1)];
    }

    public async repayPrices(debt: number | string, address = ""): Promise<string[]> {
        const [_n2, _n1] = await this._repayBands(debt, address);

        return await this._getPrices(_n2, _n1);
    }

    public async repayIsApproved(debt: number | string): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.llamalend.signerAddress, this.controller);
    }

    private async repayApproveEstimateGas (debt: number | string, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.controller, isMax);
    }

    public async repayApprove(debt: number | string, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.controller, isMax);
    }

    public async repayHealth(debt: number | string, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _debt = parseUnits(debt) * BigInt(-1);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, 0, _debt, full, 0, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    private async _repay(debt: number | string, address: string, estimateGas: boolean): Promise<string | TGas> {
        address = _getAddress.call(this.llamalend, address);
        const { debt: currentDebt } = await this.userState(address);
        if (Number(currentDebt) === 0) throw Error(`Loan for ${address} does not exist`);

        const _debt = parseUnits(debt);
        const contract = this.llamalend.contracts[this.controller].contract;
        const [, n1] = await this.userBands(address);
        const { stablecoin } = await this.userState(address);
        const n = (BN(stablecoin).gt(0)) ? MAX_ACTIVE_BAND : n1 - 1;  // In liquidation mode it doesn't matter if active band moves
        const gas = this.isDeleverageSupported ? await contract.repay.estimateGas(_debt, address, n, this.llamalend.constantOptions) : await contract.repay.estimateGas(_debt, address, n, isEth(this.collateral), this.llamalend.constantOptions);
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (this.isDeleverageSupported ? await contract.repay(_debt, address, n, { ...this.llamalend.options, gasLimit }) : await contract.repay(_debt, address, n, isEth(this.collateral), { ...this.llamalend.options, gasLimit })).hash
    }

    public async repayEstimateGas(debt: number | string, address = ""): Promise<number> {
        if (!(await this.repayIsApproved(debt))) throw Error("Approval is needed for gas estimation");
        return await this._repay(debt, address, true) as number;
    }

    public async repay(debt: number | string, address = "", isMax = false): Promise<string> {
        await this.repayApprove(debt, isMax);
        return await this._repay(debt, address, false) as string;
    }

    public async repayFutureLeverage(debt: number | string, userAddress = ''): Promise<string> {
        if (!this.isDeleverageSupported) throw Error("This market does not support repayFutureLeverage");
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this._getCurrentLeverageParams(userAddress);

        const collateralFromDebt = await this.swapExpected(0, 1, debt);

        const futureCollateralState = BN(stateCollateral);
        const futureTotalDepositFromUserPrecise = BN(totalDepositFromUser).plus(collateralFromDebt);

        return futureCollateralState.div(futureTotalDepositFromUserPrecise).toString();
    }

    // ---------------- FULL REPAY ----------------

    private async _fullRepayAmount(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const debt = await this.userDebt(address);
        return BN(debt).times(1.0001).toString();
    }

    public async fullRepayIsApproved(address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        return await this.repayIsApproved(fullRepayAmount);
    }

    private async fullRepayApproveEstimateGas (address = "", isMax = false): Promise<TGas> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        return await this.repayApproveEstimateGas(calculateApprovalAmount(fullRepayAmount), isMax);
    }

    public async fullRepayApprove(address = "", isMax = false): Promise<string[]> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        return await this.repayApprove(calculateApprovalAmount(fullRepayAmount), isMax);
    }

    public async fullRepayEstimateGas(address = ""): Promise<number> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        if (!(await this.repayIsApproved(fullRepayAmount))) throw Error("Approval is needed for gas estimation");
        return await this._repay(fullRepayAmount, address, true) as number;
    }

    public async fullRepay(address = "", isMax = false): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        await ensureBufferedAllowance.call(this.llamalend, this.llamalend.crvUsdAddress, fullRepayAmount, this.controller, isMax);
        return await this._repay(fullRepayAmount, address, false) as string;
    }

    // ---------------- SWAP ----------------

    public async maxSwappable(i: number, j: number): Promise<string> {
        if (!(i === 0 && j === 1) && !(i === 1 && j === 0)) throw Error("Wrong index");
        const inDecimals = this.coinDecimals[i];
        const contract = this.llamalend.contracts[this.address].contract;
        const [_inAmount, _outAmount] = await contract.get_dxdy(i, j, MAX_ALLOWANCE, this.llamalend.constantOptions) as bigint[];
        if (_outAmount === BigInt(0)) return "0";

        return formatUnits(_inAmount, inDecimals)
    }

    private async _swapExpected(i: number, j: number, _amount: bigint): Promise<bigint> {
        return await this.llamalend.contracts[this.address].contract.get_dy(i, j, _amount, this.llamalend.constantOptions) as bigint;
    }

    public async swapExpected(i: number, j: number, amount: number | string): Promise<string> {
        if (!(i === 0 && j === 1) && !(i === 1 && j === 0)) throw Error("Wrong index");
        const [inDecimals, outDecimals] = this.coinDecimals;
        const _amount = parseUnits(amount, inDecimals);
        const _expected = await this._swapExpected(i, j, _amount);

        return formatUnits(_expected, outDecimals)
    }

    public async swapRequired(i: number, j: number, outAmount: number | string): Promise<string> {
        if (!(i === 0 && j === 1) && !(i === 1 && j === 0)) throw Error("Wrong index");
        const [inDecimals, outDecimals] = this.coinDecimals;
        const _amount = parseUnits(outAmount, outDecimals);
        const _expected = await this.llamalend.contracts[this.address].contract.get_dx(i, j, _amount, this.llamalend.constantOptions) as bigint;

        return formatUnits(_expected, inDecimals)
    }

    public async swapPriceImpact(i: number, j: number, amount: number | string): Promise<string> {
        if (!(i === 0 && j === 1) && !(i === 1 && j === 0)) throw Error("Wrong index");
        const [inDecimals, outDecimals] = this.coinDecimals;
        const _amount = parseUnits(amount, inDecimals);
        const _output = await this._swapExpected(i, j, _amount);

        // Find k for which x * k = 10^15 or y * k = 10^15: k = max(10^15 / x, 10^15 / y)
        // For coins with d (decimals) <= 15: k = min(k, 0.2), and x0 = min(x * k, 10^d)
        // x0 = min(x * min(max(10^15 / x, 10^15 / y), 0.2), 10^d), if x0 == 0 then priceImpact = 0
        const target = BN(10 ** 15);
        const amountIntBN = BN(amount).times(10 ** inDecimals);
        const outputIntBN = toBN(_output, 0);
        const k = BigNumber.min(BigNumber.max(target.div(amountIntBN), target.div(outputIntBN)), 0.2);
        const smallAmountIntBN = BigNumber.min(amountIntBN.times(k), BN(10 ** inDecimals));
        if (smallAmountIntBN.toFixed(0) === '0') return '0';

        const _smallAmount = fromBN(smallAmountIntBN.div(10 ** inDecimals), inDecimals);
        const _smallOutput = await this._swapExpected(i, j, _smallAmount);

        const amountBN = BN(amount);
        const outputBN = toBN(_output, outDecimals);
        const smallAmountBN = toBN(_smallAmount, inDecimals);
        const smallOutputBN = toBN(_smallOutput, outDecimals);

        const rateBN = outputBN.div(amountBN);
        const smallRateBN = smallOutputBN.div(smallAmountBN);
        if (rateBN.gt(smallRateBN)) return "0";

        const slippageBN = BN(1).minus(rateBN.div(smallRateBN)).times(100);

        return _cutZeros(slippageBN.toFixed(6));
    }

    public async swapIsApproved(i: number, amount: number | string): Promise<boolean> {
        if (i !== 0 && i !== 1) throw Error("Wrong index");

        return await hasAllowance.call(this.llamalend, [this.coinAddresses[i]], [amount], this.llamalend.signerAddress, this.address);
    }

    private async swapApproveEstimateGas (i: number, amount: number | string, isMax = false): Promise<TGas> {
        if (i !== 0 && i !== 1) throw Error("Wrong index");

        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.coinAddresses[i]], [amount], this.address, isMax);
    }

    public async swapApprove(i: number, amount: number | string, isMax = false): Promise<string[]> {
        if (i !== 0 && i !== 1) throw Error("Wrong index");

        return await ensureAllowance.call(this.llamalend, [this.coinAddresses[i]], [amount], this.address, isMax);
    }

    private async _swap(i: number, j: number, amount: number | string, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        if (!(i === 0 && j === 1) && !(i === 1 && j === 0)) throw Error("Wrong index");

        const [inDecimals, outDecimals] = [this.coinDecimals[i], this.coinDecimals[j]];
        const _amount = parseUnits(amount, inDecimals);
        const _expected = await this._swapExpected(i, j, _amount);
        const minRecvAmountBN: BigNumber = toBN(_expected, outDecimals).times(100 - slippage).div(100);
        const _minRecvAmount = fromBN(minRecvAmountBN, outDecimals);
        const contract = this.llamalend.contracts[this.address].contract;
        const gas = await contract.exchange.estimateGas(i, j, _amount, _minRecvAmount, this.llamalend.constantOptions);
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.exchange(i, j, _amount, _minRecvAmount, { ...this.llamalend.options, gasLimit })).hash
    }

    public async swapEstimateGas(i: number, j: number, amount: number | string, slippage = 0.1): Promise<number> {
        if (!(await this.swapIsApproved(i, amount))) throw Error("Approval is needed for gas estimation");
        return await this._swap(i, j, amount, slippage, true) as number;
    }

    public async swap(i: number, j: number, amount: number | string, slippage = 0.1, isMax = false): Promise<string> {
        await this.swapApprove(i, amount, isMax);
        return await this._swap(i, j, amount, slippage, false) as string;
    }

    // ---------------- LIQUIDATE ----------------

    public async tokensToLiquidate(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _tokens = await this.llamalend.contracts[this.controller].contract.tokens_to_liquidate(address, this.llamalend.constantOptions) as bigint;

        return formatUnits(_tokens)
    }

    public async liquidateIsApproved(address = ""): Promise<boolean> {
        const amount = await this.tokensToLiquidate(address);
        return await hasAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.llamalend.signerAddress, this.controller);
    }

    private async liquidateApproveEstimateGas (address = "", isMax = false): Promise<TGas> {
        const amount = calculateApprovalAmount(await this.tokensToLiquidate(address));
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.controller, isMax);
    }

    public async liquidateApprove(address = "", isMax = false): Promise<string[]> {
        const amount = calculateApprovalAmount(await this.tokensToLiquidate(address));
        return await ensureAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.controller, isMax);
    }

    private async _liquidate(address: string, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        const { stablecoin, debt: currentDebt } = await this.userState(address);
        if (slippage <= 0) throw Error("Slippage must be > 0");
        if (slippage > 100) throw Error("Slippage must be <= 100");
        if (Number(currentDebt) === 0) throw Error(`Loan for ${address} does not exist`);
        if (Number(stablecoin) === 0) throw Error(`User ${address} is not in liquidation mode`);

        const minAmountBN: BigNumber = BN(stablecoin).times(100 - slippage).div(100);
        const _minAmount = fromBN(minAmountBN);
        const contract = this.llamalend.contracts[this.controller].contract;
        const gas = this.isDeleverageSupported ? (await contract.liquidate.estimateGas(address, _minAmount, this.llamalend.constantOptions)) : (await contract.liquidate.estimateGas(address, _minAmount, isEth(this.collateral), this.llamalend.constantOptions))
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (this.isDeleverageSupported ? await contract.liquidate(address, _minAmount, { ...this.llamalend.options, gasLimit }) : await contract.liquidate(address, _minAmount, isEth(this.collateral), { ...this.llamalend.options, gasLimit })).hash
    }

    public async liquidateEstimateGas(address: string, slippage = 0.1): Promise<number> {
        if (!(await this.liquidateIsApproved(address))) throw Error("Approval is needed for gas estimation");
        return await this._liquidate(address, slippage, true) as number;
    }

    public async liquidate(address: string, slippage = 0.1, isMax = false): Promise<string> {
        await this.liquidateApprove(address, isMax);
        return await this._liquidate(address, slippage, false) as string;
    }

    // ---------------- SELF-LIQUIDATE ----------------

    public async selfLiquidateIsApproved(): Promise<boolean> {
        return await this.liquidateIsApproved()
    }

    private async selfLiquidateApproveEstimateGas (address?: string, isMax = false): Promise<TGas> {
        return this.liquidateApproveEstimateGas(address, isMax)
    }

    public async selfLiquidateApprove(address?: string, isMax = false): Promise<string[]> {
        return await this.liquidateApprove(address, isMax)
    }

    public async selfLiquidateEstimateGas(slippage = 0.1): Promise<number> {
        if (!(await this.selfLiquidateIsApproved())) throw Error("Approval is needed for gas estimation");
        return await this._liquidate(this.llamalend.signerAddress, slippage, true) as number;
    }

    public async selfLiquidate(slippage = 0.1, isMax = false): Promise<string> {
        const amount = await this.tokensToLiquidate();
        await ensureBufferedAllowance.call(this.llamalend, this.llamalend.crvUsdAddress, amount, this.controller, isMax);
        return await this._liquidate(this.llamalend.signerAddress, slippage, false) as string;
    }

    // ---------------- CREATE LOAN WITH LEVERAGE ----------------

    private _getBestIdx(_amounts: bigint[]): number {
        let bestIdx = 0;
        for (let i = 1; i < 5; i++) {
            if (_amounts[i] > _amounts[bestIdx]) bestIdx = i;
        }

        return bestIdx
    }

    private _checkLeverageZap(): void {
        if (this.leverageZap === "0x0000000000000000000000000000000000000000") throw Error(`There is no leverage for ${this.id} market`)
    }

    private async leverageCreateLoanMaxRecv(collateral: number | string, range: number):
        Promise<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }> {
        this._checkLeverageZap();
        this._checkRange(range);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const calls = [];
        for (let i = 0; i < 5; i++) {
            calls.push(this.llamalend.contracts[this.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, range, i));
        }
        const _res: bigint[][] = await this.llamalend.multicallProvider.all(calls);
        const _maxBorrowable = _res.map((r) => r[0] * BigInt(999) / BigInt(1000));
        const _maxCollateral = _res.map((r) => r[1] * BigInt(999) / BigInt(1000));
        const routeIdx = this._getBestIdx(_maxCollateral);

        const maxBorrowable = this.llamalend.formatUnits(_maxBorrowable[routeIdx]);
        const maxCollateral = this.llamalend.formatUnits(_maxCollateral[routeIdx], this.collateralDecimals);
        return {
            maxBorrowable,
            maxCollateral,
            leverage: BN(maxCollateral).div(collateral).toFixed(4),
            routeIdx,
        };
    }

    private leverageCreateLoanMaxRecvAllRanges = memoize(async (collateral: number | string):
        Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>> => {
        this._checkLeverageZap();
        const _collateral = parseUnits(collateral, this.collateralDecimals);

        const calls = [];
        for (let N = this.minBands; N <= this.maxBands; N++) {
            for (let i = 0; i < 5; i++) {
                calls.push(this.llamalend.contracts[this.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, N, i));
            }
        }
        const _rawRes: bigint[][] = await this.llamalend.multicallProvider.all(calls);

        const res: IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }> = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            const _res = _rawRes.splice(0, 5);
            const _maxBorrowable = _res.map((r) => r[0] * BigInt(999) / BigInt(1000));
            const _maxCollateral = _res.map((r) => r[1] * BigInt(999) / BigInt(1000));
            const routeIdx = this._getBestIdx(_maxCollateral);
            const maxBorrowable = this.llamalend.formatUnits(_maxBorrowable[routeIdx]);
            const maxCollateral = this.llamalend.formatUnits(_maxCollateral[routeIdx], this.collateralDecimals);
            res[N] = {
                maxBorrowable,
                maxCollateral,
                leverage: BN(maxCollateral).div(collateral).toFixed(4),
                routeIdx,
            };
        }

        return res;
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private _leverageCreateLoanMaxRecvAllRanges2 = memoize(async (collateral: number | string, routeIdx: number):
        Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string}>> => {
        const _collateral = parseUnits(collateral, this.collateralDecimals);

        const calls = [];
        for (let N = this.minBands; N <= this.maxBands; N++) {
            calls.push(this.llamalend.contracts[this.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, N, routeIdx));
        }
        const _res: bigint[][] = await this.llamalend.multicallProvider.all(calls);

        const res: IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string }> = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            const maxBorrowable = this.llamalend.formatUnits(_res[N - this.minBands][0] * BigInt(999) / BigInt(1000));
            const maxCollateral = this.llamalend.formatUnits(_res[N - this.minBands][1]* BigInt(999) / BigInt(1000), this.collateralDecimals);
            res[N] = {
                maxBorrowable,
                maxCollateral,
                leverage: BN(maxCollateral).div(collateral).toFixed(4),
            };
        }

        return res;
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private _leverageCreateLoanCollateral = memoize(async (userCollateral: number | string, debt: number | string):
    Promise<{ _collateral: bigint, routeIdx: number }> => {
        const _userCollateral = parseUnits(userCollateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        const calls = [];
        for (let i = 0; i < 5; i++) {
            calls.push(this.llamalend.contracts[this.leverageZap].multicallContract.get_collateral(_debt, i));
        }
        const _leverageCollateral: bigint[] = await this.llamalend.multicallProvider.all(calls);
        const routeIdx = this._getBestIdx(_leverageCollateral);

        return { _collateral: _userCollateral + _leverageCollateral[routeIdx], routeIdx }
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private async _getRouteIdx(userCollateral: number | string, debt: number | string): Promise<number> {
        const { routeIdx } = await this._leverageCreateLoanCollateral(userCollateral, debt);

        return routeIdx;
    }

    private async leverageCreateLoanCollateral(userCollateral: number | string, debt: number | string):
        Promise<{ collateral: string, leverage: string, routeIdx: number }> {
        this._checkLeverageZap();
        const { _collateral, routeIdx } = await this._leverageCreateLoanCollateral(userCollateral, debt);
        const collateral = this.llamalend.formatUnits(_collateral, this.collateralDecimals);

        return { collateral, leverage: BN(collateral).div(userCollateral).toFixed(4), routeIdx };
    }

    private async leverageGetRouteName(routeIdx: number): Promise<string> {
        this._checkLeverageZap();
        return await this.llamalend.contracts[this.leverageZap].contract.route_names(routeIdx);
    }

    private async leverageGetMaxRange(collateral: number | string, debt: number | string): Promise<number> {
        this._checkLeverageZap();
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const maxRecv = await this._leverageCreateLoanMaxRecvAllRanges2(collateral, routeIdx);
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (BN(debt).gt(BN(maxRecv[N].maxBorrowable))) return N - 1;
        }

        return this.maxBands;
    }

    private async _leverageCalcN1(collateral: number | string, debt: number | string, range: number): Promise<bigint> {
        this._checkRange(range);
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        return await this.llamalend.contracts[this.leverageZap].contract.calculate_debt_n1(_collateral, _debt, range, routeIdx, this.llamalend.constantOptions);
    }

    private async _leverageCalcN1AllRanges(collateral: number | string, debt: number | string, maxN: number): Promise<bigint[]> {
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        const calls = [];
        for (let N = this.minBands; N <= maxN; N++) {
            calls.push(this.llamalend.contracts[this.leverageZap].multicallContract.calculate_debt_n1(_collateral, _debt, N, routeIdx));
        }
        return await this.llamalend.multicallProvider.all(calls) as bigint[];
    }

    private async _leverageCreateLoanBands(collateral: number | string, debt: number | string, range: number): Promise<[bigint, bigint]> {
        const _n1 = await this._leverageCalcN1(collateral, debt, range);
        const _n2 = _n1 + BigInt(range - 1);

        return [_n2, _n1];
    }

    private async _leverageCreateLoanBandsAllRanges(collateral: number | string, debt: number | string): Promise<IDict<[bigint, bigint]>> {
        const maxN = await this.leverageGetMaxRange(collateral, debt);
        const _n1_arr = await this._leverageCalcN1AllRanges(collateral, debt, maxN);
        const _n2_arr: bigint[] = [];
        for (let N = this.minBands; N <= maxN; N++) {
            _n2_arr.push(_n1_arr[N - this.minBands] + BigInt(N - 1));
        }

        const _bands: IDict<[bigint, bigint]> = {};
        for (let N = this.minBands; N <= maxN; N++) {
            _bands[N] = [_n2_arr[N - this.minBands], _n1_arr[N - this.minBands]];
        }

        return _bands;
    }

    private async leverageCreateLoanBands(collateral: number | string, debt: number | string, range: number): Promise<[number, number]> {
        this._checkLeverageZap();
        const [_n2, _n1] = await this._leverageCreateLoanBands(collateral, debt, range);

        return [Number(_n2), Number(_n1)];
    }

    private async leverageCreateLoanBandsAllRanges(collateral: number | string, debt: number | string): Promise<IDict<[number, number] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(collateral, debt);

        const bands: { [index: number]: [number, number] | null } = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (_bands[N]) {
                bands[N] = _bands[N].map(Number) as [number, number];
            } else {
                bands[N] = null
            }
        }

        return bands;
    }

    private async leverageCreateLoanPrices(collateral: number | string, debt: number | string, range: number): Promise<string[]> {
        this._checkLeverageZap();
        const [_n2, _n1] = await this._leverageCreateLoanBands(collateral, debt, range);

        return await this._getPrices(_n2, _n1);
    }

    private async leverageCreateLoanPricesAllRanges(collateral: number | string, debt: number | string): Promise<IDict<[string, string] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(collateral, debt);

        const prices: { [index: number]: [string, string] | null } = {};
        for (let N = this.minBands; N <= this.maxBands; N++) {
            if (_bands[N]) {
                prices[N] = await this._calcPrices(..._bands[N]);
            } else {
                prices[N] = null
            }
        }

        return prices;
    }

    private async leverageCreateLoanHealth(collateral: number | string, debt: number | string, range: number, full = true): Promise<string> {
        this._checkLeverageZap();
        const address = "0x0000000000000000000000000000000000000000";
        const { _collateral } = await this._leverageCreateLoanCollateral(collateral, debt);
        const _debt = parseUnits(debt);

        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, _debt, full, range, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async leveragePriceImpact(collateral: number | string, debt: number | string): Promise<string> {
        const x_BN = BN(debt);
        const small_x_BN = BN(100);
        const { _collateral, routeIdx } = await this._leverageCreateLoanCollateral(collateral, debt);
        const _y = _collateral - parseUnits(collateral, this.collateralDecimals);
        const _small_y = await this.llamalend.contracts[this.leverageZap].contract.get_collateral(fromBN(small_x_BN), routeIdx);
        const y_BN = toBN(_y, this.collateralDecimals);
        const small_y_BN = toBN(_small_y, this.collateralDecimals);
        const rateBN = y_BN.div(x_BN);
        const smallRateBN = small_y_BN.div(small_x_BN);
        if (rateBN.gt(smallRateBN)) return "0.0";

        return BN(1).minus(rateBN.div(smallRateBN)).times(100).toFixed(4);
    }

    private async _leverageCreateLoan(collateral: number | string, debt: number | string, range: number, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        if (await this.loanExists()) throw Error("Loan already created");
        this._checkRange(range);

        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(debt);
        const leverageContract = this.llamalend.contracts[this.leverageZap].contract;
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _expected = await leverageContract.get_collateral_underlying(_debt, routeIdx, this.llamalend.constantOptions);
        const minRecvBN = toBN(_expected, this.collateralDecimals).times(100 - slippage).div(100);
        const _minRecv = fromBN(minRecvBN, this.collateralDecimals);
        const contract = this.llamalend.contracts[this.controller].contract;
        const value = isEth(this.collateral) ? _collateral : this.llamalend.parseUnits("0");
        const gas = await contract.create_loan_extended.estimateGas(
            _collateral,
            _debt,
            range,
            this.leverageZap,
            [routeIdx, _minRecv],
            { ...this.llamalend.constantOptions, value }
        );
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.create_loan_extended(
            _collateral,
            _debt,
            range,
            this.leverageZap,
            [routeIdx, _minRecv],
            { ...this.llamalend.options, gasLimit, value }
        )).hash
    }

    private async leverageCreateLoanEstimateGas(collateral: number | string, debt: number | string, range: number, slippage = 0.1): Promise<number> {
        this._checkLeverageZap();
        if (!(await this.createLoanIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._leverageCreateLoan(collateral, debt,  range, slippage,  true) as number;
    }

    private async leverageCreateLoan(collateral: number | string, debt: number | string, range: number, slippage = 0.1, isMax = false): Promise<string> {
        this._checkLeverageZap();
        await this.createLoanApprove(collateral, isMax);
        return await this._leverageCreateLoan(collateral, debt, range, slippage, false) as string;
    }

    private async _get_k_effective_BN(N: number): Promise<BigNumber> {
        // d_k_effective: uint256 = (1 - loan_discount) * sqrt((A-1)/A) / N
        // k_effective = d_k_effective * sum_{0..N-1}(((A-1) / A)**k)
        const { loan_discount } = await this.statsParameters();
        const A = this.A;
        const A_BN = BN(A);
        const A_ratio_BN = A_BN.minus(1).div(A_BN);

        const d_k_effective_BN = BN(100).minus(loan_discount).div(100).times(A_ratio_BN.sqrt()).div(N);
        let S = BN(0);
        for (let n = 0; n < N; n++) {
            S = S.plus(A_ratio_BN.pow(n))
        }

        return d_k_effective_BN.times(S);
    }

    private async maxLeverage(N: number = 4): Promise<string> {
        // max_leverage = 1 / (k_effective - 1)
        const k_effective_BN = await this._get_k_effective_BN(N);

        return BN(1).div(BN(1).minus(k_effective_BN)).toString()
    }

    // ---------------- DELEVERAGE REPAY ----------------

    private _checkDeleverageZap(): void {
        if (this.deleverageZap === "0x0000000000000000000000000000000000000000") throw Error(`There is no deleverage for ${this.id} market`)
    }

    private deleverageRepayStablecoins = memoize( async (collateral: number | string): Promise<{ stablecoins: string, routeIdx: number }> => {
        this._checkDeleverageZap();
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const calls = [];
        for (let i = 0; i < 5; i++) {
            calls.push(this.llamalend.contracts[this.deleverageZap].multicallContract.get_stablecoins(_collateral, i));
        }
        const _stablecoins_arr: bigint[] = await this.llamalend.multicallProvider.all(calls);
        const routeIdx = this._getBestIdx(_stablecoins_arr);
        const stablecoins = this.llamalend.formatUnits(_stablecoins_arr[routeIdx]);

        return { stablecoins, routeIdx };
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private async deleverageGetRouteName(routeIdx: number): Promise<string> {
        this._checkDeleverageZap();
        return await this.llamalend.contracts[this.deleverageZap].contract.route_names(routeIdx);
    }

    private async deleverageIsFullRepayment(deleverageCollateral: number | string, address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        const { stablecoin, debt } = await this.userState(address);
        const { stablecoins: deleverageStablecoins } = await this.deleverageRepayStablecoins(deleverageCollateral);

        return BN(stablecoin).plus(deleverageStablecoins).gt(debt);
    }

    private async deleverageIsAvailable(deleverageCollateral: number | string, address = ""): Promise<boolean> {
        // 0. const { collateral, stablecoin, debt } = await this.userState(address);
        // 1. maxCollateral for deleverage is collateral from line above (0).
        // 2. If user is underwater (stablecoin > 0), only full repayment is available:
        //    await this.deleverageRepayStablecoins(deleverageCollateral) + stablecoin > debt

        // There is no deleverage zap
        if (this.deleverageZap === "0x0000000000000000000000000000000000000000") return false;

        address = _getAddress.call(this.llamalend, address);
        const { collateral, stablecoin, debt } = await this.userState(address);
        // Loan does not exist
        if (BN(debt).eq(0)) return false;
        // Can't spend more than user has
        if (BN(deleverageCollateral).gt(collateral)) return false;
        // Only full repayment and closing the position is available if user is underwater+
        if (BN(stablecoin).gt(0)) return await this.deleverageIsFullRepayment(deleverageCollateral, address);

        return true;
    }

    private _deleverageRepayBands = memoize( async (collateral: number | string, address: string): Promise<[bigint, bigint]> => {
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.deleverageIsAvailable(collateral, address))) return [parseUnits(0, 0), parseUnits(0, 0)];
        const { routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const { _debt: _currentDebt } = await this._userState(address);
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${address} does not exist`);

        const N = await this.userRange(address);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        let _n1 = parseUnits(0, 0);
        let _n2 = parseUnits(0, 0);
        try {
            _n1 = await this.llamalend.contracts[this.deleverageZap].contract.calculate_debt_n1(_collateral, routeIdx, address);
            _n2 = _n1 + BigInt(N - 1);
        } catch {
            console.log("Full repayment");
        }

        return [_n2, _n1];
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000, // 5m
    });

    private async deleverageRepayBands(collateral: number | string, address = ""): Promise<[number, number]> {
        this._checkDeleverageZap();
        const [_n2, _n1] = await this._deleverageRepayBands(collateral, address);

        return [Number(_n2), Number(_n1)];
    }

    private async deleverageRepayPrices(debt: number | string, address = ""): Promise<string[]> {
        this._checkDeleverageZap();
        const [_n2, _n1] = await this._deleverageRepayBands(debt, address);

        return await this._getPrices(_n2, _n1);
    }

    private async deleverageRepayHealth(collateral: number | string, full = true, address = ""): Promise<string> {
        this._checkDeleverageZap();
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.deleverageIsAvailable(collateral, address))) return "0.0";
        const { _stablecoin, _debt } = await this._userState(address);
        const { stablecoins: deleverageStablecoins } = await this.deleverageRepayStablecoins(collateral);
        const _d_collateral = parseUnits(collateral, this.collateralDecimals) * BigInt(-1);
        const _d_debt = (parseUnits(deleverageStablecoins) + _stablecoin) * BigInt(-1);
        const N = await this.userRange(address);

        if ((_debt + _d_debt) < 0) return "0.0";
        const contract = this.llamalend.contracts[this.healthCalculator ?? this.controller].contract;
        let _health = await contract.health_calculator(address, _d_collateral, _d_debt, full, N, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async deleveragePriceImpact(collateral: number | string): Promise<string> {
        const x_BN = BN(collateral);
        const small_x_BN = BN(0.001);
        const { stablecoins, routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const _y = parseUnits(stablecoins);
        const _small_y = await this.llamalend.contracts[this.deleverageZap].contract.get_stablecoins(fromBN(small_x_BN, this.collateralDecimals), routeIdx);
        const y_BN = toBN(_y);
        const small_y_BN = toBN(_small_y);
        const rateBN = y_BN.div(x_BN);
        const smallRateBN = small_y_BN.div(small_x_BN);
        if (rateBN.gt(smallRateBN)) return "0.0";

        return BN(1).minus(rateBN.div(smallRateBN)).times(100).toFixed(4);
    }

    private async _deleverageRepay(collateral: number | string, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        const { debt: currentDebt } = await this.userState(this.llamalend.signerAddress);
        if (Number(currentDebt) === 0) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);

        const { stablecoins, routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const _collateral = parseUnits(collateral, this.collateralDecimals);
        const _debt = parseUnits(stablecoins);
        const minRecvBN = toBN(_debt).times(100 - slippage).div(100);
        const _minRecv = fromBN(minRecvBN);
        const contract = this.llamalend.contracts[this.controller].contract;
        const gas = await contract.repay_extended.estimateGas(this.deleverageZap, [routeIdx, _collateral, _minRecv], this.llamalend.constantOptions);
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.repay_extended(this.deleverageZap, [routeIdx, _collateral, _minRecv], { ...this.llamalend.options, gasLimit })).hash
    }

    private async deleverageRepayEstimateGas(collateral: number | string, slippage = 0.1): Promise<number> {
        this._checkDeleverageZap();
        return await this._deleverageRepay(collateral, slippage, true) as number;
    }

    private async deleverageRepay(collateral: number | string, slippage = 0.1): Promise<string> {
        this._checkDeleverageZap();
        return await this._deleverageRepay(collateral, slippage, false) as string;
    }

    // ---------------- CURRENT LEVERAGE & PNL ----------------

    private _checkLeverageForStats(): void {
        const leverageV2Module = new LeverageV2Module(this);
        if (!leverageV2Module.hasLeverage()) {
            throw Error("This market does not support leverage");
        }
    }

    public async currentLeverage(userAddress = ''): Promise<string> {
        this._checkLeverageForStats();
        userAddress = _getAddress.call(this.llamalend, userAddress);
        
        const { stateCollateral, totalDepositFromUser } = await this._getCurrentLeverageParams(userAddress);

        return BN(stateCollateral).div(totalDepositFromUser).toString();
    }

    public async currentPnL(userAddress = ''): Promise<Record<string, string>> {
        this._checkLeverageForStats();
        userAddress = _getAddress.call(this.llamalend, userAddress);

        const calls = [
            this.llamalend.contracts[this.controller].multicallContract.user_state(userAddress, this.llamalend.constantOptions),
            this.llamalend.contracts[this.address].multicallContract.price_oracle(this.llamalend.constantOptions),
        ];

        const [userState, oraclePrice] = await this.llamalend.multicallProvider.all(calls) as  [bigint[], bigint];

        if(!(userState || oraclePrice)) {
            throw new Error('Multicall error')
        }

        const debt = userState[2];

        const userCollateral = await _getUserCollateralCrvUsdFull(this.llamalend.constants.NETWORK_NAME, this.controller, userAddress);
        const totalDepositUsdValueFull = userCollateral.total_deposit_usd_value;
        const totalDepositUsdValueUser = userCollateral.total_deposit_from_user_usd_value ?? userCollateral.total_deposit_usd_value;
        const totalBorrowed = userCollateral.total_borrowed;

        const oraclePriceFormatted = this.llamalend.formatUnits(oraclePrice, 18);
        const debtFormatted = this.llamalend.formatUnits(debt, 18);

        const {_collateral: ammCollateral, _stablecoin: ammBorrowed} = await this._userState(userAddress)
        const [ammCollateralFormatted, ammBorrowedFormatted] = [this.llamalend.formatUnits(ammCollateral, this.collateralDecimals), this.llamalend.formatUnits(ammBorrowed, 18)];

        const collateralValueUsd = BN(ammCollateralFormatted).times(oraclePriceFormatted);
        const repaidDebt = BN(totalBorrowed).minus(debtFormatted)

        const currentPosition = collateralValueUsd.plus(ammBorrowedFormatted).plus(repaidDebt);
        const currentProfit = currentPosition.minus(totalDepositUsdValueFull);
        const percentage = currentProfit.div(totalDepositUsdValueUser).times(100);

        return {
            currentPosition: currentPosition.toString(),
            deposited: totalDepositUsdValueUser.toString(),
            currentProfit: currentProfit.toString(),
            percentage: percentage.toString(),
        };
    }

    public getLlamalend(): Llamalend {
        return this.llamalend;
    }

    public getZapAddress(): string {
        if (!this.leverageZapV2.hasLeverage()) return this.leverageZap;
        return mintUsesTransientZap(this.index, this.llamalend.constants.ALIASES)
            ? this.llamalend.constants.ALIASES.leverage_zap_v2_mint_transient
            : this.llamalend.constants.ALIASES.leverage_zap_v2_mint;
    }
}

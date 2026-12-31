import memoize from "memoizee";
import BigNumber from "bignumber.js";
import type { IDict, TGas, TAmount } from "../../../interfaces.js";
import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    parseUnits,
    BN,
    toBN,
    fromBN,
    isEth,
    formatUnits,
    smartNumber,
    _mulBy1_3,
    DIGas,
} from "../../../utils.js";
import { ZAP_ROUTES_COUNT, getBestRouteIdx } from "./zapRoutes.js";

export class LeverageModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    private _checkLeverageZap(): void {
        if (this.market.isDeleverageSupported || this.market.leverageZap === this.llamalend.constants.ZERO_ADDRESS) throw Error(`There is no leverage for ${this.market.id} market`)
    }

    public async leverageCreateLoanMaxRecv(collateral: TAmount, range: number):
        Promise<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }> {
        this._checkLeverageZap();
        this.market.prices.checkRange(range);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const calls = [];
        for (let i = 0; i < ZAP_ROUTES_COUNT; i++) {
            calls.push(this.llamalend.contracts[this.market.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, range, i));
        }
        const _res: bigint[][] = await this.llamalend.multicallProvider.all(calls);
        const _maxBorrowable = _res.map((r) => r[0] * BigInt(999) / BigInt(1000));
        const _maxCollateral = _res.map((r) => r[1] * BigInt(999) / BigInt(1000));
        const routeIdx = getBestRouteIdx(_maxCollateral);

        const maxBorrowable = formatUnits(_maxBorrowable[routeIdx]);
        const maxCollateral = formatUnits(_maxCollateral[routeIdx], this.market.collateralDecimals);
        return {
            maxBorrowable,
            maxCollateral,
            leverage: BN(maxCollateral).div(collateral).toFixed(4),
            routeIdx,
        };
    }

    public leverageCreateLoanMaxRecvAllRanges = memoize(async (collateral: TAmount):
        Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }>> => {
        this._checkLeverageZap();
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);

        const calls = [];
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            for (let i = 0; i < ZAP_ROUTES_COUNT; i++) {
                calls.push(this.llamalend.contracts[this.market.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, N, i));
            }
        }
        const _rawRes: bigint[][] = await this.llamalend.multicallProvider.all(calls);

        const res: IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string, routeIdx: number }> = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            const _res = _rawRes.splice(0, 5);
            const _maxBorrowable = _res.map((r) => r[0] * BigInt(999) / BigInt(1000));
            const _maxCollateral = _res.map((r) => r[1] * BigInt(999) / BigInt(1000));
            const routeIdx = getBestRouteIdx(_maxCollateral);
            const maxBorrowable = formatUnits(_maxBorrowable[routeIdx]);
            const maxCollateral = formatUnits(_maxCollateral[routeIdx], this.market.collateralDecimals);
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
        maxAge: 5 * 60 * 1000,
    });

    private _leverageCreateLoanMaxRecvAllRanges2 = memoize(async (collateral: TAmount, routeIdx: number):
        Promise<IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string}>> => {
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);

        const calls = [];
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            calls.push(this.llamalend.contracts[this.market.leverageZap].multicallContract.max_borrowable_and_collateral(_collateral, N, routeIdx));
        }
        const _res: bigint[][] = await this.llamalend.multicallProvider.all(calls);

        const res: IDict<{ maxBorrowable: string, maxCollateral: string, leverage: string }> = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            const maxBorrowable = formatUnits(_res[N - this.market.minBands][0] * BigInt(999) / BigInt(1000));
            const maxCollateral = formatUnits(_res[N - this.market.minBands][1]* BigInt(999) / BigInt(1000), this.market.collateralDecimals);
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
        maxAge: 5 * 60 * 1000,
    });

    private _leverageCreateLoanCollateral = memoize(async (userCollateral: TAmount, debt: TAmount):
    Promise<{ _collateral: bigint, routeIdx: number }> => {
        const _userCollateral = parseUnits(userCollateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        const calls = [];
        for (let i = 0; i < ZAP_ROUTES_COUNT; i++) {
            calls.push(this.llamalend.contracts[this.market.leverageZap].multicallContract.get_collateral(_debt, i));
        }
        const _leverageCollateral: bigint[] = await this.llamalend.multicallProvider.all(calls);
        const routeIdx = getBestRouteIdx(_leverageCollateral);

        return { _collateral: _userCollateral + _leverageCollateral[routeIdx], routeIdx }
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    public async _getRouteIdx(userCollateral: TAmount, debt: TAmount): Promise<number> {
        const { routeIdx } = await this._leverageCreateLoanCollateral(userCollateral, debt);

        return routeIdx;
    }

    public async leverageCreateLoanCollateral(userCollateral: TAmount, debt: TAmount):
        Promise<{ collateral: string, leverage: string, routeIdx: number }> {
        this._checkLeverageZap();
        const { _collateral, routeIdx } = await this._leverageCreateLoanCollateral(userCollateral, debt);
        const collateral = formatUnits(_collateral, this.market.collateralDecimals);

        return { collateral, leverage: BN(collateral).div(userCollateral).toFixed(4), routeIdx };
    }

    public async leverageGetRouteName(routeIdx: number): Promise<string> {
        this._checkLeverageZap();
        return await this.llamalend.contracts[this.market.leverageZap].contract.route_names(routeIdx);
    }

    public async leverageGetMaxRange(collateral: TAmount, debt: TAmount): Promise<number> {
        this._checkLeverageZap();
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const maxRecv = await this._leverageCreateLoanMaxRecvAllRanges2(collateral, routeIdx);
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            if (BN(debt).gt(BN(maxRecv[N].maxBorrowable))) return N - 1;
        }

        return this.market.maxBands;
    }

    public async _leverageCalcN1(collateral: TAmount, debt: TAmount, range: number): Promise<bigint> {
        this.market.prices.checkRange(range);
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        return await this.llamalend.contracts[this.market.leverageZap].contract.calculate_debt_n1(_collateral, _debt, range, routeIdx, this.llamalend.constantOptions);
    }

    public async _leverageCalcN1AllRanges(collateral: TAmount, debt: TAmount, maxN: number): Promise<bigint[]> {
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        const calls = [];
        for (let N = this.market.minBands; N <= maxN; N++) {
            calls.push(this.llamalend.contracts[this.market.leverageZap].multicallContract.calculate_debt_n1(_collateral, _debt, N, routeIdx));
        }
        return await this.llamalend.multicallProvider.all(calls) as bigint[];
    }

    public async _leverageCreateLoanBands(collateral: TAmount, debt: TAmount, range: number): Promise<[bigint, bigint]> {
        const _n1 = await this._leverageCalcN1(collateral, debt, range);
        const _n2 = _n1 + BigInt(range - 1);

        return [_n2, _n1];
    }

    public async _leverageCreateLoanBandsAllRanges(collateral: TAmount, debt: TAmount): Promise<IDict<[bigint, bigint]>> {
        const maxN = await this.leverageGetMaxRange(collateral, debt);
        const _n1_arr = await this._leverageCalcN1AllRanges(collateral, debt, maxN);
        const _n2_arr: bigint[] = [];
        for (let N = this.market.minBands; N <= maxN; N++) {
            _n2_arr.push(_n1_arr[N - this.market.minBands] + BigInt(N - 1));
        }

        const _bands: IDict<[bigint, bigint]> = {};
        for (let N = this.market.minBands; N <= maxN; N++) {
            _bands[N] = [_n2_arr[N - this.market.minBands], _n1_arr[N - this.market.minBands]];
        }

        return _bands;
    }

    public async leverageCreateLoanBands(collateral: TAmount, debt: TAmount, range: number): Promise<[number, number]> {
        this._checkLeverageZap();
        const [_n2, _n1] = await this._leverageCreateLoanBands(collateral, debt, range);

        return [Number(_n2), Number(_n1)];
    }

    public async leverageCreateLoanBandsAllRanges(collateral: TAmount, debt: TAmount): Promise<IDict<[number, number] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(collateral, debt);

        const bands: { [index: number]: [number, number] | null } = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            if (_bands[N]) {
                bands[N] = _bands[N].map(Number) as [number, number];
            } else {
                bands[N] = null
            }
        }

        return bands;
    }

    public async leverageCreateLoanPrices(collateral: TAmount, debt: TAmount, range: number): Promise<string[]> {
        this._checkLeverageZap();
        const [_n2, _n1] = await this._leverageCreateLoanBands(collateral, debt, range);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async leverageCreateLoanPricesAllRanges(collateral: TAmount, debt: TAmount): Promise<IDict<[string, string] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(collateral, debt);

        const prices: { [index: number]: [string, string] | null } = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            if (_bands[N]) {
                prices[N] = await this.market.prices.calcPrices(..._bands[N]);
            } else {
                prices[N] = null
            }
        }

        return prices;
    }

    public async leverageCreateLoanHealth(collateral: TAmount, debt: TAmount, range: number, full = true): Promise<string> {
        this._checkLeverageZap();
        const address = this.llamalend.constants.ZERO_ADDRESS;
        const { _collateral } = await this._leverageCreateLoanCollateral(collateral, debt);
        const _debt = parseUnits(debt);

        const contract = this.llamalend.contracts[this.market.healthCalculator ?? this.market.controller].contract;
        let _health = await contract.health_calculator(address, _collateral, _debt, full, range, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async leveragePriceImpact(collateral: TAmount, debt: TAmount): Promise<string> {
        this._checkLeverageZap();
        const x_BN = BN(debt);
        const small_x_BN = BN(100);
        const { _collateral, routeIdx } = await this._leverageCreateLoanCollateral(collateral, debt);
        const _y = _collateral - parseUnits(collateral, this.market.collateralDecimals);
        const _small_y = await this.llamalend.contracts[this.market.leverageZap].contract.get_collateral(fromBN(small_x_BN), routeIdx);
        const y_BN = toBN(_y, this.market.collateralDecimals);
        const small_y_BN = toBN(_small_y, this.market.collateralDecimals);
        const rateBN = y_BN.div(x_BN);
        const smallRateBN = small_y_BN.div(small_x_BN);
        if (rateBN.gt(smallRateBN)) return "0.0";

        return BN(1).minus(rateBN.div(smallRateBN)).times(100).toFixed(4);
    }

    public async _leverageCreateLoan(collateral: TAmount, debt: TAmount, range: number, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        if (await this.market.userPosition.userLoanExists()) throw Error("Loan already created");
        this.market.prices.checkRange(range);

        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        const leverageContract = this.llamalend.contracts[this.market.leverageZap].contract;
        const routeIdx = await this._getRouteIdx(collateral, debt);
        const _expected = await leverageContract.get_collateral_underlying(_debt, routeIdx, this.llamalend.constantOptions);
        const minRecvBN = toBN(_expected, this.market.collateralDecimals).times(100 - slippage).div(100);
        const _minRecv = fromBN(minRecvBN, this.market.collateralDecimals);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const value = isEth(this.market.collateral) ? _collateral : BigInt(0);
        const args = [_collateral, _debt, range, this.market.leverageZap, [routeIdx, _minRecv]];
        const gas = await contract.create_loan_extended.estimateGas(...args, { ...this.llamalend.constantOptions, value });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.create_loan_extended(...args, { ...this.llamalend.options, gasLimit, value })).hash
    }

    public async leverageCreateLoanEstimateGas(collateral: TAmount, debt: TAmount, range: number, slippage = 0.1): Promise<TGas> {
        this._checkLeverageZap();
        if (!(await this.market.loan.createLoanIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._leverageCreateLoan(collateral, debt,  range, slippage,  true) as TGas;
    }

    public async leverageCreateLoan(collateral: TAmount, debt: TAmount, range: number, slippage = 0.1, isMax = false): Promise<string> {
        this._checkLeverageZap();
        await this.market.loan.createLoanApprove(collateral, isMax);
        return await this._leverageCreateLoan(collateral, debt, range, slippage, false) as string;
    }

    public async _get_k_effective_BN(N: number): Promise<BigNumber> {
        const { loan_discount } = await this.market.stats.parameters();
        const A = this.market.A;
        const A_BN = BN(A);
        const A_ratio_BN = A_BN.minus(1).div(A_BN);

        const d_k_effective_BN = BN(100).minus(loan_discount).div(100).times(A_ratio_BN.sqrt()).div(N);
        let S = BN(0);
        for (let n = 0; n < N; n++) {
            S = S.plus(A_ratio_BN.pow(n))
        }

        return d_k_effective_BN.times(S);
    }

    public async maxLeverage(N: number = 4): Promise<string> {
        const k_effective_BN = await this._get_k_effective_BN(N);

        return BN(1).div(BN(1).minus(k_effective_BN)).toString()
    }
}

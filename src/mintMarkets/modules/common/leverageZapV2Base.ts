import memoize from "memoizee";
import BigNumber from "bignumber.js";
import type { TAmount, TGas, IDict, IQuote, ILeverageMetrics, GetExpectedFn } from "../../../interfaces.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    _getAddress,
    parseUnits,
    BN,
    toBN,
    fromBN,
    ensureAllowance,
    hasAllowance,
    ensureAllowanceEstimateGas,
    formatUnits,
    smartNumber,
    formatNumber,
    _mulBy1_3,
    DIGas,
    MAX_ACTIVE_BAND,
    _applyLeverageDebtCut,
    _maxEquityLeverageBN,
} from "../../../utils.js";
import type { Llamalend } from "../../../llamalend.js";

export abstract class LeverageZapV2BaseModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    public abstract getLeverageZapAddress(): string;

    public abstract hasLeverage(): boolean;

    protected abstract _zapMaxBorrowableArgs(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): unknown[];

    protected abstract _calcN1Args(_collateral: bigint, _debt: bigint, N: number, user?: string): unknown[];

    protected abstract _maxAdditionalBorrowable(
        _stateCollateral: bigint, _dCollateral: bigint, _N: bigint, _stateDebt: bigint, user: string
    ): Promise<bigint>;

    protected abstract _calcBorrowHealth(
        _dCollateral: bigint, _dDebt: bigint, N: number, full: boolean, user?: string
    ): Promise<bigint>;

    protected abstract _calcRepayHealth(
        _collateralToSpend: bigint, _repaidDebt: bigint, N: number, full: boolean, user: string
    ): Promise<bigint>;

    protected _repayExtraArgs(): unknown[] {
        return [];
    }

    protected _getControllerId = memoize(async (): Promise<bigint> => {
        const factoryAddress = this.llamalend.constants.FACTORY;
        const factory = this.llamalend.contracts[factoryAddress];
        const _n = await factory.contract.n_collaterals(this.llamalend.constantOptions) as bigint;
        const calls = [];
        for (let i = 0; i < Number(_n); i++) calls.push(factory.multicallContract.controllers(i));
        const controllers = (await this.llamalend.multicallProvider.all(calls) as string[]).map((c) => c.toLowerCase());
        const id = controllers.indexOf(this.market.controller.toLowerCase());
        if (id === -1) throw Error(`Controller ${this.market.controller} is not registered in the factory`);
        return BigInt(id);
    },
    {
        promise: true,
    });

    private _zapMaxBorrowableCall(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): Promise<bigint> {
        const contract = this.llamalend.contracts[this.getLeverageZapAddress()].contract;
        return contract.max_borrowable(...this._zapMaxBorrowableArgs(_userCollateral, _leverageCollateral, N, _pAvg));
    }

    private _zapMaxBorrowableMulticallCall(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): any {
        const contract = this.llamalend.contracts[this.getLeverageZapAddress()].multicallContract;
        return contract.max_borrowable(...this._zapMaxBorrowableArgs(_userCollateral, _leverageCollateral, N, _pAvg));
    }

    private async _calcDebtN1(_collateral: bigint, _debt: bigint, N: number, user?: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.calculate_debt_n1(...this._calcN1Args(_collateral, _debt, N, user), this.llamalend.constantOptions);
    }

    protected async _createLoanContractCall(
        _userCollateral: bigint, _debt: bigint, _minRecv: bigint, range: number, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        const args = [await this._getControllerId(), _userCollateral, _debt, range, _minRecv, router, exchangeCalldata];
        return await this._sendTx(this.getLeverageZapAddress(), "create_loan", args, estimateGas);
    }

    protected async _borrowMoreContractCall(
        _userCollateral: bigint, _debt: bigint, _minRecv: bigint, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        const args = [await this._getControllerId(), _userCollateral, _debt, _minRecv, router, exchangeCalldata];
        return await this._sendTx(this.getLeverageZapAddress(), "borrow_more", args, estimateGas);
    }

    protected async _repayContractCall(
        _collateralToSpend: bigint, _minRecv: bigint, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        const _walletDebt = BigInt(0);
        const args = [
            await this._getControllerId(), _walletDebt, _collateralToSpend, _minRecv, router, exchangeCalldata, MAX_ACTIVE_BAND, ...this._repayExtraArgs(),
        ];
        return await this._sendTx(this.getLeverageZapAddress(), "repay", args, estimateGas);
    }

    protected async _sendTx(contractAddress: string, method: string, args: unknown[], estimateGas: boolean): Promise<string | TGas> {
        const contract = this.llamalend.contracts[contractAddress].contract;
        const gas = await contract[method].estimateGas(...args, { ...this.llamalend.constantOptions });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract[method](...args, { ...this.llamalend.options, gasLimit })).hash;
    }

    public _checkLeverageZap(): void {
        if (!this.hasLeverage()) {
            throw Error("This market does not support leverage");
        }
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

    public async maxLeverage(N: number): Promise<string> {
        const k_effective_BN = await this._get_k_effective_BN(N);

        return BN(1).div(BN(1).minus(k_effective_BN)).toString()
    }

    public async maxEquityLeverage(N: number): Promise<string> {
        const [k_effective_BN, oraclePrice, basePrice] = await Promise.all([
            this._get_k_effective_BN(N),
            this.market.prices.oraclePrice(),
            this.market.prices.basePrice(),
        ]);
        const _activeBand = await this.llamalend.contracts[this.market.address].contract.active_band_with_skip(this.llamalend.constantOptions) as bigint;

        return _maxEquityLeverageBN(k_effective_BN, BN(oraclePrice), BN(basePrice), this.market.A, Number(_activeBand)).toString()
    }

    public calcMinRecv(expected: TAmount, slippage: number): string {
        if (slippage < 0 || slippage > 100) throw Error("Slippage must be between 0 and 100");
        return BN(expected).times(BN(100).minus(slippage)).div(100).toString();
    }

    public async leverageCreateLoanMaxRecv({ userCollateral, range, getExpected }: {
        userCollateral: TAmount,
        range: number,
        getExpected: GetExpectedFn
    }): Promise<{
            maxDebt: string,
            maxTotalCollateral: string,
            userCollateral: string,
            collateralFromUserBorrowed: string,
            collateralFromMaxDebt: string,
            maxLeverage: string,
            avgPrice: string,
        }> {
        this._checkLeverageZap();
        if (range > 0) this.market.prices.checkRange(range);
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);

        const oraclePriceBand = await this.market.prices.oraclePriceBand();
        let pAvgBN = BN(await this.market.prices.calcTickPrice(oraclePriceBand));
        let maxBorrowablePrevBN = BN(0);
        let maxBorrowableBN = BN(0);
        let _userEffectiveCollateral = BigInt(0);
        let _maxLeverageCollateral = BigInt(0);

        for (let i = 0; i < 5; i++) {
            maxBorrowablePrevBN = maxBorrowableBN;
            _userEffectiveCollateral = _userCollateral;
            let _maxBorrowable = await this._zapMaxBorrowableCall(_userEffectiveCollateral, _maxLeverageCollateral, range, fromBN(pAvgBN));
            _maxBorrowable = _applyLeverageDebtCut(_maxBorrowable)
            if (_maxBorrowable === BigInt(0)) break;
            maxBorrowableBN = toBN(_maxBorrowable, this.market.coinDecimals[0]);

            if (maxBorrowableBN.minus(maxBorrowablePrevBN).abs().div(maxBorrowablePrevBN).lt(0.0005)) {
                maxBorrowableBN = maxBorrowablePrevBN;
                break;
            }

            const [fromToken, toToken] = this.market.coinAddresses;
            const quote = await getExpected(fromToken, toToken, _maxBorrowable, this.market.address);
            if (quote === null) break;

            const _maxAdditionalCollateral = BigInt(quote.outAmount);

            pAvgBN = maxBorrowableBN.div(toBN(_maxAdditionalCollateral, this.market.coinDecimals[1]));
            _maxLeverageCollateral = _maxAdditionalCollateral;
        }

        const userEffectiveCollateralBN = maxBorrowableBN.gt(0) ? toBN(_userEffectiveCollateral, this.market.coinDecimals[1]) : BN(0);
        const maxLeverageCollateralBN = toBN(_maxLeverageCollateral, this.market.coinDecimals[1]);
        maxBorrowableBN = maxBorrowableBN.gt(0) ? maxBorrowableBN : BN(0);

        return {
            maxDebt: formatNumber(maxBorrowableBN.toString(), this.market.coinDecimals[0]),
            maxTotalCollateral: formatNumber(maxLeverageCollateralBN.plus(userEffectiveCollateralBN).toString(), this.market.coinDecimals[1]),
            userCollateral: formatNumber(userCollateral, this.market.coinDecimals[1]),
            collateralFromUserBorrowed: formatNumber(BN(0).toString(), this.market.coinDecimals[1]),
            collateralFromMaxDebt: formatNumber(maxLeverageCollateralBN.toString(), this.market.coinDecimals[1]),
            maxLeverage: maxLeverageCollateralBN.plus(userEffectiveCollateralBN).div(userEffectiveCollateralBN).toString(),
            avgPrice: pAvgBN.toString(),
        };
    }

    public leverageCreateLoanMaxRecvAllRanges = memoize(async ({ userCollateral, getExpected }: {
        userCollateral: TAmount,
        getExpected: GetExpectedFn
    }): Promise<IDict<{
            maxDebt: string,
            maxTotalCollateral: string,
            userCollateral: string,
            collateralFromUserBorrowed: string,
            collateralFromMaxDebt: string,
            maxLeverage: string,
            avgPrice: string,
        }>> => {
        this._checkLeverageZap();
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);

        const oraclePriceBand = await this.market.prices.oraclePriceBand();
        const pAvgApproxBN = BN(await this.market.prices.calcTickPrice(oraclePriceBand));
        let pAvgBN: BigNumber | null = null;
        const arrLength = this.market.maxBands - this.market.minBands + 1;
        let maxLeverageCollateralBN: BigNumber[] = new Array(arrLength).fill(BN(0));
        let _maxLeverageCollateral: bigint[] = new Array(arrLength).fill(BigInt(0));
        let maxBorrowablePrevBN: BigNumber[] = new Array(arrLength).fill(BN(0));
        let maxBorrowableBN: BigNumber[] = new Array(arrLength).fill(BN(0));
        let _maxBorrowable: bigint[] = new Array(arrLength).fill(BigInt(0));

        for (let i = 0; i < 5; i++) {
            const pBN = pAvgBN ?? pAvgApproxBN;
            maxBorrowablePrevBN = maxBorrowableBN;
            const _userEffectiveCollateral: bigint = _userCollateral;
            const calls = [];
            for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
                const j = N - this.market.minBands;
                calls.push(this._zapMaxBorrowableMulticallCall(_userEffectiveCollateral, _maxLeverageCollateral[j], N, fromBN(pBN)));
            }
            _maxBorrowable = (await this.llamalend.multicallProvider.all(calls) as bigint[]).map(_applyLeverageDebtCut);
            maxBorrowableBN = _maxBorrowable.map((_mb) => toBN(_mb, this.market.coinDecimals[0]));

            const deltaBN = maxBorrowableBN.map((mb, l) => mb.minus(maxBorrowablePrevBN[l]).abs().div(mb));
            if (BigNumber.max(...deltaBN).lt(0.0005)) {
                maxBorrowableBN = maxBorrowablePrevBN;
                break;
            }

            if (pAvgBN === null){
                const [fromToken, toToken] = this.market.coinAddresses;
                const quote = await getExpected(fromToken, toToken, _maxBorrowable[0], this.market.address);
                if (quote === null) break;

                const _y = BigInt(quote.outAmount);
                const yBN = toBN(_y, this.market.coinDecimals[1]);
                pAvgBN = maxBorrowableBN[0].div(yBN);
            }

            maxLeverageCollateralBN = maxBorrowableBN.map((mb) => mb.div(pAvgBN as BigNumber));
            _maxLeverageCollateral = maxLeverageCollateralBN.map((mlc) => fromBN(mlc, this.market.coinDecimals[1]));
        }

        const userEffectiveCollateralBN = BN(userCollateral);

        const res: IDict<{
            maxDebt: string,
            maxTotalCollateral: string,
            userCollateral: string,
            collateralFromUserBorrowed: string,
            collateralFromMaxDebt: string,
            maxLeverage: string,
            avgPrice: string,
        }> = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            const j = N - this.market.minBands;
            res[N] = {
                maxDebt: formatNumber(maxBorrowableBN[j].toString(), this.market.coinDecimals[0]),
                maxTotalCollateral: formatNumber(maxLeverageCollateralBN[j].plus(userEffectiveCollateralBN).toString(), this.market.coinDecimals[1]),
                userCollateral: formatNumber(userCollateral, this.market.coinDecimals[1]),
                collateralFromUserBorrowed: formatNumber(BN(0).toString(), this.market.coinDecimals[1]),
                collateralFromMaxDebt: formatNumber(maxLeverageCollateralBN[j].toString(), this.market.coinDecimals[1]),
                maxLeverage: maxLeverageCollateralBN[j].plus(userEffectiveCollateralBN).div(userEffectiveCollateralBN).toString(),
                avgPrice: (pAvgBN as BigNumber).toString(),
            };
        }

        return res;
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    private _leverageExpectedCollateral = async (userCollateral: TAmount, debt: TAmount, quote: IQuote, user?: string):
        Promise<{ _futureStateCollateral: bigint, _totalCollateral: bigint, _userCollateral: bigint,
            _collateralFromUserBorrowed: bigint, _collateralFromDebt: bigint, avgPrice: string }> => {
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const _debt = parseUnits(debt, this.market.coinDecimals[0]);
        const _additionalCollateral = BigInt(quote.outAmount);
        const _collateralFromDebt = _additionalCollateral;
        const _collateralFromUserBorrowed = BigInt(0);
        let _stateCollateral = BigInt(0);
        if (user) {
            const { _collateral, _stablecoin: _borrowed } = await this.market.userPosition.userStateBigInt(user);
            if (_borrowed > BigInt(0)) throw Error(`User ${user} is already in liquidation mode`);
            _stateCollateral = _collateral;
        }
        const _totalCollateral = _userCollateral + _additionalCollateral;
        const _futureStateCollateral = _stateCollateral + _totalCollateral;
        const avgPrice = toBN(_debt, this.market.coinDecimals[0]).div(toBN(_additionalCollateral, this.market.coinDecimals[1])).toString();

        return { _futureStateCollateral, _totalCollateral, _userCollateral, _collateralFromUserBorrowed, _collateralFromDebt, avgPrice };
    };

    public async leverageCreateLoanExpectedCollateral({ userCollateral, debt, quote }: {
        userCollateral: TAmount,
        debt: TAmount,
        quote: IQuote
    }): Promise<{ totalCollateral: string, userCollateral: string, collateralFromUserBorrowed: string, collateralFromDebt: string, leverage: string, avgPrice: string }> {
        this._checkLeverageZap();

        const { _totalCollateral, _userCollateral, _collateralFromUserBorrowed, _collateralFromDebt, avgPrice } =
            await this._leverageExpectedCollateral(userCollateral, debt, quote);
        return {
            totalCollateral: formatUnits(_totalCollateral, this.market.coinDecimals[1]),
            userCollateral: formatUnits(_userCollateral, this.market.coinDecimals[1]),
            collateralFromUserBorrowed: formatUnits(_collateralFromUserBorrowed, this.market.coinDecimals[1]),
            collateralFromDebt: formatUnits(_collateralFromDebt, this.market.coinDecimals[1]),
            leverage: toBN(_collateralFromDebt + _userCollateral + _collateralFromUserBorrowed, this.market.coinDecimals[1])
                .div(toBN(_userCollateral + _collateralFromUserBorrowed, this.market.coinDecimals[1])).toString(),
            avgPrice,
        }
    }

    public async leverageCreateLoanExpectedMetrics({ userCollateral, debt, range, quote, healthIsFull = true }: {
        userCollateral: TAmount,
        debt: TAmount,
        range: number,
        quote: IQuote,
        healthIsFull?: boolean
    }): Promise<ILeverageMetrics> {
        this._checkLeverageZap();

        const [_n2, _n1] = await this._leverageBands(userCollateral, debt, range, quote);

        const prices = await this.market.prices.getPrices(_n2, _n1);
        const health = await this._leverageHealth(userCollateral, debt, range, quote, healthIsFull);

        return {
            priceImpact: quote.priceImpact,
            bands: [Number(_n2), Number(_n1)],
            prices,
            health,
        }
    }

    public async leverageCreateLoanMaxRange({ userCollateral, debt, getExpected }: {
        userCollateral: TAmount,
        debt: TAmount,
        getExpected: GetExpectedFn
    }): Promise<number> {
        this._checkLeverageZap();
        const maxRecv = await this.leverageCreateLoanMaxRecvAllRanges({ userCollateral, getExpected });
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            if (BN(debt).gt(maxRecv[N].maxDebt)) return N - 1;
        }

        return this.market.maxBands;
    }

    private _leverageCalcN1 = memoize(async (userCollateral: TAmount, debt: TAmount, range: number, quote: IQuote, user?: string): Promise<bigint> => {
        if (range > 0) this.market.prices.checkRange(range);
        let _stateDebt = BigInt(0);
        if (user) {
            const { _debt, _stablecoin: _borrowed } = await this.market.userPosition.userStateBigInt(user);
            if (_borrowed > BigInt(0)) throw Error(`User ${user} is already in liquidation mode`);
            _stateDebt = _debt;
            if (range < 0) range = await this.market.userPosition.userRange(user);
        }
        const { _futureStateCollateral } = await this._leverageExpectedCollateral(userCollateral, debt, quote, user);
        const _debt = _stateDebt + parseUnits(debt, this.market.coinDecimals[0]);
        return await this._calcDebtN1(_futureStateCollateral, _debt, range, user);
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    private _leverageCalcN1AllRanges = memoize(async (userCollateral: TAmount, debt: TAmount, maxN: number, quote: IQuote): Promise<bigint[]> => {
        const { _futureStateCollateral } = await this._leverageExpectedCollateral(userCollateral, debt, quote);
        const _debt = parseUnits(debt, this.market.coinDecimals[0]);
        const calls = [];
        for (let N = this.market.minBands; N <= maxN; N++) {
            calls.push(this.llamalend.contracts[this.market.controller].multicallContract.calculate_debt_n1(...this._calcN1Args(_futureStateCollateral, _debt, N)));
        }
        return await this.llamalend.multicallProvider.all(calls) as bigint[];
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    private async _leverageBands(userCollateral: TAmount, debt: TAmount, range: number, quote: IQuote, user?: string): Promise<[bigint, bigint]> {
        const _n1 = await this._leverageCalcN1(userCollateral, debt, range, quote, user);
        if (range < 0) {
            range = await this.market.userPosition.userRange(user);
        }
        const _n2 = _n1 + BigInt(range - 1);

        return [_n2, _n1];
    }

    private async _leverageCreateLoanBandsAllRanges(userCollateral: TAmount, debt: TAmount, getExpected: GetExpectedFn, quote: IQuote): Promise<IDict<[bigint, bigint]>> {
        const maxN = await this.leverageCreateLoanMaxRange({ userCollateral, debt, getExpected });
        const _n1_arr = await this._leverageCalcN1AllRanges(userCollateral, debt, maxN, quote);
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

    public async leverageCreateLoanBandsAllRanges({ userCollateral, debt, getExpected, quote }: {
        userCollateral: TAmount,
        debt: TAmount,
        getExpected: GetExpectedFn,
        quote: IQuote
    }): Promise<IDict<[number, number] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(userCollateral, debt, getExpected, quote);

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

    public async leverageCreateLoanPricesAllRanges({ userCollateral, debt, getExpected, quote }: {
        userCollateral: TAmount,
        debt: TAmount,
        getExpected: GetExpectedFn,
        quote: IQuote
    }): Promise<IDict<[string, string] | null>> {
        this._checkLeverageZap();
        const _bands = await this._leverageCreateLoanBandsAllRanges(userCollateral, debt, getExpected, quote);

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

    private async _leverageHealth(
        userCollateral: TAmount,
        dDebt: TAmount,
        range: number,
        quote: IQuote,
        full: boolean,
        user?: string
    ): Promise<string> {
        if (range > 0) this.market.prices.checkRange(range);
        const { _totalCollateral } = await this._leverageExpectedCollateral(userCollateral, dDebt, quote, user);
        if (range < 0) range = await this.market.userPosition.userRange(user);
        const _dDebt = parseUnits(dDebt, this.market.coinDecimals[0]);
        const _health = await this._calcBorrowHealth(_totalCollateral, _dDebt, range, full, user);

        return formatUnits(_health * BigInt(100));
    }

    protected _collateralSpender(): string {
        return this.getLeverageZapAddress();
    }

    public async leverageCreateLoanIsApproved({ userCollateral }: {
        userCollateral: TAmount
    }): Promise<boolean> {
        this._checkLeverageZap();
        return await hasAllowance.call(this.llamalend,
            [this.market.coinAddresses[1]], [userCollateral], this.llamalend.signerAddress, this._collateralSpender());
    }

    public async leverageCreateLoanApproveEstimateGas ({ userCollateral, isMax = false }: {
        userCollateral: TAmount,
        isMax?: boolean,
    }): Promise<TGas> {
        this._checkLeverageZap();
        return await ensureAllowanceEstimateGas.call(this.llamalend,
            [this.market.coinAddresses[1]], [userCollateral], this._collateralSpender(), isMax);
    }

    public async leverageCreateLoanApprove({ userCollateral, isMax = false }: {
        userCollateral: TAmount,
        isMax?: boolean,
    }): Promise<string[]> {
        this._checkLeverageZap();
        return await ensureAllowance.call(this.llamalend,
            [this.market.coinAddresses[1]], [userCollateral], this._collateralSpender(), isMax);
    }

    public async leverageIsControllerApproved(address = ""): Promise<boolean> {
        this._checkLeverageZap();
        const owner = _getAddress.call(this.llamalend, address);
        return await this.llamalend.contracts[this.market.controller].contract.approval(
            owner, this.getLeverageZapAddress(), this.llamalend.constantOptions
        ) as boolean;
    }

    public async leverageSetControllerApproval(): Promise<string[]> {
        if (await this.leverageIsControllerApproved()) return [];
        return [await this._sendTx(this.market.controller, "approve", [this.getLeverageZapAddress(), true], false) as string];
    }

    public async leverageSetControllerApprovalEstimateGas(): Promise<TGas> {
        if (await this.leverageIsControllerApproved()) return 0;
        return await this._sendTx(this.market.controller, "approve", [this.getLeverageZapAddress(), true], true) as TGas;
    }

    private async _leverageCreateLoan(
        userCollateral: TAmount,
        debt: TAmount,
        range: number,
        minRecv: TAmount,
        router: string,
        calldata: string,
        estimateGas: boolean
    ): Promise<string | TGas>  {
        if (await this.market.userPosition.userLoanExists()) throw Error("Loan already created");
        this.market.prices.checkRange(range);

        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const _debt = parseUnits(debt, this.market.coinDecimals[0]);
        const _minRecv = parseUnits(minRecv, this.market.coinDecimals[1]);

        return await this._createLoanContractCall(_userCollateral, _debt, _minRecv, range, router, calldata, estimateGas);
    }

    public async leverageCreateLoanEstimateGas({ userCollateral, debt, range, minRecv, router, calldata }: {
        userCollateral: TAmount,
        debt: TAmount,
        range: number,
        minRecv: TAmount,
        router: string,
        calldata: string
    }): Promise<number> {
        this._checkLeverageZap();
        if (!(await this.leverageCreateLoanIsApproved({ userCollateral }))) throw Error("Approval is needed for gas estimation");
        return await this._leverageCreateLoan(userCollateral, debt, range, minRecv, router, calldata,  true) as number;
    }

    public async leverageCreateLoan({ userCollateral, debt, range, minRecv, router, calldata, isMax = false }: {
        userCollateral: TAmount,
        debt: TAmount,
        range: number,
        minRecv: TAmount,
        router: string,
        calldata: string,
        isMax?: boolean,
    }): Promise<string> {
        this._checkLeverageZap();
        await this.leverageCreateLoanApprove({ userCollateral, isMax });
        return await this._leverageCreateLoan(userCollateral, debt, range, minRecv, router, calldata, false) as string;
    }

    public async leverageBorrowMoreMaxRecv({ userCollateral, getExpected, address = "" }: {
        userCollateral: TAmount,
        getExpected: GetExpectedFn,
        address?: string
    }): Promise<{
            maxDebt: string,
            maxTotalCollateral: string,
            userCollateral: string,
            collateralFromUserBorrowed: string,
            collateralFromMaxDebt: string,
            avgPrice: string,
        }> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);
        const { _collateral: _stateCollateral, _stablecoin: _stateBorrowed, _debt: _stateDebt, _N } = await this.market.userPosition.userStateBigInt(address);
        if (_stateBorrowed > BigInt(0)) throw Error(`User ${address} is already in liquidation mode`);
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const _borrowedFromStateCollateral = await this._maxAdditionalBorrowable(_stateCollateral, BigInt(0), _N, _stateDebt, address);
        const _userBorrowed = _borrowedFromStateCollateral;
        const userBorrowed = formatUnits(_userBorrowed, this.market.coinDecimals[0]);

        const oraclePriceBand = await this.market.prices.oraclePriceBand();
        let pAvgBN = BN(await this.market.prices.calcTickPrice(oraclePriceBand));
        let maxBorrowablePrevBN = BN(0);
        let maxBorrowableBN = BN(0);
        let _userEffectiveCollateral = BigInt(0);
        let _maxLeverageCollateral = BigInt(0);

        for (let i = 0; i < 5; i++) {
            maxBorrowablePrevBN = maxBorrowableBN;
            _userEffectiveCollateral = _userCollateral + fromBN(BN(userBorrowed).div(pAvgBN), this.market.coinDecimals[1]);
            let _maxBorrowable = await this._zapMaxBorrowableCall(_userEffectiveCollateral, _maxLeverageCollateral, _N, fromBN(pAvgBN));
            _maxBorrowable = _applyLeverageDebtCut(_maxBorrowable);
            if (_maxBorrowable === BigInt(0)) break;
            maxBorrowableBN = toBN(_maxBorrowable, this.market.coinDecimals[0]);

            if (maxBorrowableBN.minus(maxBorrowablePrevBN).abs().div(maxBorrowablePrevBN).lt(0.0005)) {
                maxBorrowableBN = maxBorrowablePrevBN;
                break;
            }

            const [fromToken, toToken] = this.market.coinAddresses;
            const quote = await getExpected(fromToken, toToken, _maxBorrowable + _userBorrowed, this.market.address);
            if (quote === null) break;

            const _maxAdditionalCollateral = BigInt(quote.outAmount);
            pAvgBN = maxBorrowableBN.plus(userBorrowed).div(toBN(_maxAdditionalCollateral, this.market.coinDecimals[1]));
            _maxLeverageCollateral = _maxAdditionalCollateral - fromBN(BN(userBorrowed).div(pAvgBN), this.market.coinDecimals[1]);
        }

        if (maxBorrowableBN.eq(0)) _userEffectiveCollateral = BigInt(0);
        const _maxTotalCollateral = _userEffectiveCollateral + _maxLeverageCollateral
        let _maxBorrowable = await this._maxAdditionalBorrowable(_stateCollateral, _maxTotalCollateral, _N, _stateDebt, address);
        _maxBorrowable = _applyLeverageDebtCut(_maxBorrowable);

        return {
            maxDebt: formatUnits(_maxBorrowable, this.market.coinDecimals[0]),
            maxTotalCollateral: formatUnits(_maxTotalCollateral, this.market.coinDecimals[1]),
            userCollateral: formatNumber(userCollateral, this.market.coinDecimals[1]),
            collateralFromUserBorrowed: formatNumber(BN(userBorrowed).div(pAvgBN).toString(), this.market.coinDecimals[1]),
            collateralFromMaxDebt: formatUnits(_maxLeverageCollateral, this.market.coinDecimals[1]),
            avgPrice: pAvgBN.toString(),
        };
    }

    public async leverageBorrowMoreExpectedCollateral({ userCollateral, dDebt, quote, address = "" }: {
        userCollateral: TAmount,
        dDebt: TAmount,
        quote: IQuote,
        address?: string
    }): Promise<{ totalCollateral: string, userCollateral: string, collateralFromUserBorrowed: string, collateralFromDebt: string, avgPrice: string }> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);

        const { _totalCollateral, _userCollateral, _collateralFromUserBorrowed, _collateralFromDebt, avgPrice } =
            await this._leverageExpectedCollateral(userCollateral, dDebt, quote, address);
        return {
            totalCollateral: formatUnits(_totalCollateral, this.market.coinDecimals[1]),
            userCollateral: formatUnits(_userCollateral, this.market.coinDecimals[1]),
            collateralFromUserBorrowed: formatUnits(_collateralFromUserBorrowed, this.market.coinDecimals[1]),
            collateralFromDebt: formatUnits(_collateralFromDebt, this.market.coinDecimals[1]),
            avgPrice,
        }
    }

    public async leverageBorrowMoreExpectedMetrics({ userCollateral, debt, quote, healthIsFull = true, address = "" }: {
        userCollateral: TAmount,
        debt: TAmount,
        quote: IQuote,
        healthIsFull?: boolean,
        address?: string
    }): Promise<ILeverageMetrics> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);

        const [_n2, _n1] = await this._leverageBands(userCollateral, debt, -1, quote, address);

        const prices = await this.market.prices.getPrices(_n2, _n1);
        const health = await this._leverageHealth(userCollateral, debt, -1, quote, healthIsFull, address);

        return {
            priceImpact: quote.priceImpact,
            bands: [Number(_n2), Number(_n1)],
            prices,
            health,
        }
    }

    private async _leverageBorrowMore(
        userCollateral: TAmount,
        debt: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string,
        estimateGas: boolean
    ): Promise<string | TGas>  {
        if (!(await this.market.userPosition.userLoanExists())) throw Error("Loan does not exist");
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const _debt = parseUnits(debt, this.market.coinDecimals[0]);
        const _minRecv = parseUnits(minRecv, this.market.coinDecimals[1]);

        return await this._borrowMoreContractCall(_userCollateral, _debt, _minRecv, router, calldata, estimateGas);
    }

    public async leverageBorrowMoreIsApproved({ userCollateral }: {
        userCollateral: TAmount
    }): Promise<boolean> {
        return await this.leverageCreateLoanIsApproved({ userCollateral });
    }

    public async leverageBorrowMoreApprove({ userCollateral, isMax = false }: {
        userCollateral: TAmount,
        isMax?: boolean,
    }): Promise<string[]> {
        return await this.leverageCreateLoanApprove({ userCollateral, isMax });
    }

    public async leverageBorrowMoreEstimateGas({ userCollateral, debt, minRecv, router, calldata }: {
        userCollateral: TAmount,
        debt: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string
    }): Promise<number> {
        this._checkLeverageZap();
        if (!(await this.leverageCreateLoanIsApproved({ userCollateral }))) throw Error("Approval is needed for gas estimation");
        return await this._leverageBorrowMore(userCollateral, debt, minRecv, router, calldata,  true) as number;
    }

    public async leverageBorrowMore({ userCollateral, debt, minRecv, router, calldata, isMax = false }: {
        userCollateral: TAmount,
        debt: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string,
        isMax?: boolean,
    }): Promise<string> {
        this._checkLeverageZap();
        await this.leverageCreateLoanApprove({ userCollateral, isMax });
        return await this._leverageBorrowMore(userCollateral, debt, minRecv, router, calldata, false) as string;
    }

    public async leverageBorrowMoreFutureLeverage({ userCollateral, debt, quote, address = "" }: {
        userCollateral: TAmount,
        debt: TAmount,
        quote: IQuote,
        address?: string
    }): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        this._checkLeverageZap();

        const { stateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(address);

        const expected = await this.leverageBorrowMoreExpectedCollateral({
            userCollateral,
            dDebt: debt,
            quote,
            address,
        });

        const futureCollateralState = BN(stateCollateral).plus(expected.totalCollateral);
        const futureTotalDepositFromUserPrecise = BN(totalDepositFromUser).plus(userCollateral).plus(expected.collateralFromUserBorrowed);

        return futureCollateralState.div(futureTotalDepositFromUserPrecise).toString();
    }

    private _leverageRepayExpectedBorrowed = (stateCollateral: TAmount, userCollateral: TAmount, quote: IQuote):
        { _totalBorrowed: bigint, _borrowedFromStateCollateral: bigint, _borrowedFromUserCollateral: bigint, avgPrice: string } => {
        this._checkLeverageZap();
        const _stateCollateral = parseUnits(stateCollateral, this.market.coinDecimals[1]);
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        let _borrowedExpected = BigInt(0);
        let _borrowedFromStateCollateral = BigInt(0);
        let _borrowedFromUserCollateral = BigInt(0);
        if (_stateCollateral + _userCollateral > BigInt(0)) {
            _borrowedExpected = BigInt(quote.outAmount);
            _borrowedFromStateCollateral = _stateCollateral * BigInt(10 ** 18) / (_stateCollateral + _userCollateral) * _borrowedExpected / BigInt(10 ** 18);
            _borrowedFromUserCollateral = _borrowedExpected - _borrowedFromStateCollateral;
        }
        const _totalBorrowed = _borrowedExpected;
        const avgPrice = toBN(_borrowedExpected, this.market.coinDecimals[0]).div(toBN(_stateCollateral + _userCollateral, this.market.coinDecimals[1])).toString();

        return { _totalBorrowed, _borrowedFromStateCollateral, _borrowedFromUserCollateral, avgPrice }
    };

    public leverageRepayExpectedBorrowed = async ({ stateCollateral, userCollateral, quote }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        quote: IQuote
    }): Promise<{ totalBorrowed: string, borrowedFromStateCollateral: string, borrowedFromUserCollateral: string, userBorrowed: string, avgPrice: string }> => {
        this._checkLeverageZap();

        const { _totalBorrowed, _borrowedFromStateCollateral, _borrowedFromUserCollateral, avgPrice } =
            this._leverageRepayExpectedBorrowed(stateCollateral, userCollateral, quote);

        return {
            totalBorrowed: formatUnits(_totalBorrowed, this.market.coinDecimals[0]),
            borrowedFromStateCollateral: formatUnits(_borrowedFromStateCollateral, this.market.coinDecimals[0]),
            borrowedFromUserCollateral: formatUnits(_borrowedFromUserCollateral, this.market.coinDecimals[0]),
            userBorrowed: formatNumber(0, this.market.coinDecimals[0]),
            avgPrice,
        }
    };

    public async leverageRepayIsFull({ stateCollateral, userCollateral, quote, address = "" }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        quote: IQuote,
        address?: string
    }): Promise<boolean> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);
        const { _stablecoin: _stateBorrowed, _debt } = await this.market.userPosition.userStateBigInt(address);
        const { _totalBorrowed } = this._leverageRepayExpectedBorrowed(stateCollateral, userCollateral, quote);

        return _stateBorrowed + _totalBorrowed > _debt;
    }

    public async leverageRepayIsAvailable({ stateCollateral, userCollateral, quote, address = "" }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        quote: IQuote,
        address?: string
    }): Promise<boolean> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);
        const { collateral, stablecoin: borrowed, debt } = await this.market.userPosition.userState(address);
        if (BN(debt).eq(0)) return false;
        if (BN(stateCollateral).gt(collateral)) return false;
        if (BN(borrowed).gt(0)) return await this.leverageRepayIsFull({ stateCollateral, userCollateral, quote, address });

        return true;
    }

    public async leverageRepayExpectedMetrics({ stateCollateral, userCollateral, healthIsFull, quote, address }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        healthIsFull: boolean,
        quote: IQuote,
        address: string
    }): Promise<ILeverageMetrics> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);

        const [_n2, _n1] = await this._leverageRepayBands(stateCollateral, userCollateral, quote, address);
        const prices = await this.market.prices.getPrices(_n2, _n1);
        const health = await this._leverageRepayHealth(stateCollateral, userCollateral, quote, healthIsFull, address);

        const _stateCollateral = parseUnits(stateCollateral, this.market.coinDecimals[1]);
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const priceImpact = _stateCollateral + _userCollateral > BigInt(0) ? quote.priceImpact : null;

        return {
            priceImpact,
            bands: [Number(_n2), Number(_n1)],
            prices,
            health,
        }
    }

    private _leverageRepayBands = memoize( async (stateCollateral: TAmount, userCollateral: TAmount, quote: IQuote, address: string): Promise<[bigint, bigint]> => {
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.leverageRepayIsAvailable({ stateCollateral, userCollateral, quote, address }))) return [parseUnits(0, 0), parseUnits(0, 0)];

        const _stateRepayCollateral = parseUnits(stateCollateral, this.market.coinDecimals[1]);
        const { _collateral: _stateCollateral, _debt: _stateDebt } = await this.market.userPosition.userStateBigInt(address);
        const N = await this.market.userPosition.userRange(address);
        if (_stateDebt == BigInt(0)) throw Error(`Loan for ${address} does not exist`);
        if (_stateCollateral < _stateRepayCollateral) throw Error(`Can't use more collateral than user's position has (${_stateRepayCollateral}) > ${_stateCollateral})`);

        let _n1 = parseUnits(0, 0);
        let _n2 = parseUnits(0, 0);
        const { _totalBorrowed: _repayExpected } = this._leverageRepayExpectedBorrowed(stateCollateral, userCollateral, quote);
        try {
            _n1 = await this._calcDebtN1(_stateCollateral - _stateRepayCollateral, _stateDebt - _repayExpected, N, address);
            _n2 = _n1 + BigInt(N - 1);
            return [_n2, _n1];
        } catch {
            return [_n2, _n1];
        }
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    private async _leverageRepayHealth(stateCollateral: TAmount, userCollateral: TAmount, quote: IQuote, full = true, address = ""): Promise<string> {
        this._checkLeverageZap();
        address = _getAddress.call(this.llamalend, address);
        const { _stablecoin: _stateBorrowed, _debt } = await this.market.userPosition.userStateBigInt(address);
        const N = await this.market.userPosition.userRange(address);
        if (_stateBorrowed > BigInt(0)) return "0.0";
        if (!(await this.leverageRepayIsAvailable({ stateCollateral, userCollateral, quote, address }))) return "0.0";

        const { _totalBorrowed } = this._leverageRepayExpectedBorrowed(stateCollateral, userCollateral, quote);
        if (_debt <= _totalBorrowed) return "0.0";
        const _health = await this._calcRepayHealth(parseUnits(stateCollateral, this.market.coinDecimals[1]), _totalBorrowed, N, full, address);

        return formatUnits(_health * BigInt(100));
    }

    public leverageRepayIsApproved(params: { userCollateral: TAmount }): Promise<boolean>;
    public async leverageRepayIsApproved(): Promise<boolean> {
        this._checkLeverageZap();
        return true;
    }

    public leverageRepayApproveEstimateGas(params: { userCollateral: TAmount, isMax?: boolean }): Promise<TGas>;
    public async leverageRepayApproveEstimateGas(): Promise<TGas> {
        this._checkLeverageZap();
        return 0;
    }

    public leverageRepayApprove(params: { userCollateral: TAmount, isMax?: boolean }): Promise<string[]>;
    public async leverageRepayApprove(): Promise<string[]> {
        this._checkLeverageZap();
        return [];
    }

    private async _leverageRepay(
        stateCollateral: TAmount,
        userCollateral: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string,
        estimateGas: boolean
    ): Promise<string | TGas>  {
        if (!(await this.market.userPosition.userLoanExists())) throw Error("Loan does not exist");
        const _stateCollateral = parseUnits(stateCollateral, this.market.coinDecimals[1]);
        const _userCollateral = parseUnits(userCollateral, this.market.coinDecimals[1]);
        const _minRecv = parseUnits(minRecv, this.market.coinDecimals[0]);

        const exchangeCalldata = _stateCollateral + _userCollateral > BigInt(0) ? calldata : "0x";

        return await this._repayContractCall(_stateCollateral, _minRecv, router, exchangeCalldata, estimateGas);
    }

    public async leverageRepayEstimateGas({ stateCollateral, userCollateral, minRecv, router, calldata }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string,
    }): Promise<number> {
        this._checkLeverageZap();
        if (!(await this.leverageRepayIsApproved({ userCollateral }))) throw Error("Approval is needed for gas estimation");
        return await this._leverageRepay(stateCollateral, userCollateral, minRecv, router, calldata, true) as number;
    }

    public async leverageRepay({ stateCollateral, userCollateral, minRecv, router, calldata, isMax = false }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        minRecv: TAmount,
        router: string,
        calldata: string,
        isMax?: boolean,
    }): Promise<string> {
        this._checkLeverageZap();
        await this.leverageRepayApprove({ userCollateral, isMax });
        return await this._leverageRepay(stateCollateral, userCollateral, minRecv, router, calldata, false) as string;
    }

    public async leverageRepayFutureLeverage({ stateCollateral, userCollateral, address = "" }: {
        stateCollateral: TAmount,
        userCollateral: TAmount,
        address?: string
    }): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        this._checkLeverageZap();

        const { stateCollateral: currentStateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(address);

        const futureCollateralState = BN(currentStateCollateral).minus(stateCollateral);
        const futureTotalDepositFromUserPrecise = BN(totalDepositFromUser).plus(userCollateral);

        return futureCollateralState.div(futureTotalDepositFromUserPrecise).toString();
    }
}

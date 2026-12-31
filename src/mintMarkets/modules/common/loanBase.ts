import memoize from "memoizee";
import BigNumber from "bignumber.js";
import type { TGas, TAmount, IPartialFrac } from "../../../interfaces.js";
import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    _getAddress,
    parseUnits,
    BN,
    fromBN,
    ensureAllowance,
    ensureBufferedAllowance,
    hasAllowance,
    ensureAllowanceEstimateGas,
    isEth,
    formatUnits,
    smartNumber,
    MAX_ACTIVE_BAND,
    _mulBy1_3,
    DIGas,
    calculateFutureLeverage,
    calculateApprovalAmount,
} from "../../../utils.js";

export interface IPosition { _collateral: bigint, _stablecoin: bigint, _debt: bigint, _N: bigint }

export abstract class LoanBaseModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    protected abstract _maxBorrowableArgs(_collateral: bigint, N: number): unknown[];

    protected abstract _calcN1Args(_collateral: bigint, _debt: bigint, N: number, address: string): unknown[];

    protected abstract _minCollateralArgs(_debt: bigint, _N: bigint, address: string): unknown[];

    protected abstract _tokensToLiquidateArgs(address: string): unknown[];

    protected abstract _createLoanArgs(_collateral: bigint, _debt: bigint, range: number): unknown[];

    protected abstract _borrowMoreArgs(_collateral: bigint, _debt: bigint): unknown[];

    protected abstract _removeCollateralArgs(_collateral: bigint): unknown[];

    protected abstract _repayArgs(_debt: bigint, address: string, n: number | bigint, shrink: boolean): unknown[];

    protected abstract _liquidateArgs(address: string, _minAmount: bigint): unknown[];

    protected abstract _partialLiquidateCall(address: string, _minAmount: bigint, frac: string): { method: string, args: unknown[] };

    protected abstract _maxAdditionalBorrowable(address: string, _dCollateral: bigint, position: IPosition): Promise<bigint>;

    protected abstract _createLoanHealth(_collateral: bigint, _debt: bigint, range: number, full: boolean, address: string): Promise<bigint>;

    protected abstract _borrowMoreHealth(_collateral: bigint, _debt: bigint, full: boolean, address: string): Promise<bigint>;

    protected abstract _addCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint>;

    protected abstract _removeCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint>;

    protected abstract _repayHealth(_debt: bigint, shrink: boolean, full: boolean, address: string): Promise<bigint>;

    protected abstract _repayBands(_debt: bigint, address: string, shrink: boolean): Promise<[bigint, bigint]>;

    public abstract tokensToShrink(dCollateral?: TAmount, address?: string): Promise<string>;

    public abstract isRepayWithShrinkAvailable(address?: string): Promise<boolean>;

    protected async _getPosition(address: string): Promise<IPosition> {
        const position = await this.market.userPosition.userStateBigInt(address);
        if (position._debt === BigInt(0)) throw Error(`Loan for ${address} does not exist`);

        return position;
    }

    protected async _sendTx(method: string, args: unknown[], estimateGas: boolean, value?: bigint): Promise<string | TGas> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const overrides = value === undefined ? {} : { value };
        const gas = await contract[method].estimateGas(...args, { ...this.llamalend.constantOptions, ...overrides });
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract[method](...args, { ...this.llamalend.options, gasLimit, ...overrides })).hash
    }

    private _collateralValue(_collateral: bigint): bigint | undefined {
        return isEth(this.market.collateral) ? _collateral : undefined;
    }

    private _checkSlippage(slippage: number): void {
        if (slippage <= 0) throw Error("Slippage must be > 0");
        if (slippage > 100) throw Error("Slippage must be <= 100");
    }

    public async createLoanMaxRecv(collateral: TAmount, range: number): Promise<string> {
        this.market.prices.checkRange(range);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const contract = this.llamalend.contracts[this.market.controller].contract;

        return formatUnits(await contract.max_borrowable(...this._maxBorrowableArgs(_collateral, range), this.llamalend.constantOptions));
    }

    public createLoanMaxRecvAllRanges = memoize(async (collateral: TAmount): Promise<{ [index: number]: string }> => {
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);

        const calls = [];
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            calls.push(this.llamalend.contracts[this.market.controller].multicallContract.max_borrowable(...this._maxBorrowableArgs(_collateral, N)));
        }
        const _amounts = await this.llamalend.multicallProvider.all(calls) as bigint[];

        const res: { [index: number]: string } = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            res[N] = formatUnits(_amounts[N - this.market.minBands]);
        }

        return res;
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    public async getMaxRange(collateral: TAmount, debt: TAmount): Promise<number> {
        const maxRecv = await this.createLoanMaxRecvAllRanges(collateral);
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            if (BN(debt).gt(BN(maxRecv[N]))) return N - 1;
        }

        return this.market.maxBands;
    }

    protected async _calcN1(_collateral: bigint, _debt: bigint, range: number, address = this.llamalend.signerAddress): Promise<bigint> {
        this.market.prices.checkRange(range);
        const contract = this.llamalend.contracts[this.market.controller].contract;

        return await contract.calculate_debt_n1(...this._calcN1Args(_collateral, _debt, range, address), this.llamalend.constantOptions);
    }

    private async _calcN1AllRanges(_collateral: bigint, _debt: bigint, maxN: number): Promise<bigint[]> {
        const contract = this.llamalend.contracts[this.market.controller].multicallContract;
        const calls = [];
        for (let N = this.market.minBands; N <= maxN; N++) {
            calls.push(contract.calculate_debt_n1(...this._calcN1Args(_collateral, _debt, N, this.llamalend.signerAddress)));
        }
        return await this.llamalend.multicallProvider.all(calls) as bigint[];
    }

    private async _createLoanBands(collateral: TAmount, debt: TAmount, range: number): Promise<[bigint, bigint]> {
        const _n1 = await this._calcN1(parseUnits(collateral, this.market.collateralDecimals), parseUnits(debt), range);
        const _n2 = _n1 + BigInt(range - 1);

        return [_n2, _n1];
    }

    private async _createLoanBandsAllRanges(collateral: TAmount, debt: TAmount): Promise<{ [index: number]: [bigint, bigint] }> {
        const maxN = await this.getMaxRange(collateral, debt);
        const _n1_arr = await this._calcN1AllRanges(parseUnits(collateral, this.market.collateralDecimals), parseUnits(debt), maxN);

        const res: { [index: number]: [bigint, bigint] } = {};
        for (let N = this.market.minBands; N <= maxN; N++) {
            const _n1 = _n1_arr[N - this.market.minBands];
            res[N] = [_n1 + BigInt(N - 1), _n1];
        }

        return res;
    }

    public async createLoanBands(collateral: TAmount, debt: TAmount, range: number): Promise<[number, number]> {
        const [_n2, _n1] = await this._createLoanBands(collateral, debt, range);

        return [Number(_n2), Number(_n1)];
    }

    public async createLoanBandsAllRanges(collateral: TAmount, debt: TAmount): Promise<{ [index: number]: [number, number] | null }> {
        const _bandsAllRanges = await this._createLoanBandsAllRanges(collateral, debt);

        const bandsAllRanges: { [index: number]: [number, number] | null } = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            bandsAllRanges[N] = _bandsAllRanges[N] ? _bandsAllRanges[N].map(Number) as [number, number] : null;
        }

        return bandsAllRanges;
    }

    public async createLoanPrices(collateral: TAmount, debt: TAmount, range: number): Promise<string[]> {
        const [_n2, _n1] = await this._createLoanBands(collateral, debt, range);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async createLoanPricesAllRanges(collateral: TAmount, debt: TAmount): Promise<{ [index: number]: [string, string] | null }> {
        const _bandsAllRanges = await this._createLoanBandsAllRanges(collateral, debt);

        const pricesAllRanges: { [index: number]: [string, string] | null } = {};
        for (let N = this.market.minBands; N <= this.market.maxBands; N++) {
            pricesAllRanges[N] = _bandsAllRanges[N] ? await this.market.prices.calcPrices(..._bandsAllRanges[N]) : null;
        }

        return pricesAllRanges;
    }

    public async createLoanHealth(collateral: TAmount, debt: TAmount, range: number, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _health = await this._createLoanHealth(parseUnits(collateral, this.market.collateralDecimals), parseUnits(debt), range, full, address);

        return formatUnits(_health * BigInt(100));
    }

    public async createLoanIsApproved(collateral: TAmount): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.market.collateral], [collateral], this.llamalend.signerAddress, this.market.controller);
    }

    private async createLoanApproveEstimateGas (collateral: TAmount, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.market.collateral], [collateral], this.market.controller, isMax);
    }

    public async createLoanApprove(collateral: TAmount, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.market.collateral], [collateral], this.market.controller, isMax);
    }

    private async _createLoan(collateral: TAmount, debt: TAmount, range: number, estimateGas: boolean): Promise<string | TGas> {
        if (await this.market.userPosition.userLoanExists()) throw Error("Loan already created");
        this.market.prices.checkRange(range);

        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        return await this._sendTx("create_loan", this._createLoanArgs(_collateral, _debt, range), estimateGas, this._collateralValue(_collateral));
    }

    public async createLoanEstimateGas(collateral: TAmount, debt: TAmount, range: number): Promise<TGas> {
        if (!(await this.createLoanIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._createLoan(collateral, debt, range, true) as TGas;
    }

    public async createLoan(collateral: TAmount, debt: TAmount, range: number, isMax = false): Promise<string> {
        await this.createLoanApprove(collateral, isMax);
        return await this._createLoan(collateral, debt, range, false) as string;
    }

    public async borrowMoreMaxRecv(collateralAmount: TAmount): Promise<string> {
        const address = _getAddress.call(this.llamalend, "");
        const position = await this._getPosition(address);

        return formatUnits(await this._maxAdditionalBorrowable(address, parseUnits(collateralAmount, this.market.collateralDecimals), position));
    }

    private async _changedPositionBands(address: string, _dCollateral: bigint, _dDebt: bigint): Promise<[bigint, bigint]> {
        address = _getAddress.call(this.llamalend, address);
        const { _collateral, _debt, _N } = await this._getPosition(address);

        const _n1 = await this._calcN1(_collateral + _dCollateral, _debt + _dDebt, Number(_N), address);
        const _n2 = _n1 + _N - BigInt(1);

        return [_n2, _n1];
    }

    private async _checkCanChangeCollateral(address: string): Promise<void> {
        const { _stablecoin } = await this._getPosition(address);
        if (_stablecoin > BigInt(0)) throw Error(`User ${address} is already in liquidation mode`);
    }

    private async _borrowMoreBands(collateral: TAmount, debt: TAmount): Promise<[bigint, bigint]> {
        return await this._changedPositionBands("", parseUnits(collateral, this.market.collateralDecimals), parseUnits(debt));
    }

    public async borrowMoreBands(collateral: TAmount, debt: TAmount): Promise<[number, number]> {
        const [_n2, _n1] = await this._borrowMoreBands(collateral, debt);

        return [Number(_n2), Number(_n1)];
    }

    public async borrowMorePrices(collateral: TAmount, debt: TAmount): Promise<string[]> {
        const [_n2, _n1] = await this._borrowMoreBands(collateral, debt);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async borrowMoreHealth(collateral: TAmount, debt: TAmount, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _health = await this._borrowMoreHealth(parseUnits(collateral, this.market.collateralDecimals), parseUnits(debt), full, address);

        return formatUnits(_health * BigInt(100));
    }

    public async borrowMoreIsApproved(collateral: TAmount): Promise<boolean> {
        return await this.createLoanIsApproved(collateral);
    }

    private async borrowMoreApproveEstimateGas (collateral: TAmount, isMax = false): Promise<TGas> {
        return await this.createLoanApproveEstimateGas(collateral, isMax);
    }

    public async borrowMoreApprove(collateral: TAmount, isMax = false): Promise<string[]> {
        return await this.createLoanApprove(collateral, isMax);
    }

    private async _borrowMore(collateral: TAmount, debt: TAmount, estimateGas: boolean): Promise<string | TGas> {
        await this._checkCanChangeCollateral(this.llamalend.signerAddress);

        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(debt);
        return await this._sendTx("borrow_more", this._borrowMoreArgs(_collateral, _debt), estimateGas, this._collateralValue(_collateral));
    }

    public async borrowMoreEstimateGas(collateral: TAmount, debt: TAmount): Promise<TGas> {
        if (!(await this.borrowMoreIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._borrowMore(collateral, debt, true) as TGas;
    }

    public async borrowMore(collateral: TAmount, debt: TAmount, isMax = false): Promise<string> {
        await this.borrowMoreApprove(collateral, isMax);
        return await this._borrowMore(collateral, debt, false) as string;
    }

    public async borrowMoreFutureLeverage(collateral: TAmount, debt: TAmount, userAddress = ''): Promise<string> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(userAddress);
        const collateralFromDebt = await this.market.amm.swapExpected(0, 1, debt);

        return BN(stateCollateral).plus(collateralFromDebt).div(BN(totalDepositFromUser).plus(collateral)).toString();
    }

    private async _addCollateralBands(collateral: TAmount, address: string): Promise<[bigint, bigint]> {
        return await this._changedPositionBands(address, parseUnits(collateral, this.market.collateralDecimals), BigInt(0));
    }

    public async addCollateralBands(collateral: TAmount, address = ""): Promise<[number, number]> {
        const [_n2, _n1] = await this._addCollateralBands(collateral, address);

        return [Number(_n2), Number(_n1)];
    }

    public async addCollateralPrices(collateral: TAmount, address = ""): Promise<string[]> {
        const [_n2, _n1] = await this._addCollateralBands(collateral, address);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async addCollateralHealth(collateral: TAmount, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _health = await this._addCollateralHealth(parseUnits(collateral, this.market.collateralDecimals), full, address);

        return formatUnits(_health * BigInt(100));
    }

    public async addCollateralIsApproved(collateral: TAmount): Promise<boolean> {
        return await this.createLoanIsApproved(collateral);
    }

    private async addCollateralApproveEstimateGas (collateral: TAmount, isMax = false): Promise<TGas> {
        return await this.createLoanApproveEstimateGas(collateral, isMax);
    }

    public async addCollateralApprove(collateral: TAmount, isMax = false): Promise<string[]> {
        return await this.createLoanApprove(collateral, isMax);
    }

    private async _addCollateral(collateral: TAmount, address: string, estimateGas: boolean): Promise<string | TGas> {
        await this._checkCanChangeCollateral(address);

        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        return await this._sendTx("add_collateral", [_collateral, address], estimateGas, this._collateralValue(_collateral));
    }

    public async addCollateralEstimateGas(collateral: TAmount, address = ""): Promise<TGas> {
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.addCollateralIsApproved(collateral))) throw Error("Approval is needed for gas estimation");
        return await this._addCollateral(collateral, address, true) as TGas;
    }

    public async addCollateral(collateral: TAmount, address = "", isMax = false): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        await this.addCollateralApprove(collateral, isMax);
        return await this._addCollateral(collateral, address, false) as string;
    }

    public async addCollateralFutureLeverage(collateral: TAmount, userAddress = ''): Promise<string> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(userAddress);

        return calculateFutureLeverage(stateCollateral, totalDepositFromUser, collateral, 'add');
    }

    public async maxRemovable(): Promise<string> {
        const address = _getAddress.call(this.llamalend, "");
        const { _collateral, _debt, _N } = await this._getPosition(address);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const _requiredCollateral = await contract.min_collateral(...this._minCollateralArgs(_debt, _N, address), this.llamalend.constantOptions) as bigint;

        return formatUnits(_collateral - _requiredCollateral, this.market.collateralDecimals);
    }

    private async _removeCollateralBands(collateral: TAmount): Promise<[bigint, bigint]> {
        return await this._changedPositionBands("", -parseUnits(collateral, this.market.collateralDecimals), BigInt(0));
    }

    public async removeCollateralBands(collateral: TAmount): Promise<[number, number]> {
        const [_n2, _n1] = await this._removeCollateralBands(collateral);

        return [Number(_n2), Number(_n1)];
    }

    public async removeCollateralPrices(collateral: TAmount): Promise<string[]> {
        const [_n2, _n1] = await this._removeCollateralBands(collateral);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async removeCollateralHealth(collateral: TAmount, full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _health = await this._removeCollateralHealth(parseUnits(collateral, this.market.collateralDecimals), full, address);

        return formatUnits(_health * BigInt(100));
    }

    private async _removeCollateral(collateral: TAmount, estimateGas: boolean): Promise<string | TGas> {
        await this._checkCanChangeCollateral(this.llamalend.signerAddress);

        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        return await this._sendTx("remove_collateral", this._removeCollateralArgs(_collateral), estimateGas);
    }

    public async removeCollateralEstimateGas(collateral: TAmount): Promise<TGas> {
        return await this._removeCollateral(collateral, true) as TGas;
    }

    public async removeCollateral(collateral: TAmount): Promise<string> {
        return await this._removeCollateral(collateral, false) as string;
    }

    public async removeCollateralFutureLeverage(collateral: TAmount, userAddress = ''): Promise<string> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(userAddress);

        return calculateFutureLeverage(stateCollateral, totalDepositFromUser, collateral, 'remove');
    }

    public async repayBands({ debt, address = "", shrink = false }: { debt: TAmount, address?: string, shrink?: boolean }): Promise<[number, number]> {
        address = _getAddress.call(this.llamalend, address);
        const [_n2, _n1] = await this._repayBands(parseUnits(debt), address, shrink);

        return [Number(_n2), Number(_n1)];
    }

    public async repayPrices({ debt, address = "", shrink = false }: { debt: TAmount, address?: string, shrink?: boolean }): Promise<string[]> {
        address = _getAddress.call(this.llamalend, address);
        const [_n2, _n1] = await this._repayBands(parseUnits(debt), address, shrink);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async repayIsApproved(debt: TAmount): Promise<boolean> {
        return await hasAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.llamalend.signerAddress, this.market.controller);
    }

    private async repayApproveEstimateGas (debt: TAmount, isMax = false): Promise<TGas> {
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.market.controller, isMax);
    }

    public async repayApprove(debt: TAmount, isMax = false): Promise<string[]> {
        return await ensureAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [debt], this.market.controller, isMax);
    }

    public async repayHealth({ debt, shrink = false, full = true, address = "" }: { debt: TAmount, shrink?: boolean, full?: boolean, address?: string }): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const _health = await this._repayHealth(parseUnits(debt), shrink, full, address);

        return formatUnits(_health * BigInt(100));
    }

    private async _repay(debt: TAmount, address: string, estimateGas: boolean, shrink = false): Promise<string | TGas> {
        address = _getAddress.call(this.llamalend, address);
        const { _stablecoin } = await this._getPosition(address);

        const [, _n1] = await this.market.userPosition.userBandsBigInt(address);
        const n = _stablecoin > BigInt(0) ? MAX_ACTIVE_BAND : _n1 - BigInt(1);
        return await this._sendTx("repay", this._repayArgs(parseUnits(debt), address, n, shrink), estimateGas);
    }

    public async repayEstimateGas({ debt, address = "", shrink = false }: { debt: TAmount, address?: string, shrink?: boolean }): Promise<TGas> {
        if (!(await this.repayIsApproved(debt))) throw Error("Approval is needed for gas estimation");
        return await this._repay(debt, address, true, shrink) as TGas;
    }

    public async repay({ debt, address = "", shrink = false, isMax = false }: { debt: TAmount, address?: string, shrink?: boolean, isMax?: boolean }): Promise<string> {
        await this.repayApprove(debt, isMax);
        return await this._repay(debt, address, false, shrink) as string;
    }

    public async repayFutureLeverage(debt: TAmount, userAddress = ''): Promise<string> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this.market.userPosition.getCurrentLeverageParams(userAddress);
        const collateralFromDebt = await this.market.amm.swapExpected(0, 1, debt);

        return BN(stateCollateral).div(BN(totalDepositFromUser).plus(collateralFromDebt)).toString();
    }

    private async _fullRepayAmount(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const debt = await this.market.userPosition.userDebt(address);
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

    public async fullRepayEstimateGas(address = ""): Promise<TGas> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        if (!(await this.repayIsApproved(fullRepayAmount))) throw Error("Approval is needed for gas estimation");
        return await this._repay(fullRepayAmount, address, true) as TGas;
    }

    public async fullRepay(address = "", isMax = false): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const fullRepayAmount = await this._fullRepayAmount(address);
        await ensureBufferedAllowance.call(this.llamalend, this.llamalend.crvUsdAddress, fullRepayAmount, this.market.controller, isMax);
        return await this._repay(fullRepayAmount, address, false) as string;
    }

    public async tokensToLiquidate(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const _tokens = await contract.tokens_to_liquidate(...this._tokensToLiquidateArgs(address), this.llamalend.constantOptions) as bigint;

        return formatUnits(_tokens)
    }

    public async calcPartialFrac(amount: TAmount, address = ""): Promise<IPartialFrac> {
        address = _getAddress.call(this.llamalend, address);
        const tokensToLiquidateBN = BN(await this.tokensToLiquidate(address));
        const amountBN = BN(amount);

        if (amountBN.gt(tokensToLiquidateBN)) throw Error("Amount cannot be greater than total tokens to liquidate");
        if (amountBN.lte(0)) throw Error("Amount must be greater than 0");

        const fracDecimalBN = amountBN.div(tokensToLiquidateBN);
        return {
            frac: fromBN(fracDecimalBN).toString(),
            fracDecimal: fracDecimalBN.toString(),
            amount: amountBN.toString(),
        };
    }

    public async liquidateIsApproved(address = ""): Promise<boolean> {
        const amount = await this.tokensToLiquidate(address);
        return await hasAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.llamalend.signerAddress, this.market.controller);
    }

    private async liquidateApproveEstimateGas (address = "", isMax = false): Promise<TGas> {
        const amount = calculateApprovalAmount(await this.tokensToLiquidate(address));
        return await ensureAllowanceEstimateGas.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.market.controller, isMax);
    }

    public async liquidateApprove(address = "", isMax = false): Promise<string[]> {
        const amount = calculateApprovalAmount(await this.tokensToLiquidate(address));
        return await ensureAllowance.call(this.llamalend, [this.llamalend.crvUsdAddress], [amount], this.market.controller, isMax);
    }

    private async _minStablecoin(address: string, slippage: number, frac: BigNumber = BN(1)): Promise<bigint> {
        this._checkSlippage(slippage);
        const { stablecoin, debt } = await this.market.userPosition.userState(address);
        if (Number(debt) === 0) throw Error(`Loan for ${address} does not exist`);
        if (Number(stablecoin) === 0) throw Error(`User ${address} is not in liquidation mode`);

        return fromBN(BN(stablecoin).times(frac).times(100 - slippage).div(100));
    }

    private async _liquidate(address: string, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        const _minAmount = await this._minStablecoin(address, slippage);
        return await this._sendTx("liquidate", this._liquidateArgs(address, _minAmount), estimateGas);
    }

    public async liquidateEstimateGas(address: string, slippage = 0.1): Promise<TGas> {
        if (!(await this.liquidateIsApproved(address))) throw Error("Approval is needed for gas estimation");
        return await this._liquidate(address, slippage, true) as TGas;
    }

    public async liquidate(address: string, slippage = 0.1, isMax = false): Promise<string> {
        await this.liquidateApprove(address, isMax);
        return await this._liquidate(address, slippage, false) as string;
    }

    public async selfLiquidateIsApproved(): Promise<boolean> {
        return await this.liquidateIsApproved()
    }

    private async selfLiquidateApproveEstimateGas (address?: string, isMax = false): Promise<TGas> {
        return this.liquidateApproveEstimateGas(address, isMax)
    }

    public async selfLiquidateApprove(address?: string, isMax = false): Promise<string[]> {
        return await this.liquidateApprove(address, isMax)
    }

    public async selfLiquidateEstimateGas(slippage = 0.1): Promise<TGas> {
        if (!(await this.selfLiquidateIsApproved())) throw Error("Approval is needed for gas estimation");
        return await this._liquidate(this.llamalend.signerAddress, slippage, true) as TGas;
    }

    public async selfLiquidate(slippage = 0.1, isMax = false): Promise<string> {
        const amount = await this.tokensToLiquidate();
        await ensureBufferedAllowance.call(this.llamalend, this.llamalend.crvUsdAddress, amount, this.market.controller, isMax);
        return await this._liquidate(this.llamalend.signerAddress, slippage, false) as string;
    }

    public async partialSelfLiquidateIsApproved(partialFrac: IPartialFrac): Promise<boolean> {
        return await this.repayIsApproved(partialFrac.amount);
    }

    private async partialSelfLiquidateApproveEstimateGas(partialFrac: IPartialFrac, isMax = false): Promise<TGas> {
        return await this.repayApproveEstimateGas(calculateApprovalAmount(partialFrac.amount), isMax);
    }

    public async partialSelfLiquidateApprove(partialFrac: IPartialFrac, isMax = false): Promise<string[]> {
        return await this.repayApprove(calculateApprovalAmount(partialFrac.amount), isMax);
    }

    private async _partialSelfLiquidate(partialFrac: IPartialFrac, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        const address = this.llamalend.signerAddress;
        const _minAmount = await this._minStablecoin(address, slippage, BN(partialFrac.fracDecimal));
        const { method, args } = this._partialLiquidateCall(address, _minAmount, partialFrac.frac);
        return await this._sendTx(method, args, estimateGas);
    }

    public async partialSelfLiquidateEstimateGas(partialFrac: IPartialFrac, slippage = 0.1): Promise<TGas> {
        if (!(await this.partialSelfLiquidateIsApproved(partialFrac))) throw Error("Approval is needed for gas estimation");
        return await this._partialSelfLiquidate(partialFrac, slippage, true) as TGas;
    }

    public async partialSelfLiquidate(partialFrac: IPartialFrac, slippage = 0.1, isMax = false): Promise<string> {
        await this.partialSelfLiquidateApprove(partialFrac, isMax);
        return await this._partialSelfLiquidate(partialFrac, slippage, false) as string;
    }

    public estimateGas = {
        createLoanApprove: this.createLoanApproveEstimateGas.bind(this),
        createLoan: this.createLoanEstimateGas.bind(this),
        borrowMoreApprove: this.borrowMoreApproveEstimateGas.bind(this),
        borrowMore: this.borrowMoreEstimateGas.bind(this),
        addCollateralApprove: this.addCollateralApproveEstimateGas.bind(this),
        addCollateral: this.addCollateralEstimateGas.bind(this),
        removeCollateral: this.removeCollateralEstimateGas.bind(this),
        repayApprove: this.repayApproveEstimateGas.bind(this),
        repay: this.repayEstimateGas.bind(this),
        fullRepayApprove: this.fullRepayApproveEstimateGas.bind(this),
        fullRepay: this.fullRepayEstimateGas.bind(this),
        liquidateApprove: this.liquidateApproveEstimateGas.bind(this),
        liquidate: this.liquidateEstimateGas.bind(this),
        selfLiquidateApprove: this.selfLiquidateApproveEstimateGas.bind(this),
        selfLiquidate: this.selfLiquidateEstimateGas.bind(this),
        partialSelfLiquidateApprove: this.partialSelfLiquidateApproveEstimateGas.bind(this),
        partialSelfLiquidate: this.partialSelfLiquidateEstimateGas.bind(this),
    };
}

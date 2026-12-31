import type { ILoanV1 } from "../../interfaces/v1/index.js";
import { LoanBaseModule, type IPosition } from "../common/loanBase.js";

export class LoanV1Module extends LoanBaseModule implements ILoanV1 {
    private _rejectShrink(shrink: boolean): void {
        if (shrink) throw Error("shrink is not supported for v1 markets");
    }

    protected _maxBorrowableArgs(_collateral: bigint, N: number): unknown[] {
        return [_collateral, N, 0];
    }

    protected _calcN1Args(_collateral: bigint, _debt: bigint, N: number): unknown[] {
        return [_collateral, _debt, N];
    }

    protected _minCollateralArgs(_debt: bigint, _N: bigint): unknown[] {
        return [_debt, _N];
    }

    protected _tokensToLiquidateArgs(address: string): unknown[] {
        return [address];
    }

    protected _createLoanArgs(_collateral: bigint, _debt: bigint, range: number): unknown[] {
        return [_collateral, _debt, range];
    }

    protected _borrowMoreArgs(_collateral: bigint, _debt: bigint): unknown[] {
        return [_collateral, _debt];
    }

    protected _removeCollateralArgs(_collateral: bigint): unknown[] {
        return [_collateral];
    }

    protected _repayArgs(_debt: bigint, address: string, n: number | bigint, shrink: boolean): unknown[] {
        this._rejectShrink(shrink);
        return [_debt, address, n];
    }

    protected _liquidateArgs(address: string, _minAmount: bigint): unknown[] {
        return [address, _minAmount];
    }

    protected _partialLiquidateCall(address: string, _minAmount: bigint, frac: string): { method: string, args: unknown[] } {
        return { method: "liquidate_extended", args: [address, _minAmount, frac, this.llamalend.constants.ZERO_ADDRESS, []] };
    }

    protected _maxPositionDebtArgs(_collateral: bigint, _N: bigint, _currentDebt: bigint): unknown[] {
        return [_collateral, _N, _currentDebt];
    }

    protected async _maxAdditionalBorrowable(_address: string, _dCollateral: bigint, { _collateral, _debt, _N }: IPosition): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const _maxDebt = await contract.max_borrowable(...this._maxPositionDebtArgs(_collateral + _dCollateral, _N, _debt), this.llamalend.constantOptions) as bigint;

        return _maxDebt - _debt;
    }

    private async _calcHealth(address: string, _dCollateral: bigint, _dDebt: bigint, full: boolean, range = 0): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.healthCalculator ?? this.market.controller].contract;

        return await contract.health_calculator(address, _dCollateral, _dDebt, full, range, this.llamalend.constantOptions);
    }

    protected async _createLoanHealth(_collateral: bigint, _debt: bigint, range: number, full: boolean, address: string): Promise<bigint> {
        return await this._calcHealth(address, _collateral, _debt, full, range);
    }

    protected async _borrowMoreHealth(_collateral: bigint, _debt: bigint, full: boolean, address: string): Promise<bigint> {
        return await this._calcHealth(address, _collateral, _debt, full);
    }

    protected async _addCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint> {
        return await this._calcHealth(address, _collateral, BigInt(0), full);
    }

    protected async _removeCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint> {
        return await this._calcHealth(address, -_collateral, BigInt(0), full);
    }

    protected async _repayHealth(_debt: bigint, shrink: boolean, full: boolean, address: string): Promise<bigint> {
        this._rejectShrink(shrink);
        return await this._calcHealth(address, BigInt(0), -_debt, full);
    }

    protected async _repayBands(_debt: bigint, address: string, shrink: boolean): Promise<[bigint, bigint]> {
        this._rejectShrink(shrink);
        const { _collateral, _stablecoin, _debt: _currentDebt, _N } = await this._getPosition(address);
        if (_stablecoin > BigInt(0)) return await this.market.userPosition.userBandsBigInt(address);

        const _n1 = await this._calcN1(_collateral, _currentDebt - _debt, Number(_N), address);

        return [_n1 + _N - BigInt(1), _n1];
    }

    public async tokensToShrink(): Promise<string> {
        throw Error("tokensToShrink is not supported for v1 markets");
    }

    public async isRepayWithShrinkAvailable(): Promise<boolean> {
        return false;
    }
}
